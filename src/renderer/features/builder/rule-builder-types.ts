import type {
  AppGroup,
  BatteryTrigger,
  NotificationOptions,
  RuleAction,
  RuleCondition,
  RuleFolder,
  RuleHistoryEntry,
  RuleTrigger
} from '@shared/types/domain'

export type WizardStepId = 'trigger' | 'actions' | 'guards' | 'polish' | 'review'

export interface WizardStepMeta {
  id: WizardStepId
  number: number
  title: string
  shortTitle: string
  subtitle: string
  optional?: boolean
}

export const WIZARD_STEPS: WizardStepMeta[] = [
  {
    id: 'trigger',
    number: 1,
    title: 'When should this run?',
    shortTitle: 'Trigger',
    subtitle: 'Pick one event or schedule to start this rule.'
  },
  {
    id: 'actions',
    number: 2,
    title: 'What should Relay do?',
    shortTitle: 'Actions',
    subtitle: 'Choose one or more steps to run in order.'
  },
  {
    id: 'guards',
    number: 3,
    title: 'Any extra conditions?',
    shortTitle: 'Guards',
    subtitle: 'Optional checks like Wi-Fi, power, or work hours.',
    optional: true
  },
  {
    id: 'polish',
    number: 4,
    title: 'Shortcuts, undo & style',
    shortTitle: 'Options',
    subtitle: 'Optional approval, reverse actions, hotkey, and look.',
    optional: true
  },
  {
    id: 'review',
    number: 5,
    title: 'Review, test & save',
    shortTitle: 'Review',
    subtitle: 'Preview safely or run once before turning it on.'
  }
]

export interface BuilderState {
  name: string
  enabled: boolean
  trigger: RuleTrigger
  additionalTriggers: RuleTrigger[]
  triggerCombination: 'any' | 'all'
  conditions: RuleCondition[]
  actions: RuleAction[]
  undoWhenClosed: boolean
  reverseCloseMode: 'graceful' | 'force'
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleAction[]
  runIfAlreadyOpen: boolean
  approvalMode: 'automatic' | 'ask'
  priority: number
  notificationOverride: NotificationOptions | null
  hotkey: string
  folderId: string | null
  tags: string[]
  icon: string | null
  color: string | null
}

export const DEFAULT_STATE: BuilderState = {
  name: '',
  enabled: false,
  trigger: { type: 'appOpens', exeName: '', exePath: null, displayName: null },
  additionalTriggers: [],
  triggerCombination: 'any',
  conditions: [],
  actions: [],
  undoWhenClosed: false,
  reverseCloseMode: 'graceful',
  closeEvenIfNotStarted: false,
  onCloseActions: [],
  runIfAlreadyOpen: false,
  approvalMode: 'automatic',
  priority: 0,
  notificationOverride: null,
  hotkey: '',
  folderId: null,
  tags: [],
  icon: null,
  color: null
}

export const DEFAULT_RULE_NOTIFICATIONS: NotificationOptions = {
  sound: 'system',
  urgency: 'normal',
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  buttons: []
}

export const DEFAULT_BATTERY_ALERT = {
  message: 'Battery is at {battery.percent}%.',
  sound: 'system' as const,
  urgency: 'normal' as const,
  quietHours: { enabled: false, start: '22:00', end: '07:00' }
}

export function defaultBatteryTrigger(): BatteryTrigger {
  return {
    type: 'battery',
    thresholds: [{
      id: globalThis.crypto.randomUUID(),
      event: 'below',
      percent: 20,
      hysteresis: 5,
      onlyDischarging: false,
      alert: { ...DEFAULT_BATTERY_ALERT }
    }]
  }
}

export function batteryThresholdLabel(event: BatteryTrigger['thresholds'][number]['event'], percent?: number): string {
  if (event === 'below') return `battery drops below ${percent ?? 20}%`
  if (event === 'above') return `battery rises above ${percent ?? 80}%`
  if (event === 'pluggedIn') return 'the charger is connected'
  if (event === 'unplugged') return 'the charger is disconnected'
  return 'the battery is fully charged'
}

export function triggerLabel(trigger: RuleTrigger): string {
  if (trigger.type === 'time') {
    if (trigger.mode === 'once') return `On ${trigger.at.replace('T', ' at ')}`
    if (trigger.mode === 'daily') return `Every day at ${trigger.time}`
    if (trigger.mode === 'weekly') return `On ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].filter((_, i) => trigger.weekdays.includes(i)).join(', ') || 'chosen days'} at ${trigger.time}`
    if (trigger.mode === 'monthly') return `Monthly on ${trigger.lastDay ? 'the last day' : `day ${trigger.day}`} at ${trigger.time}`
    if (trigger.mode === 'interval') return `Every ${trigger.every} ${trigger.unit}${trigger.windowStart ? ` between ${trigger.windowStart} and ${trigger.windowEnd}` : ''}`
    return `At ${trigger.mode === 'sunrise' ? 'sunrise' : 'sunset'}`
  }
  if (trigger.type === 'battery') return `Battery ${trigger.thresholds.map((threshold) => batteryThresholdLabel(threshold.event, threshold.percent)).join(' or ') || 'event'}`
  if (trigger.type === 'systemEvent') return `System event: ${trigger.event}`
  if (trigger.type === 'fileEvent') return `File ${trigger.events.join('/')} in ${trigger.folderPath || 'a folder'}`
  if (trigger.type === 'pluginEvent') return trigger.pluginId && trigger.triggerId ? `Plug-in ${trigger.pluginId} emits ${trigger.triggerId}` : 'A plug-in emits an event'
  if (trigger.match?.mode === 'group') return `${trigger.displayName || 'An app group'} ${trigger.type === 'appOpens' ? 'has an app open' : 'has an app close'}`
  if (trigger.match?.mode === 'appId') return `${trigger.displayName || 'Store app'} ${trigger.type === 'appOpens' ? 'opens' : 'closes'}`
  return `${trigger.displayName || trigger.exeName || 'An app'} ${trigger.type === 'appOpens' ? 'opens' : 'closes'}`
}

