/** Rule trigger types (spec §6.3). */
/** Version of the persisted row shape. Database migrations advance this when a stored record changes. */
export const CURRENT_RECORD_SCHEMA_VERSION = 18

/** Relay JSON format versions. Version 1 is accepted and migrated during import. */
export const CURRENT_RELAY_FILE_VERSION = 10
export const CURRENT_RELAY_RULE_SCHEMA_VERSION = 10

export type AppTriggerWatch = 'appOpens' | 'appCloses'

export interface RuleTriggerBase {
  type: AppTriggerWatch | 'time' | 'battery' | 'systemEvent' | 'fileEvent' | 'pluginEvent'
  cooldownSeconds?: number
}

export interface AppTrigger extends RuleTriggerBase {
  type: 'appOpens' | 'appCloses'
  exeName: string
  exePath?: string | null
  displayName?: string | null
  /** Optional richer selector. Older records continue to match by exeName. */
  match?: AppMatchSelector
  /** Require the matching app to remain open this long before an open/close run is allowed. */
  minimumOpenSeconds?: number
}

export type AppMatchMode = 'name' | 'path' | 'windowTitle' | 'commandLine' | 'appId' | 'group'

export interface AppMatchSelector {
  mode: AppMatchMode
  pattern: string
}

export interface AppGroup {
  id: string
  name: string
  selectors: Array<{ mode: Exclude<AppMatchMode, 'group'>; pattern: string }>
}

export interface TimeTriggerOnce extends RuleTriggerBase {
  type: 'time'
  mode: 'once'
  at: string // ISO 8601 local date-time string
  timeZone?: string
  dateRange?: ScheduleDateRange
  catchUp?: ScheduleCatchUp
}

export interface TimeTriggerDaily extends TimeTriggerOptions {
  type: 'time'
  mode: 'daily'
  time: string // 'HH:MM'
}

export interface TimeTriggerWeekly extends TimeTriggerOptions {
  type: 'time'
  mode: 'weekly'
  weekdays: number[] // 0=Sunday..6=Saturday
  time: string // 'HH:MM'
}

export interface TimeTriggerMonthly extends TimeTriggerOptions {
  type: 'time'
  mode: 'monthly'
  day: number
  lastDay?: boolean
  time: string
}

export interface TimeTriggerInterval extends TimeTriggerOptions {
  type: 'time'
  mode: 'interval'
  every: number
  unit: 'minutes' | 'hours'
  windowStart?: string
  windowEnd?: string
}

export interface TimeTriggerSolar extends TimeTriggerOptions {
  type: 'time'
  mode: 'sunrise' | 'sunset'
  latitude: number
  longitude: number
  offsetMinutes?: number
}

export interface ScheduleDateRange {
  startDate?: string
  endDate?: string
}

export interface ScheduleCatchUp {
  enabled: boolean
  maxAgeMinutes: number
}

export interface TimeTriggerOptions extends RuleTriggerBase {
  type: 'time'
  timeZone?: string
  dateRange?: ScheduleDateRange
  catchUp?: ScheduleCatchUp
}

export type BatteryThresholdEvent = 'below' | 'above' | 'pluggedIn' | 'unplugged' | 'fullyCharged'

export interface BatteryThreshold {
  id: string
  event: BatteryThresholdEvent
  percent?: number
  onlyDischarging?: boolean
  hysteresis?: number
  repeatMinutes?: number
  alert: BatteryAlertOptions
}

export interface BatteryAlertOptions {
  title?: string
  message: string
  sound: NotificationSound
  urgency: NotificationUrgency
  quietHours: QuietHours
}

export interface BatteryTrigger extends RuleTriggerBase {
  type: 'battery'
  thresholds: BatteryThreshold[]
}

