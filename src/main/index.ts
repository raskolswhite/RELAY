import { app, BrowserWindow, clipboard, dialog, globalShortcut, nativeTheme, Notification, powerMonitor, powerSaveBlocker, screen, shell, type MessageBoxOptions } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { APP_ID, APP_NAME, IMPORTS_DIR } from '../shared/constants/app'
import { IPC } from '../shared/ipc/contract'
import { getDatabase, closeDatabase } from './services/database.service'
import { RuleRepository, OwnedProcessRepository, ActivityRepository, ImportedFileRepository, SettingsRepository, UserTemplateRepository, AskSuppressionRepository, UndoSnapshotRepository, ModeRepository } from './services/repositories.service'
import { Engine } from './services/engine.service'
import { WindowsFileEventSource, WindowsSystemEventSource } from './services/external-triggers.service'
import { windowsWifiProvider } from './services/conditions.service'
import { ImportExportService } from './services/import-export.service'
import { registerAllIpcHandlers } from './ipc'
import { applyLoginItemSettings, type LoginItemSettingsAdapter } from './ipc/settings.ipc'
import { createTray, setTrayState, destroyTray } from './services/tray.service'
import { NotificationService } from './services/notification.service'
import type { NotificationOptions } from '../shared/types/domain'
import { executeElevatedRequest, getElevationHelperPath } from './services/elevation-helper.service'
import { parseExternalRuleRequest, type ExternalRuleRequest } from './utils/external-trigger'
import { ModeHotkeyService, RuleHotkeyService, normalizeAccelerator } from './services/hotkeys.service'
import { createRuleShortcut } from './services/rule-shortcuts.service'
import { WindowsPlatformActions, type PlatformActionHost } from './services/platform-actions.service'
import { windowsBatteryProvider } from './services/battery.service'
import { evaluateTemplateRequirements } from './services/template-requirements.service'
import { BackupService } from './services/backup.service'
import { LocalApiService } from './services/local-api.service'
import { ProcessWatcher, createWindowsProcessEventSource } from './services/watcher.service'
import electronUpdater from 'electron-updater'
import { currentBootId } from './services/recovery.service'
import { evaluateStartupSafety, STARTUP_STABILITY_MS } from './utils/startup-safety'
import { UpdateService, type RelayUpdateClient } from './services/updater.service'
import { updateSettingsWithLoginItemVerification } from './ipc/settings.ipc'
import { PluginService } from './services/plugins.service'
import { warmInstalledAppsCache } from './services/app-discovery.service'

let mainWindow: BrowserWindow | null = null
let engine: Engine | null = null
let pluginService: PluginService | null = null
let tray: ReturnType<typeof createTray> | null = null
let notifications: NotificationService | null = null
let hotkeys: RuleHotkeyService | null = null
let modeHotkeys: ModeHotkeyService | null = null
let quitRequested = false
let panicHotkey = ''
let localApi: LocalApiService | null = null
let autoUpdateService: UpdateService | null = null
let startupStabilityTimer: NodeJS.Timeout | null = null
let startupFaulted = false
const pendingExternalRuleRequests: ExternalRuleRequest[] = []

// Test isolation hook: e2e runs point userData at a throwaway directory.
// On Windows the userData path comes from the Known Folder API, so overriding
// the APPDATA env var alone does NOT isolate the app from the real profile.
const testUserData = process.env['RELAY_TEST_USER_DATA']
if (testUserData) app.setPath('userData', testUserData)
const uninstallRestoreMode = process.argv.includes('--relay-uninstall-restore')

// App identity: setAppUserModelId so toasts display correctly (spec §11).
app.setAppUserModelId(APP_ID)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  console.error('Another Relay instance is already running; activate or close it before starting a new instance.')
  if (uninstallRestoreMode) process.exitCode = 1
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const request = parseExternalRuleRequest(argv)
    if (request) {
      dispatchExternalRule(request)
      return
    }
    showMainWindow()
  })

  app.on('open-url', (event, url) => {
    event.preventDefault()
    const request = parseExternalRuleRequest([url])
    if (request) dispatchExternalRule(request)
  })

  void app.whenReady().then(async () => {
    if (uninstallRestoreMode && !app.isPackaged) {
      process.exitCode = 2
      app.quit()
      return
    }
    await bootstrap(uninstallRestoreMode)
    if (uninstallRestoreMode) return
    const initialRequest = parseExternalRuleRequest(process.argv)
    if (initialRequest) dispatchExternalRule(initialRequest)
  }).catch((error: unknown) => {
    console.error('Relay failed to start:', error)
    if (uninstallRestoreMode) {
      process.exitCode = 1
      closeDatabase()
      app.exit(1)
    }
  })
}

