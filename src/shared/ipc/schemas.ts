import { z } from 'zod'
import { splitLegacyArgumentString } from '../utils/arguments'
import { parseWebhookEndpoint } from '../utils/webhook'
import type { RuleAction } from '../types/domain'

/** Zod schemas shared by the main process (IPC validation, import) and the renderer (forms). */

const exeNameRegex = /^[A-Za-z0-9 ._()\-[\]]+\.exe$/i

const ExeName = z.string().min(1).max(260).regex(exeNameRegex, 'Executable name must end with .exe')

const ExePath = z.string().min(1).max(1024)

export const Hotkey = z.string().trim().max(64).default('').refine((value) => {
  if (!value) return true
  const parts = value.split('+').map((part) => part.trim())
  if (parts.length < 2 || parts.some((part) => !part)) return false
  const modifiers = new Set(['ctrl', 'control', 'alt', 'shift', 'super', 'command', 'commandorcontrol'])
  const keys = parts.filter((part) => !modifiers.has(part.toLowerCase()))
  const modifierParts = parts.filter((part) => modifiers.has(part.toLowerCase())).map((part) => part.toLowerCase())
  return keys.length === 1 && modifierParts.length >= 1 && new Set(modifierParts).size === modifierParts.length && /^[a-z0-9]{1,20}$/i.test(keys[0])
}, 'Use a modifier and one key, such as Control+Alt+R')

const AppGroupsSchema = z.array(z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  selectors: z.array(z.object({
    mode: z.enum(['name', 'path', 'windowTitle', 'commandLine', 'appId']),
    pattern: z.string().trim().min(1).max(1024)
  })).min(1).max(100)
})).max(100).superRefine((groups, context) => {
  const seen = new Set<string>()
  groups.forEach((group, index) => {
    const key = group.name.toLocaleLowerCase()
    if (seen.has(key)) context.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'name'], message: 'App group names must be unique' })
    seen.add(key)
  })
})

export const AppTriggerSchema = z.object({
  type: z.enum(['appOpens', 'appCloses']),
  exeName: ExeName,
  exePath: z.string().nullable().optional(),
  displayName: z.string().nullable().optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  minimumOpenSeconds: z.number().int().min(0).max(86_400).optional(),
  match: z.object({
    mode: z.enum(['name', 'path', 'windowTitle', 'commandLine', 'appId', 'group']),
    pattern: z.string().trim().min(1).max(1024)
  }).optional()
})

const TimeZoneSchema = z.string().trim().min(1).max(100).optional().refine((timeZone) => {
  if (!timeZone) return true
  try { new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0)); return true } catch { return false }
}, 'Enter a valid IANA time zone, such as Europe/London')
function isCalendarDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
const TimeOfDaySchema = z.string().regex(/^\d{2}:\d{2}$/).refine((value) => {
  const [hour, minute] = value.split(':').map(Number)
  return hour < 24 && minute < 60
}, 'Enter a valid time of day')
function isLocalDateTimeOrIso(value: string): boolean {
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value)
  if (local) {
    if (!isCalendarDate(local[1])) return false
    const [hour, minute] = local[2].split(':').map(Number)
    return hour < 24 && minute < 60
  }
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) && Number.isFinite(Date.parse(value))
}
const ScheduleFields = {
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  timeZone: TimeZoneSchema,
  dateRange: z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, 'Enter a real calendar date').optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, 'Enter a real calendar date').optional()
  }).optional().superRefine((range, context) => {
    if (range?.startDate && range.endDate && range.startDate > range.endDate) context.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'End date must be on or after the start date' })
  }),
  catchUp: z.object({ enabled: z.boolean(), maxAgeMinutes: z.number().int().min(1).max(10_080) }).optional()
}