export type SystemEventName =
  | 'wifiConnected' | 'wifiDisconnected' | 'wifiTrusted' | 'wifiUntrusted'
  | 'usbConnected' | 'usbDisconnected'
  | 'locked' | 'unlocked' | 'sleep' | 'resume' | 'idle' | 'active'
  | 'signIn' | 'signOut' | 'monitorConnected' | 'monitorRemoved'

export interface SystemEventTrigger extends RuleTriggerBase {
  type: 'systemEvent'
  event: SystemEventName
  networkName?: string
  trustedNetworkNames?: string[]
  devicePattern?: string
  idleMinutes?: number
}

export interface FileEventTrigger extends RuleTriggerBase {
  type: 'fileEvent'
  folderPath: string
  events: Array<'created' | 'changed' | 'deleted'>
  pattern: string
  recursive: boolean
  stableForSeconds: number
  ignoreTemporary: boolean
}

export interface PluginEventTrigger extends RuleTriggerBase {
  type: 'pluginEvent'
  pluginId: string
  triggerId: string
}

export interface BatterySnapshot {
  percent: number
  minutesRemaining: number | null
  pluggedIn: boolean
  charging: boolean
  minutesToFullCharge: number | null
}

export interface BatteryDetails {
  status: string | null
  chemistry: string | null
  designCapacityMwh: number | null
  fullChargeCapacityMwh: number | null
}

export type RuleTrigger = AppTrigger | TimeTriggerOnce | TimeTriggerDaily | TimeTriggerWeekly | TimeTriggerMonthly | TimeTriggerInterval | TimeTriggerSolar | BatteryTrigger | SystemEventTrigger | FileEventTrigger | PluginEventTrigger

/** Conditions are evaluated against a fresh runtime snapshot immediately before a trigger runs. */
export type RuleCondition =
  | { type: 'acPower'; connected: boolean }
  | { type: 'batteryLevel'; operator: 'above' | 'below'; percent: number }
  | { type: 'timeWindow'; start: string; end: string; weekdays?: number[] }
  | { type: 'wifi'; connected: boolean; name?: string }
  | { type: 'appRunning'; running: boolean; app: AppMatchSelector }
  | { type: 'modeActive'; modeId: string }
  | { type: 'idle'; operator: 'atLeast' | 'lessThan'; minutes: number }

export type WindowMode = 'normal' | 'minimized' | 'hidden'
export type CloseMode = 'graceful' | 'force'

export type ActionFailurePolicy = 'stop' | 'continue' | 'skipRest'

/** Optional per-step controls; missing values preserve the original runner behavior. */
export interface ActionExecutionOptions {
  retryCount?: number
  timeoutMs?: number | null
  failurePolicy?: ActionFailurePolicy
}

export type RuleApprovalMode = 'automatic' | 'ask'
export type UserVariableType = 'text' | 'path' | 'number'

export interface UserVariable {
  name: string
  type: UserVariableType
  value: string | number
}

export type NotificationSound = 'system' | 'none' | { customPath: string }
export type NotificationUrgency = 'normal' | 'persistent'
export type NotificationButton = 'run' | 'skip' | 'snooze' | 'undo' | 'stop'

export interface QuietHours {
  enabled: boolean
  start: string
  end: string
}

export interface NotificationOptions {
  sound: NotificationSound
  urgency: NotificationUrgency
  quietHours: QuietHours
  buttons: NotificationButton[]
}

export interface StartAppAction {
  type: 'startApp'
  exePath: string
  args?: string
  windowMode: WindowMode
  runAsAdmin: boolean
  execution?: ActionExecutionOptions
}

export interface CloseAppAction {
  type: 'closeApp'
  exeName: string
  /** Close every running process that matches any selector in this saved group. */
  appGroupId?: string
  mode: CloseMode
  runAsAdmin: boolean
  execution?: ActionExecutionOptions
}

export interface RunCommandAction {
  type: 'runCommand'
  /** Program or script path; kept as exePath to read older Relay records. */
  exePath: string
  args: string[]
  workingDirectory?: string
  windowMode: WindowMode
  runAsAdmin: boolean
  execution?: ActionExecutionOptions
}

