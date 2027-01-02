import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Copy, FolderOpen, Plus, Shield } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Textarea } from '../../components/ui/textarea'
import type { AppGroup, NotificationButton, PlatformActionCapabilities, RuleAction } from '../../../shared/types/domain'
import { unwrap } from '../../lib/ipc'
import { AppSlotControl } from './app-slot-control'
import { ConditionsEditor } from './conditions-editor'
import { actionHelp } from './action-help'
import { PluginActionFields } from './plugin-fields'

export type ActionGroup = 'main' | 'onClose'
type AppPickKind = 'startApp' | 'closeApp'

interface ActionListEditorProps {
  group: ActionGroup
  title: string
  actions: RuleAction[]
  appGroups: AppGroup[]
  appIconPaths?: Record<string, string>
  onChange: (actions: RuleAction[]) => void
  onPickApp: (group: ActionGroup, index: number, kind: AppPickKind) => void
  onPickProgram: (group: ActionGroup, index: number | null) => void
  onConfirmForce: (group: ActionGroup, index: number) => void
  allowPickers?: boolean
  showQuickAdd?: boolean
  depth?: number
}

const NOTIFICATION_BUTTONS: NotificationButton[] = ['run', 'skip', 'snooze', 'undo', 'stop']

const CAPABILITY_ACTION_TYPES = new Set<RuleAction['type']>([
  'systemAction',
  'windowAction',
  'processAction',
  'fileWebAction',
  'promptAction',
  'flowAction'
])