function createWindow(show = !app.isPackaged || !startMinimizedToTray()): BrowserWindow {
  const shouldShow = show
  const win = new BrowserWindow({
    title: APP_NAME,
    width: 1100,
    height: 720,
    minWidth: 320,
    minHeight: 400,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: false,
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'RELAY.ico')
      : path.join(app.getAppPath(), 'src/renderer/assets/RELAY.ico'),
    transparent: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#122C4F' : '#FBF9E4',
    // Frameless: the renderer draws its own title bar (window-titlebar.tsx).
    frame: false,
    // Wait for the renderer to paint before showing to avoid a white flash.
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      // electron-vite emits the main bundle to out/main/ and the preload to out/preload/.
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win
  win.once('ready-to-show', () => {
    // Preserve the existing start-minimized-to-tray preference on cold starts.
    if (shouldShow) win.show()
  })
  // No application menu (spec §10.5).
  win.setMenu(null)
  // Deny navigation and window.open (spec §12).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'] ?? process.env['VITE_DEV_SERVER_URL']
  if (devServerUrl) {
    void win.loadURL(devServerUrl).catch((error: unknown) => {
      console.error(`Failed to load the renderer from ${devServerUrl}:`, error)
    })
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html')).catch((error: unknown) => {
      console.error('Failed to load the packaged renderer:', error)
    })
  }

  // Keep the custom title bar's window state in sync with native window changes.
  const emitWindowState = (): void => {
    const win = mainWindow
    if (!win) return
    const state = { maximized: win.isMaximized() }
    win.webContents.send(IPC.EVENT_WINDOW_STATE, state)
    send(IPC.EVENT_WINDOW_MAXIMIZED, state.maximized)
  }
  win.on('maximize', emitWindowState)
  win.on('unmaximize', emitWindowState)

  // Closing the window destroys it; the engine keeps running (spec §11).
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  return win
}

function startMinimizedToTray(): boolean {
  const settings = getDb().settings.getAll()
  // Always show the first-run window so users can complete onboarding and
  // discover the tray controls before minimized startup takes effect.
  if (!settings.onboardingDone) return false
  if (process.argv.includes('--hidden')) return true
  return settings.startMinimized
}

interface RepoBundle {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  files: ImportedFileRepository
  settings: SettingsRepository
  templates: UserTemplateRepository
  modes: ModeRepository
  askSuppressions: AskSuppressionRepository
  undoSnapshots: UndoSnapshotRepository
}

let db: RepoBundle | null = null
let loginItemAdapter: LoginItemSettingsAdapter | null = null
function getDb(): RepoBundle {
  if (!db) {
    const database = getDatabase()
    db = {
      rules: new RuleRepository(database),
      owned: new OwnedProcessRepository(database),
      activity: new ActivityRepository(database),
      files: new ImportedFileRepository(database),
      settings: new SettingsRepository(database),
      templates: new UserTemplateRepository(database),
      modes: new ModeRepository(database),
      askSuppressions: new AskSuppressionRepository(database),
      undoSnapshots: new UndoSnapshotRepository(database)
    }
  }
  return db
}

function showNativeNotification(payload: { title: string; message: string; urgency: 'normal' | 'persistent' }, options: NotificationOptions): Promise<boolean> {
  if (!Notification.isSupported()) return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const finish = (shown: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(shown)
    }
    const native = new Notification({
      title: payload.title,
      body: payload.message,
      icon: app.isPackaged
        ? path.join(process.resourcesPath, 'RELAY.ico')
        : path.join(app.getAppPath(), 'resources/app.ico'),
      silent: options.sound === 'none' || typeof options.sound === 'object',
      timeoutType: payload.urgency === 'persistent' ? 'never' : 'default'
    })
    const timer = setTimeout(() => finish(false), 1500)
    native.once('show', () => finish(true))
    native.once('failed', () => finish(false))
    try {
      native.show()
    } catch {
      finish(false)
    }
  })
}

function playCustomNotificationSound(soundPath: string): void {
  if (process.platform !== 'win32' || path.extname(soundPath).toLowerCase() !== '.wav' || !existsSync(soundPath)) return
  const script = `$player = New-Object System.Media.SoundPlayer('${soundPath.replace(/'/g, "''")}'); $player.Load(); $player.Play()`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: 'ignore'
  })
  child.unref()
}

/** Push an event to the renderer window if it exists (spec §8 streaming events). */
function send(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload)
}