export interface WaitAction {
  type: 'wait'
  seconds: number
  execution?: ActionExecutionOptions
}

export interface NotifyAction {
  type: 'notify'
  text: string
  title?: string
  buttons?: NotificationButton[]
  execution?: ActionExecutionOptions
}

export type SystemActionOperation =
  | 'setPowerPlan' | 'setVolume' | 'setOutputMuted' | 'setMicrophoneMuted' | 'setDefaultAudioOutput' | 'setDefaultAudioInput'
  | 'setBrightness' | 'setTheme' | 'setWallpaper' | 'setDoNotDisturb' | 'keepAwake' | 'releaseKeepAwake'
  | 'lock' | 'sleep' | 'hibernate' | 'shutdown' | 'restart' | 'cancelShutdown' | 'setWifi' | 'setBluetooth' | 'setRefreshRate'

export interface SystemAction {
  type: 'systemAction'
  operation: SystemActionOperation
  value?: string | number | boolean
  target?: string
  durationSeconds?: number
  countdownSeconds?: number
  runAsAdmin?: boolean
  execution?: ActionExecutionOptions
}

export type WindowActionOperation = 'showDesktop' | 'minimize' | 'maximize' | 'restore' | 'move' | 'resize' | 'snap' | 'alwaysOnTop' | 'openOnMonitor'
export interface WindowAction {
  type: 'windowAction'
  operation: WindowActionOperation
  targetPid?: number
  targetTitle?: string
  exePath?: string
  args?: string[]
  monitorIndex?: number
  x?: number
  y?: number
  width?: number
  height?: number
  enabled?: boolean
  execution?: ActionExecutionOptions
}

export type ProcessActionOperation = 'pause' | 'resume' | 'setPriority' | 'setCpuAffinity' | 'trimMemory' | 'terminateTree' | 'closeGracefully' | 'forceClose'
export interface ProcessAction {
  type: 'processAction'
  operation: ProcessActionOperation
  pid?: number
  exeName?: string
  priority?: 'idle' | 'belowNormal' | 'normal' | 'aboveNormal' | 'high'
  cpuCores?: number[]
  timeoutMs?: number
  runAsAdmin?: boolean
  execution?: ActionExecutionOptions
}

export type FileWebActionOperation = 'openUrl' | 'openPath' | 'copy' | 'move' | 'recycle' | 'backup' | 'clearTemp' | 'clipboard' | 'appendLog' | 'webhook'
export interface FileWebAction {
  type: 'fileWebAction'
  operation: FileWebActionOperation
  sourcePath?: string
  destinationPath?: string
  pattern?: string
  text?: string
  method?: 'POST' | 'PUT'
  execution?: ActionExecutionOptions
}

export type PromptActionOperation = 'message' | 'choice' | 'speak' | 'sendKeys' | 'typeText'
export interface PromptAction {
  type: 'promptAction'
  operation: PromptActionOperation
  title?: string
  text: string
  choices?: string[]
  resultVariable?: string
  inputEnabled?: boolean
  execution?: ActionExecutionOptions
}

export type FlowActionOperation = 'ifElse' | 'repeat' | 'waitUntil' | 'stop' | 'runRule' | 'enterMode' | 'leaveMode'
export interface FlowAction {
  type: 'flowAction'
  operation: FlowActionOperation
  conditions?: RuleCondition[]
  combination?: 'any' | 'all'
  thenActions?: RuleAction[]
  elseActions?: RuleAction[]
  repeatCount?: number
  timeoutMs?: number
  intervalMs?: number
  ruleId?: string
  modeId?: string
  execution?: ActionExecutionOptions
}

export interface PluginAction {
  type: 'pluginAction'
  pluginId: string
  actionId: string
  params?: Record<string, string | number | boolean>
  execution?: ActionExecutionOptions
}