export const TimeTriggerSchema = z.union([
  z.object({ type: z.literal('time'), mode: z.literal('once'), at: z.string().refine(isLocalDateTimeOrIso, 'Enter a valid date and time'), ...ScheduleFields }),
  z.object({ type: z.literal('time'), mode: z.literal('daily'), time: TimeOfDaySchema, ...ScheduleFields }),
  z.object({ type: z.literal('time'), mode: z.literal('weekly'), weekdays: z.array(z.number().int().min(0).max(6)).min(1), time: TimeOfDaySchema, ...ScheduleFields }),
  z.object({ type: z.literal('time'), mode: z.literal('monthly'), day: z.number().int().min(1).max(31), lastDay: z.boolean().optional(), time: TimeOfDaySchema, ...ScheduleFields }),
  z.object({
    type: z.literal('time'), mode: z.literal('interval'), every: z.number().int().min(1).max(1440), unit: z.enum(['minutes', 'hours']),
    windowStart: TimeOfDaySchema.optional(), windowEnd: TimeOfDaySchema.optional(), ...ScheduleFields
  }).superRefine((trigger, context) => {
    if (trigger.unit === 'hours' && trigger.every > 24) context.addIssue({ code: z.ZodIssueCode.custom, path: ['every'], message: 'Hourly intervals cannot exceed 24 hours' })
    if ((trigger.windowStart === undefined) !== (trigger.windowEnd === undefined)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['windowEnd'], message: 'Set both window start and end, or leave both empty' })
    if (trigger.windowStart && trigger.windowEnd && trigger.windowStart === trigger.windowEnd) context.addIssue({ code: z.ZodIssueCode.custom, path: ['windowEnd'], message: 'Interval window must be longer than zero minutes' })
  }),
  z.object({ type: z.literal('time'), mode: z.enum(['sunrise', 'sunset']), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), offsetMinutes: z.number().int().min(-720).max(720).optional(), ...ScheduleFields })
])

const NotificationSoundSchema = z.union([z.enum(['system', 'none']), z.object({ customPath: z.string().min(1).max(1024) })])
const QuietHoursSchema = z.object({
  enabled: z.boolean(),
  start: TimeOfDaySchema,
  end: TimeOfDaySchema
})

export const BatteryTriggerSchema = z.object({
  type: z.literal('battery'),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  thresholds: z.array(z.object({
    id: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/),
    event: z.enum(['below', 'above', 'pluggedIn', 'unplugged', 'fullyCharged']),
    percent: z.number().int().min(1).max(100).optional(),
    onlyDischarging: z.boolean().default(false),
    hysteresis: z.number().int().min(0).max(25).default(5),
    repeatMinutes: z.number().int().min(1).max(1440).optional(),
    alert: z.object({
      title: z.string().max(200).optional(),
      message: z.string().min(1).max(2000),
      sound: NotificationSoundSchema,
      urgency: z.enum(['normal', 'persistent']),
      quietHours: QuietHoursSchema
    })
  }).superRefine((threshold, context) => {
    const isPercentEvent = threshold.event === 'below' || threshold.event === 'above'
    if (isPercentEvent && threshold.percent === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['percent'], message: 'A percent threshold is required for below and above events' })
    }
    if (!isPercentEvent && threshold.percent !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['percent'], message: 'Percent is only used by below and above events' })
    }
    if (threshold.onlyDischarging && !isPercentEvent) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['onlyDischarging'], message: 'Only while discharging is available for percent thresholds' })
    }
    if (threshold.repeatMinutes !== undefined && threshold.event !== 'below') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['repeatMinutes'], message: 'Repeat alerts are available only for below-threshold events' })
    }
  })).min(1).max(20)
})