async function bootstrap(uninstalling = false): Promise<void> {
  if (!testUserData && !uninstalling) app.setAsDefaultProtocolClient('relay')
  const repos = getDb()
  const backups = new BackupService(getDatabase(), path.join(app.getPath('userData'), 'backups'))
  let settings = repos.settings.getAll()
  if (!uninstalling) {
    const decision = evaluateStartupSafety(settings)
    if (decision.enteringSafeMode) {
      for (const rule of repos.rules.list().filter((item) => item.enabled)) {
        repos.rules.update(rule.id, { enabled: false, status: 'paused', activeSince: null })
      }
      settings = repos.settings.update(decision.patch)
      repos.activity.log({
        event: 'system',
        result: 'failed',
        message: 'Relay entered safe mode after three unclean starts. All rules were disabled; review Activity before re-enabling them.',
        suggested_fix: 'Open the Rules page and check each rule for misconfigured triggers or actions (e.g. apps that no longer exist). Re-enable rules one at a time, restarting Relay between each, to isolate the problem rule. Once stable, turn safe mode off in Settings.'
      })
    } else {
      settings = repos.settings.update(decision.patch)
    }
  }

  const notificationService = new NotificationService({
    showNative: showNativeNotification,
    playCustomSound: playCustomNotificationSound,
    showInApp: (payload) => {
      if (!mainWindow) createWindow(true)
      if ((payload.requiresResponse || payload.buttons.length) && mainWindow) {
        mainWindow.show()
        mainWindow.focus()
      }
      if (mainWindow?.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', () => send(IPC.EVENT_NOTIFICATION, payload))
      else send(IPC.EVENT_NOTIFICATION, payload)
    },
    log: (entry) => repos.activity.log({
      event: 'system',
      result: entry.result,
      message: entry.message,
      rule_id: entry.ruleId ?? null,
      rule_name: entry.ruleId ? repos.rules.get(entry.ruleId)?.name ?? null : null
    })
  })
  notifications = notificationService

  const handleNotificationAction = (ruleId: string | undefined, action: import('../shared/types/domain').NotificationButton): void => {
    if (action === 'stop') {
      engine?.setPaused(true)
      repos.activity.log({ event: 'system', result: 'info', message: 'All rules paused from a notification action' })
      return
    }
    if (!ruleId) return
    const rule = repos.rules.get(ruleId)
    if (!rule) return
    if (action === 'run') {
      void engine?.getRunner().run(rule, 'Started from a notification action', false, {}, true)
    } else if (action === 'snooze') {
      engine?.getRunner().snoozeRule(rule.id)
    } else if (action === 'undo') {
      void engine?.getRunner().reverseForRule(rule)
    } else {
      repos.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'skipped', message: `Skipped ${rule.name} from a notification` })
    }
  }

  nativeTheme.themeSource = settings.theme

  // Apply the saved preference and check Electron's read-back before exposing it to Settings.
  const loginItems = getLoginItemAdapter(repos.settings)
  if (!uninstalling) {
    try {
      applyLoginSetting(settings.launchAtLogin, loginItems)
    } catch (error) {
      const message = `Could not apply sign-in startup: ${error instanceof Error ? error.message : String(error)}`
      console.error(message)
      repos.activity.log({ event: 'system', result: 'failed', message })
    }
  }

  if (!uninstalling) {
    const updateConfigPath = app.isPackaged ? path.join(process.resourcesPath, 'app-update.yml') : ''
    const feedConfigured = !!updateConfigPath && existsSync(updateConfigPath)
    const client = feedConfigured
      ? electronUpdater.autoUpdater as unknown as RelayUpdateClient
      : null
    autoUpdateService = new UpdateService({
      client,
      feedConfigured,
      log: (entry) => repos.activity.log({ event: 'system', result: entry.result, message: entry.message }),
      notify: (notice) => {
        void notifications?.notify({ title: notice.title, message: notice.message, options: repos.settings.getAll().notifications })
      }
    })
    autoUpdateService.setEnabled(settings.autoUpdateEnabled)
  }

  const systemEventSource = new WindowsSystemEventSource(windowsWifiProvider, () => powerMonitor.getSystemIdleTime())
  const fileEventSource = new WindowsFileEventSource()
  const keepAwakeTimers = new Map<string, NodeJS.Timeout>()
  const keepAwakeBlockers = new Map<string, number>()
  const platformActionHost: PlatformActionHost = {
    platform: process.platform,
    confirmFilePreview: async (operation, paths) => {
      const detail = paths.map((target) => `• ${target}`).join('\n')
      const options: MessageBoxOptions = {
        type: 'warning',
        title: `Review ${operation} files`,
        message: `${operation} will affect ${paths.length} item(s). Review the matched paths before continuing.`,
        detail,
        buttons: ['Continue', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      }
      const result = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      return result.response === 0
    },
    confirmKeyboardInput: async () => {
      const options: MessageBoxOptions = {
        type: 'warning',
        title: 'Send keyboard input?',
        message: 'Relay will send keyboard input to whichever window is focused.',
        detail: 'Only continue if the intended application is focused. The action has keyboard input explicitly enabled.',
        buttons: ['Send input', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      }
      const result = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      return result.response === 0
    },
    prompt: async (action) => {
      const buttons = action.operation === 'choice' ? [...(action.choices ?? []), 'Cancel'] : ['OK']
      const options: MessageBoxOptions = {
        type: action.operation === 'choice' ? 'question' : 'info',
        title: action.title || APP_NAME,
        message: action.text,
        buttons: buttons.length ? buttons : ['OK'],
        defaultId: 0,
        cancelId: action.operation === 'choice' ? buttons.length - 1 : 0,
        noLink: true
      }
      const result = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      const accepted = action.operation !== 'choice' || result.response < (action.choices?.length ?? 0)
      return { accepted, value: accepted && action.operation === 'choice' ? action.choices?.[result.response] : undefined }
    },
    openExternal: (url) => shell.openExternal(url),
    openPath: (target) => shell.openPath(target),
    trashItem: (target) => shell.trashItem(target),
    readClipboard: () => clipboard.readText(),
    writeClipboard: (value) => clipboard.writeText(value),
    startKeepAwake: (durationSeconds, onExpired) => {
      const token = randomUUID()
      const blockerId = powerSaveBlocker.start('prevent-app-suspension')
      keepAwakeBlockers.set(token, blockerId)
      const timer = setTimeout(() => {
        keepAwakeTimers.delete(token)
        if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
        keepAwakeBlockers.delete(token)
        onExpired?.()
      }, durationSeconds * 1000)
      keepAwakeTimers.set(token, timer)
      return token
    },
    releaseKeepAwake: (token) => {
      const timer = keepAwakeTimers.get(token)
      if (timer) clearTimeout(timer)
      keepAwakeTimers.delete(token)
      const blockerId = keepAwakeBlockers.get(token)
      if (blockerId !== undefined && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId)
      keepAwakeBlockers.delete(token)
    },
    getMainWindow: () => mainWindow,
    getDisplays: () => screen.getAllDisplays().map((display, index) => ({ index, label: display.label || `Display ${index + 1}` })),
    getDisplayBounds: (index) => {
      const display = screen.getAllDisplays()[index]
      return display ? display.workArea : null
    }
  }
  const platformActions = new WindowsPlatformActions(platformActionHost)
  engine = new Engine({
    rules: repos.rules,
    owned: repos.owned,
    activity: repos.activity,
    settings: repos.settings,
    modes: repos.modes,
    askSuppressions: repos.askSuppressions,
    undoSnapshots: repos.undoSnapshots,
    wifiProvider: windowsWifiProvider,
    platformActions,
    watcher: new ProcessWatcher({ checkInterval: 1000, closeDelaySeconds: 3, eventSource: createWindowsProcessEventSource() }),
    systemEventSource,
    fileEventSource,
    confirmRule: (rule, appKey) => notifications!.ask({
      title: `Run ${rule.name}?`,
      message: `This rule was triggered. Choose Run, Skip, or Snooze. No response within 60 seconds skips it.`,
      options: rule.notification_override ?? repos.settings.getAll().notifications,
      ruleId: rule.id,
      appKey,
      timeoutMs: 60 * 1000
    }),
    confirmRecovery: async (record) => {
      const rule = repos.rules.get(record.rule_id)
      const choice = await notifications!.ask({
        title: `Check ${record.exe_name} tracking`,
        message: `A process with this name is running from a different path than the one Relay saved. Resume tracking the saved path?`,
        options: rule?.notification_override ?? repos.settings.getAll().notifications,
        ruleId: record.rule_id,
        appKey: `recovery:${record.exe_path.toLowerCase()}`,
        timeoutMs: 60 * 1000
      })
      return choice.choice === 'run'
    },
    confirmForceClose: async (exeName) => {
      const options: MessageBoxOptions = {
        type: 'warning',
        title: 'Force close application?',
        message: `Force close ${exeName}?`,
        detail: 'The app did not close normally. Force closing can discard unsaved work.',
        buttons: ['Force close', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      }
      const result = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      return result.response === 0
    },
    elevatedOperation: (request, signal) => executeElevatedRequest(request, getElevationHelperPath(app.isPackaged, process.resourcesPath), signal),
    networkActionsEnabled: () => repos.settings.getAll().webhookEnabled,
    executePluginAction: (action, context) => pluginService
      ? pluginService.executeAction(
        action.pluginId,
        action.actionId,
        action.params ?? {},
        { ruleId: context.ruleId, ruleName: context.ruleName, triggerApp: context.triggerApp },
        action.execution?.timeoutMs ?? undefined
      )
      : Promise.resolve({ ok: false, message: 'Plug-in service is not ready.' }),
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    notifyAction: (text, request) => {
      const rule = request?.ruleId ? repos.rules.get(request.ruleId) : null
      void notifications?.notify({
        title: request?.title ?? APP_NAME,
        message: text,
        buttons: request?.buttons,
        ruleId: request?.ruleId,
        options: request?.notificationOptions ?? rule?.notification_override ?? repos.settings.getAll().notifications,
        onAction: (choice) => handleNotificationAction(request?.ruleId, choice.choice)
      })
    },
    onRuleFired: (ruleId, ruleName, message) => {
      send('event:fired', { ruleId, ruleName, message })
      if (repos.settings.getAll().notifyOnFire) {
        void notifications?.notify({ title: `${APP_NAME}: ${ruleName}`, message, ruleId, options: repos.rules.get(ruleId)?.notification_override ?? repos.settings.getAll().notifications, onAction: (choice) => handleNotificationAction(ruleId, choice.choice) })
      }
    },
    onRuleFailed: (ruleId, ruleName, message, suggestedFix) => {
      send('event:failure', { ruleId, ruleName, message, suggestedFix })
      if (repos.settings.getAll().notifyOnFailure) {
        void notifications?.notify({ title: `${APP_NAME}: ${ruleName} failed`, message: suggestedFix ? `${message} — ${suggestedFix}` : message, ruleId, options: repos.rules.get(ruleId)?.notification_override ?? repos.settings.getAll().notifications, onAction: (choice) => handleNotificationAction(ruleId, choice.choice) })
      }
    },
    onRulePaused: (ruleId, ruleName, message) => {
      send('event:paused', { ruleId, ruleName, message })
      if (repos.settings.getAll().notifyOnPause) {
        void notifications?.notify({ title: `${APP_NAME}: rule paused`, message: message || `${ruleName} was paused`, ruleId, options: repos.rules.get(ruleId)?.notification_override ?? repos.settings.getAll().notifications, onAction: (choice) => handleNotificationAction(ruleId, choice.choice) })
      }
    },
    onStateChange: (state) => {
      setTrayState(state === 'allPaused')
      send('event:state', { state })
    }
  })

  if (uninstalling) {
    await runUninstallRestore(repos, engine, loginItems)
    return
  }

  localApi = new LocalApiService(repos.rules, repos.settings, engine, repos.activity)
  pluginService = new PluginService(path.join(app.getPath('userData'), 'plugins'), {
    log: ({ pluginId, level, message }) => repos.activity.log({
      event: 'system',
      result: level === 'error' ? 'failed' : 'info',
      message: `[Plug-in: ${pluginId}] ${message}`
    }),
    notify: (plugin, title, message) => {
      void notifications?.notify({
        title: title || plugin.manifest.name,
        message,
        options: repos.settings.getAll().notifications
      })
    },
    emitTrigger: (pluginId, triggerId, payload) => engine?.handlePluginTrigger(pluginId, triggerId, payload),
    runRule: async (pluginId, ruleIdOrName) => {
      const target = repos.rules.list().find((rule) =>
        rule.id === ruleIdOrName || rule.name.toLocaleLowerCase() === ruleIdOrName.toLocaleLowerCase()
      )
      if (!target || !target.enabled || !engine) return false
      return engine.getRunner().run(target, `Triggered by plug-in ${pluginId}`)
    },
    onPluginsChanged: (plugins) => send(IPC.EVENT_PLUGINS_CHANGED, plugins)
  })

  hotkeys = new RuleHotkeyService(globalShortcut, repos.activity, (rule, accelerator) => {
    const current = repos.rules.get(rule.id)
    if (current?.enabled) void engine?.getRunner().run(current, `Manual run from global hotkey ${accelerator}`)
  })
  hotkeys.sync(repos.rules.list())
  modeHotkeys = new ModeHotkeyService(globalShortcut, repos.activity, (modeId) => {
    const mode = engine?.getModesService()?.get(modeId)
    if (mode) void engine?.setModeActive(modeId, mode.active_order === null)
  })
  modeHotkeys.sync(repos.modes.list())

  powerMonitor.on('resume', () => {
    void engine?.handleSystemEvent({ event: 'resume' })
    void engine?.recheckBattery()
    void engine?.recheckSchedules()
  })
  powerMonitor.on('suspend', () => void engine?.handleSystemEvent({ event: 'sleep' }))
  powerMonitor.on('lock-screen', () => void engine?.handleSystemEvent({ event: 'locked' }))
  powerMonitor.on('unlock-screen', () => void engine?.handleSystemEvent({ event: 'unlocked' }))

  registerAllIpcHandlers({
    rules: repos.rules,
    owned: repos.owned,
    activity: repos.activity,
    files: repos.files,
    settings: repos.settings,
    loginItems,
    templates: repos.templates,
    modes: engine.getModesService()!,
    engine,
    importer: new ImportExportService(repos.rules, repos.files, path.join(app.getPath('userData'), IMPORTS_DIR), repos.settings, () => backups.create('import'), { templates: repos.templates, modes: engine.getModesService()! }, getDatabase()),
    notifications: notificationService,
    onRuleEnabled: (rule) => engine?.refreshStartupRecoveryForRule(rule),
    onRuleCreated: async (rule) => {
      if (rule.enabled) await engine?.refreshStartupRecoveryForRule(rule)
    },
    refreshHotkeys: () => hotkeys?.sync(repos.rules.list()),
    createShortcut: async (rule, target) => {
      try {
        const shortcutPath = createRuleShortcut({
          rule,
          target,
          executablePath: process.execPath,
          desktopPath: app.getPath('desktop'),
          startMenuPath: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Relay'),
          writeShortcut: (shortcutPath, operation, details) => shell.writeShortcutLink(shortcutPath, operation, details)
        })
        repos.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'system', result: 'success', message: `Created ${target === 'desktop' ? 'desktop' : 'Start menu'} shortcut: ${shortcutPath}` })
        return shortcutPath
      } catch (error) {
        repos.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'system', result: 'failed', message: `Could not create a ${target === 'desktop' ? 'desktop' : 'Start menu'} shortcut: ${error instanceof Error ? error.message : String(error)}` })
        throw error
      }
    },
    getWindow: () => mainWindow,
    getActionCapabilities: () => platformActions.capabilities(),
    refreshModeHotkeys: () => modeHotkeys?.sync(repos.modes.list()),
    backups,
    plugins: pluginService,
    enableImportedRule: async (id) => {
      const rule = repos.rules.get(id)
      if (!rule) throw new Error('Rule not found')
      const cycle = engine?.checkLoopOnSave({ ...rule, enabled: true }, repos.rules.list())
      if (cycle) throw new Error(`This rule cannot be enabled because it would create a loop: ${cycle}`)
      repos.rules.update(id, { enabled: true, status: 'ok', enabledAt: Date.now(), activeSince: null })
      const enabled = repos.rules.get(id)!
      await engine?.refreshRuleSubscriptions()
      await engine?.refreshStartupRecoveryForRule(enabled)
      hotkeys?.sync(repos.rules.list())
    },
    onSettingsChanged: async (updated) => {
      setTrayState(updated.allRulesPaused)
      syncPanicHotkey(updated.shortcuts.stopEverything || 'Control+Alt+Escape')
      try {
        await localApi?.sync(updated.apiEnabled)
      } catch (error) {
        repos.settings.update({ apiEnabled: false })
        repos.activity.log({ event: 'system', result: 'failed', message: `Could not start the loopback API: ${error instanceof Error ? error.message : String(error)}` })
        throw error
      }
      autoUpdateService?.setEnabled(updated.autoUpdateEnabled)
    },
    getTemplateRequirements: async (requirements) => {
      const [battery, wifi] = await Promise.all([
        requirements.includes('battery') ? windowsBatteryProvider.read() : null,
        requirements.includes('wifi') ? windowsWifiProvider.read() : null
      ])
      return evaluateTemplateRequirements(requirements, {
        battery: battery !== null,
        wifi: wifi?.available === true,
        administrator: existsSync(getElevationHelperPath(app.isPackaged, process.resourcesPath))
      })
    }
  })

  // Show the UI before the initial process scan, which can take several
  // seconds on Windows. The scan and recovery can continue while it loads.
  createWindow()

  await engine.start()
  void pluginService.start()
  if (!testUserData && !uninstalling) {
    const warmTimer = setTimeout(() => warmInstalledAppsCache(), 3000)
    warmTimer.unref()
  }
  // Once startup finishes and Relay runs stably past the startup window, clear
  // uncleanShutdown so normal later exits (dev stops, OS reboots) never count as startup crashes.
  if (!uninstalling && !startupFaulted) {
    if (startupStabilityTimer) clearTimeout(startupStabilityTimer)
    startupStabilityTimer = setTimeout(() => {
      startupStabilityTimer = null
      if (startupFaulted) return
      try {
        getDb().settings.update({ uncleanShutdown: false, consecutiveCrashes: 0 })
      } catch {
        // database may already be closed
      }
    }, STARTUP_STABILITY_MS)
    startupStabilityTimer.unref()
  }
  try { await localApi.sync(repos.settings.getAll().apiEnabled) }
  catch (error) { repos.settings.update({ apiEnabled: false }); repos.activity.log({ event: 'system', result: 'failed', message: `Could not start the loopback API: ${error instanceof Error ? error.message : String(error)}` }) }

  // Purge expired soft-deleted rules and log entries at startup (spec §8).
  const retention = repos.settings.getAll().logRetentionDays
  repos.rules.purgeExpired(Date.now() - 10 * 1000) // undone deletions only survive 10 s
  repos.activity.purgeExpired(retention)
  setInterval(() => repos.activity.purgeExpired(repos.settings.getAll().logRetentionDays), 24 * 60 * 60 * 1000)

  tray = createTray({
    onOpen: () => showMainWindow(),
    getRules: () => repos.rules.list().map(({ id, name }) => ({ id, name })),
    getModes: () => (engine?.getModesService()?.list() ?? []).map((mode) => ({ id: mode.id, name: mode.name, active: mode.active_order !== null })),
    onToggleMode: async (modeId, active) => {
      const changed = await engine?.setModeActive(modeId, active)
      if (!changed) repos.activity.log({ event: 'system', result: 'failed', message: `Could not ${active ? 'activate' : 'deactivate'} mode ${modeId} from the tray.` })
    },
    onRunRule: (ruleId) => {
      const rule = repos.rules.get(ruleId)
      if (rule) void engine?.getRunner().run(rule, `Manual run from the system tray`).catch((error: unknown) => {
        console.error(`Could not run rule ${rule.name} from the tray:`, error)
      })
    },
    onTogglePause: (paused) => {
      engine?.setPaused(paused)
    },
    onPanic: () => { void engine?.panic() },
    isPaused: () => repos.settings.getAll().allRulesPaused
  })
  syncPanicHotkey(repos.settings.getAll().shortcuts.stopEverything || 'Control+Alt+Escape')
  void tray
  while (pendingExternalRuleRequests.length) dispatchExternalRule(pendingExternalRuleRequests.shift()!)
}

