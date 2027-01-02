/**
 * Typed IPC contract between renderer and main (spec §8, §12).
 *
 * Channel names and the `WindowApi` shape live here with **no runtime
 * dependencies**: the preload bundle imports this module, and a sandboxed
 * preload cannot resolve third-party packages. Input validation schemas live in
 * `input-schemas.ts`, which only the main process imports.
 */

import type { AppSettings, ActivityEntry, AppListItem, BatteryDetails, BatterySnapshot, Counts, CreateModeInput, CreatePluginInput, CreateUserTemplateInput, DeleteUndoPayload, EngineState, ImportedFileRow, ImportResultPayload, ImportReview, InstalledPlugin, ModeRow, NotificationButton, PlatformActionCapabilities, PluginExecutionResult, PluginReview, ProcessInfo, RuleAction, RuleCondition, RuleFailurePayload, RuleFiredPayload, RuleHistoryEntry, RulePausedPayload, RuleRow, RuleTrigger, TemplateRequirementStatus, UserTemplateRow } from '../types/domain'

export const IPC = {
  // Queries
  RULES_LIST: 'rules:list',
  RULES_GET: 'rules:get',
  RULES_HISTORY: 'rules:history',
  RULES_HISTORY_RESTORE: 'rules:historyRestore',
  ACTIVITY_LIST: 'activity:list',
  ACTIVITY_CLEAR: 'activity:clear',
  ACTIVITY_EXPORT_CSV: 'activity:exportCsv',
  ACTIVITY_HEALTH: 'activity:health',
  FILES_LIST: 'files:list',
  COUNTS: 'counts:get',
  ENGINE_STATE: 'engine:state',
  ENGINE_PAUSE_FOR: 'engine:pauseFor',
  ENGINE_PANIC: 'engine:panic',
  BATTERY_READ: 'battery:read',
  BATTERY_DETAILS_READ: 'battery:details:read',
  SETTINGS_GET: 'settings:get',
  TEMPLATES_LIST: 'templates:list',
  MODES_LIST: 'modes:list',
  ACTIONS_CAPABILITIES: 'actions:capabilities',
  // Commands
  RULES_CREATE: 'rules:create',
  RULES_UPDATE: 'rules:update',
  RULES_DELETE: 'rules:delete',
  RULES_DELETE_UNDO: 'rules:deleteUndo',
  RULES_SET_ENABLED: 'rules:setEnabled',
  RULES_SNOOZE: 'rules:snooze',
  RULES_SET_PINNED: 'rules:setPinned',
  RULES_REORDER: 'rules:reorder',
  RULES_BULK_UPDATE: 'rules:bulkUpdate',
  RULES_PREVIEW: 'rules:preview',
  RULES_RUN: 'rules:run',
  RULES_CREATE_SHORTCUT: 'rules:createShortcut',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_ROTATE_API_TOKEN: 'settings:rotateApiToken',
  SETTINGS_EXPORT: 'settings:export',
  SETTINGS_IMPORT: 'settings:import',
  NOTIFICATION_RESPONSE: 'notifications:respond',
  TEMPLATES_CREATE: 'templates:create',
  TEMPLATES_DELETE: 'templates:delete',
  MODES_CREATE: 'modes:create',
  MODES_PREVIEW: 'modes:preview',
  MODES_UPDATE: 'modes:update',
  MODES_DELETE: 'modes:delete',
  MODES_SET_ACTIVE: 'modes:setActive',
  TEMPLATES_REQUIREMENTS: 'templates:requirements',
  IMPORT_FILE: 'files:import',
  FILES_REVIEW: 'files:review',
  FILES_EXPORT_PACK: 'files:exportPack',
  EXPORT_RULES: 'files:export',
  // Plugins
  PLUGINS_LIST: 'plugins:list',
  PLUGINS_BROWSE: 'plugins:browse',
  PLUGINS_REVIEW: 'plugins:review',
  PLUGINS_INSTALL_FILE: 'plugins:installFile',
  PLUGINS_CREATE: 'plugins:create',
  PLUGINS_SET_ENABLED: 'plugins:setEnabled',
  PLUGINS_DELETE: 'plugins:delete',
  PLUGINS_RUN_COMMAND: 'plugins:runCommand',
  PLUGINS_OPEN_DIR: 'plugins:openDir',
  // App picker (F6)
  PROCESSES_RUNNING: 'apps:running',
  APPS_INSTALLED: 'apps:installed',
  APPS_BROWSE: 'apps:browse',
  PROGRAM_PICK: 'programs:pick',
  FOLDER_PICK: 'folders:pick',
  APP_ICON: 'apps:icon',
  // Dialog / window
  SHOW_ERROR: 'dialog:showError',
  GET_FILE_ICON: 'app:getFileIcon',
  OPEN_RULES: 'nav:openRules',
  // Custom title bar (frameless window)
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'window:maximizeToggle',
  WINDOW_CLOSE: 'window:close',
  // Secure API dedicated to the integrated window chrome.
  WIN_MINIMIZE: 'win:minimize',
  WIN_TOGGLE_MAXIMIZE: 'win:toggle-maximize',
  WIN_CLOSE: 'win:close',
  WIN_GET_STATE: 'win:get-state',
  // Streaming events (main -> renderer)
  EVENT_FIRED: 'event:fired',
  EVENT_FAILURE: 'event:failure',
  EVENT_PAUSED: 'event:paused',
  EVENT_IMPORT: 'event:import',
  EVENT_UNDO_DELETE: 'event:undoDelete',
  EVENT_STATE: 'event:state',
  EVENT_NOTIFICATION: 'event:notification',
  EVENT_WINDOW_MAXIMIZED: 'event:windowMaximized',
  EVENT_WINDOW_STATE: 'win:state',
  EVENT_PLUGINS_CHANGED: 'event:pluginsChanged',
  ONBOARDING_DONE: 'onboarding:done'
} as const