export function ActionListEditor({ group, title, actions, appGroups, appIconPaths = {}, onChange, onPickApp, onPickProgram, onConfirmForce, allowPickers = true, showQuickAdd = true, depth = 0 }: ActionListEditorProps): JSX.Element {
  const draggedIndex = useRef<number | null>(null)
  const [capabilities, setCapabilities] = useState<PlatformActionCapabilities | null>(null)
  const needsCapabilities = actions.some((action) => CAPABILITY_ACTION_TYPES.has(action.type))

  useEffect(() => {
    if (!needsCapabilities || capabilities !== null) return
    let active = true
    if (typeof window.api.actionCapabilities !== 'function') return () => { active = false }
    void window.api.actionCapabilities().then((result) => {
      if (active) setCapabilities(unwrap(result))
    }).catch(() => {
      if (active) setCapabilities({ systemAction: [], windowAction: [], processAction: [], fileWebAction: [], promptAction: [], flowAction: [] })
    })
    return () => { active = false }
  }, [needsCapabilities, capabilities])

  const update = (index: number, patch: Record<string, unknown>): void => {
    onChange(actions.map((action, current) => current === index ? { ...action, ...patch } as RuleAction : action))
  }
  const updateExecution = (index: number, patch: NonNullable<RuleAction['execution']>): void => {
    onChange(actions.map((action, current) => current === index
      ? { ...action, execution: { ...action.execution, ...patch } } as RuleAction
      : action))
  }
  const move = (from: number, to: number): void => {
    if (to < 0 || to >= actions.length || from === to) return
    const next = [...actions]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    onChange(next)
  }
  const add = (action: RuleAction): void => onChange([...actions, action])
  const duplicate = (index: number): void => {
    const copy = structuredClone(actions[index])
    const next = [...actions]
    next.splice(index + 1, 0, copy)
    onChange(next)
  }

  return (
    <section aria-label={title} className="space-y-3">
      {showQuickAdd && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
            <p className="text-xs text-muted-foreground">Edit each step, change its order, or duplicate it.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" onClick={() => add({ type: 'startApp', exePath: '', args: '', windowMode: 'normal', runAsAdmin: false })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Start app
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'closeApp', exeName: '', mode: 'graceful', runAsAdmin: false })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Close app
            </Button>
            <Button variant="outline" size="sm" onClick={() => onPickProgram(group, null)}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Program / script
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'wait', seconds: 5 })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Wait
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'notify', title: '', text: 'Your rule ran' })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Notify
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'systemAction', operation: 'setTheme', value: 'dark', runAsAdmin: false })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> System setting
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'windowAction', operation: 'showDesktop' })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Window / desktop
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'processAction', operation: 'pause', exeName: 'app.exe', timeoutMs: 5000, runAsAdmin: false })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Process control
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'fileWebAction', operation: 'openPath', sourcePath: '' })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> File / web
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'promptAction', operation: 'message', text: 'Ready?' })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Prompt / input
            </Button>
            <Button variant="outline" size="sm" disabled={depth >= 8} onClick={() => add({ type: 'flowAction', operation: 'stop' })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Flow control
            </Button>
            <Button variant="outline" size="sm" onClick={() => add({ type: 'pluginAction', pluginId: '', actionId: '', params: {} })}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Plug-in action
            </Button>
          </div>
        </div>
      )}

      {showQuickAdd && actions.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No actions yet. Add a step above.</p>}

      {actions.map((action, index) => (
        <div
          key={`${group}-${index}`}
          className="space-y-3 rounded-lg border bg-card p-3"
          draggable
          onDragStart={(event) => {
            draggedIndex.current = index
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', String(index))
          }}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            const from = draggedIndex.current ?? Number(event.dataTransfer.getData('text/plain'))
            move(from, index)
            draggedIndex.current = null
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto text-xs font-semibold uppercase tracking-wide text-muted-foreground">Step {index + 1} · {actionLabel(action)}</span>
            <Button variant="ghost" size="icon" aria-label={`Move ${title} step ${index + 1} up`} disabled={index === 0} onClick={() => move(index, index - 1)}><ChevronUp className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" aria-label={`Move ${title} step ${index + 1} down`} disabled={index === actions.length - 1} onClick={() => move(index, index + 1)}><ChevronDown className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" aria-label={`Duplicate ${title} step ${index + 1}`} onClick={() => duplicate(index)}><Copy className="h-4 w-4" /></Button>
            <HoldToDeleteButton aria-label={`Remove ${title} step ${index + 1}`} onDelete={() => onChange(actions.filter((_item, current) => current !== index))} />
          </div>

          <p className="text-xs text-muted-foreground">{actionHelp(action)}</p>

          {action.type === 'startApp' && (
            <div className="space-y-3">
              <AppSlotControl
                value={action.exePath}
                iconPath={action.exePath || null}
                emptyLabel="Choose an app to open…"
                emptyHint="Click a running or installed app, or browse for an .exe file."
                manualLabel="Executable path"
                manualPlaceholder="C:\Program Files\App\app.exe"
                inputAriaLabel={`Executable path for ${title} step ${index + 1}`}
                pickAriaLabel={`Choose app for ${title} step ${index + 1}`}
                allowPicker={allowPickers}
                onPick={() => onPickApp(group, index, 'startApp')}
                onChangeManual={(exePath) => update(index, { exePath })}
              />
              <div className="grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-xs">Arguments (optional)<Input value={action.args ?? ''} aria-label={`Arguments for ${title} step ${index + 1}`} onChange={(event) => update(index, { args: event.target.value })} /></label>
                <label className="grid gap-1 text-xs">Window mode
                  <Select value={action.windowMode} onValueChange={(windowMode) => update(index, { windowMode })}><SelectTrigger aria-label={`Window mode for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="normal">Normal</SelectItem><SelectItem value="minimized">Minimized</SelectItem><SelectItem value="hidden">Hidden</SelectItem></SelectContent></Select>
                </label>
                <AdminCheckbox checked={action.runAsAdmin} label={`Run ${title} step ${index + 1} as administrator`} onChange={(runAsAdmin) => update(index, { runAsAdmin })} />
              </div>
            </div>
          )}

          {action.type === 'closeApp' && (
            <div className="space-y-3">
              {!action.appGroupId ? (
                <AppSlotControl
                  value={action.exeName}
                  iconPath={appIconPaths[action.exeName.toLowerCase()] ?? null}
                  emptyLabel="Choose an app to close…"
                  emptyHint="Click a running or installed app, or enter its .exe name manually."
                  manualLabel="Executable name"
                  manualPlaceholder="e.g. discord.exe or chrome.exe"
                  inputAriaLabel={`Executable name for ${title} step ${index + 1}`}
                  pickAriaLabel={`Choose app to close for ${title} step ${index + 1}`}
                  allowPicker={allowPickers}
                  onPick={() => onPickApp(group, index, 'closeApp')}
                  onChangeManual={(exeName) => update(index, { exeName })}
                />
              ) : (
                <p className="rounded-lg border bg-muted/20 p-2.5 text-xs text-muted-foreground">Relay will close every currently running app that matches this group, with the selected safety and close behavior.</p>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-xs">Close target
                  <Select value={action.appGroupId ?? 'single'} onValueChange={(value) => update(index, value === 'single' ? { appGroupId: undefined, exeName: action.exeName || '' } : { appGroupId: value, exeName: 'group.exe' })}>
                    <SelectTrigger aria-label={`Close target for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="single">One app</SelectItem>{appGroups.map((appGroup) => <SelectItem key={appGroup.id} value={appGroup.id}>Any running app in {appGroup.name}</SelectItem>)}</SelectContent>
                  </Select>
                </label>
                <label className="grid gap-1 text-xs">Close behavior
                  <Select value={action.mode} onValueChange={(mode) => mode === 'force' ? onConfirmForce(group, index) : update(index, { mode: 'graceful' })}><SelectTrigger aria-label={`Close behavior for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="graceful">Close gracefully</SelectItem><SelectItem value="force">Force close (asks first)</SelectItem></SelectContent></Select>
                </label>
                <AdminCheckbox checked={action.runAsAdmin} label={`Run ${title} step ${index + 1} as administrator`} onChange={(runAsAdmin) => update(index, { runAsAdmin })} />
              </div>
            </div>
          )}

          {action.type === 'runCommand' && (
            <div className="grid gap-3">
              <label className="grid gap-1 text-xs">Program or script path
                <div className="flex gap-2"><Input value={action.exePath} aria-label={`Program path for ${title} step ${index + 1}`} onChange={(event) => update(index, { exePath: event.target.value })} />{allowPickers && <Button variant="outline" size="icon" aria-label={`Browse program for ${title} step ${index + 1}`} onClick={() => onPickProgram(group, index)}><FolderOpen className="h-4 w-4" /></Button>}</div>
              </label>
              <div className="space-y-2">
                <div className="flex items-center justify-between"><span className="text-xs font-medium">Arguments</span><Button variant="ghost" size="sm" onClick={() => update(index, { args: [...action.args, ''] })}><Plus className="mr-1 h-3.5 w-3.5" /> Add argument</Button></div>
                {action.args.map((arg, argIndex) => (
                  <div key={argIndex} className="flex gap-2"><Input value={arg} aria-label={`Argument ${argIndex + 1} for ${title} step ${index + 1}`} onChange={(event) => update(index, { args: action.args.map((value, current) => current === argIndex ? event.target.value : value) })} /><HoldToDeleteButton aria-label={`Remove argument ${argIndex + 1} for ${title} step ${index + 1}`} onDelete={() => update(index, { args: action.args.filter((_value, current) => current !== argIndex) })} /></div>
                ))}
                <p className="text-xs text-muted-foreground">Each row is one argument. Relay passes the list directly to the program.</p>
              </div>
              <label className="grid gap-1 text-xs">Working folder (optional)<Input value={action.workingDirectory ?? ''} aria-label={`Working folder for ${title} step ${index + 1}`} onChange={(event) => update(index, { workingDirectory: event.target.value || undefined })} /></label>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-xs">Window mode<Select value={action.windowMode} onValueChange={(windowMode) => update(index, { windowMode })}><SelectTrigger aria-label={`Window mode for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="normal">Normal</SelectItem><SelectItem value="minimized">Minimized</SelectItem><SelectItem value="hidden">Hidden</SelectItem></SelectContent></Select></label>
                <AdminCheckbox checked={action.runAsAdmin} label={`Run ${title} step ${index + 1} as administrator`} onChange={(runAsAdmin) => update(index, { runAsAdmin })} />
              </div>
            </div>
          )}

          {action.type === 'wait' && <label className="grid max-w-xs gap-1 text-xs">Seconds<Input type="number" min={1} max={3600} value={action.seconds} aria-label={`Wait seconds for ${title} step ${index + 1}`} onChange={(event) => update(index, { seconds: Number(event.target.value) })} /></label>}

          {action.type === 'notify' && (
            <div className="grid gap-3 md:grid-cols-2">
              <label className="grid gap-1 text-xs">Title (optional)<Input value={action.title ?? ''} aria-label={`Notification title for ${title} step ${index + 1}`} onChange={(event) => update(index, { title: event.target.value || undefined })} /></label>
              <label className="grid gap-1 text-xs">Message<Input value={action.text} aria-label={`Notification message for ${title} step ${index + 1}`} onChange={(event) => update(index, { text: event.target.value })} /></label>
              <fieldset className="md:col-span-2"><legend className="mb-1 text-xs">Buttons</legend><div className="flex flex-wrap gap-3">{NOTIFICATION_BUTTONS.map((button) => <label key={button} className="flex items-center gap-1.5 text-xs"><Checkbox checked={(action.buttons ?? []).includes(button)} onCheckedChange={(checked) => update(index, { buttons: checked ? [...new Set([...(action.buttons ?? []), button])] : (action.buttons ?? []).filter((value) => value !== button) })} />{button}</label>)}</div></fieldset>
            </div>
          )}

          {action.type === 'systemAction' && <SystemActionFields action={action} title={title} index={index} update={update} operations={capabilities?.systemAction ?? null} powerPlans={capabilities?.powerPlans ?? []} wifiAdapters={capabilities?.wifiAdapters ?? []} bluetoothRadios={capabilities?.bluetoothRadios ?? []} refreshDisplays={capabilities?.refreshDisplays ?? []} />}
          {action.type === 'windowAction' && <WindowActionFields action={action} title={title} index={index} update={update} operations={capabilities?.windowAction ?? null} displays={capabilities?.displays ?? []} />}
          {action.type === 'processAction' && <ProcessActionFields action={action} title={title} index={index} update={update} operations={capabilities?.processAction ?? null} />}
          {action.type === 'fileWebAction' && <FileWebActionFields action={action} title={title} index={index} update={update} operations={capabilities?.fileWebAction ?? null} />}
          {action.type === 'promptAction' && <PromptActionFields action={action} title={title} index={index} update={update} operations={capabilities?.promptAction ?? null} />}
          {action.type === 'flowAction' && <FlowActionFields action={action} title={title} index={index} update={update} group={group} appGroups={appGroups} depth={depth} operations={capabilities?.flowAction ?? null} />}
          {action.type === 'pluginAction' && <PluginActionFields action={action} title={title} index={index} update={update} />}

          <details className="rounded-md bg-muted/30 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Retry, timeout, and failure behavior</summary>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs">Retry count<Input className="h-8 w-24" type="number" min={0} max={10} value={action.execution?.retryCount ?? 0} aria-label={`Retry count for ${title} step ${index + 1}`} onChange={(event) => updateExecution(index, { retryCount: Number(event.target.value) })} /></label>
              <label className="grid gap-1 text-xs">{action.type === 'runCommand' ? 'Timeout (seconds, default 60)' : 'Timeout (seconds)'}<Input className="h-8 w-32" type="number" min={action.type === 'runCommand' ? 1 : 0} max={3600} value={action.execution?.timeoutMs == null ? (action.type === 'runCommand' ? 60 : '') : action.execution.timeoutMs / 1000} aria-label={`Timeout for ${title} step ${index + 1}`} onChange={(event) => updateExecution(index, { timeoutMs: event.target.value === '' ? (action.type === 'runCommand' ? 60_000 : null) : Number(event.target.value) * 1000 })} /></label>
              <label className="grid gap-1 text-xs">If this action fails<Select value={action.execution?.failurePolicy ?? 'stop'} onValueChange={(failurePolicy) => updateExecution(index, { failurePolicy: failurePolicy as 'stop' | 'continue' | 'skipRest' })}><SelectTrigger className="h-8 w-44" aria-label={`Failure choice for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="stop">Stop the rule</SelectItem><SelectItem value="continue">Continue to next</SelectItem><SelectItem value="skipRest">Skip the rest</SelectItem></SelectContent></Select></label>
            </div>
            {action.type === 'runCommand' && <p className="mt-2 text-xs text-muted-foreground">Scripts wait up to 60 seconds by default, then Relay stops the process tree. The most recent 64 KB of output and exit code are saved to Activity.</p>}
          </details>
        </div>
      ))}
    </section>
  )
}

function actionLabel(action: RuleAction): string {
  if (action.type === 'runCommand') return 'Program / script'
  if (action.type === 'startApp') return 'Start app'
  if (action.type === 'closeApp') return 'Close app'
  if (action.type === 'wait') return 'Wait'
  if (action.type === 'notify') return 'Notification'
  if (action.type === 'systemAction') return 'System setting'
  if (action.type === 'windowAction') return 'Window / desktop'
  if (action.type === 'processAction') return 'Process control'
  if (action.type === 'fileWebAction') return 'File / web'
  if (action.type === 'promptAction') return 'Prompt / input'
  if (action.type === 'pluginAction') return 'Plug-in action'
  return 'Flow control'
}

type FieldAction = Extract<RuleAction, { type: 'systemAction' | 'windowAction' | 'processAction' | 'fileWebAction' | 'promptAction' | 'flowAction' }>
type FieldUpdater = (index: number, patch: Record<string, unknown>) => void
type FieldProps<Action extends FieldAction> = {
  action: Action
  title: string
  index: number
  update: FieldUpdater
  operations: string[] | null
  powerPlans?: NonNullable<PlatformActionCapabilities['powerPlans']>
  displays?: NonNullable<PlatformActionCapabilities['displays']>
  wifiAdapters?: NonNullable<PlatformActionCapabilities['wifiAdapters']>
  bluetoothRadios?: NonNullable<PlatformActionCapabilities['bluetoothRadios']>
  refreshDisplays?: NonNullable<PlatformActionCapabilities['refreshDisplays']>
}

function OperationSelect({ value, values, label, onChange }: { value: string; values: string[]; label: string; onChange: (value: string) => void }): JSX.Element {
  const selected = values.includes(value) ? value : values[0] ?? ''
  return <label className="grid gap-1 text-xs">{label}<Select value={selected} onValueChange={onChange} disabled={values.length === 0}><SelectTrigger><SelectValue placeholder="No supported operation" /></SelectTrigger><SelectContent>{values.map((item) => <SelectItem key={item} value={item}>{item.replace(/([a-z])([A-Z])/g, '$1 $2')}</SelectItem>)}</SelectContent></Select></label>
}

function UnsupportedOperation({ operation }: { operation: string }): JSX.Element {
  return <p role="status" className="text-xs text-warning">Saved operation “{operation}” is unavailable on this PC. Choose a supported operation above before saving this rule.</p>
}

function SystemActionFields({ action, title, index, update, operations, powerPlans = [], wifiAdapters = [], bluetoothRadios = [], refreshDisplays = [] }: FieldProps<Extract<RuleAction, { type: 'systemAction' }>>): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="System operation" onChange={(operation) => update(index, { operation, value: operation === 'setTheme' ? 'dark' : operation === 'setRefreshRate' ? refreshDisplays[0]?.currentHz : ['setOutputMuted', 'setMicrophoneMuted', 'setWifi', 'setBluetooth'].includes(operation) ? false : undefined, ...(operation === 'setRefreshRate' ? { target: refreshDisplays[0]?.id } : {}) })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported system settings…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  const bool = ['setOutputMuted', 'setMicrophoneMuted', 'setDoNotDisturb', 'setWifi', 'setBluetooth'].includes(action.operation)
  const numeric = ['setVolume', 'setBrightness', 'setRefreshRate'].includes(action.operation)
  const valueLabel = action.operation === 'setPowerPlan' ? 'Windows power-plan GUID'
    : action.operation === 'setWallpaper' ? 'Wallpaper image path'
      : action.operation === 'setTheme' ? 'Windows appearance'
        : action.operation === 'setDefaultAudioOutput' || action.operation === 'setDefaultAudioInput' ? 'Audio device identifier'
          : 'Value'
  const boolLabel = action.operation === 'setOutputMuted' || action.operation === 'setMicrophoneMuted' ? 'Mute state' : action.operation === 'setWifi' || action.operation === 'setBluetooth' ? 'Radio state' : 'Value'
  const radioTargets = action.operation === 'setWifi' ? wifiAdapters.map((adapter) => ({ id: adapter.id, name: adapter.name })) : action.operation === 'setBluetooth' ? bluetoothRadios : []
  return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    {bool ? <label className="grid gap-1 text-xs">{boolLabel}<Select value={String(typeof action.value === 'boolean' ? action.value : false)} onValueChange={(value) => update(index, { value: value === 'true' })}><SelectTrigger aria-label={`System value for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent>{boolLabel === 'Mute state' ? <><SelectItem value="true">Muted</SelectItem><SelectItem value="false">Unmuted</SelectItem></> : boolLabel === 'Radio state' ? <><SelectItem value="true">Enabled</SelectItem><SelectItem value="false">Disabled</SelectItem></> : <><SelectItem value="true">On / enabled</SelectItem><SelectItem value="false">Off / disabled</SelectItem></>}</SelectContent></Select></label>
      : action.operation === 'setRefreshRate' && refreshDisplays.length > 0 ? <><label className="grid gap-1 text-xs">Display<Select value={refreshDisplays.some((display) => display.id === action.target) ? action.target : refreshDisplays[0].id} onValueChange={(target) => { const selected = refreshDisplays.find((display) => display.id === target); update(index, { target, value: selected?.currentHz }) }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{refreshDisplays.map((display) => <SelectItem key={display.id} value={display.id}>{display.name}</SelectItem>)}</SelectContent></Select></label><label className="grid gap-1 text-xs">Refresh rate (Hz)<Select value={String(typeof action.value === 'number' ? action.value : (refreshDisplays.find((display) => display.id === action.target) ?? refreshDisplays[0]).currentHz)} onValueChange={(value) => update(index, { value: Number(value) })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(refreshDisplays.find((display) => display.id === action.target) ?? refreshDisplays[0]).rates.map((rate) => <SelectItem key={rate} value={String(rate)}>{rate} Hz</SelectItem>)}</SelectContent></Select></label></>
        : numeric ? <label className="grid gap-1 text-xs">{action.operation === 'setVolume' ? 'Output volume (%)' : action.operation === 'setBrightness' ? 'Brightness (%)' : 'Refresh rate (Hz)'}<Input type="number" min={0} max={action.operation === 'setVolume' || action.operation === 'setBrightness' ? 100 : 1000} value={typeof action.value === 'number' ? action.value : ''} onChange={(event) => update(index, { value: Number(event.target.value) })} /></label>
      : action.operation === 'setPowerPlan' && powerPlans.length > 0
        ? <label className="grid gap-1 text-xs">Windows power plan<Select value={typeof action.value === 'string' && powerPlans.some((plan) => plan.guid === action.value) ? action.value : powerPlans[0].guid} onValueChange={(value) => update(index, { value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{powerPlans.map((plan) => <SelectItem key={plan.guid} value={plan.guid}>{plan.name}</SelectItem>)}</SelectContent></Select></label>
        : <label className="grid gap-1 text-xs">{valueLabel}<Input value={typeof action.value === 'string' ? action.value : ''} onChange={(event) => update(index, { value: event.target.value })} /></label>}
    {action.operation === 'setBrightness' && <label className="grid gap-1 text-xs">Display instance name (optional)<Input value={action.target ?? ''} placeholder="Blank applies to supported displays" onChange={(event) => update(index, { target: event.target.value || undefined })} /></label>}
    {(action.operation === 'setWifi' || action.operation === 'setBluetooth') && <label className="grid gap-1 text-xs">{action.operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'}<Select value={radioTargets.some((item) => item.id === action.target) ? action.target : radioTargets[0]?.id ?? ''} onValueChange={(target) => update(index, { target })} disabled={radioTargets.length === 0}><SelectTrigger><SelectValue placeholder="No supported radio detected" /></SelectTrigger><SelectContent>{radioTargets.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></label>}
    {['keepAwake', 'shutdown', 'restart'].includes(action.operation) && <label className="grid gap-1 text-xs">Duration / countdown seconds<Input type="number" min={1} max={86400} value={action.operation === 'keepAwake' ? action.durationSeconds ?? '' : action.countdownSeconds ?? ''} onChange={(event) => update(index, action.operation === 'keepAwake' ? { durationSeconds: Number(event.target.value) } : { countdownSeconds: Number(event.target.value) })} /></label>}
    {['setPowerPlan', 'setWifi', 'setBluetooth'].includes(action.operation) && <AdminCheckbox checked={action.runAsAdmin ?? false} label={`Run ${title} step ${index + 1} with administrator approval`} onChange={(runAsAdmin) => update(index, { runAsAdmin })} />}
    <p className="text-xs text-muted-foreground md:col-span-2">Relay only shows settings, radios, and display rates detected on this PC. Radio changes may disconnect devices and can require administrator approval. Refresh-rate changes use a Windows-tested mode and can briefly disrupt the display. Shutdown and restart use a cancelable Windows countdown.</p>
  </div>
}

function WindowActionFields({ action, index, update, operations, displays = [] }: FieldProps<Extract<RuleAction, { type: 'windowAction' }>>): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="Window operation" onChange={(operation) => update(index, { operation })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported window operations…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    {action.operation !== 'openOnMonitor' && <><label className="grid gap-1 text-xs">Other app window title (exact, optional)<Input value={action.targetTitle ?? ''} onChange={(event) => update(index, { targetTitle: event.target.value || undefined })} /></label><label className="grid gap-1 text-xs">Other app process ID (optional)<Input type="number" min={1} value={action.targetPid ?? ''} onChange={(event) => update(index, { targetPid: Number(event.target.value) || undefined })} /></label></>}
    {action.operation === 'openOnMonitor' && <><label className="grid gap-1 text-xs">App path<Input value={action.exePath ?? ''} onChange={(event) => update(index, { exePath: event.target.value })} /></label>{displays.length > 0 ? <label className="grid gap-1 text-xs">Display<Select value={String(action.monitorIndex ?? displays[0].index)} onValueChange={(value) => update(index, { monitorIndex: Number(value) })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{displays.map((display) => <SelectItem key={display.index} value={String(display.index)}>{display.label}</SelectItem>)}</SelectContent></Select></label> : <label className="grid gap-1 text-xs">Display number<Input type="number" min={1} max={32} value={(action.monitorIndex ?? 0) + 1} onChange={(event) => update(index, { monitorIndex: Math.max(0, Number(event.target.value) - 1) })} /></label>}<label className="grid gap-1 text-xs md:col-span-2">Arguments (one per line)<Textarea value={(action.args ?? []).join('\n')} onChange={(event) => update(index, { args: event.target.value.split('\n').filter((value) => value.length > 0) })} /></label></>}
    {['move', 'snap'].includes(action.operation) && <><label className="grid gap-1 text-xs">X<Input type="number" value={action.x ?? 0} onChange={(event) => update(index, { x: Number(event.target.value) })} /></label><label className="grid gap-1 text-xs">Y<Input type="number" value={action.y ?? 0} onChange={(event) => update(index, { y: Number(event.target.value) })} /></label></>}
    {['resize', 'snap'].includes(action.operation) && <><label className="grid gap-1 text-xs">Width<Input type="number" min={1} value={action.width ?? 1280} onChange={(event) => update(index, { width: Number(event.target.value) })} /></label><label className="grid gap-1 text-xs">Height<Input type="number" min={1} value={action.height ?? 720} onChange={(event) => update(index, { height: Number(event.target.value) })} /></label></>}
    {action.operation === 'alwaysOnTop' && <label className="flex items-center gap-2 text-xs"><Checkbox checked={action.enabled ?? false} onCheckedChange={(enabled) => update(index, { enabled: !!enabled })} />Keep window on top</label>}
    <p className="text-xs text-muted-foreground md:col-span-2">{action.operation === 'openOnMonitor' ? 'Relay starts the application with each argument passed separately, then moves its largest visible window to the selected display. Undo requests a graceful close and asks before force closing.' : 'Leave both target fields blank to use Relay’s main window. Other app windows must match one unique visible window; Relay restores the previous state only if that window has not changed since the rule ran.'}</p>
  </div>
}

function ProcessActionFields({ action, title, index, update, operations }: FieldProps<Extract<RuleAction, { type: 'processAction' }>>): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="Process operation" onChange={(operation) => update(index, { operation })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported process operations…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    <label className="grid gap-1 text-xs">Executable name<Input value={action.exeName ?? ''} onChange={(event) => update(index, { exeName: event.target.value || undefined })} /></label>
    <label className="grid gap-1 text-xs">Process ID (optional)<Input type="number" min={1} value={action.pid ?? ''} onChange={(event) => update(index, { pid: Number(event.target.value) || undefined })} /></label>
    {action.operation === 'setPriority' && <OperationSelect value={action.priority ?? 'normal'} values={['idle', 'belowNormal', 'normal', 'aboveNormal', 'high']} label="Priority" onChange={(priority) => update(index, { priority })} />}
    {action.operation === 'setCpuAffinity' && <label className="grid gap-1 text-xs">CPU core numbers (comma-separated)<Input value={(action.cpuCores ?? []).join(', ')} onChange={(event) => update(index, { cpuCores: event.target.value.split(',').map(Number).filter(Number.isInteger) })} /></label>}
    {action.operation === 'closeGracefully' && <label className="grid gap-1 text-xs">Graceful-close timeout (ms)<Input type="number" min={100} max={60000} value={action.timeoutMs ?? 5000} onChange={(event) => update(index, { timeoutMs: Number(event.target.value) })} /></label>}
    {['closeGracefully', 'forceClose', 'terminateTree'].includes(action.operation) && <AdminCheckbox checked={action.runAsAdmin ?? false} label={`Run ${title} step ${index + 1} with administrator approval`} onChange={(runAsAdmin) => update(index, { runAsAdmin })} />}
    <p className="text-xs text-muted-foreground md:col-span-2">Relay protects Windows and security processes. Force termination always asks first. Pause reduces CPU use but does not free memory.</p>
  </div>
}

function FileWebActionFields({ action, index, update, operations }: FieldProps<Extract<RuleAction, { type: 'fileWebAction' }>>): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="File / web operation" onChange={(operation) => update(index, { operation })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported file operations…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  if (action.operation === 'webhook') return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    <Select value={action.method ?? 'POST'} onValueChange={(method) => update(index, { method: method as 'POST' | 'PUT' })}><SelectTrigger aria-label="Webhook method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="POST">POST</SelectItem><SelectItem value="PUT">PUT</SelectItem></SelectContent></Select>
    <label className="grid gap-1 text-xs md:col-span-2">HTTPS webhook URL<Input type="url" autoComplete="url" value={action.sourcePath ?? ''} placeholder="https://example.com/hooks/relay" onChange={(event) => update(index, { sourcePath: event.target.value || undefined })} /></label>
    <label className="grid gap-1 text-xs md:col-span-2">Request body<Textarea value={action.text ?? ''} maxLength={32768} onChange={(event) => update(index, { text: event.target.value })} /></label>
    <p className="text-xs text-muted-foreground md:col-span-2">Uses network. Webhooks are blocked until you turn on “Allow webhook actions” in Settings. HTTPS is required; redirects and embedded credentials are blocked. Request bodies are not written to Activity.</p>
  </div>
  return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    <label className="grid gap-1 text-xs">Source path / URL (when needed)<Input value={action.sourcePath ?? ''} onChange={(event) => update(index, { sourcePath: event.target.value || undefined })} /></label>
    {['copy', 'move', 'backup'].includes(action.operation) && <label className="grid gap-1 text-xs">Destination folder<Input value={action.destinationPath ?? ''} onChange={(event) => update(index, { destinationPath: event.target.value || undefined })} /></label>}
    {['copy', 'move', 'recycle', 'backup', 'clearTemp'].includes(action.operation) && <label className="grid gap-1 text-xs">File pattern<Input value={action.pattern ?? '*'} onChange={(event) => update(index, { pattern: event.target.value })} /></label>}
    {['clipboard', 'appendLog'].includes(action.operation) && <label className="grid gap-1 text-xs">Text<Textarea value={action.text ?? ''} onChange={(event) => update(index, { text: event.target.value })} /></label>}
    <p className="text-xs text-muted-foreground md:col-span-2">Recycle and temp cleanup send files to the Recycle Bin. Relay never permanently deletes files. Preview lists the matched paths before a run.</p>
  </div>
}

function PromptActionFields({ action, title, index, update, operations }: FieldProps<Extract<RuleAction, { type: 'promptAction' }>>): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="Prompt / input operation" onChange={(operation) => update(index, { operation })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported prompt operations…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  return <div className="grid gap-3 md:grid-cols-2">
    {selector}
    <label className="grid gap-1 text-xs">Title (optional)<Input value={action.title ?? ''} onChange={(event) => update(index, { title: event.target.value || undefined })} /></label>
    <label className="grid gap-1 text-xs md:col-span-2">Text / speech / keys<Textarea value={action.text} aria-label={`Text for ${title} step ${index + 1}`} onChange={(event) => update(index, { text: event.target.value })} /></label>
    {action.operation === 'choice' && <><label className="grid gap-1 text-xs">Choices (one per line)<Textarea value={(action.choices ?? []).join('\n')} onChange={(event) => update(index, { choices: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })} /></label><label className="grid gap-1 text-xs">Save answer to variable<Input value={action.resultVariable ?? ''} onChange={(event) => update(index, { resultVariable: event.target.value || undefined })} /></label></>}
    {['sendKeys', 'typeText'].includes(action.operation) && <label className="flex items-center gap-2 text-xs md:col-span-2"><Checkbox checked={action.inputEnabled ?? false} onCheckedChange={(enabled) => update(index, { inputEnabled: !!enabled })} />I understand this sends keyboard input to the currently focused window</label>}
    <p className="text-xs text-muted-foreground md:col-span-2">Keyboard input is off until explicitly enabled on this action. Choice values become a rule variable for later actions.</p>
  </div>
}

function FlowActionFields({ action, title, index, update, group, appGroups, depth, operations }: FieldProps<Extract<RuleAction, { type: 'flowAction' }>> & { group: ActionGroup; appGroups: AppGroup[]; depth: number }): JSX.Element {
  const selector = <OperationSelect value={action.operation} values={operations ?? []} label="Flow operation" onChange={(operation) => update(index, { operation })} />
  if (!operations) return <p className="text-xs text-muted-foreground">Checking supported flow operations…</p>
  if (!operations.includes(action.operation)) return <div className="space-y-2">{selector}<UnsupportedOperation operation={action.operation} /></div>
  const setNestedActions = (key: 'thenActions' | 'elseActions', actions: RuleAction[]): void => update(index, { [key]: actions })
  const confirmNestedForce = (key: 'thenActions' | 'elseActions') => (_group: ActionGroup, nestedIndex: number): void => {
    const nested = [...(action[key] ?? [])]
    const target = nested[nestedIndex]
    if (target?.type === 'closeApp') nested[nestedIndex] = { ...target, mode: 'force' }
    update(index, { [key]: nested })
  }
  const nestedEditor = (key: 'thenActions' | 'elseActions', label: string): JSX.Element => (
    <ActionListEditor
      group={group}
      title={`${title} ${label}`}
      actions={action[key] ?? []}
      appGroups={appGroups}
      onChange={(actions) => setNestedActions(key, actions)}
      onPickApp={() => {}}
      onPickProgram={() => {}}
      onConfirmForce={confirmNestedForce(key)}
      allowPickers={false}
      depth={depth + 1}
    />
  )
  const conditions = <>
    <label className="grid max-w-xs gap-1 text-xs">Condition logic<Select value={action.combination ?? 'all'} onValueChange={(combination) => update(index, { combination })}><SelectTrigger aria-label={`Condition logic for ${title} step ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All conditions</SelectItem><SelectItem value="any">Any condition</SelectItem></SelectContent></Select></label>
    <ConditionsEditor conditions={action.conditions ?? []} appGroups={appGroups} combination={action.combination ?? 'all'} onChange={(conditions) => update(index, { conditions })} />
  </>
  return <div className="grid gap-3">
    {selector}
    {action.operation === 'ifElse' && <>{conditions}{nestedEditor('thenActions', 'then branch')}{nestedEditor('elseActions', 'else branch')}</>}
    {action.operation === 'repeat' && <><label className="grid max-w-xs gap-1 text-xs">Repeat count<Input type="number" min={1} max={1000} value={action.repeatCount ?? 1} onChange={(event) => update(index, { repeatCount: Number(event.target.value) })} /></label>{nestedEditor('thenActions', 'repeat body')}</>}
    {action.operation === 'waitUntil' && <>{conditions}<label className="grid max-w-xs gap-1 text-xs">Timeout seconds<Input type="number" min={1} max={3600} value={(action.timeoutMs ?? 60000) / 1000} onChange={(event) => update(index, { timeoutMs: Number(event.target.value) * 1000 })} /></label></>}
    {['runRule', 'enterMode', 'leaveMode'].includes(action.operation) && <label className="grid gap-1 text-xs">Rule or mode ID<Input value={action.ruleId ?? action.modeId ?? ''} onChange={(event) => update(index, action.operation === 'runRule' ? { ruleId: event.target.value } : { modeId: event.target.value })} /></label>}
    {['enterMode', 'leaveMode'].includes(action.operation) && <p className="text-xs text-muted-foreground">Mode state is tracked for this Relay session; durable mode management arrives in Phase F.</p>}
    {depth >= 7 && <p className="text-xs text-warning">Nested flow is limited to eight levels.</p>}
  </div>
}

function AdminCheckbox({ checked, label, onChange }: { checked: boolean; label: string; onChange: (checked: boolean) => void }): JSX.Element {
  return <label className="flex items-center gap-2 text-sm"><Checkbox checked={checked} onCheckedChange={(value) => onChange(!!value)} aria-label={label} /><Shield className="h-3.5 w-3.5 text-warning" aria-hidden />Run as administrator</label>
}