export const SystemEventTriggerSchema = z.object({
  type: z.literal('systemEvent'),
  event: z.enum([
    'wifiConnected', 'wifiDisconnected', 'wifiTrusted', 'wifiUntrusted',
    'usbConnected', 'usbDisconnected', 'locked', 'unlocked', 'sleep', 'resume',
    'idle', 'active', 'signIn', 'signOut', 'monitorConnected', 'monitorRemoved'
  ]),
  networkName: z.string().trim().min(1).max(256).optional(),
  trustedNetworkNames: z.array(z.string().trim().min(1).max(256)).max(100).optional(),
  devicePattern: z.string().trim().min(1).max(256).optional(),
  idleMinutes: z.number().int().min(1).max(1440).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional()
}).superRefine((trigger, context) => {
  if (trigger.event === 'idle' && trigger.idleMinutes === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['idleMinutes'], message: 'Set how many minutes the PC must be idle' })
  }
  if (trigger.event !== 'idle' && trigger.idleMinutes !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['idleMinutes'], message: 'Idle minutes are only used by the idle event' })
  }
  const wifiEvent = trigger.event.startsWith('wifi')
  const trustedEvent = trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted'
  const deviceEvent = trigger.event.startsWith('usb') || trigger.event.startsWith('monitor')
  if (!wifiEvent && trigger.networkName !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['networkName'], message: 'Network names are only used by Wi-Fi events' })
  }
  if (!trustedEvent && trigger.trustedNetworkNames !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['trustedNetworkNames'], message: 'Trusted network lists are only used by trusted and untrusted Wi-Fi events' })
  }
  if (!deviceEvent && trigger.devicePattern !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['devicePattern'], message: 'Device patterns are only used by USB and monitor events' })
  }
  if ((trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted') && !trigger.trustedNetworkNames?.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['trustedNetworkNames'], message: 'Choose at least one trusted Wi-Fi name to define trusted and untrusted networks' })
  }
})

export const FileEventTriggerSchema = z.object({
  type: z.literal('fileEvent'),
  folderPath: z.string().trim().min(1).max(1024),
  events: z.array(z.enum(['created', 'changed', 'deleted'])).min(1).max(3),
  pattern: z.string().trim().min(1).max(1024).default('*'),
  recursive: z.boolean().default(true),
  stableForSeconds: z.number().int().min(0).max(300).default(0),
  ignoreTemporary: z.boolean().default(true),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional()
})

const PluginIdSchema = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9-_]{0,63}$/, 'Use lowercase letters, numbers, hyphens, or underscores')
const PluginFeatureIdSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)

export const PluginEventTriggerSchema = z.object({
  type: z.literal('pluginEvent'),
  pluginId: PluginIdSchema,
  triggerId: PluginFeatureIdSchema,
  cooldownSeconds: z.number().int().min(0).max(86_400).optional()
})

export const TriggerSchema = z.union([AppTriggerSchema, TimeTriggerSchema, BatteryTriggerSchema, SystemEventTriggerSchema, FileEventTriggerSchema, PluginEventTriggerSchema])

export const ConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('acPower'), connected: z.boolean() }),
  z.object({ type: z.literal('batteryLevel'), operator: z.enum(['above', 'below']), percent: z.number().int().min(0).max(100) }),
  z.object({ type: z.literal('timeWindow'), start: TimeOfDaySchema, end: TimeOfDaySchema, weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional() }),
  z.object({ type: z.literal('wifi'), connected: z.boolean(), name: z.string().trim().min(1).max(256).optional() }),
  z.object({ type: z.literal('appRunning'), running: z.boolean(), app: z.object({ mode: z.enum(['name', 'path', 'windowTitle', 'commandLine', 'appId', 'group']), pattern: z.string().trim().min(1).max(1024) }) }),
  z.object({ type: z.literal('modeActive'), modeId: z.string().min(1).max(120) }),
  z.object({ type: z.literal('idle'), operator: z.enum(['atLeast', 'lessThan']), minutes: z.number().int().min(1).max(1440) })
])

const ExecutionOptionsSchema = z.object({
  retryCount: z.number().int().min(0).max(10).optional(),
  timeoutMs: z.number().int().min(100).max(60 * 60 * 1000).nullable().optional(),
  failurePolicy: z.enum(['stop', 'continue', 'skipRest']).optional()
})

