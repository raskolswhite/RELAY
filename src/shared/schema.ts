import { z } from 'zod'

/** Zod schemas shared by the main process (IPC validation, import) and the renderer (forms). */

const exeNameRegex = /^[A-Za-z0-9 ._()\-[\]]+\.exe$/i

const ExeName = z.string().min(1).max(260).regex(exeNameRegex, 'Executable name must end with .exe')

const ExePath = z.string().min(1).max(1024)

export const AppTriggerSchema = z.object({
  type: z.enum(['appOpens', 'appCloses']),
  exeName: ExeName,
  exePath: z.string().nullable().optional(),
  displayName: z.string().nullable().optional()
})

export const TimeTriggerSchema = z.discriminatedUnion('mode', [
  z.object({ type: z.literal('time'), mode: z.literal('once'), at: z.string().min(1) }),
  z.object({ type: z.literal('time'), mode: z.literal('daily'), time: z.string().regex(/^\d{2}:\d{2}$/) }),
  z.object({
    type: z.literal('time'),
    mode: z.literal('weekly'),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1),
    time: z.string().regex(/^\d{2}:\d{2}$/)
  })
])

export const TriggerSchema = z.union([AppTriggerSchema, TimeTriggerSchema])

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('startApp'),
    exePath: ExePath,
    args: z.string().optional(),
    windowMode: z.enum(['normal', 'minimized', 'hidden']),
    runAsAdmin: z.boolean()
  }),
  z.object({
    type: z.literal('closeApp'),
    exeName: ExeName,
    mode: z.enum(['graceful', 'force']),
    runAsAdmin: z.boolean()
  }),
  z.object({
    type: z.literal('runCommand'),
    exePath: ExePath,
    args: z.string().optional(),
    hideWindow: z.boolean().default(true),
    runAsAdmin: z.boolean()
  }),
  z.object({
    type: z.literal('wait'),
    seconds: z.number().int().min(1).max(60 * 60)
  }),
  z.object({
    type: z.literal('notify'),
    text: z.string().min(1).max(2000)
  })
])

export const RuleSchema = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean(),
  trigger: TriggerSchema,
  actions: z.array(ActionSchema).min(1),
  undoWhenClosed: z.boolean(),
  reverseCloseMode: z.enum(['graceful', 'force']),
  closeEvenIfNotStarted: z.boolean(),
  onCloseActions: z.array(ActionSchema),
  runIfAlreadyOpen: z.boolean()
})

export const RulePatchSchema = RuleSchema.partial()

export const ExportFileSchema = z.object({
  format: z.literal('relay-rules'),
  version: z.literal(1),
  rules: z.array(RuleSchema.extend({ id: z.string().optional() })).min(1)
})

export const SettingsSchema = z.object({
  launchAtLogin: z.boolean(),
  startMinimized: z.boolean(),
  theme: z.enum(['system', 'light', 'dark']),
  checkInterval: z.number().int().min(500).max(10000),
  closeDelay: z.number().int().min(1).max(30),
  notifyOnFire: z.boolean(),
  notifyOnFailure: z.boolean(),
  notifyOnPause: z.boolean(),
  logRetentionDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  allRulesPaused: z.boolean(),
  onboardingDone: z.boolean()
})

export type SettingsInput = z.infer<typeof SettingsSchema>
export type RuleInput = z.infer<typeof RuleSchema>
export type ExportFile = z.infer<typeof ExportFileSchema>
export type ActionInput = z.infer<typeof ActionSchema>
