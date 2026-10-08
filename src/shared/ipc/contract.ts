/** Typed IPC contract between renderer and main (spec §8, §12). */

import { z } from 'zod'
import { RulePatchSchema, RuleSchema, SettingsSchema } from '../ipc/schemas'
import type { AppSettings, ActivityEntry, AppListItem, Counts, EngineState, ImportedFileRow, ProcessInfo, RuleFiredPayload, RuleRow } from '../types/domain'

export const IPC = {
  // Queries
  RULES_LIST: 'rules:list',
  RULES_GET: 'rules:get',
  ACTIVITY_LIST: 'activity:list',
  ACTIVITY_CLEAR: 'activity:clear',
  FILES_LIST: 'files:list',
  COUNTS: 'counts:get',
  ENGINE_STATE: 'engine:state',
  SETTINGS_GET: 'settings:get',
  // Commands
  RULES_CREATE: 'rules:create',
  RULES_UPDATE: 'rules:update',
  RULES_DELETE: 'rules:delete',
  RULES_DELETE_UNDO: 'rules:deleteUndo',
  RULES_SET_ENABLED: 'rules:setEnabled',
  RULES_TEST: 'rules:test',
  SETTINGS_UPDATE: 'settings:update',
  IMPORT_FILE: 'files:import',
  EXPORT_RULES: 'files:export',
  // App picker (F6)
  PROCESSES_RUNNING: 'apps:running',
  APPS_INSTALLED: 'apps:installed',
  APPS_BROWSE: 'apps:browse',
  APP_ICON: 'apps:icon',
  // Dialog / window
  SHOW_ERROR: 'dialog:showError',
  GET_FILE_ICON: 'app:getFileIcon',
  OPEN_RULES: 'nav:openRules',
  // Streaming events (main -> renderer)
  EVENT_FIRED: 'event:fired',
  EVENT_FAILURE: 'event:failure',
  EVENT_PAUSED: 'event:paused',
  EVENT_IMPORT: 'event:import',
  EVENT_UNDO_DELETE: 'event:undoDelete',
  EVENT_STATE: 'event:state',
  ONBOARDING_DONE: 'onboarding:done'
} as const

const Uuid = z.string().uuid()

/** Channel -> input schema. Payloads are validated with zod in the main process (spec §12). */
export const IpcInputSchemas: Record<string, z.ZodTypeAny> = {
  [IPC.RULES_LIST]: z.null().optional(),
  [IPC.RULES_GET]: Uuid,
  [IPC.RULES_CREATE]: RuleSchema,
  [IPC.RULES_UPDATE]: z.object({ id: Uuid, patch: RulePatchSchema }),
  [IPC.RULES_DELETE]: z.object({ id: Uuid }),
  [IPC.RULES_DELETE_UNDO]: z.object({ id: Uuid }),
  [IPC.RULES_SET_ENABLED]: z.object({ id: Uuid, enabled: z.boolean() }),
  [IPC.RULES_TEST]: z.object({ id: Uuid }),
  [IPC.SETTINGS_UPDATE]: z.object({ patch: SettingsSchema.partial() }),
  [IPC.IMPORT_FILE]: z.object({ path: z.string().min(1) }),
  [IPC.EXPORT_RULES]: z.null().optional(),
  [IPC.APPS_BROWSE]: z.null().optional(),
  [IPC.APP_ICON]: z.object({ path: z.string().min(1), size: z.number().int().min(16).max(256) }).optional(),
  [IPC.GET_FILE_ICON]: z.object({ path: z.string(), size: z.number() })
}

export interface IpcResult<T> {
  ok: boolean
  data?: T
  error?: string
}

export interface WindowApi {
  rulesList: () => Promise<RuleRow[]>
  rulesGet: (id: string) => Promise<RuleRow | null>
  rulesCreate: (rule: unknown) => Promise<RuleRow>
  rulesUpdate: (id: string, patch: unknown) => Promise<RuleRow>
  rulesDelete: (id: string) => Promise<{ undoDeadlineSec: number }>
  rulesDeleteUndo: (id: string) => Promise<RuleRow | null>
  rulesSetEnabled: (id: string, enabled: boolean) => Promise<RuleRow>
  rulesTest: (id: string) => Promise<void>
  activityList: (page: number, pageSize: number, filterRule?: string | null, filterResult?: string | null) => Promise<{ entries: ActivityEntry[]; total: number }>
  activityClear: () => Promise<void>
  filesList: () => Promise<ImportedFileRow[]>
  counts: () => Promise<Counts>
  engineState: () => Promise<EngineState>
  settingsGet: () => Promise<AppSettings>
  settingsUpdate: (patch: Partial<AppSettings>) => Promise<AppSettings>
  importFile: (path: string) => Promise<unknown>
  exportRules: () => Promise<{ savedPath: string }>
  appsRunning: () => Promise<ProcessInfo[]>
  appsInstalled: () => Promise<AppListItem[]>
  appsBrowse: () => Promise<AppListItem | null>
  appIcon: (path: string, size: number) => Promise<string | null>
  showError: (title: string, body: string) => void
  onFired: (cb: (p: RuleFiredPayload) => void) => () => void
  onFailure: (cb: (p: { ruleId: string; ruleName: string; message: string; suggestedFix: string | null }) => void) => () => void
  onPaused: (cb: (p: { ruleId: string; ruleName: string; message: string }) => void) => () => void
  onImport: (cb: (p: unknown) => void) => () => void
  onUndoDelete: (cb: (p: { ruleId: string; ruleName: string }) => void) => () => void
  onEngineState: (cb: (p: EngineState) => void) => () => void
  onboardingDone: () => Promise<void>
}
