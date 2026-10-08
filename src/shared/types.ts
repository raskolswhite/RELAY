/** Rule trigger types (spec §6.3). */
export type AppTriggerWatch = 'appOpens' | 'appCloses'

export interface RuleTriggerBase {
  type: AppTriggerWatch | 'time'
}

export interface AppTrigger extends RuleTriggerBase {
  type: 'appOpens' | 'appCloses'
  exeName: string
  exePath?: string | null
  displayName?: string | null
}

export interface TimeTriggerOnce extends RuleTriggerBase {
  type: 'time'
  mode: 'once'
  at: string // ISO 8601 local date-time string
}

export interface TimeTriggerDaily extends RuleTriggerBase {
  type: 'time'
  mode: 'daily'
  time: string // 'HH:MM'
}

export interface TimeTriggerWeekly extends RuleTriggerBase {
  type: 'time'
  mode: 'weekly'
  weekdays: number[] // 0=Sunday..6=Saturday
  time: string // 'HH:MM'
}

export type RuleTrigger = AppTrigger | TimeTriggerOnce | TimeTriggerDaily | TimeTriggerWeekly

export type WindowMode = 'normal' | 'minimized' | 'hidden'
export type CloseMode = 'graceful' | 'force'

export interface StartAppAction {
  type: 'startApp'
  exePath: string
  args?: string
  windowMode: WindowMode
  runAsAdmin: boolean
}

export interface CloseAppAction {
  type: 'closeApp'
  exeName: string
  mode: CloseMode
  runAsAdmin: boolean
}

export interface RunCommandAction {
  type: 'runCommand'
  exePath: string
  args?: string
  hideWindow: boolean
  runAsAdmin: boolean
}

export interface WaitAction {
  type: 'wait'
  seconds: number
}

export interface NotifyAction {
  type: 'notify'
  text: string
}

export type RuleAction = StartAppAction | CloseAppAction | RunCommandAction | WaitAction | NotifyAction

export type RuleStatus = 'ok' | 'errored' | 'paused'
export type ReverseCloseMode = 'graceful' | 'force'
export type RuleSource = 'manual' | 'template' | 'imported'
export type ActivityEvent = 'trigger' | 'action' | 'rule' | 'system'
export type ActivityResult = 'success' | 'failed' | 'skipped' | 'info'
export type Health = 'good' | 'broken' | 'paused'

/** Database row for a rule (spec §8). */
export interface RuleRow {
  id: string
  name: string
  enabled: boolean
  status: RuleStatus
  trigger: RuleTrigger
  actions: RuleAction[]
  undo_when_closed: boolean
  reverse_close_mode: ReverseCloseMode
  close_even_if_not_started: boolean
  on_close_actions: RuleAction[]
  run_if_already_open: boolean
  source: RuleSource
  source_ref: string | null
  consecutive_failures: number
  enabled_at: number | null
  active_since: number | null
  last_fired_at: number | null
  created_at: number
  updated_at: number
  deleted_at: number | null
}

/** DTO delivered to the renderer. */
export type RuleDTO = Omit<RuleRow, 'trigger' | 'actions' | 'on_close_actions'>

export interface OwnedProcess {
  rule_id: string
  exe_name: string
  exe_path: string
  started_at: number
}

export interface ActivityEntry {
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
}

export interface ImportedFileRow {
  id: string
  file_name: string
  stored_path: string
  kind: 'task-scheduler-xml' | 'relay'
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

export type ThemeSetting = 'system' | 'light' | 'dark'

export interface AppSettings {
  launchAtLogin: boolean
  startMinimized: boolean
  theme: ThemeSetting
  checkInterval: number
  closeDelay: number
  notifyOnFire: boolean
  notifyOnFailure: boolean
  notifyOnPause: boolean
  logRetentionDays: 7 | 30 | 90
  allRulesPaused: boolean
  onboardingDone: boolean
}

export interface ProcessInfo {
  name: string
  path: string | null
  pid: number
  hasWindow: boolean
}

export interface AppListItem {
  name: string
  path: string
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
  kind: 'task-scheduler-xml' | 'relay'
  createdRuleIds: string[]
  convertedCount: number
  notConvertedCount: number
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
