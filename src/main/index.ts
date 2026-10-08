import { app, BrowserWindow, nativeTheme, Notification } from 'electron'
import path from 'node:path'
import { APP_ID, APP_NAME, IMPORTS_DIR } from '../shared/constants/app'
import { getDatabase, closeDatabase } from './services/database.service'
import { RuleRepository, OwnedProcessRepository, ActivityRepository, ImportedFileRepository, SettingsRepository } from './services/repositories.service'
import { Engine } from './services/engine.service'
import { ImportExportService } from './services/import-export.service'
import { registerAllIpcHandlers } from './ipc'
import { createTray, setTrayState, destroyTray } from './services/tray.service'

let mainWindow: BrowserWindow | null = null
let engine: Engine | null = null
let tray: ReturnType<typeof createTray> | null = null
let quitRequested = false

// App identity: setAppUserModelId so toasts display correctly (spec §11).
app.setAppUserModelId(APP_ID)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    } else {
      createWindow()
    }
  })

  void app.whenReady().then(() => void bootstrap())
}

function createWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: 1100,
    height: 720,
    minWidth: 960,
    minHeight: 640,
    resizable: true,
    show: !startMinimizedToTray(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  // No application menu (spec §10.5).
  mainWindow.setMenu(null)
  // Deny navigation and window.open (spec §12).
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault())

  const devServerUrl = process.env['VITE_DEV_SERVER_URL']
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  // Closing the window destroys it; the engine keeps running (spec §11).
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  return mainWindow
}

function startMinimizedToTray(): boolean {
  if (process.argv.includes('--hidden')) return true
  return getDb().settings.getAll().startMinimized
}

interface RepoBundle {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  files: ImportedFileRepository
  settings: SettingsRepository
}

let db: RepoBundle | null = null
function getDb(): RepoBundle {
  if (!db) {
    const database = getDatabase()
    db = {
      rules: new RuleRepository(database),
      owned: new OwnedProcessRepository(database),
      activity: new ActivityRepository(database),
      files: new ImportedFileRepository(database),
      settings: new SettingsRepository(database)
    }
  }
  return db
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) {
    new Notification({ title, body }).show()
  }
}

/** Push an event to the renderer window if it exists (spec §8 streaming events). */
function send(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload)
}

async function bootstrap(): Promise<void> {
  const repos = getDb()
  const settings = repos.settings.getAll()

  nativeTheme.themeSource = settings.theme

  // Launch at login applied when onboarding completes or is skipped (spec §8).
  applyLoginSetting(settings.launchAtLogin)

  engine = new Engine({
    rules: repos.rules,
    owned: repos.owned,
    activity: repos.activity,
    settings: repos.settings,
    notifyAction: (text) => notify(APP_NAME, text),
    onRuleFired: (ruleId, ruleName, message) => {
      send('event:fired', { ruleId, ruleName, message })
      if (repos.settings.getAll().notifyOnFire) notify(APP_NAME, `${ruleName}: ${message}`)
    },
    onRuleFailed: (ruleId, ruleName, message, suggestedFix) => {
      send('event:failure', { ruleId, ruleName, message, suggestedFix })
      if (repos.settings.getAll().notifyOnFailure) notify(`${APP_NAME}: ${ruleName} failed`, suggestedFix ? `${message} — ${suggestedFix}` : message)
    },
    onRulePaused: (ruleId, ruleName, message) => {
      send('event:paused', { ruleId, ruleName, message })
      if (repos.settings.getAll().notifyOnPause) notify(`${APP_NAME}: rule paused`, message || `${ruleName} was paused`)
    },
    onStateChange: (state) => {
      setTrayState(state === 'allPaused')
      send('event:state', { state })
    }
  })

  registerAllIpcHandlers({
    rules: repos.rules,
    owned: repos.owned,
    activity: repos.activity,
    files: repos.files,
    settings: repos.settings,
    engine,
    importer: new ImportExportService(repos.rules, repos.files, path.join(app.getPath('userData'), IMPORTS_DIR)),
    onRuleEnabled: (rule) => void engine?.refreshStartupRecoveryForRule(rule),
    onRuleCreated: (rule) => {
      if (rule.enabled) void engine?.refreshStartupRecoveryForRule(rule)
    }
  })

  await engine.start()

  // Purge expired soft-deleted rules and log entries at startup (spec §8).
  const retention = repos.settings.getAll().logRetentionDays
  repos.rules.purgeExpired(Date.now() - 10 * 1000) // undone deletions only survive 10 s
  repos.activity.purgeExpired(retention)
  setInterval(() => repos.activity.purgeExpired(repos.settings.getAll().logRetentionDays), 24 * 60 * 60 * 1000)

  tray = createTray({
    onOpen: () => showMainWindow(),
    onTogglePause: (paused) => {
      repos.settings.update({ allRulesPaused: paused })
      engine?.setPaused(paused)
    },
    isPaused: () => repos.settings.getAll().allRulesPaused
  })
  void tray

  createWindow()
}

function showMainWindow(): void {
  if (!mainWindow) createWindow()
  else {
    mainWindow.show()
    mainWindow.focus()
  }
}

function applyLoginSetting(launchAtLogin: boolean): void {
  app.setLoginItemSettings({
    openAtLogin: launchAtLogin,
    args: ['--hidden']
  })
}

// Expose to IPC for settings changes.
export function updateLoginSetting(): void {
  applyLoginSetting(getDb().settings.getAll().launchAtLogin)
}

app.on('before-quit', () => {
  // Quit stops the engine and runs no reverse actions; owned-process records remain (spec §11).
  quitRequested = true
  void engine?.stop()
  destroyTray()
})

app.on('will-quit', () => {
  closeDatabase()
})

// Keep running after window close; quit only via tray (spec §11).
app.on('window-all-closed', () => {
  if (quitRequested) app.quit()
})

process.on('uncaughtException', (err) => {
  try {
    getDb().activity.log({ event: 'system', result: 'failed', message: `Unexpected error: ${err.message}` })
  } catch {
    // database unavailable: nothing else to do
  }
})