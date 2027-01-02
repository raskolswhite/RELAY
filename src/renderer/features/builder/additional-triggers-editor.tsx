import { useState } from 'react'
import { FolderOpen, Keyboard, Plus } from 'lucide-react'
import type { AppGroup, AppMatchMode, BatteryTrigger, FileEventTrigger, RuleTrigger, SystemEventName, SystemEventTrigger } from '../../../shared/types/domain'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { ScheduleDate } from '../../components/schedule-date'
import { AppPickerDialog } from './app-picker-dialog'
import { BatteryTriggerEditor } from './battery-trigger-editor'
import { PluginTriggerFields } from './plugin-fields'

interface Props {
  triggers: RuleTrigger[]
  combination: 'any' | 'all'
  batteryAvailable: boolean
  appGroups: AppGroup[]
  onChange: (triggers: RuleTrigger[]) => void
  onCombinationChange: (value: 'any' | 'all') => void
}

export function AdditionalTriggersEditor({ triggers, combination, batteryAvailable, appGroups, onChange, onCombinationChange }: Props): JSX.Element {
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const replace = (index: number, trigger: RuleTrigger): void => onChange(triggers.map((item, i) => i === index ? trigger : item))
  return (
    <section className="space-y-3" aria-label="Additional triggers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">More triggers</h3>
          <p className="text-xs text-muted-foreground">Choose whether any trigger can run the rule or every trigger must occur.</p>
        </div>
        <div className="flex items-center gap-2">
          {triggers.length > 0 && <Select value={combination} onValueChange={(value) => onCombinationChange(value as 'any' | 'all')}>
            <SelectTrigger className="w-36" aria-label="Trigger combination"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="any">Any trigger</SelectItem><SelectItem value="all">All triggers</SelectItem></SelectContent>
          </Select>}
          <Button variant="outline" size="sm" onClick={() => onChange([...triggers, { type: 'appOpens', exeName: 'app.exe' }])}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Add trigger
          </Button>
        </div>
      </div>
      {triggers.map((trigger, index) => (
        <div key={index} className="space-y-3 rounded-lg border p-3">
          <div className="flex items-center gap-2">
            <Select value={trigger.type} onValueChange={(type) => replace(index, createTrigger(type as RuleTrigger['type']))}>
              <SelectTrigger className="w-52" aria-label={`Additional trigger ${index + 1} type`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="appOpens">An app opens</SelectItem>
                <SelectItem value="appCloses">An app closes</SelectItem>
                <SelectItem value="time">A schedule is due</SelectItem>
                {batteryAvailable && <SelectItem value="battery">A battery event occurs</SelectItem>}
                <SelectItem value="systemEvent">A system event occurs</SelectItem>
                <SelectItem value="fileEvent">A file or folder changes</SelectItem>
                <SelectItem value="pluginEvent">A plug-in emits an event</SelectItem>
              </SelectContent>
            </Select>
            <HoldToDeleteButton aria-label={`Remove trigger ${index + 1}`} onDelete={() => onChange(triggers.filter((_, i) => i !== index))} />
          </div>
          {(trigger.type === 'appOpens' || trigger.type === 'appCloses') && <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid max-w-sm gap-1 text-xs text-muted-foreground">Match apps by
              <Select value={trigger.match?.mode ?? 'name'} onValueChange={(value) => {
                const mode = value as AppMatchMode
                const pattern = mode === 'name' ? trigger.exeName : mode === 'group' ? appGroups[0]?.id ?? '' : trigger.match?.pattern ?? ''
                replace(index, { ...trigger, match: { mode, pattern }, displayName: mode === 'group' ? appGroups.find((group) => group.id === pattern)?.name : trigger.displayName })
              }}>
                <SelectTrigger aria-label={`Trigger ${index + 1} app match field`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="name">Executable name</SelectItem><SelectItem value="path">Full path</SelectItem>
                  <SelectItem value="windowTitle">Window title</SelectItem><SelectItem value="commandLine">Command line</SelectItem>
                  <SelectItem value="appId">Store app ID</SelectItem><SelectItem value="group">App group</SelectItem>
                </SelectContent>
              </Select>
            </label>
            {trigger.match?.mode === 'group' ? <label className="grid max-w-sm gap-1 text-xs text-muted-foreground">Named app group
              <Select value={trigger.match.pattern} onValueChange={(pattern) => replace(index, { ...trigger, match: { mode: 'group', pattern }, displayName: appGroups.find((group) => group.id === pattern)?.name ?? trigger.displayName })}>
                <SelectTrigger aria-label={`Trigger ${index + 1} app group`}><SelectValue placeholder="Choose a group" /></SelectTrigger>
                <SelectContent>{appGroups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent>
              </Select>
            </label> : <label className="grid max-w-sm gap-1 text-xs text-muted-foreground">{trigger.match?.mode === 'appId' ? 'Store app ID (AUMID)' : 'App selector pattern'}
              <div className="flex gap-1.5">
                <Input value={trigger.match?.pattern ?? trigger.exeName} placeholder={trigger.match?.mode === 'appId' ? 'PackageFamilyName!AppId' : 'app*.exe'} aria-label={`Trigger ${index + 1} app pattern`} onChange={(event) => replace(index, { ...trigger, match: { mode: trigger.match?.mode ?? 'name', pattern: event.target.value } })} />
                <Button type="button" variant="outline" size="icon" aria-label={`Choose app for trigger ${index + 1}`} title="Choose app" onClick={() => setPickerIndex(index)}><FolderOpen className="h-4 w-4" aria-hidden /></Button>
              </div>
            </label>}
          </div>}
          {trigger.type === 'time' && <ScheduleDate trigger={trigger} onChange={(next) => replace(index, { ...next, cooldownSeconds: trigger.cooldownSeconds })} />}
          {trigger.type === 'battery' && <BatteryTriggerEditor trigger={trigger} onChange={(next) => replace(index, next)} />}
          {trigger.type === 'systemEvent' && <SystemEventFields trigger={trigger} onChange={(next) => replace(index, next)} />}
          {trigger.type === 'fileEvent' && <FileEventFields trigger={trigger} onChange={(next) => replace(index, next)} />}
          {trigger.type === 'pluginEvent' && <PluginTriggerFields trigger={trigger} onChange={(next) => replace(index, next)} />}
          <label className="grid max-w-xs gap-1 text-xs text-muted-foreground">
            Cooldown for this trigger (seconds)
            <Input type="number" min={0} max={86400} value={trigger.cooldownSeconds ?? 0} aria-label={`Trigger ${index + 1} cooldown`} onChange={(event) => replace(index, { ...trigger, cooldownSeconds: Number(event.target.value) })} />
          </label>
        </div>
      ))}
      {triggers.length === 0 && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">This rule has one trigger.</p>}
      <AppPickerDialog
        open={pickerIndex !== null}
        title="Choose an app trigger"
        onOpenChange={(open) => { if (!open) setPickerIndex(null) }}
        onPick={(picked) => {
          if (pickerIndex !== null) {
            const current = triggers[pickerIndex]
            if (current && (current.type === 'appOpens' || current.type === 'appCloses')) {
              const exeName = picked.path ? picked.path.replace(/^.*[\\/]/, '') : 'ApplicationFrameHost.exe'
              replace(pickerIndex, {
                ...current,
                exeName,
                exePath: picked.path || null,
                displayName: picked.displayName || exeName.replace(/\.exe$/i, ''),
                match: picked.appId ? { mode: 'appId', pattern: picked.appId } : undefined
              })
            }
          }
          setPickerIndex(null)
        }}
      />
    </section>
  )
}

function createTrigger(type: RuleTrigger['type']): RuleTrigger {
  if (type === 'time') return { type, mode: 'daily', time: '08:00' }
  if (type === 'battery') return defaultBatteryTrigger()
  if (type === 'systemEvent') return { type, event: 'wifiConnected' }
  if (type === 'fileEvent') return { type, folderPath: '', events: ['created'], pattern: '*', recursive: true, stableForSeconds: 2, ignoreTemporary: true }
  if (type === 'pluginEvent') return { type, pluginId: '', triggerId: '' }
  return { type, exeName: 'app.exe' }
}

const systemEventOptions: Array<{ value: SystemEventName; label: string }> = [
  { value: 'wifiConnected', label: 'Wi-Fi connects' }, { value: 'wifiDisconnected', label: 'Wi-Fi disconnects' },
  { value: 'wifiTrusted', label: 'A trusted Wi-Fi connects' }, { value: 'wifiUntrusted', label: 'An untrusted Wi-Fi connects' },
  { value: 'usbConnected', label: 'A USB device connects' }, { value: 'usbDisconnected', label: 'A USB device disconnects' },
  { value: 'locked', label: 'The PC locks' }, { value: 'unlocked', label: 'The PC unlocks' },
  { value: 'sleep', label: 'The PC goes to sleep' }, { value: 'resume', label: 'The PC resumes' },
  { value: 'idle', label: 'The PC has been idle' }, { value: 'active', label: 'The PC becomes active' },
  { value: 'signIn', label: 'A user signs in' }, { value: 'signOut', label: 'A user signs out' },
  { value: 'monitorConnected', label: 'A monitor connects' }, { value: 'monitorRemoved', label: 'A monitor disconnects' }
]

export function SystemEventFields({ trigger, onChange }: { trigger: SystemEventTrigger; onChange: (trigger: SystemEventTrigger) => void }): JSX.Element {
  const networkEvent = trigger.event.startsWith('wifi')
  const deviceEvent = trigger.event.startsWith('usb') || trigger.event.startsWith('monitor')
  return <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
    <label className="grid gap-1 text-xs text-muted-foreground">System event
      <Select value={trigger.event} onValueChange={(event) => {
        const nextEvent = event as SystemEventName
        onChange({
          ...trigger,
          event: nextEvent,
          idleMinutes: nextEvent === 'idle' ? trigger.idleMinutes ?? 5 : undefined,
          networkName: nextEvent.startsWith('wifi') && nextEvent !== 'wifiTrusted' && nextEvent !== 'wifiUntrusted' ? trigger.networkName : undefined,
          trustedNetworkNames: nextEvent === 'wifiTrusted' || nextEvent === 'wifiUntrusted' ? trigger.trustedNetworkNames : undefined,
          devicePattern: nextEvent.startsWith('usb') || nextEvent.startsWith('monitor') ? trigger.devicePattern : undefined
        })
      }}>
        <SelectTrigger aria-label="System event"><SelectValue /></SelectTrigger>
        <SelectContent>{systemEventOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>
    </label>
    {trigger.event === 'idle' && <label className="grid gap-1 text-xs text-muted-foreground">Idle duration (minutes)
      <Input type="number" min={1} max={1440} value={trigger.idleMinutes ?? 5} onChange={(event) => onChange({ ...trigger, idleMinutes: Number(event.target.value) })} />
    </label>}
    {networkEvent && trigger.event !== 'wifiTrusted' && trigger.event !== 'wifiUntrusted' && <label className="grid gap-1 text-xs text-muted-foreground">Optional network name filter
      <Input value={trigger.networkName ?? ''} placeholder="Any network" onChange={(event) => onChange({ ...trigger, networkName: event.target.value || undefined })} />
    </label>}
    {(trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted') && <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">Trusted Wi-Fi names (comma separated)
      <Input value={(trigger.trustedNetworkNames ?? []).join(', ')} placeholder="Home Wi-Fi, Office" onChange={(event) => onChange({ ...trigger, trustedNetworkNames: event.target.value.split(',').map((name) => name.trim()).filter(Boolean) })} />
    </label>}
    {deviceEvent && <label className="grid gap-1 text-xs text-muted-foreground">Optional device name pattern
      <Input value={trigger.devicePattern ?? ''} placeholder="Any device" onChange={(event) => onChange({ ...trigger, devicePattern: event.target.value || undefined })} />
    </label>}
    <p className="sm:col-span-2 text-xs text-muted-foreground">USB, monitor, and sign-in changes are polled every few seconds. Windows session policy can limit sign-in visibility.</p>
  </div>
}

export function FileEventFields({ trigger, onChange }: { trigger: FileEventTrigger; onChange: (trigger: FileEventTrigger) => void }): JSX.Element {
  const [manualOpen, setManualOpen] = useState(false)
  const toggleEvent = (eventName: FileEventTrigger['events'][number], checked: boolean): void => {
    const events = checked ? [...new Set([...trigger.events, eventName])] : trigger.events.filter((item) => item !== eventName)
    onChange({ ...trigger, events: events.length ? events : [eventName] })
  }
  const pickFolder = async (): Promise<void> => {
    const res = await window.api.folderPick()
    if (res.ok && res.data) onChange({ ...trigger, folderPath: res.data })
  }
  return <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
    <div className="space-y-2 sm:col-span-2">
      {trigger.folderPath.trim() ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-muted/20 p-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground">
              <FolderOpen className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{trigger.folderPath.replace(/^.*[\\/]/, '') || trigger.folderPath}</p>
              <p className="truncate text-[11px] text-muted-foreground" title={trigger.folderPath}>{trigger.folderPath}</p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void pickFolder()}>
            <FolderOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Change
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void pickFolder()}
          className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 px-3.5 py-3 text-left transition-all duration-150 hover:border-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <FolderOpen className="h-4 w-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">Choose a file or folder…</span>
            <span className="block truncate text-xs text-muted-foreground">Browse to it, then pick which changes start the rule.</span>
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={() => setManualOpen((open) => !open)}
        aria-expanded={manualOpen}
        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Keyboard className="h-3 w-3" aria-hidden />
        <span>{manualOpen ? 'Hide path' : 'Enter path manually'}</span>
      </button>
      {manualOpen && (
        <label className="grid gap-1 text-xs text-muted-foreground">
          Folder to watch
          <Input value={trigger.folderPath} placeholder="C:\\Users\\You\\Downloads" aria-label="Folder to watch" onChange={(event) => onChange({ ...trigger, folderPath: event.target.value })} />
        </label>
      )}
    </div>
    <label className="grid gap-1 text-xs text-muted-foreground">File name pattern
      <Input value={trigger.pattern} placeholder="*.pdf" onChange={(event) => onChange({ ...trigger, pattern: event.target.value || '*' })} />
    </label>
    <label className="grid gap-1 text-xs text-muted-foreground">Wait until the file is stable (seconds)
      <Input type="number" min={0} max={300} value={trigger.stableForSeconds} onChange={(event) => onChange({ ...trigger, stableForSeconds: Number(event.target.value) })} />
    </label>
    <fieldset className="flex flex-wrap gap-3 text-xs text-muted-foreground sm:col-span-2">
      <legend className="mb-1">Watch for</legend>
      {(['created', 'changed', 'deleted'] as const).map((eventName) => <label key={eventName} className="flex items-center gap-1.5 capitalize"><input type="checkbox" checked={trigger.events.includes(eventName)} onChange={(event) => toggleEvent(eventName, event.target.checked)} />{eventName}</label>)}
    </fieldset>
    <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={trigger.recursive} onChange={(event) => onChange({ ...trigger, recursive: event.target.checked })} />Include subfolders</label>
    <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={trigger.ignoreTemporary} onChange={(event) => onChange({ ...trigger, ignoreTemporary: event.target.checked })} />Ignore temporary files</label>
    <p className="sm:col-span-2 text-xs text-muted-foreground">Watch events are local to this PC. Use {`{file.path}`} in an action to reference the matching file.</p>
  </div>
}

function defaultBatteryTrigger(): BatteryTrigger {
  return {
    type: 'battery',
    thresholds: [{
      id: globalThis.crypto.randomUUID(), event: 'below', percent: 20, hysteresis: 5, onlyDischarging: false,
      alert: { message: 'Battery is at {battery.percent}%.', sound: 'system', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' } }
    }]
  }
}