const ActionSchemaBase = z.union([
  z.object({
    type: z.literal('startApp'),
    exePath: ExePath,
    args: z.string().optional(),
    windowMode: z.enum(['normal', 'minimized', 'hidden']),
    runAsAdmin: z.boolean(),
    execution: ExecutionOptionsSchema.optional()
  }),
  z.object({
    type: z.literal('closeApp'),
    exeName: ExeName,
    appGroupId: z.string().uuid().optional(),
    mode: z.enum(['graceful', 'force']),
    runAsAdmin: z.boolean(),
    execution: ExecutionOptionsSchema.optional()
  }),
  z.object({
    type: z.literal('runCommand'),
    exePath: ExePath.regex(/\.(exe|bat|cmd|ps1|py|vbs)$/i, 'Choose an .exe, .bat, .cmd, .ps1, .py, or .vbs file'),
    args: z.array(z.string().max(4096)).max(128).default([]),
    workingDirectory: z.string().min(1).max(1024).optional(),
    windowMode: z.enum(['normal', 'minimized', 'hidden']).default('normal'),
    runAsAdmin: z.boolean(),
    execution: ExecutionOptionsSchema.optional()
  }),
  z.object({
    type: z.literal('wait'),
    seconds: z.number().int().min(1).max(60 * 60),
    execution: ExecutionOptionsSchema.optional()
  }),
  z.object({
    type: z.literal('notify'),
    text: z.string().min(1).max(2000),
    title: z.string().max(200).optional(),
    buttons: z.array(z.enum(['run', 'skip', 'snooze', 'undo', 'stop'])).max(5).optional(),
    execution: ExecutionOptionsSchema.optional()
  }),
  z.object({
    type: z.literal('systemAction'),
    operation: z.enum([
      'setPowerPlan', 'setVolume', 'setOutputMuted', 'setMicrophoneMuted', 'setDefaultAudioOutput', 'setDefaultAudioInput',
      'setBrightness', 'setTheme', 'setWallpaper', 'setDoNotDisturb', 'keepAwake', 'releaseKeepAwake',
      'lock', 'sleep', 'hibernate', 'shutdown', 'restart', 'cancelShutdown', 'setWifi', 'setBluetooth', 'setRefreshRate'
    ]),
    value: z.union([z.string().max(1024), z.number().finite(), z.boolean()]).optional(),
    target: z.string().max(1024).optional(),
    durationSeconds: z.number().int().min(1).max(86_400).optional(),
    countdownSeconds: z.number().int().min(0).max(86_400).optional(),
    runAsAdmin: z.boolean().default(false),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    const numeric = ['setVolume', 'setBrightness', 'setRefreshRate'].includes(action.operation)
    const boolean = ['setOutputMuted', 'setMicrophoneMuted', 'setDoNotDisturb', 'setWifi', 'setBluetooth'].includes(action.operation)
    const string = ['setPowerPlan', 'setDefaultAudioOutput', 'setDefaultAudioInput', 'setWallpaper'].includes(action.operation)
    if (numeric && (typeof action.value !== 'number' || action.value < 0 || (['setVolume', 'setBrightness'].includes(action.operation) && action.value > 100) || (action.operation === 'setRefreshRate' && action.value > 1000))) context.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Enter a value within the supported range for this setting' })
    if (boolean && typeof action.value !== 'boolean') context.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Choose on or off for this setting' })
    if (string && typeof action.value !== 'string') context.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Choose or enter a value for this setting' })
    if (action.operation === 'keepAwake' && !action.durationSeconds) context.addIssue({ code: z.ZodIssueCode.custom, path: ['durationSeconds'], message: 'Choose how long to keep the PC awake' })
    if (action.operation === 'setTheme' && !['light', 'dark', 'system'].includes(String(action.value))) context.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Choose light, dark, or system' })
    if (['shutdown', 'restart'].includes(action.operation) && action.countdownSeconds !== undefined && action.countdownSeconds < 30) context.addIssue({ code: z.ZodIssueCode.custom, path: ['countdownSeconds'], message: 'Use a cancelable countdown of at least 30 seconds' })
  }),
  z.object({
    type: z.literal('windowAction'),
    operation: z.enum(['showDesktop', 'minimize', 'maximize', 'restore', 'move', 'resize', 'snap', 'alwaysOnTop', 'openOnMonitor']),
    targetPid: z.number().int().positive().optional(),
    targetTitle: z.string().max(512).optional(),
    exePath: z.string().max(1024).optional(),
    args: z.array(z.string().max(4096)).max(128).optional(),
    monitorIndex: z.number().int().min(0).max(32).optional(),
    x: z.number().int().min(-32768).max(32768).optional(),
    y: z.number().int().min(-32768).max(32768).optional(),
    width: z.number().int().min(1).max(32768).optional(),
    height: z.number().int().min(1).max(32768).optional(),
    enabled: z.boolean().optional(),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    if (['move', 'snap'].includes(action.operation) && (action.x === undefined || action.y === undefined)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['x'], message: 'Set the window position' })
    if (action.operation === 'resize' && (action.width === undefined || action.height === undefined)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['width'], message: 'Set the window size' })
    if (action.operation === 'openOnMonitor' && (!action.exePath || action.monitorIndex === undefined)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['exePath'], message: 'Choose an app and monitor' })
    if (action.operation === 'alwaysOnTop' && action.enabled === undefined) context.addIssue({ code: z.ZodIssueCode.custom, path: ['enabled'], message: 'Choose whether the window should stay on top' })
  }),
  z.object({
    type: z.literal('processAction'),
    operation: z.enum(['pause', 'resume', 'setPriority', 'setCpuAffinity', 'trimMemory', 'terminateTree', 'closeGracefully', 'forceClose']),
    pid: z.number().int().positive().optional(),
    exeName: ExeName.optional(),
    priority: z.enum(['idle', 'belowNormal', 'normal', 'aboveNormal', 'high']).optional(),
    cpuCores: z.array(z.number().int().min(0).max(255)).max(256).optional(),
    timeoutMs: z.number().int().min(100).max(60_000).default(5000),
    runAsAdmin: z.boolean().default(false),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    if (!action.pid && !action.exeName) context.addIssue({ code: z.ZodIssueCode.custom, path: ['pid'], message: 'Choose a process ID or executable name' })
    if (action.cpuCores?.some((core) => core > 63)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['cpuCores'], message: 'CPU core numbers must be between 0 and 63' })
    if (action.operation === 'setPriority' && !action.priority) context.addIssue({ code: z.ZodIssueCode.custom, path: ['priority'], message: 'Choose a process priority' })
    if (action.operation === 'setCpuAffinity' && !action.cpuCores?.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['cpuCores'], message: 'Choose at least one CPU core' })
  }),
  z.object({
    type: z.literal('fileWebAction'),
    operation: z.enum(['openUrl', 'openPath', 'copy', 'move', 'recycle', 'backup', 'clearTemp', 'clipboard', 'appendLog', 'webhook']),
    sourcePath: z.string().max(4096).optional(),
    destinationPath: z.string().max(4096).optional(),
    pattern: z.string().max(512).optional(),
    text: z.string().max(32_768).optional(),
    method: z.enum(['POST', 'PUT']).optional(),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    if (['openUrl', 'openPath', 'copy', 'move', 'recycle', 'backup'].includes(action.operation) && !action.sourcePath) context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourcePath'], message: 'Choose a source path or URL' })
    if (['copy', 'move', 'backup'].includes(action.operation) && !action.destinationPath) context.addIssue({ code: z.ZodIssueCode.custom, path: ['destinationPath'], message: 'Choose a destination folder' })
    if (action.operation === 'appendLog' && (!action.destinationPath || !action.text)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['text'], message: 'Choose a log file and enter text to append' })
    if (action.operation === 'clipboard' && action.text === undefined) context.addIssue({ code: z.ZodIssueCode.custom, path: ['text'], message: 'Enter text for the clipboard' })
    if (action.operation === 'webhook' && (!action.sourcePath || !parseWebhookEndpoint(action.sourcePath))) context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourcePath'], message: 'Enter an HTTPS webhook URL. HTTP is allowed only for localhost testing.' })
    if (action.operation === 'webhook' && action.text === undefined) context.addIssue({ code: z.ZodIssueCode.custom, path: ['text'], message: 'Enter a webhook request body' })
  }),
  z.object({
    type: z.literal('promptAction'),
    operation: z.enum(['message', 'choice', 'speak', 'sendKeys', 'typeText']),
    title: z.string().max(200).optional(),
    text: z.string().min(1).max(2000),
    choices: z.array(z.string().trim().min(1).max(200)).min(2).max(8).optional(),
    resultVariable: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/).optional(),
    inputEnabled: z.boolean().default(false),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    if (action.operation === 'choice' && (!action.choices || action.choices.length < 2 || !action.resultVariable)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['choices'], message: 'Add at least two choices and a result variable' })
    if (['sendKeys', 'typeText'].includes(action.operation) && !action.inputEnabled) context.addIssue({ code: z.ZodIssueCode.custom, path: ['inputEnabled'], message: 'Keyboard input is off by default; explicitly opt in to enable it' })
  }),
  z.object({
    type: z.literal('flowAction'),
    operation: z.enum(['ifElse', 'repeat', 'waitUntil', 'stop', 'runRule', 'enterMode', 'leaveMode']),
    conditions: z.array(ConditionSchema).max(20).optional(),
    combination: z.enum(['any', 'all']).default('all'),
    thenActions: z.array(z.lazy(() => FullActionSchema)).max(100).optional(),
    elseActions: z.array(z.lazy(() => FullActionSchema)).max(100).optional(),
    repeatCount: z.number().int().min(1).max(1000).optional(),
    timeoutMs: z.number().int().min(100).max(60 * 60 * 1000).optional(),
    intervalMs: z.number().int().min(100).max(60_000).default(1000),
    ruleId: z.string().uuid().optional(),
    modeId: z.string().min(1).max(120).optional(),
    execution: ExecutionOptionsSchema.optional()
  }).superRefine((action, context) => {
    if (['ifElse', 'waitUntil'].includes(action.operation) && !action.conditions?.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['conditions'], message: 'Choose at least one condition' })
    if (action.operation === 'repeat' && (!action.repeatCount || !action.thenActions?.length)) context.addIssue({ code: z.ZodIssueCode.custom, path: ['thenActions'], message: 'Choose a repeat count and actions to repeat' })
    if (action.operation === 'waitUntil' && !action.timeoutMs) context.addIssue({ code: z.ZodIssueCode.custom, path: ['timeoutMs'], message: 'Set a wait-until timeout' })
    if (action.operation === 'runRule' && !action.ruleId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['ruleId'], message: 'Choose a rule to run' })
    if (['enterMode', 'leaveMode'].includes(action.operation) && !action.modeId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['modeId'], message: 'Choose a mode' })
    if (action.operation === 'ifElse' && !action.thenActions?.length && !action.elseActions?.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ['thenActions'], message: 'Add actions to at least one branch' })
  }),
  z.object({
    type: z.literal('pluginAction'),
    pluginId: PluginIdSchema,
    actionId: PluginFeatureIdSchema,
    params: z.record(z.union([z.string().max(4096), z.number().finite(), z.boolean()])).optional(),
    execution: ExecutionOptionsSchema.optional()
  })
])