async function runUninstallRestore(repos: RepoBundle, uninstallEngine: Engine, loginItems: LoginItemSettingsAdapter): Promise<void> {
  try {
    const settings = repos.settings.getAll()
    const bootId = currentBootId()
    const maxAgeMs = Math.max(1, settings.undoRecordMaxAgeHours) * 60 * 60 * 1000
    const hasRestorableSnapshots = repos.undoSnapshots.listAll().some((snapshot) =>
      snapshot.boot_id === bootId && Date.now() - snapshot.captured_at <= maxAgeMs
    )
    const hasRestorableModes = repos.modes.listActive().some((mode) => mode.active_boot_id === bootId)

    if (hasRestorableSnapshots || hasRestorableModes) {
      const choice = await dialog.showMessageBox({
        type: 'warning',
        title: 'Uninstall Relay',
        message: 'Relay has pending changes that it can restore.',
        detail: 'Restore them before uninstalling, keep the current system state, or cancel uninstall? Keeping the current state leaves these changes in place.',
        buttons: ['Restore and uninstall', 'Keep current state', 'Cancel uninstall'],
        defaultId: 2,
        cancelId: 2,
        noLink: true
      })

      if (choice.response === 2) {
        process.exitCode = 1
        app.quit()
        return
      }

      if (choice.response === 0) {
        const result = await uninstallEngine.prepareUninstallRestore()
        if (result.remaining > 0) {
          await dialog.showMessageBox({
            type: 'error',
            title: 'Could not restore every pending change',
            message: 'Relay left the uninstaller open because some changes could not be restored.',
            detail: `${result.restored} restore operation(s) completed; ${result.remaining} remain pending. Review Activity in Relay and try again.`,
            buttons: ['OK'],
            defaultId: 0,
            noLink: true
          })
          process.exitCode = 1
          app.quit()
          return
        }
      } else {
        repos.settings.update({ allRulesPaused: true, globalPauseUntil: null })
        repos.activity.log({ event: 'system', result: 'info', message: 'Uninstall continued with pending undo state left in place; rules were paused.' })
      }
    }

    updateSettingsWithLoginItemVerification(repos.settings, { launchAtLogin: false }, loginItems)
    app.quit()
  } catch (error) {
    console.error('Relay could not prepare for uninstall:', error)
    try {
      await dialog.showMessageBox({
        type: 'error',
        title: 'Could not prepare Relay for uninstall',
        message: 'Relay could not safely finish uninstall preparation.',
        detail: error instanceof Error ? error.message : String(error),
        buttons: ['OK'],
        defaultId: 0,
        noLink: true
      })
    } catch { /* the NSIS exit code still aborts uninstall if a native dialog is unavailable */ }
    process.exitCode = 1
    app.quit()
  }
}

