import { registerRulesIpcHandlers } from './rules.ipc'
import { dialog } from 'electron'
import { registerWindowIpcHandlers } from './window.ipc'
import { registerActivityIpcHandlers } from './activity.ipc'
import { registerFilesIpcHandlers } from './files.ipc'
import { registerSettingsIpcHandlers } from './settings.ipc'
import { registerEngineIpcHandlers } from './engine.ipc'
import { registerAppsIpcHandlers } from './apps.ipc'
import { registerTemplatesIpcHandlers } from './templates.ipc'
import { registerNotificationIpcHandlers } from './notifications.ipc'
import { registerProgramIpcHandlers } from './programs.ipc'
import { registerActionIpcHandlers } from './actions.ipc'
import { registerModesIpcHandlers } from './modes.ipc'
import { registerPluginsIpcHandlers } from './plugins.ipc'
import type { LoginItemSettingsAdapter } from './settings.ipc'
import type { RuleRepository, ActivityRepository, ImportedFileRepository, SettingsRepository, OwnedProcessRepository, UserTemplateRepository } from '../services/repositories.service'
import type { Engine } from '../services/engine.service'
import type { ImportExportService } from '../services/import-export.service'
import type { NotificationService } from '../services/notification.service'
import type { RuleRow, TemplateRequirement, TemplateRequirementStatus } from '../../shared/types/domain'
import type { PlatformActionCapabilities } from '../../shared/types/domain'
import type { RuleShortcutTarget } from '../services/rule-shortcuts.service'
import type { ModesService } from '../services/modes.service'
import type { BackupService } from '../services/backup.service'
import type { PluginService } from '../services/plugins.service'

export interface IpcDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  files: ImportedFileRepository
  settings: SettingsRepository
  loginItems: LoginItemSettingsAdapter
  templates: UserTemplateRepository
  modes: ModesService
  engine: Engine
  importer: ImportExportService
  notifications: NotificationService
  onRuleEnabled: (rule: RuleRow) => void | Promise<void>
  onRuleCreated: (rule: RuleRow) => void | Promise<void>
  refreshHotkeys: () => void
  createShortcut: (rule: RuleRow, target: RuleShortcutTarget) => Promise<string>
  getWindow: () => Electron.BrowserWindow | null
  getActionCapabilities: () => Promise<PlatformActionCapabilities>
  getTemplateRequirements: (requirements: TemplateRequirement[]) => Promise<TemplateRequirementStatus>
  refreshModeHotkeys: () => void
  onSettingsChanged?: (settings: import('../../shared/types/domain').AppSettings) => void | Promise<void>
  backups: BackupService
  enableImportedRule: (id: string) => Promise<void>
  plugins?: PluginService
}

export function registerAllIpcHandlers(deps: IpcDeps): void {
  registerNotificationIpcHandlers(deps.notifications)
  registerRulesIpcHandlers({
    rules: deps.rules,
    settings: deps.settings,
    engine: deps.engine,
    onRuleEnabled: deps.onRuleEnabled,
    onRuleCreated: deps.onRuleCreated,
    refreshHotkeys: deps.refreshHotkeys,
    createShortcut: deps.createShortcut,
    beforeBulkChange: () => deps.backups.create('bulk-change'),
    confirmConflicts: async (conflicts) => {
      const detail = conflicts.map((conflict) => `${conflict.ruleName} also acts on ${conflict.target}`).join('\n')
      const options = {
        type: 'warning' as const,
        title: 'Rules affect the same app',
        message: 'Another rule already acts on one or more of these targets.',
        detail: `${detail}\n\nRelay will serialize actions against each shared target.`,
        buttons: ['Cancel', 'Save rule anyway'],
        defaultId: 0,
        cancelId: 0
      }
      const window = deps.getWindow()
      const result = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
      return result.response === 1
    }
  })
  registerTemplatesIpcHandlers(deps.templates, deps.getTemplateRequirements)
  registerModesIpcHandlers(deps.modes, deps.refreshModeHotkeys)
  registerActivityIpcHandlers({
    activity: deps.activity,
    rules: deps.rules
  })
  registerFilesIpcHandlers({
    files: deps.files,
    importer: deps.importer,
    rules: deps.rules,
    activity: deps.activity,
    enableImportedRule: deps.enableImportedRule
  })
  registerSettingsIpcHandlers({
    settings: deps.settings,
    rules: deps.rules,
    loginItems: deps.loginItems,
    onSettingsChanged: deps.onSettingsChanged,
    beforeSettingsImport: () => deps.backups.create('settings-import')
  })
  registerEngineIpcHandlers({
    engine: deps.engine
  })
  registerAppsIpcHandlers()
  registerProgramIpcHandlers(deps.getWindow)
  registerActionIpcHandlers(deps.getActionCapabilities)
  registerWindowIpcHandlers(deps.getWindow)
  if (deps.plugins) {
    registerPluginsIpcHandlers({
      plugins: deps.plugins,
      activity: deps.activity,
      getWindow: deps.getWindow
    })
  }
}