/** Accept v1-v3 persisted runCommand shapes, but always expose an argv array. */
const FullActionSchema: z.ZodTypeAny = z.preprocess((input) => {
  return normalizeNestedAction(input, 0)
}, ActionSchemaBase)

export const ActionSchema = FullActionSchema as z.ZodType<RuleAction>

function normalizeNestedAction(input: unknown, depth: number): unknown {
  if (depth > 8) return { type: '__flowDepthExceeded' }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
  const action = input as Record<string, unknown>
  if (action.type === 'flowAction') {
    const normalizeList = (value: unknown): unknown => Array.isArray(value) ? value.map((item) => normalizeNestedAction(item, depth + 1)) : value
    return { ...action, thenActions: normalizeList(action.thenActions), elseActions: normalizeList(action.elseActions) }
  }
  if (action.type === 'runCommand') {
    const legacyArgs = typeof action.args === 'string' ? splitLegacyArgumentString(action.args) : action.args
    const windowMode = action.windowMode ?? (action.hideWindow === true ? 'hidden' : 'normal')
    const rest = { ...action }
    delete rest.hideWindow
    return { ...rest, args: legacyArgs ?? [], windowMode }
  }
  return input
}

export const RuleSchema = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean(),
  hotkey: Hotkey,
  trigger: TriggerSchema,
  additionalTriggers: z.array(TriggerSchema).max(10).default([]),
  triggerCombination: z.enum(['any', 'all']).default('any'),
  conditions: z.array(ConditionSchema).max(20).default([]),
  actions: z.array(ActionSchema).min(1),
  undoWhenClosed: z.boolean(),
  reverseCloseMode: z.enum(['graceful', 'force']),
  closeEvenIfNotStarted: z.boolean(),
  onCloseActions: z.array(ActionSchema),
  runIfAlreadyOpen: z.boolean(),
  approvalMode: z.enum(['automatic', 'ask']).default('automatic'),
  priority: z.number().int().min(-100).max(100).default(0),
  folderId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
  icon: z.string().max(40).nullable().optional(),
  color: z.string().regex(/^#[\da-fA-F]{6}$/).nullable().optional(),
  notificationOverride: z.object({
    sound: z.union([z.enum(['system', 'none']), z.object({ customPath: z.string().min(1).max(1024) })]),
    urgency: z.enum(['normal', 'persistent']),
    quietHours: z.object({ enabled: z.boolean(), start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }),
    buttons: z.array(z.enum(['run', 'skip', 'snooze', 'undo', 'stop'])).max(5)
  }).nullable().default(null)
})