function syncPanicHotkey(accelerator: string): void {
  const next = normalizeAccelerator(accelerator)
  if (next === panicHotkey) return
  if (panicHotkey) {
    try {
      globalShortcut.unregister(panicHotkey)
    } catch {
      // Ignore unregister errors for previously invalid accelerators.
    }
  }
  panicHotkey = ''
  if (!next) return
  try {
    if (!globalShortcut.register(next, () => { void engine?.panic() })) {
      getDb().activity.log({ event: 'system', result: 'failed', message: `Could not register Stop Everything hotkey ${next}; another application may already use it.` })
      return
    }
    panicHotkey = next
  } catch (error) {
    getDb().activity.log({
      event: 'system',
      result: 'failed',
      message: `Could not register Stop Everything hotkey "${next}": ${error instanceof Error ? error.message : String(error)}`
    })
  }
}

function dispatchExternalRule(request: ExternalRuleRequest): void {
  if (!engine) {
    pendingExternalRuleRequests.push(request)
    return
  }
  void runExternalRule(request)
}

async function runExternalRule(request: ExternalRuleRequest): Promise<void> {
  const matches = getDb().rules.list().filter((rule) => request.kind === 'id'
    ? rule.id === request.value
    : rule.name.toLocaleLowerCase() === request.value.toLocaleLowerCase())
  if (matches.length !== 1) {
    getDb().activity.log({
      event: 'system', result: 'failed',
      message: matches.length === 0
        ? `External run request could not find a rule ${request.kind === 'id' ? 'with ID' : 'named'} "${request.value}"`
        : `External run request is ambiguous because ${matches.length} rules are named "${request.value}"`
    })
    return
  }
  try {
    await engine?.getRunner().run(matches[0], 'Manual run from an external Relay trigger')
  } catch (error) {
    getDb().activity.log({
      rule_id: matches[0].id, rule_name: matches[0].name, event: 'system', result: 'failed',
      message: `External run request failed: ${error instanceof Error ? error.message : String(error)}`
    })
  }
}