export interface IpcResult<T> {
  ok: boolean
  data?: T
  error?: string
}

export interface WindowState {
  maximized: boolean
}

export interface RelayWindowApi {
  minimize: () => Promise<void>
  toggleMaximize: () => Promise<void>
  close: () => Promise<void>
  getState: () => Promise<WindowState>
  onState: (callback: (state: WindowState) => void) => () => void
}

export interface RulePreviewInput {
  ruleName?: string
  trigger: RuleTrigger
  additionalTriggers?: RuleTrigger[]
  triggerCombination?: 'any' | 'all'
  conditions?: RuleCondition[]
  actions: RuleAction[]
  onCloseActions: RuleAction[]
}

export interface RulePreviewStep {
  phase: 'On trigger' | 'When watched app closes'
  actionType: RuleAction['type']
  description: string
  changesSystemState: boolean
  reversible: boolean
}

export interface RulePreview {
  triggerDescription: string
  conditions?: string[]
  steps: RulePreviewStep[]
  permissions: string[]
}

export interface ModePreview {
  name: string
  steps: Array<{ actionType: RuleAction['type']; description: string; reversible: boolean }>
}

export interface RuleRunResult {
  success: boolean
}

export interface AppNotificationPayload {
  id: string
  title: string
  message: string
  urgency: 'normal' | 'persistent'
  buttons: NotificationButton[]
  requiresResponse: boolean
  allowSuppressForApp?: boolean
  ruleId?: string
  appKey?: string
}