export const RuleCreateSchema = RuleSchema.extend({
  source: z.enum(['manual', 'template', 'imported']).optional(),
  sourceRef: z.string().max(80).nullable().optional()
})

export const RuleTemplateDefinitionSchema = RuleSchema.pick({
  trigger: true,
  additionalTriggers: true,
  triggerCombination: true,
  conditions: true,
  actions: true,
  undoWhenClosed: true,
  reverseCloseMode: true,
  closeEvenIfNotStarted: true,
  onCloseActions: true,
  runIfAlreadyOpen: true
})

export const UserTemplateCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
  definition: RuleTemplateDefinitionSchema
})

export const RulePatchSchema = RuleSchema.partial()

export const ExportFileSchema = z.object({
  format: z.literal('relay-rules'),
  version: z.literal(1),
  rules: z.array(RuleSchema.extend({ id: z.string().optional() })),
  appGroups: AppGroupsSchema.default([])
})

export const RelayPackSchema = z.object({
  format: z.literal('relaypack'),
  version: z.literal(1),
  contents: z.object({
    rules: z.array(RuleSchema.extend({ id: z.string().uuid().optional() })).max(500).default([]),
    modes: z.array(z.object({ name: z.string().trim().min(1).max(120), description: z.string().max(500), actions: z.array(ActionSchema).min(1).max(32), hotkey: Hotkey.optional() })).max(100).default([]),
    templates: z.array(UserTemplateCreateSchema).max(200).default([]),
    appGroups: AppGroupsSchema.default([]),
    userVariables: z.array(z.object({ name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), type: z.enum(['text', 'path', 'number']), value: z.union([z.string().max(4096), z.number().finite()]) })).max(100).default([])
  }).strict()
}).strict()