export type RuleAction = StartAppAction | CloseAppAction | RunCommandAction | WaitAction | NotifyAction
  | SystemAction | WindowAction | ProcessAction | FileWebAction | PromptAction | FlowAction | PluginAction
export type PlatformAction = SystemAction | WindowAction | ProcessAction | FileWebAction | PromptAction

/** Runtime-detected operations shown by the builder on this machine. */
export interface PlatformActionCapabilities {
  systemAction: SystemActionOperation[]
  windowAction: WindowActionOperation[]
  processAction: ProcessActionOperation[]
  fileWebAction: FileWebActionOperation[]
  promptAction: PromptActionOperation[]
  flowAction: FlowActionOperation[]
  powerPlans?: Array<{ guid: string; name: string }>
  displays?: Array<{ index: number; label: string }>
  wifiAdapters?: Array<{ id: string; name: string }>
  bluetoothRadios?: Array<{ id: string; name: string }>
  refreshDisplays?: Array<{ id: string; name: string; currentHz: number; rates: number[] }>
}

export type RuleStatus = 'ok' | 'errored' | 'paused'
export type ReverseCloseMode = 'graceful' | 'force'
export type RuleSource = 'manual' | 'template' | 'imported'
export type ActivityEvent = 'trigger' | 'action' | 'rule' | 'system'
export type ActivityResult = 'success' | 'failed' | 'skipped' | 'info'
export type Health = 'good' | 'broken' | 'paused'

/** Database row for a rule (spec §8). */
export interface RuleRow {
  schema_version: number
  id: string
  name: string
  enabled: boolean
  status: RuleStatus
  trigger: RuleTrigger
  /** Optional follow-up triggers; absent on older rules. */
  additional_triggers?: RuleTrigger[]
  trigger_combination?: 'any' | 'all'
  conditions?: RuleCondition[]
  actions: RuleAction[]
  undo_when_closed: boolean
  reverse_close_mode: ReverseCloseMode
  close_even_if_not_started: boolean
  on_close_actions: RuleAction[]
  run_if_already_open: boolean
  approval_mode: RuleApprovalMode
  priority: number
  notification_override: NotificationOptions | null
  /** Optional system-wide accelerator that runs this rule while Relay is in the tray. */
  hotkey?: string
  folder_id: string | null
  tags: string[]
  icon: string | null
  color: string | null
  source: RuleSource
  source_ref: string | null
  pinned: boolean
  sort_order: number
  consecutive_failures: number
  enabled_at: number | null
  active_since: number | null
  last_fired_at: number | null
  created_at: number
  updated_at: number
  deleted_at: number | null
}

export interface RuleTemplateDefinition {
  trigger: RuleTrigger
  additionalTriggers?: RuleTrigger[]
  triggerCombination?: 'any' | 'all'
  conditions?: RuleCondition[]
  actions: RuleAction[]
  undoWhenClosed: boolean
  reverseCloseMode: ReverseCloseMode
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleAction[]
  runIfAlreadyOpen: boolean
  approvalMode?: RuleApprovalMode
  priority?: number
  notificationOverride?: NotificationOptions | null
}

export interface UserTemplateRow {
  schema_version: number
  id: string
  name: string
  description: string
  definition: RuleTemplateDefinition
  created_at: number
  updated_at: number
}

export interface CreateUserTemplateInput {
  name: string
  description: string
  definition: RuleTemplateDefinition
}

/** A named, persistent collection of reversible settings used as an operating mode. */
export interface ModeRow {
  schema_version: number
  id: string
  name: string
  description: string
  actions: RuleAction[]
  source_template_id: string | null
  hotkey: string
  active_order: number | null
  active_boot_id: string | null
  created_at: number
  updated_at: number
}

export interface CreateModeInput {
  name: string
  description: string
  actions: RuleAction[]
  sourceTemplateId?: string | null
  hotkey?: string
}

