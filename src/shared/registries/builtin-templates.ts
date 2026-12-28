import type { BuiltInTemplateDefinition, CreateModeInput, RuleAction, RuleTrigger, RuleCondition, RuleApprovalMode } from '../types/domain'

export type TemplateValues = Record<string, string | number>
export interface BuiltInTemplateChoice {
  id: string
  label: string
  enabled: boolean
  build: (values: TemplateValues) => RuleAction[]
}
export interface BuiltInTemplate extends BuiltInTemplateDefinition {
  choices: BuiltInTemplateChoice[]
  makeTrigger: (values: TemplateValues) => RuleTrigger
  makeConditions?: (values: TemplateValues) => RuleCondition[]
  undoWhenClosed?: boolean
}
export type BuiltInActivation =
  | { target: 'mode'; mode: CreateModeInput }
  | { target: 'rule'; rule: { name: string; enabled: true; trigger: RuleTrigger; conditions: RuleCondition[]; actions: RuleAction[]; undoWhenClosed: boolean; reverseCloseMode: 'graceful'; closeEvenIfNotStarted: false; onCloseActions: RuleAction[]; runIfAlreadyOpen: false; approvalMode: RuleApprovalMode; source: 'template'; sourceRef: string } }

const appSlot = (id: string, label = 'App'): BuiltInTemplate['slots'][number] => ({ id, label, type: 'app', required: true, help: 'Choose an executable from your installed or running apps.' })
const appGroupSlot = (id: string, label = 'App group'): BuiltInTemplate['slots'][number] => ({ id, label, type: 'appGroup', required: false, help: 'Optionally match any app in a saved app group.' })
const pathSlot = (id: string, label: string): BuiltInTemplate['slots'][number] => ({ id, label, type: 'path', required: true })
const timeSlot = (id = 'time'): BuiltInTemplate['slots'][number] => ({ id, label: 'Time', type: 'time', required: true, defaultValue: '08:00' })
const numberSlot = (id: string, label: string, value: number): BuiltInTemplate['slots'][number] => ({ id, label, type: 'number', required: true, defaultValue: value })
const nameOf = (input: string): string => input.replace(/^.*[\\/]/, '')
const notify = (text: string, title: string): RuleAction => ({ type: 'notify', text, title })
const theme = (value: 'light' | 'dark'): RuleAction => ({ type: 'systemAction', operation: 'setTheme', value })
const action = (id: string, label: string, enabled: boolean, build: BuiltInTemplateChoice['build']): BuiltInTemplateChoice => ({ id, label, enabled, build })
const appTrigger = (values: TemplateValues, type: 'appOpens' | 'appCloses' = 'appOpens'): RuleTrigger => {
  const path = String(values.app ?? '')
  return { type, exeName: nameOf(path), exePath: path, displayName: nameOf(path) }
}
const appOrGroupTrigger = (values: TemplateValues): RuleTrigger => values.appGroup
  ? { type: 'appOpens', exeName: 'group.exe', displayName: 'App group', match: { mode: 'group', pattern: String(values.appGroup) } }
  : appTrigger(values)