export const OnboardingStateSchema = z.object({
  version: z.number().int().min(0).max(1000),
  status: z.enum(['not_started', 'in_progress', 'completed', 'skipped']),
  stepIndex: z.number().int().min(0).max(100),
  seenHints: z.array(z.string().min(1).max(120)).max(200),
  lastMode: z.enum(['first', 'refresher', 'whats_new']).nullable(),
  completedAt: z.number().int().positive().nullable(),
  showTips: z.boolean().default(true)
})

export const SettingsSchema = z.object({
  launchAtLogin: z.boolean(),
  autoUpdateEnabled: z.boolean().default(false),
  startMinimized: z.boolean(),
  theme: z.enum(['system', 'light', 'dark']),
  language: z.enum(['en', 'es']).default('en'),
  checkInterval: z.number().int().min(500).max(10000),
  closeDelay: z.number().int().min(1).max(30),
  notifyOnFire: z.boolean(),
  notifyOnFailure: z.boolean(),
  notifyOnPause: z.boolean(),
  logRetentionDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  allRulesPaused: z.boolean(),
  onboardingDone: z.boolean(),
  onboarding: OnboardingStateSchema.default({
    version: 1,
    status: 'not_started',
    stepIndex: 0,
    seenHints: [],
    lastMode: null,
    completedAt: null,
    showTips: true
  }),
  userVariables: z.array(z.object({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
    type: z.enum(['text', 'path', 'number']),
    value: z.union([z.string().max(4096), z.number().finite()])
  })).max(100),
  appGroups: AppGroupsSchema,
  notifications: z.object({
    sound: z.union([z.enum(['system', 'none']), z.object({ customPath: z.string().min(1).max(1024) })]),
    urgency: z.enum(['normal', 'persistent']),
    quietHours: z.object({ enabled: z.boolean(), start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }),
    buttons: z.array(z.enum(['run', 'skip', 'snooze', 'undo', 'stop'])).max(5)
  }),
  undoRecordMaxAgeHours: z.number().int().min(1).max(720),
  ruleFolders: z.array(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(60) })).max(100).default([]),
  globalPauseUntil: z.number().int().positive().nullable().default(null),
  dashboardWidgets: z.array(z.enum(['modes', 'rules', 'nextRun', 'battery', 'activity', 'health'])).max(6).default(['modes', 'rules', 'nextRun', 'battery', 'activity', 'health']),
  appearance: z.object({
    accent: z.string().regex(/^#[\da-fA-F]{6}$/).default('#5B88B2'),
    textScale: z.enum(['small', 'normal', 'large']).default('normal'),
    highContrast: z.boolean().default(false),
    reducedMotion: z.boolean().default(false),
    trayIconStyle: z.enum(['default', 'active', 'paused']).default('default')
  }).default({ accent: '#5B88B2', textScale: 'normal', highContrast: false, reducedMotion: false, trayIconStyle: 'default' }),
  shortcuts: z.record(z.string().max(40)).default({}),
  safeMode: z.boolean().default(false),
  consecutiveCrashes: z.number().int().min(0).max(1000).default(0),
  uncleanShutdown: z.boolean().default(false),
  apiEnabled: z.boolean().default(false),
  apiToken: z.string().regex(/^[a-f0-9]{64}$/).nullable().default(null),
  webhookEnabled: z.boolean().default(false)
})