/** Every channel answers with an IpcResult envelope; renderer callers unwrap it. */
export interface WindowApi {
  rulesList: () => Promise<IpcResult<RuleRow[]>>
  rulesGet: (id: string) => Promise<IpcResult<RuleRow | null>>
  rulesHistory: (id: string) => Promise<IpcResult<RuleHistoryEntry[]>>
  rulesHistoryRestore: (id: string, historyId: string) => Promise<IpcResult<RuleRow | null>>
  rulesCreate: (rule: unknown) => Promise<IpcResult<RuleRow>>
  rulesUpdate: (id: string, patch: unknown) => Promise<IpcResult<RuleRow | null>>
  rulesDelete: (id: string) => Promise<IpcResult<{ undoDeadlineSec: number; ruleName: string }>>
  rulesDeleteUndo: (id: string) => Promise<IpcResult<RuleRow | null>>
  rulesSetEnabled: (id: string, enabled: boolean) => Promise<IpcResult<RuleRow>>
  rulesSnooze: (id: string, minutes: number) => Promise<IpcResult<boolean>>
  rulesSetPinned: (id: string, pinned: boolean) => Promise<IpcResult<RuleRow>>
  rulesReorder: (orderedIds: string[]) => Promise<IpcResult<void>>
  rulesBulkUpdate: (ids: string[], patch: { enabled?: boolean; folderId?: string | null }) => Promise<IpcResult<void>>
  rulesPreview: (input: RulePreviewInput) => Promise<IpcResult<RulePreview>>
  rulesRun: (id: string, confirmed: true) => Promise<IpcResult<RuleRunResult>>
  rulesCreateShortcut: (id: string, target: 'desktop' | 'startMenu') => Promise<IpcResult<{ path: string }>>
  templatesList: () => Promise<IpcResult<UserTemplateRow[]>>
  modesList: () => Promise<IpcResult<ModeRow[]>>
  actionCapabilities: () => Promise<IpcResult<PlatformActionCapabilities>>
  templatesCreate: (input: CreateUserTemplateInput) => Promise<IpcResult<UserTemplateRow>>
  templatesDelete: (id: string) => Promise<IpcResult<void>>
  modesCreate: (input: CreateModeInput) => Promise<IpcResult<ModeRow>>
  modesPreview: (input: CreateModeInput) => Promise<IpcResult<ModePreview>>
  modesUpdate: (id: string, input: Omit<CreateModeInput, 'sourceTemplateId'>) => Promise<IpcResult<ModeRow>>
  modesDelete: (id: string) => Promise<IpcResult<void>>
  modesSetActive: (id: string, active: boolean) => Promise<IpcResult<{ active: boolean }>>
  templatesRequirements: (requirements: string[]) => Promise<IpcResult<TemplateRequirementStatus>>
  activityList: (page: number, pageSize: number, filterRule?: string | null, filterResult?: string | null, startDate?: string | null, endDate?: string | null) => Promise<IpcResult<{ entries: ActivityEntry[]; total: number }>>
  activityClear: () => Promise<IpcResult<void>>
  activityExportCsv: (filterRule?: string | null, filterResult?: string | null, startDate?: string | null, endDate?: string | null) => Promise<IpcResult<{ savedPath: string }>>
  activityHealth: () => Promise<IpcResult<import('../types/domain').RuleHealthSummary[]>>
  filesList: () => Promise<IpcResult<ImportedFileRow[]>>
  counts: () => Promise<IpcResult<Counts>>
  engineState: () => Promise<IpcResult<EngineState>>
  enginePauseFor: (minutes: number | null) => Promise<IpcResult<{ pausedUntil: number | null }>>
  enginePanic: () => Promise<IpcResult<{ restored: number }>>
  batteryRead: () => Promise<IpcResult<BatterySnapshot | null>>
  batteryDetailsRead: () => Promise<IpcResult<BatteryDetails | null>>
  settingsGet: () => Promise<IpcResult<AppSettings>>
  settingsUpdate: (patch: Partial<AppSettings>) => Promise<IpcResult<AppSettings>>
  settingsRotateApiToken: () => Promise<IpcResult<AppSettings>>
  settingsExport: () => Promise<IpcResult<{ savedPath: string }>>
  settingsImport: () => Promise<IpcResult<AppSettings>>
  notificationRespond: (id: string, action: NotificationButton, suppressForApp?: boolean) => Promise<IpcResult<boolean>>
  importFile: (path: string, selectedIndexes: number[], enableIndexes: number[], sha256: string) => Promise<IpcResult<ImportResultPayload>>
  filesReview: (path: string) => Promise<IpcResult<ImportReview>>
  filesExportPack: () => Promise<IpcResult<{ savedPath: string }>>
  exportRules: () => Promise<IpcResult<{ savedPath: string }>>
  appsRunning: () => Promise<IpcResult<ProcessInfo[]>>
  appsInstalled: () => Promise<IpcResult<AppListItem[]>>
  appsBrowse: () => Promise<IpcResult<AppListItem | null>>
  programPick: () => Promise<IpcResult<string | null>>
  folderPick: () => Promise<IpcResult<string | null>>
  getPathForFile: (file: File) => string
  appIcon: (path: string, size: number) => Promise<IpcResult<string | null>>
  showError: (title: string, body: string) => Promise<IpcResult<void>>
  windowMinimize: () => Promise<IpcResult<void>>
  windowMaximizeToggle: () => Promise<IpcResult<void>>
  windowClose: () => Promise<IpcResult<void>>
  onWindowMaximized: (cb: (maximized: boolean) => void) => () => void
  onFired: (cb: (p: RuleFiredPayload) => void) => () => void
  onFailure: (cb: (p: RuleFailurePayload) => void) => () => void
  onPaused: (cb: (p: RulePausedPayload) => void) => () => void
  onImport: (cb: (p: ImportResultPayload) => void) => () => void
  onUndoDelete: (cb: (p: DeleteUndoPayload) => void) => () => void
  onEngineState: (cb: (p: EngineState) => void) => () => void
  onNotification: (cb: (p: AppNotificationPayload) => void) => () => void
  onPluginsChanged: (cb: (plugins: InstalledPlugin[]) => void) => () => void
  pluginsList: () => Promise<IpcResult<InstalledPlugin[]>>
  pluginsBrowse: (kind: 'file' | 'folder') => Promise<IpcResult<string | null>>
  pluginsReview: (path: string) => Promise<IpcResult<PluginReview>>
  pluginsInstallFile: (path: string, enableAfterInstall: boolean) => Promise<IpcResult<InstalledPlugin>>
  pluginsCreate: (input: CreatePluginInput) => Promise<IpcResult<InstalledPlugin>>
  pluginsSetEnabled: (id: string, enabled: boolean) => Promise<IpcResult<InstalledPlugin>>
  pluginsDelete: (id: string) => Promise<IpcResult<void>>
  pluginsRunCommand: (pluginId: string, commandId: string) => Promise<IpcResult<PluginExecutionResult>>
  pluginsOpenDir: (pluginId?: string) => Promise<IpcResult<{ path: string }>>
  onboardingDone: () => Promise<IpcResult<void>>
}