export type TemplateSlotType = 'app' | 'appGroup' | 'path' | 'number' | 'time'
export interface TemplateSlotDefinition {
  id: string
  label: string
  type: TemplateSlotType
  required: boolean
  defaultValue?: string | number
  help?: string
}

export type TemplateRequirement = 'battery' | 'wifi' | 'administrator'
export type BuiltInTemplateTarget = 'rule' | 'mode'
export interface BuiltInTemplateDefinition {
  id: string
  name: string
  description: string
  category: 'Gaming' | 'Work' | 'Battery' | 'Files' | 'Wellbeing' | 'Network'
  target: BuiltInTemplateTarget
  slots: TemplateSlotDefinition[]
  requirements: TemplateRequirement[]
  defaultActions: Array<{ id: string; label: string; enabled: boolean }>
}

export interface TemplateRequirementStatus {
  available: boolean
  reasons: Partial<Record<TemplateRequirement, string>>
}

/** DTO delivered to the renderer. */
export type RuleDTO = Omit<RuleRow, 'trigger' | 'actions' | 'on_close_actions'>

export interface OwnedProcess {
  schema_version: number
  rule_id: string
  exe_name: string
  exe_path: string
  args: string[]
  window_mode: WindowMode
  boot_id: string
  action_index: number
  started_at: number
}

export interface UndoSnapshot {
  schema_version: number
  id: string
  rule_id: string
  action_index: number
  action_type: RuleAction['type']
  captured_at: number
  boot_id: string
  state: Record<string, unknown>
}

export interface ActivityEntry {
  schema_version: number
  id: number
  ts: number
  rule_id: string | null
  rule_name: string | null
  event: ActivityEvent
  action_type: string | null
  result: ActivityResult
  message: string
  suggested_fix: string | null
  is_test: boolean
  duration_ms?: number | null
  output?: string | null
  exit_code?: number | null
}

export interface RuleHealthSummary {
  rule_id: string
  run_count: number
  success_rate: number
  average_duration_ms: number | null
  last_result: 'success' | 'failed' | null
  last_run_at: number | null
}

export interface RuleHistoryEntry {
  id: string
  rule_id: string
  saved_at: number
  snapshot: Record<string, unknown>
}

export interface ImportedFileRow {
  schema_version: number
  id: string
  file_name: string
  stored_path: string
  kind: 'task-scheduler-xml' | 'relay' | 'relaypack'
  /** Source Relay file version, or null when the source format has no version. */
  source_version: number | null
  imported_at: number
  summary: ImportSummary
}

export interface ImportSummaryItem {
  element: string
  detail: string
  reason: string
}

export interface ImportSummary {
  converted: ImportSummaryItem[]
  notConverted: ImportSummaryItem[]
  createdRuleIds: string[]
}

export interface ImportReviewRule {
  index: number
  name: string
  trigger: RuleTrigger
  actions: RuleAction[]
  commands: string[]
  scripts: string[]
  needsAdministrator: boolean
  permissions: string[]
  enabledByDefault: false
}

export interface ImportReview {
  fileName: string
  kind: ImportedFileRow['kind']
  sha256: string
  rules: ImportReviewRule[]
  packSummary?: {
    modes: number
    templates: number
    groups: number
    variables: number
    permissionSummary: string[]
  }
}

export type ThemeSetting = 'system' | 'light' | 'dark'
export type RelayLanguage = 'en' | 'es'

export interface RuleFolder {
  id: string
  name: string
}

export type DashboardWidgetId = 'modes' | 'rules' | 'nextRun' | 'battery' | 'activity' | 'health'

export interface AppearanceSettings {
  accent: string
  textScale: 'small' | 'normal' | 'large'
  highContrast: boolean
  reducedMotion: boolean
  trayIconStyle: 'default' | 'active' | 'paused'
}

export type OnboardingStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped'
export type OnboardingMode = 'first' | 'refresher' | 'whats_new'