function showMainWindow(): void {
  if (!mainWindow) createWindow(true)
  else {
    mainWindow.show()
    mainWindow.focus()
  }
}

function getLoginItemAdapter(settings: SettingsRepository): LoginItemSettingsAdapter {
  if (loginItemAdapter) return loginItemAdapter

  // Test runs use an in-memory adapter so they cannot alter the real OS login items.
  let simulatedOpenAtLogin: boolean | null = null
  loginItemAdapter = {
    setLoginItemSettings: (options) => {
      if (testUserData) {
        simulatedOpenAtLogin = options.openAtLogin
        return
      }
      app.setLoginItemSettings(options)
    },
    getLoginItemSettings: (options) => {
      if (testUserData) {
        return { openAtLogin: simulatedOpenAtLogin ?? settings.getAll().launchAtLogin }
      }
      return app.getLoginItemSettings(options)
    }
  }
  return loginItemAdapter
}

function applyLoginSetting(launchAtLogin: boolean, loginItems: LoginItemSettingsAdapter): void {
  applyLoginItemSettings(loginItems, launchAtLogin)
}

// Expose to IPC for settings changes.
export function updateLoginSetting(): void {
  const settings = getDb().settings
  applyLoginSetting(settings.getAll().launchAtLogin, getLoginItemAdapter(settings))
}

