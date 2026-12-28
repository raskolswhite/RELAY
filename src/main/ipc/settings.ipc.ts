import { ipcMain, dialog, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { IPC } from '../../shared/ipc/contract'
import type { AppSettings } from '../../shared/types/domain'
import type { RuleRepository, SettingsRepository } from '../services/repositories.service'
import { CURRENT_TOUR_VERSION } from '../../shared/onboarding/tour-config'
import { SettingsSchema } from '../../shared/ipc/schemas'
import { validate, ok, fail } from './handlers.util'
import { validateUserVariables } from '../services/variables.service'

const LOGIN_ITEM_ARGS = ['--hidden']

export interface LoginItemSettingsAdapter {
  setLoginItemSettings(settings: { openAtLogin: boolean; args: string[] }): void
  getLoginItemSettings(options: { args: string[] }): { openAtLogin: boolean }
}

/** Keep per-device network opt-ins and bearer credentials out of portable exports. */
export function makePortableSettingsSafe(settings: AppSettings): AppSettings {
  return { ...settings, autoUpdateEnabled: false, apiEnabled: false, apiToken: null, webhookEnabled: false }
}

interface SettingsIpcDeps {
  settings: SettingsRepository
  rules: RuleRepository
  loginItems: LoginItemSettingsAdapter
  onSettingsChanged?: (settings: AppSettings) => void | Promise<void>
  beforeSettingsImport?: () => Promise<unknown>
}

type SettingsStore = Pick<SettingsRepository, 'getAll' | 'update'>

/** Apply a Windows/macOS login-item change and verify Electron reads it back. */
export function applyLoginItemSettings(loginItems: LoginItemSettingsAdapter, openAtLogin: boolean): void {
  loginItems.setLoginItemSettings({ openAtLogin, args: [...LOGIN_ITEM_ARGS] })
  const actual = loginItems.getLoginItemSettings({ args: [...LOGIN_ITEM_ARGS] })
  if (actual.openAtLogin !== openAtLogin) {
    throw new Error(`Windows did not apply the sign-in startup setting (reported ${actual.openAtLogin ? 'enabled' : 'disabled'})`)
  }
}

/** Keep the saved preference unchanged if Windows cannot apply or verify it. */
export function updateSettingsWithLoginItemVerification(
  settings: SettingsStore,
  patch: Partial<AppSettings>,
  loginItems: LoginItemSettingsAdapter
): AppSettings {
  const previousSettings = settings.getAll()
  const changesLoginItem = typeof patch.launchAtLogin === 'boolean'

  if (changesLoginItem) {
    try {
      applyLoginItemSettings(loginItems, patch.launchAtLogin as boolean)
    } catch (error) {
      const rollbackError = tryRestoreLoginItem(loginItems, previousSettings.launchAtLogin)
      const details = error instanceof Error ? error.message : String(error)
      const rollback = rollbackError
        ? ` The previous startup setting could not be restored: ${rollbackError}`
        : ' The previous preference was kept.'
      throw new Error(`Could not update sign-in startup: ${details}.${rollback}`)
    }
  }

  try {
    return settings.update(patch)
  } catch (error) {
    if (!changesLoginItem) throw error

    const rollbackError = tryRestoreLoginItem(loginItems, previousSettings.launchAtLogin)
    const details = error instanceof Error ? error.message : String(error)
    const rollback = rollbackError
      ? ` The previous Windows startup setting could not be restored: ${rollbackError}`
      : ' The previous Windows startup setting was restored.'
    throw new Error(`Could not save settings: ${details}.${rollback}`)
  }
}

function tryRestoreLoginItem(loginItems: LoginItemSettingsAdapter, openAtLogin: boolean): string | null {
  try {
    applyLoginItemSettings(loginItems, openAtLogin)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

export function registerSettingsIpcHandlers(deps: SettingsIpcDeps): void {
  const { settings, rules, loginItems } = deps

  ipcMain.handle(IPC.SETTINGS_GET, () => {
    try {
      return ok(settings.getAll())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.SETTINGS_UPDATE, async (_e, input: unknown) => {
    try {
      const { patch: requestedPatch } = validate<{ patch: unknown }>(IPC.SETTINGS_UPDATE, input)
      const parsed = SettingsSchema.partial().safeParse(requestedPatch)
      if (!parsed.success) throw new Error(`Settings are invalid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
      if (parsed.data.userVariables) {
        const errors = validateUserVariables(parsed.data.userVariables)
        if (errors.length) throw new Error(`User variables are invalid: ${errors.join('; ')}`)
      }
      if (parsed.data.shortcuts) {
        for (const [name, accelerator] of Object.entries(parsed.data.shortcuts)) {
          if (!['commandPalette', 'stopEverything'].includes(name) || !/^((Control|Ctrl|Alt|Shift|Super|CommandOrControl|Command)\+)+(Escape|Space|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|[A-Z0-9]|F([1-9]|1[0-2]))$/i.test(accelerator)) {
            throw new Error(`Shortcut ${name} is invalid. Use a modifier and one key, such as Control+Alt+K.`)
          }
        }
      }
      if (parsed.data.appGroups) {
        const available = new Set(parsed.data.appGroups.map((group) => group.id))
        const missing = new Map<string, string>()
        for (const rule of rules.listAllIncludingDeleted()) {
          const triggers = [rule.trigger, ...(rule.additional_triggers ?? [])]
          for (const trigger of triggers) {
            if ((trigger.type === 'appOpens' || trigger.type === 'appCloses') && trigger.match?.mode === 'group' && !available.has(trigger.match.pattern)) missing.set(trigger.match.pattern, rule.name)
          }
          for (const condition of rule.conditions ?? []) {
            if (condition.type === 'appRunning' && condition.app.mode === 'group' && !available.has(condition.app.pattern)) missing.set(condition.app.pattern, rule.name)
          }
          for (const action of [...rule.actions, ...rule.on_close_actions]) {
            if (action.type === 'closeApp' && action.appGroupId && !available.has(action.appGroupId)) missing.set(action.appGroupId, rule.name)
          }
        }
        if (missing.size) throw new Error(`These app groups are still used by saved rules: ${[...missing.values()].join(', ')}. Update those rules first.`)
      }
      const patch = { ...parsed.data } as Partial<AppSettings>
      if (patch.apiEnabled === true && !settings.getAll().apiToken) patch.apiToken = randomBytes(32).toString('hex')
      const updated = updateSettingsWithLoginItemVerification(settings, patch, loginItems)
      await deps.onSettingsChanged?.(updated)
      return ok(updated)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.SETTINGS_ROTATE_API_TOKEN, async (_e, input: unknown) => {
    try {
      validate(IPC.SETTINGS_ROTATE_API_TOKEN, input)
      const updated = settings.update({ apiToken: randomBytes(32).toString('hex') })
      await deps.onSettingsChanged?.(updated)
      return ok(updated)
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.SETTINGS_EXPORT, async () => {
    try {
      const window = BrowserWindow.getAllWindows()[0]
      const result = window
        ? await dialog.showSaveDialog(window, { title: 'Export Relay settings', defaultPath: 'relay-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
        : await dialog.showSaveDialog({ defaultPath: 'relay-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (result.canceled || !result.filePath) return ok({ savedPath: '' })
      writeFileSync(result.filePath, JSON.stringify({ format: 'relay-settings', version: 1, settings: makePortableSettingsSafe(settings.getAll()) }, null, 2), 'utf8')
      return ok({ savedPath: result.filePath })
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.SETTINGS_IMPORT, async () => {
    try {
      const window = BrowserWindow.getAllWindows()[0]
      const result = window
        ? await dialog.showOpenDialog(window, { title: 'Import Relay settings', properties: ['openFile'], filters: [{ name: 'Relay settings', extensions: ['json'] }] })
        : await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Relay settings', extensions: ['json'] }] })
      if (result.canceled || !result.filePaths[0]) return ok(settings.getAll())
      const value: unknown = JSON.parse(readFileSync(result.filePaths[0], 'utf8'))
      if (!value || typeof value !== 'object' || (value as { format?: unknown }).format !== 'relay-settings' || (value as { version?: unknown }).version !== 1) throw new Error('This is not a supported Relay settings file.')
      const parsed = SettingsSchema.safeParse((value as { settings?: unknown }).settings)
      if (!parsed.success) throw new Error(`Settings file is invalid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
      const previous = settings.getAll()
      if (parsed.data.appGroups) validateImportedAppGroups(rules, parsed.data.appGroups)
      const confirmation = await dialog.showMessageBox({
        type: 'warning',
        title: 'Import Relay settings',
        message: 'Replace this device’s Relay settings?',
        detail: 'Rules will be paused after import. Existing rules are kept. Relay will create a database backup before applying these settings.',
        buttons: ['Import settings and pause rules', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
      })
      if (confirmation.response !== 0) return ok(previous)
      await deps.beforeSettingsImport?.()
      const imported = { ...makePortableSettingsSafe(parsed.data), allRulesPaused: true, globalPauseUntil: null, safeMode: previous.safeMode || parsed.data.safeMode, consecutiveCrashes: previous.consecutiveCrashes, uncleanShutdown: previous.uncleanShutdown }
      const updated = updateSettingsWithLoginItemVerification(settings, imported, loginItems)
      await deps.onSettingsChanged?.(updated)
      return ok(updated)
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.ONBOARDING_DONE, () => {
    try {
      const current = settings.getAll()
      settings.update({
        onboardingDone: true,
        onboarding: {
          ...current.onboarding,
          version: CURRENT_TOUR_VERSION,
          status: 'completed',
          completedAt: current.onboarding.completedAt ?? Date.now()
        }
      })
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })
}

function validateImportedAppGroups(rules: RuleRepository, groups: AppSettings['appGroups']): void {
  const available = new Set(groups.map((group) => group.id))
  const missing = new Set<string>()
  for (const rule of rules.listAllIncludingDeleted()) {
    for (const trigger of [rule.trigger, ...(rule.additional_triggers ?? [])]) {
      if ((trigger.type === 'appOpens' || trigger.type === 'appCloses') && trigger.match?.mode === 'group' && !available.has(trigger.match.pattern)) missing.add(rule.name)
    }
    for (const condition of rule.conditions ?? []) if (condition.type === 'appRunning' && condition.app.mode === 'group' && !available.has(condition.app.pattern)) missing.add(rule.name)
    for (const action of [...rule.actions, ...rule.on_close_actions]) if (action.type === 'closeApp' && action.appGroupId && !available.has(action.appGroupId)) missing.add(rule.name)
  }
  if (missing.size) throw new Error(`Settings would remove app groups used by saved rules: ${[...missing].join(', ')}`)
}