const dailyTrigger = (values: TemplateValues): RuleTrigger => ({ type: 'time', mode: 'daily', time: String(values.time ?? '08:00') })
const batteryTrigger = (percent: number, repeatMinutes?: number): RuleTrigger => ({
  type: 'battery',
  thresholds: [{
    id: 'battery-low', event: 'below', percent, onlyDischarging: true, hysteresis: 5, repeatMinutes,
    alert: { title: 'Relay battery alert', message: 'Battery is at {battery.percent}% with about {battery.minutes} minutes remaining.', sound: 'system', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' } }
  }]
})
const dailyAt = (values: TemplateValues, every = 1): RuleTrigger => every === 1
  ? dailyTrigger(values)
  : { type: 'time', mode: 'interval', every, unit: 'hours' }

const entries: BuiltInTemplate[] = [
  { id: 'game-mode', name: 'Game Mode', description: 'Switch to a focused, high-contrast setup while you play.', category: 'Gaming', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'dark-theme', label: 'Use Windows dark mode', enabled: true }], choices: [action('dark-theme', 'Use Windows dark mode', true, () => [theme('dark')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'streaming-recording-mode', name: 'Streaming and Recording Mode', description: 'Keep a consistent dark workspace while recording.', category: 'Gaming', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'dark-theme', label: 'Use Windows dark mode', enabled: true }], choices: [action('dark-theme', 'Use Windows dark mode', true, () => [theme('dark')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'launcher-companion', name: 'Launcher Companion', description: 'Start a selected app when its launcher or a saved app group opens.', category: 'Gaming', target: 'rule', slots: [appSlot('app', 'Launcher'), appGroupSlot('appGroup'), pathSlot('program', 'Program to start')], requirements: [], defaultActions: [{ id: 'start-program', label: 'Start the selected program', enabled: true }], choices: [action('start-program', 'Start the selected program', true, (v) => [{ type: 'startApp', exePath: String(v.program ?? ''), args: '', windowMode: 'normal', runAsAdmin: false }])], makeTrigger: appOrGroupTrigger },
  { id: 'creative-suite-prep', name: 'Creative Suite Prep', description: 'Prepare a calm dark workspace before creative work.', category: 'Work', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'dark-theme', label: 'Use Windows dark mode', enabled: true }], choices: [action('dark-theme', 'Use Windows dark mode', true, () => [theme('dark')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'deep-focus', name: 'Deep Focus', description: 'Switch Windows to dark mode for a focused session.', category: 'Work', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'dark-theme', label: 'Use Windows dark mode', enabled: true }], choices: [action('dark-theme', 'Use Windows dark mode', true, () => [theme('dark')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'meeting-mode', name: 'Meeting Mode', description: 'Mute your microphone for a meeting, then restore its previous state.', category: 'Work', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'mute-microphone', label: 'Mute the microphone', enabled: true }], choices: [action('mute-microphone', 'Mute the microphone', true, () => [{ type: 'systemAction', operation: 'setMicrophoneMuted', value: true }])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'presentation-mode', name: 'Presentation Mode', description: 'Use a light Windows theme during a presentation.', category: 'Work', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'light-theme', label: 'Use Windows light mode', enabled: true }], choices: [action('light-theme', 'Use Windows light mode', true, () => [theme('light')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '08:00' }) },
  { id: 'work-start', name: 'Work Start', description: 'Get a daily reminder at the time you choose.', category: 'Work', target: 'rule', slots: [timeSlot()], requirements: [], defaultActions: [{ id: 'reminder', label: 'Show a start-of-work reminder', enabled: true }], choices: [action('reminder', 'Show a start-of-work reminder', true, () => [notify('Your workday is ready when you are.', 'Work Start')])], makeTrigger: dailyTrigger },
  { id: 'work-end', name: 'Work End', description: 'Get an end-of-day reminder and optionally close one app after confirmation.', category: 'Work', target: 'rule', slots: [timeSlot(), appSlot('app', 'App to close')], requirements: [], defaultActions: [{ id: 'reminder', label: 'Show an end-of-work reminder', enabled: true }, { id: 'close-app', label: 'Ask before closing the selected app', enabled: false }], choices: [action('reminder', 'Show an end-of-work reminder', true, () => [notify('Your workday is complete.', 'Work End')]), action('close-app', 'Ask before closing the selected app', false, (v) => [{ type: 'processAction', operation: 'closeGracefully', exeName: nameOf(String(v.app ?? '')) }])], makeTrigger: dailyTrigger },
  { id: 'dev-environment', name: 'Dev Environment', description: 'Open your selected terminal or tool when a development app starts.', category: 'Work', target: 'rule', slots: [appSlot('app', 'Development app'), pathSlot('program', 'Program to start')], requirements: [], defaultActions: [{ id: 'start-program', label: 'Start the selected program', enabled: true }], choices: [action('start-program', 'Start the selected program', true, (v) => [{ type: 'startApp', exePath: String(v.program ?? ''), args: '', windowMode: 'normal', runAsAdmin: false }])], makeTrigger: appTrigger },
  { id: 'backup-on-close', name: 'Backup on Close', description: 'Copy a chosen folder to a backup location when an app closes.', category: 'Files', target: 'rule', slots: [appSlot('app', 'App to watch'), pathSlot('source', 'Folder to copy'), pathSlot('destination', 'Backup destination')], requirements: [], defaultActions: [{ id: 'backup', label: 'Copy the selected folder to the backup location', enabled: true }], choices: [action('backup', 'Copy the selected folder to the backup location', true, (v) => [{ type: 'fileWebAction', operation: 'backup', sourcePath: String(v.source ?? ''), destinationPath: String(v.destination ?? ''), pattern: '*' }])], makeTrigger: (v) => appTrigger(v, 'appCloses') },
  { id: 'vpn-sensitive-apps', name: 'VPN for Sensitive Apps', description: 'Start your chosen VPN app when a sensitive app opens and close only the VPN process Relay started.', category: 'Network', target: 'rule', slots: [appSlot('app', 'Sensitive app'), pathSlot('vpn', 'VPN program')], requirements: [], defaultActions: [{ id: 'start-vpn', label: 'Start the selected VPN', enabled: true }], choices: [action('start-vpn', 'Start the selected VPN', true, (v) => [{ type: 'startApp', exePath: String(v.vpn ?? ''), args: '', windowMode: 'normal', runAsAdmin: false }])], makeTrigger: appTrigger, undoWhenClosed: true },
  { id: 'public-wifi-safety', name: 'Public Wi-Fi Safety', description: 'Show a reminder whenever Wi-Fi connects so you can check your network protections.', category: 'Network', target: 'rule', slots: [], requirements: ['wifi'], defaultActions: [{ id: 'reminder', label: 'Show a network safety reminder', enabled: true }], choices: [action('reminder', 'Show a network safety reminder', true, () => [notify('Check that this network is trusted before continuing.', 'Public Wi-Fi Safety')])], makeTrigger: () => ({ type: 'systemEvent', event: 'wifiConnected' }) },
  { id: 'low-battery-saver', name: 'Low Battery Saver', description: 'Get a warning when battery drops below your threshold and append the reading to a log.', category: 'Battery', target: 'rule', slots: [numberSlot('percent', 'Warn below percent', 20), pathSlot('logFile', 'Battery log file')], requirements: ['battery'], defaultActions: [{ id: 'log', label: 'Append the battery reading to the selected log', enabled: true }], choices: [action('log', 'Append the battery reading to the selected log', true, (v) => [{ type: 'fileWebAction', operation: 'appendLog', destinationPath: String(v.logFile ?? ''), text: 'Battery below threshold: {battery.percent}% ({battery.minutes} minutes remaining)' }])], makeTrigger: (v) => batteryTrigger(Number(v.percent ?? 20)) },
  { id: 'battery-guardian', name: 'Battery Guardian', description: 'Repeat an alert while battery stays low and keep a log of each crossing.', category: 'Battery', target: 'rule', slots: [numberSlot('percent', 'Warn below percent', 20), numberSlot('repeat', 'Repeat every minutes', 30), pathSlot('logFile', 'Battery log file')], requirements: ['battery'], defaultActions: [{ id: 'log', label: 'Append the battery reading to the selected log', enabled: true }], choices: [action('log', 'Append the battery reading to the selected log', true, (v) => [{ type: 'fileWebAction', operation: 'appendLog', destinationPath: String(v.logFile ?? ''), text: 'Battery below threshold: {battery.percent}% ({battery.minutes} minutes remaining)' }])], makeTrigger: (v) => batteryTrigger(Number(v.percent ?? 20), Number(v.repeat ?? 30)) },
  { id: 'plugged-vs-battery', name: 'Plugged In vs On Battery', description: 'Receive the battery threshold alert when power is connected or removed and append each event to a log.', category: 'Battery', target: 'rule', slots: [pathSlot('logFile', 'Power state log file')], requirements: ['battery'], defaultActions: [{ id: 'log', label: 'Append power state changes to the selected log', enabled: true }], choices: [action('log', 'Append power state changes to the selected log', true, (v) => [{ type: 'fileWebAction', operation: 'appendLog', destinationPath: String(v.logFile ?? ''), text: 'Power state changed.' }])], makeTrigger: () => ({ type: 'battery', thresholds: [{ id: 'plugged', event: 'pluggedIn', alert: { message: 'Power connected.', sound: 'system', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' } } }, { id: 'unplugged', event: 'unplugged', alert: { message: 'Running on battery.', sound: 'system', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' } } }] }) },
  { id: 'weekly-cleanup', name: 'Weekly Cleanup', description: 'Review and recycle matching files in a folder on a weekly schedule.', category: 'Files', target: 'rule', slots: [timeSlot(), pathSlot('folder', 'Folder to clean')], requirements: [], defaultActions: [{ id: 'recycle', label: 'Preview and send matching files to the Recycle Bin', enabled: true }], choices: [action('recycle', 'Preview and send matching files to the Recycle Bin', true, (v) => [{ type: 'fileWebAction', operation: 'recycle', sourcePath: String(v.folder ?? ''), pattern: '*' }])], makeTrigger: (v) => ({ type: 'time', mode: 'weekly', weekdays: [0], time: String(v.time ?? '08:00') }) },
  { id: 'wellness-reminders', name: 'Wellness Reminders', description: 'Send a gentle reminder on a regular interval.', category: 'Wellbeing', target: 'rule', slots: [numberSlot('hours', 'Repeat every hours', 2)], requirements: [], defaultActions: [{ id: 'reminder', label: 'Show a wellness reminder', enabled: true }], choices: [action('reminder', 'Show a wellness reminder', true, () => [notify('Take a short break and stretch.', 'Wellness Reminder')])], makeTrigger: (v) => dailyAt(v, Number(v.hours ?? 2)) },
  { id: 'night-wind-down', name: 'Night Wind-Down', description: 'Use a dark Windows theme for your evening routine.', category: 'Wellbeing', target: 'mode', slots: [], requirements: [], defaultActions: [{ id: 'dark-theme', label: 'Use Windows dark mode', enabled: true }], choices: [action('dark-theme', 'Use Windows dark mode', true, () => [theme('dark')])], makeTrigger: () => ({ type: 'time', mode: 'daily', time: '20:00' }) },
  { id: 'shutdown-after-heavy-task', name: 'Shut Down After Heavy Task', description: 'Start a cancelable shutdown countdown when an app closes; Ask First is selected by default.', category: 'Work', target: 'rule', slots: [appSlot('app', 'App to watch')], requirements: [], defaultActions: [{ id: 'shutdown', label: 'Start a 2-minute cancelable shutdown countdown', enabled: false }], choices: [action('shutdown', 'Start a 2-minute cancelable shutdown countdown', false, () => [{ type: 'systemAction', operation: 'shutdown', countdownSeconds: 120 }])], makeTrigger: (v) => appTrigger(v, 'appCloses') }
]

export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = entries

export function createBuiltInActivation(
  templateId: string,
  values: TemplateValues,
  enabledChoiceIds: string[],
  approvalMode: RuleApprovalMode
): BuiltInActivation {
  const template = entries.find((entry) => entry.id === templateId)
  if (!template) throw new Error('Built-in template not found.')
  for (const slot of template.slots) {
    const value = values[slot.id]
    if (slot.required && (value === undefined || String(value).trim() === '')) throw new Error(`Fill in ${slot.label} to continue.`)
    if (value !== undefined && slot.type === 'number' && (!Number.isFinite(Number(value)) || Number(value) <= 0 || Number(value) > 10000)) throw new Error(`Enter a valid number for ${slot.label}.`)
    if (value !== undefined && slot.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value))) throw new Error(`Enter a valid time for ${slot.label}.`)
  }
  const allowedIds = new Set(template.choices.map((choice) => choice.id))
  if (enabledChoiceIds.some((id) => !allowedIds.has(id))) throw new Error('This template includes an unknown action choice.')
  const selected = new Set(enabledChoiceIds)
  const actions = template.choices.filter((choice) => selected.has(choice.id)).flatMap((choice) => choice.build(values))
  if (!actions.length) throw new Error('Turn on at least one action before activating this template.')
  if (template.target === 'mode') {
    return { target: 'mode', mode: { name: template.name, description: template.description, actions, sourceTemplateId: template.id } }
  }
  return {
    target: 'rule',
    rule: {
      name: template.name,
      enabled: true,
      trigger: template.makeTrigger(values),
      conditions: template.makeConditions?.(values) ?? [],
      actions,
      undoWhenClosed: template.undoWhenClosed ?? false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      approvalMode,
      source: 'template',
      sourceRef: template.id
    }
  }
}