function markCleanShutdown(): void {
  if (startupStabilityTimer) {
    clearTimeout(startupStabilityTimer)
    startupStabilityTimer = null
  }
  if (startupFaulted) return
  try {
    getDb().settings.update({ uncleanShutdown: false, consecutiveCrashes: 0 })
  } catch {
    /* database may already be unavailable */
  }
}

function markStartupFault(): void {
  startupFaulted = true
  if (startupStabilityTimer) {
    clearTimeout(startupStabilityTimer)
    startupStabilityTimer = null
  }
  try {
    getDb().settings.update({ uncleanShutdown: true })
  } catch {
    /* database may already be unavailable */
  }
}

app.on('before-quit', () => {
  // Quit stops the engine and runs no reverse actions; owned-process records remain (spec §11).
  quitRequested = true
  markCleanShutdown()
  void engine?.stop()
  void pluginService?.stop()
  void localApi?.stop()
  destroyTray()
  hotkeys?.dispose()
  hotkeys = null
  modeHotkeys?.dispose()
  modeHotkeys = null
  if (panicHotkey) {
    try {
      globalShortcut.unregister(panicHotkey)
    } catch {
      // Ignore invalid or already-unregistered panic hotkey during shutdown.
    }
    panicHotkey = ''
  }
  notifications?.dispose()
  autoUpdateService?.dispose()
  autoUpdateService = null
})

powerMonitor.on('shutdown', () => {
  quitRequested = true
  markCleanShutdown()
  app.quit()
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    quitRequested = true
    markCleanShutdown()
    app.quit()
  })
}

app.on('will-quit', () => {
  closeDatabase()
})

// Keep running after window close; quit only via tray (spec §11).
app.on('window-all-closed', () => {
  if (quitRequested) app.quit()
})

process.on('uncaughtException', (err) => {
  markStartupFault()
  try {
    getDb().activity.log({ event: 'system', result: 'failed', message: `Unexpected error: ${err.message}` })
  } catch {
    // database unavailable: nothing else to do
  }
})

process.on('unhandledRejection', (reason) => {
  markStartupFault()
  try {
    const message = reason instanceof Error ? reason.message : String(reason)
    getDb().activity.log({ event: 'system', result: 'failed', message: `Unexpected error: ${message}` })
  } catch {
    // database unavailable: nothing else to do
  }
})