export const PluginPermissionSchema = z.enum(['notifications', 'network', 'rules', 'triggers', 'storage', 'shell'])

export const PluginManifestSchema = z.object({
  id: PluginIdSchema,
  name: z.string().trim().min(1).max(100),
  version: z.string().trim().min(1).max(32).default('1.0.0'),
  author: z.string().trim().max(100).optional(),
  description: z.string().trim().min(1).max(500),
  entry: z.string().trim().min(1).max(200).optional(),
  homepage: z.string().trim().max(300).optional(),
  permissions: z.array(PluginPermissionSchema).max(6).default([]),
  actions: z.array(z.object({
    id: PluginFeatureIdSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(300).optional(),
    params: z.array(z.object({
      key: z.string().trim().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
      label: z.string().trim().min(1).max(100),
      type: z.enum(['text', 'number', 'boolean']),
      defaultValue: z.union([z.string().max(1024), z.number().finite(), z.boolean()]).optional(),
      placeholder: z.string().max(200).optional(),
      required: z.boolean().optional()
    })).max(20).optional()
  })).max(50).default([]),
  triggers: z.array(z.object({
    id: PluginFeatureIdSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(300).optional()
  })).max(50).default([]),
  commands: z.array(z.object({
    id: PluginFeatureIdSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(300).optional()
  })).max(50).default([]),
  code: z.string().max(512_000).optional()
})

export const PluginCreateSchema = z.object({
  manifest: PluginManifestSchema.omit({ entry: true, code: true }),
  code: z.string().min(1).max(512_000),
  enableAfterCreate: z.boolean().default(true)
})

export type SettingsInput = z.infer<typeof SettingsSchema>
export type RuleInput = z.infer<typeof RuleSchema>
export type ExportFile = z.infer<typeof ExportFileSchema>
export type ActionInput = z.infer<typeof ActionSchema>