export interface OnboardingState {
  version: number
  status: OnboardingStatus
  stepIndex: number
  seenHints: string[]
  lastMode: OnboardingMode | null
  completedAt: number | null
  showTips: boolean
}

export interface AppSettings {
  launchAtLogin: boolean
  autoUpdateEnabled: boolean
  startMinimized: boolean
  theme: ThemeSetting
  language: RelayLanguage
  checkInterval: number
  closeDelay: number
  notifyOnFire: boolean
  notifyOnFailure: boolean
  notifyOnPause: boolean
  logRetentionDays: 7 | 30 | 90
  allRulesPaused: boolean
  onboardingDone: boolean
  onboarding: OnboardingState
  userVariables: UserVariable[]
  appGroups: AppGroup[]
  notifications: NotificationOptions
  undoRecordMaxAgeHours: number
  ruleFolders: RuleFolder[]
  globalPauseUntil: number | null
  dashboardWidgets: DashboardWidgetId[]
  appearance: AppearanceSettings
  shortcuts: Record<string, string>
  safeMode: boolean
  consecutiveCrashes: number
  uncleanShutdown: boolean
  apiEnabled: boolean
  apiToken: string | null
  webhookEnabled: boolean
}

export interface ProcessInfo {
  name: string
  path: string | null
  pid: number
  hasWindow: boolean
  displayName?: string | null
  windowTitle?: string | null
  appId?: string | null
}

export interface AppListItem {
  name: string
  path: string
  displayName?: string
  appId?: string
}

export interface EngineState {
  state: 'running' | 'allPaused'
}

export interface RuleFiredPayload {
  ruleId: string
  ruleName: string
  message: string
}

export interface RuleFailurePayload {
  ruleId: string
  ruleName: string
  message: string
  suggestedFix: string | null
}

export interface RulePausedPayload {
  ruleId: string
  ruleName: string
  message: string
}

export interface ImportResultPayload {
  fileName: string
  kind: 'task-scheduler-xml' | 'relay' | 'relaypack'
  createdRuleIds: string[]
  convertedCount: number
  notConvertedCount: number
  enabledRuleIds: string[]
  enableErrors: string[]
  packResources?: { modes: number; templates: number; groups: number; variables: number }
}

export interface DeleteUndoPayload {
  ruleId: string
  ruleName: string
}

export interface Counts {
  total: number
  on: number
  off: number
  broken: number
}

export type PluginPermission = 'notifications' | 'network' | 'rules' | 'triggers' | 'storage' | 'shell'

export interface PluginActionParam {
  key: string
  label: string
  type: 'text' | 'number' | 'boolean'
  defaultValue?: string | number | boolean
  placeholder?: string
  required?: boolean
}

export interface PluginActionDef {
  id: string
  name: string
  description?: string
  params?: PluginActionParam[]
}

export interface PluginTriggerDef {
  id: string
  name: string
  description?: string
}

export interface PluginCommandDef {
  id: string
  name: string
  description?: string
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  author?: string
  description: string
  entry?: string
  homepage?: string
  permissions: PluginPermission[]
  actions: PluginActionDef[]
  triggers: PluginTriggerDef[]
  commands: PluginCommandDef[]
  code?: string
}

export interface InstalledPlugin {
  manifest: PluginManifest
  enabled: boolean
  installedAt: number
  updatedAt: number
  directory: string
  sourcePath: string | null
  status: 'active' | 'disabled' | 'error'
  lastError: string | null
  lastRunAt: number | null
}

export interface PluginReview {
  manifest: PluginManifest
  codePreview: string
  sourceKind: 'folder' | 'manifest' | 'bundle' | 'script'
  sourcePath: string
  existingPlugin: boolean
  warnings: string[]
}

export interface PluginExecutionResult {
  ok: boolean
  message?: string
  data?: unknown
}

export interface CreatePluginInput {
  manifest: Omit<PluginManifest, 'entry' | 'code'>
  code: string
  enableAfterCreate?: boolean
}
