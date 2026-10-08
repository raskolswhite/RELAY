import { registerRulesIpcHandlers } from './rules.ipc'
import { registerActivityIpcHandlers } from './activity.ipc'
import { registerFilesIpcHandlers } from './files.ipc'
import { registerSettingsIpcHandlers } from './settings.ipc'
import { registerEngineIpcHandlers } from './engine.ipc'
import { registerAppsIpcHandlers } from './apps.ipc'
import type { RuleRepository, ActivityRepository, ImportedFileRepository, SettingsRepository, OwnedProcessRepository } from '../services/repositories.service'
import type { Engine } from '../services/engine.service'
import type { ImportExportService } from '../services/import-export.service'
import type { RuleRow } from '../../shared/types/domain'

export interface IpcDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  files: ImportedFileRepository
  settings: SettingsRepository
  engine: Engine
  importer: ImportExportService
  onRuleEnabled: (rule: RuleRow) => void
  onRuleCreated: (rule: RuleRow) => void
}

export function registerAllIpcHandlers(deps: IpcDeps): void {
  registerRulesIpcHandlers({
    rules: deps.rules,
    engine: deps.engine,
    onRuleEnabled: deps.onRuleEnabled,
    onRuleCreated: deps.onRuleCreated
  })
  registerActivityIpcHandlers({
    activity: deps.activity,
    rules: deps.rules
  })
  registerFilesIpcHandlers({
    files: deps.files,
    importer: deps.importer,
    rules: deps.rules
  })
  registerSettingsIpcHandlers({
    settings: deps.settings
  })
  registerEngineIpcHandlers({
    engine: deps.engine
  })
  registerAppsIpcHandlers()
}