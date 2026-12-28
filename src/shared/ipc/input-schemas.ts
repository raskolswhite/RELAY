/**
 * Channel -> input schema. Payloads are validated with zod in the main process
 * (spec §12). Kept out of `contract.ts` so the preload bundle stays dependency-free.
 */

import { z } from 'zod'
import { IPC } from './contract'
import { ActionSchema, ConditionSchema, Hotkey, PluginCreateSchema, RuleCreateSchema, RulePatchSchema, SettingsSchema, TriggerSchema, UserTemplateCreateSchema } from './schemas'

const Uuid = z.string().uuid()

export const IpcInputSchemas: Record<string, z.ZodTypeAny> = {
  [IPC.ACTIVITY_LIST]: z.object({ page: z.number().int().min(1), pageSize: z.number().int().min(1).max(500), filterRule: Uuid.nullable().optional(), filterResult: z.enum(['success', 'failed', 'skipped', 'info']).nullable().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }),
  [IPC.ACTIVITY_EXPORT_CSV]: z.object({ filterRule: Uuid.nullable().optional(), filterResult: z.enum(['success', 'failed', 'skipped', 'info']).nullable().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }),
  [IPC.ACTIVITY_HEALTH]: z.null().optional(),
  [IPC.RULES_LIST]: z.null().optional(),
  [IPC.RULES_GET]: Uuid,
  [IPC.RULES_HISTORY]: Uuid,
  [IPC.RULES_HISTORY_RESTORE]: z.object({ id: Uuid, historyId: Uuid }),
  [IPC.RULES_CREATE]: RuleCreateSchema,
  [IPC.RULES_UPDATE]: z.object({ id: Uuid, patch: RulePatchSchema }),
  [IPC.RULES_DELETE]: z.object({ id: Uuid }),
  [IPC.RULES_DELETE_UNDO]: z.object({ id: Uuid }),
  [IPC.RULES_SET_ENABLED]: z.object({ id: Uuid, enabled: z.boolean() }),
  [IPC.RULES_SNOOZE]: z.object({ id: Uuid, minutes: z.number().int().min(1).max(1440) }),
  [IPC.RULES_SET_PINNED]: z.object({ id: Uuid, pinned: z.boolean() }),
  [IPC.RULES_REORDER]: z.object({ orderedIds: z.array(Uuid).min(1) }),
  [IPC.RULES_BULK_UPDATE]: z.object({
    ids: z.array(Uuid).min(1).max(500),
    patch: z.object({ enabled: z.boolean().optional(), folderId: Uuid.nullable().optional() }).refine((value) => Object.keys(value).length > 0)
  }),
  [IPC.RULES_PREVIEW]: z.object({
    ruleName: z.string().max(200).optional(),
    trigger: TriggerSchema,
    additionalTriggers: z.array(TriggerSchema).max(10).default([]),
    triggerCombination: z.enum(['any', 'all']).default('any'),
    conditions: z.array(ConditionSchema).max(20).default([]),
    actions: z.array(ActionSchema).min(1),
    onCloseActions: z.array(ActionSchema).default([])
  }),
  [IPC.RULES_RUN]: z.object({ id: Uuid, confirmed: z.literal(true) }),
  [IPC.RULES_CREATE_SHORTCUT]: z.object({ id: Uuid, target: z.enum(['desktop', 'startMenu']) }),
  [IPC.TEMPLATES_LIST]: z.null().optional(),
  [IPC.ACTIONS_CAPABILITIES]: z.null().optional(),
  [IPC.TEMPLATES_CREATE]: UserTemplateCreateSchema,
  [IPC.TEMPLATES_DELETE]: z.object({ id: Uuid }),
  [IPC.MODES_LIST]: z.null().optional(),
  [IPC.MODES_CREATE]: z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500), actions: z.array(ActionSchema).min(1).max(32), sourceTemplateId: z.string().max(80).nullable().optional(), hotkey: Hotkey }),
  [IPC.MODES_PREVIEW]: z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500), actions: z.array(ActionSchema).min(1).max(32), sourceTemplateId: z.string().max(80).nullable().optional(), hotkey: Hotkey }),
  [IPC.MODES_UPDATE]: z.object({ id: Uuid, input: z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500), actions: z.array(ActionSchema).min(1).max(32), hotkey: Hotkey }) }),
  [IPC.MODES_DELETE]: z.object({ id: Uuid }),
  [IPC.MODES_SET_ACTIVE]: z.object({ id: Uuid, active: z.boolean() }),
  [IPC.TEMPLATES_REQUIREMENTS]: z.object({ requirements: z.array(z.enum(['battery', 'wifi', 'administrator'])).max(3) }),
  [IPC.SETTINGS_UPDATE]: z.object({ patch: SettingsSchema.partial() }),
  [IPC.SETTINGS_ROTATE_API_TOKEN]: z.null().optional(),
  [IPC.SETTINGS_EXPORT]: z.null().optional(),
  [IPC.SETTINGS_IMPORT]: z.null().optional(),
  [IPC.ENGINE_PAUSE_FOR]: z.object({ minutes: z.union([z.literal(0), z.literal(15), z.literal(60), z.literal(480), z.null()]) }),
  [IPC.ENGINE_PANIC]: z.null().optional(),
  [IPC.NOTIFICATION_RESPONSE]: z.object({
    id: z.string().uuid(),
    action: z.enum(['run', 'skip', 'snooze', 'undo', 'stop']),
    suppressForApp: z.boolean().optional()
  }),
  [IPC.IMPORT_FILE]: z.object({ path: z.string().min(1), selectedIndexes: z.array(z.number().int().min(0)).max(500), enableIndexes: z.array(z.number().int().min(0)).max(500).default([]), sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
  [IPC.FILES_REVIEW]: z.object({ path: z.string().min(1) }),
  [IPC.FILES_EXPORT_PACK]: z.null().optional(),
  [IPC.EXPORT_RULES]: z.null().optional(),
  [IPC.APPS_BROWSE]: z.null().optional(),
  [IPC.APP_ICON]: z.object({ path: z.string().min(1), size: z.number().int().min(16).max(256) }).optional(),
  [IPC.GET_FILE_ICON]: z.object({ path: z.string(), size: z.number() }),
  [IPC.PLUGINS_LIST]: z.null().optional(),
  [IPC.PLUGINS_BROWSE]: z.object({ kind: z.enum(['file', 'folder']) }),
  [IPC.PLUGINS_REVIEW]: z.object({ path: z.string().trim().min(1).max(1024) }),
  [IPC.PLUGINS_INSTALL_FILE]: z.object({ path: z.string().trim().min(1).max(1024), enableAfterInstall: z.boolean().default(false) }),
  [IPC.PLUGINS_CREATE]: PluginCreateSchema,
  [IPC.PLUGINS_SET_ENABLED]: z.object({ id: z.string().trim().min(1).max(64), enabled: z.boolean() }),
  [IPC.PLUGINS_DELETE]: z.object({ id: z.string().trim().min(1).max(64) }),
  [IPC.PLUGINS_RUN_COMMAND]: z.object({ pluginId: z.string().trim().min(1).max(64), commandId: z.string().trim().min(1).max(64) }),
  [IPC.PLUGINS_OPEN_DIR]: z.object({ pluginId: z.string().trim().min(1).max(64).optional() }).optional()
}