export function describeAction(a: RuleAction): string {
  switch (a.type) {
    case 'startApp': {
      const name = a.exePath ? a.exePath.replace(/^.*[\\/]/, '') : 'an app'
      if (a.windowMode === 'minimized') return `start ${name} minimized`
      if (a.windowMode === 'hidden') return `start ${name} hidden`
      return `start ${name}`
    }
    case 'closeApp':
      return `${a.mode === 'force' ? 'force close' : 'close'} ${a.exeName || 'an app'}`
    case 'runCommand':
      return `run ${a.exePath ? a.exePath.replace(/^.*[\\/]/, '') : 'a script'}`
    case 'wait':
      return `wait ${a.seconds}s`
    case 'notify':
      return a.text ? `notify "${a.text.slice(0, 28)}${a.text.length > 28 ? '…' : ''}"` : 'show a notification'
    case 'systemAction':
      return `${a.operation.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`
    case 'windowAction':
      return `window: ${a.operation}`
    case 'processAction':
      return `process: ${a.operation}${a.exeName ? ` ${a.exeName}` : ''}`
    case 'fileWebAction':
      return `file/web: ${a.operation}`
    case 'promptAction':
      return `prompt: ${a.operation}`
    case 'flowAction':
      return `flow: ${a.operation}`
    case 'pluginAction':
      return a.pluginId && a.actionId ? `plug-in: ${a.pluginId}.${a.actionId}` : 'plug-in action'
  }
}

export function sentence(s: BuilderState): string {
  const t = s.trigger
  const triggerNames = [t, ...s.additionalTriggers].map(triggerLabel)
  const when = s.additionalTriggers.length
    ? `${s.triggerCombination === 'all' ? 'When all of these happen' : 'When any of these happen'}: ${triggerNames.join('; ')}`
    : triggerNames[0]
  const conditions = s.conditions.length ? `, if ${s.conditions.length} condition${s.conditions.length === 1 ? '' : 's'} also pass` : ''
  const what = s.actions.length === 0 ? '…do nothing yet' : s.actions.map(describeAction).join(', then ')
  return `${when}${conditions}, ${what}.`
}

export function autoName(s: BuilderState): string {
  const t = s.trigger
  const first = s.actions[0]
  if (!first) return ''
  if (t.type === 'battery') return `When ${batteryThresholdLabel(t.thresholds[0]?.event ?? 'below', t.thresholds[0]?.percent)}`
  if (t.type === 'appOpens') {
    const target = first.type === 'startApp' ? first.exePath.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '') : first.type === 'closeApp' ? first.exeName.replace(/\.exe$/i, '') : first.type === 'runCommand' ? first.exePath.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '') : 'actions'
    return `When ${t.exeName.replace(/\.exe$/i, '') || 'app'} opens, ${first.type === 'startApp' ? `start ${target}` : first.type === 'closeApp' ? `close ${target}` : `run ${target}`}`
  }
  if (t.type === 'appCloses' && t.exeName) return `When ${t.exeName.replace(/\.exe$/i, '')} closes`
  return s.name
}

/** Prefer an explicit name; otherwise the sentence explains itself. */
export function effectiveName(s: BuilderState, nameTouched: boolean): string {
  if (nameTouched) return s.name.trim()
  return autoName(s) || s.name.trim()
}

export function isTriggerReady(trigger: RuleTrigger): boolean {
  if (trigger.type === 'appOpens' || trigger.type === 'appCloses') {
    if (trigger.match?.mode === 'group' || trigger.match?.mode === 'windowTitle' || trigger.match?.mode === 'commandLine' || trigger.match?.mode === 'appId') {
      return Boolean(trigger.match.pattern?.trim())
    }
    return Boolean(trigger.exeName.trim())
  }
  if (trigger.type === 'fileEvent') {
    return Boolean(trigger.folderPath.trim())
  }
  if (trigger.type === 'battery') {
    return trigger.thresholds.length > 0
  }
  if (trigger.type === 'pluginEvent') {
    return Boolean(trigger.pluginId.trim() && trigger.triggerId.trim())
  }
  return true
}

export function hasCustomOptions(s: BuilderState): boolean {
  return Boolean(
    s.undoWhenClosed ||
    s.runIfAlreadyOpen ||
    s.onCloseActions.length > 0 ||
    s.approvalMode === 'ask' ||
    s.hotkey.trim() ||
    s.folderId ||
    s.tags.length > 0 ||
    s.icon ||
    s.color ||
    s.priority !== 0 ||
    s.notificationOverride !== null
  )
}

export interface BuilderSharedProps {
  state: BuilderState
  setState: React.Dispatch<React.SetStateAction<BuilderState>>
  appGroups: AppGroup[]
  ruleFolders: RuleFolder[]
  batteryAvailable: boolean
  history: RuleHistoryEntry[]
}
