import { useState } from 'react'
import { FolderOpen, Plus } from 'lucide-react'
import type { AppGroup, RuleCondition } from '../../../shared/types/domain'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { AppPickerDialog } from './app-picker-dialog'

interface Props {
  conditions: RuleCondition[]
  onChange: (conditions: RuleCondition[]) => void
  appGroups: AppGroup[]
  combination?: 'any' | 'all'
}

const conditionTypes: Array<{ type: RuleCondition['type']; label: string }> = [
  { type: 'acPower', label: 'AC power' },
  { type: 'batteryLevel', label: 'Battery level' },
  { type: 'timeWindow', label: 'Time window and weekdays' },
  { type: 'wifi', label: 'Network connection' },
  { type: 'appRunning', label: 'App running state' },
  { type: 'modeActive', label: 'Mode active' },
  { type: 'idle', label: 'PC idle time' }
]

export function ConditionsEditor({ conditions, onChange, appGroups, combination = 'all' }: Props): JSX.Element {
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const update = (index: number, condition: RuleCondition): void => onChange(conditions.map((item, i) => i === index ? condition : item))
  const remove = (index: number): void => onChange(conditions.filter((_, i) => i !== index))

  return (
    <section className="space-y-3" aria-label="Run conditions">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">Run only when these conditions are met</h3>
          <p className="text-xs text-muted-foreground">{combination === 'any' ? 'At least one listed condition must pass.' : 'Every listed condition must pass.'} A blocked run is explained in Activity.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onChange([...conditions, { type: 'acPower', connected: true }])}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Add condition
        </Button>
      </div>
      {conditions.map((condition, index) => (
        <div key={`${condition.type}-${index}`} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[12rem_1fr_auto]">
          <Select value={condition.type} onValueChange={(type) => update(index, createCondition(type as RuleCondition['type']))}>
            <SelectTrigger aria-label={`Condition ${index + 1} type`}><SelectValue /></SelectTrigger>
            <SelectContent>{conditionTypes.map((item) => <SelectItem key={item.type} value={item.type}>{item.label}</SelectItem>)}</SelectContent>
          </Select>
          <ConditionFields condition={condition} appGroups={appGroups} onPickApp={() => setPickerIndex(index)} onChange={(value) => update(index, value)} />
          <HoldToDeleteButton aria-label={`Remove condition ${index + 1}`} onDelete={() => remove(index)} />
        </div>
      ))}
      {conditions.length === 0 && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">No conditions. Triggers can run at any time.</p>}
      <AppPickerDialog
        open={pickerIndex !== null}
        title="Choose an app for condition"
        onOpenChange={(open) => { if (!open) setPickerIndex(null) }}
        onPick={(picked) => {
          if (pickerIndex !== null) {
            const current = conditions[pickerIndex]
            if (current?.type === 'appRunning') {
              const nextApp = picked.appId
                ? { mode: 'appId' as const, pattern: picked.appId }
                : { mode: 'name' as const, pattern: picked.path ? picked.path.replace(/^.*[\\/]/, '') : picked.name }
              update(pickerIndex, { ...current, app: nextApp })
            }
          }
          setPickerIndex(null)
        }}
      />
    </section>
  )
}

function ConditionFields({ condition, appGroups, onPickApp, onChange }: { condition: RuleCondition; appGroups: AppGroup[]; onPickApp: () => void; onChange: (value: RuleCondition) => void }): JSX.Element {
  switch (condition.type) {
    case 'acPower':
      return <label className="flex items-center gap-2 text-sm"><Switch checked={condition.connected} onCheckedChange={(connected) => onChange({ ...condition, connected })} />Require AC power</label>
    case 'batteryLevel':
      return <div className="flex flex-wrap items-center gap-2">
        <Select value={condition.operator} onValueChange={(operator) => onChange({ ...condition, operator: operator as 'above' | 'below' })}>
          <SelectTrigger className="w-32" aria-label="Battery comparison"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="above">Above</SelectItem><SelectItem value="below">Below</SelectItem></SelectContent>
        </Select>
        <Input className="w-24" type="number" min={0} max={100} value={condition.percent} aria-label="Battery percent" onChange={(event) => onChange({ ...condition, percent: Number(event.target.value) })} />
        <span className="text-xs text-muted-foreground">percent</span>
      </div>
    case 'timeWindow':
      return <div className="space-y-2">
        <div className="flex items-center gap-2"><Input type="time" value={condition.start} aria-label="Window start" onChange={(event) => onChange({ ...condition, start: event.target.value })} /><span className="text-xs text-muted-foreground">to</span><Input type="time" value={condition.end} aria-label="Window end" onChange={(event) => onChange({ ...condition, end: event.target.value })} /></div>
        <div className="flex flex-wrap gap-1">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, dayIndex) => {
          const selected = (condition.weekdays ?? [0, 1, 2, 3, 4, 5, 6]).includes(dayIndex)
          return <Button key={day} type="button" size="sm" variant={selected ? 'secondary' : 'outline'} aria-pressed={selected} onClick={() => {
            const current = condition.weekdays ?? [0, 1, 2, 3, 4, 5, 6]
            const next = selected ? current.filter((value) => value !== dayIndex) : [...current, dayIndex].sort()
            onChange({ ...condition, weekdays: next })
          }}>{day}</Button>
        })}</div>
      </div>
    case 'wifi':
      return <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm"><Switch checked={condition.connected} onCheckedChange={(connected) => onChange({ ...condition, connected })} />Require online</label>
        {condition.connected && <Input className="max-w-56" placeholder="Any network" value={condition.name ?? ''} aria-label="Wi-Fi name" onChange={(event) => onChange({ ...condition, name: event.target.value || undefined })} />}
      </div>
    case 'appRunning':
      return <div className="flex flex-wrap items-center gap-2">
        <Select value={condition.app.mode} onValueChange={(mode) => onChange({ ...condition, app: { ...condition.app, mode: mode as typeof condition.app.mode } })}>
          <SelectTrigger className="w-36" aria-label="App condition match field"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="name">Name</SelectItem><SelectItem value="path">Path</SelectItem><SelectItem value="windowTitle">Window title</SelectItem><SelectItem value="commandLine">Command line</SelectItem><SelectItem value="appId">Store app ID</SelectItem><SelectItem value="group">App group</SelectItem></SelectContent>
        </Select>
        {condition.app.mode === 'group' ? <Select value={condition.app.pattern} onValueChange={(pattern) => onChange({ ...condition, app: { ...condition.app, pattern } })}>
          <SelectTrigger className="min-w-36 flex-1" aria-label="App condition group"><SelectValue placeholder="Choose a group" /></SelectTrigger>
          <SelectContent>{appGroups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent>
        </Select> : <div className="flex min-w-44 flex-1 gap-1.5"><Input className="min-w-0 flex-1" value={condition.app.pattern} placeholder={condition.app.mode === 'appId' ? 'PackageFamilyName!AppId' : 'editor.exe'} aria-label="App condition pattern" onChange={(event) => onChange({ ...condition, app: { ...condition.app, pattern: event.target.value } })} /><Button type="button" variant="outline" size="icon" aria-label="Choose app for condition" title="Choose app" onClick={onPickApp}><FolderOpen className="h-4 w-4" aria-hidden /></Button></div>}
        <label className="flex items-center gap-2 text-sm"><Switch checked={condition.running} onCheckedChange={(running) => onChange({ ...condition, running })} />Must be running</label>
      </div>
    case 'modeActive':
      return <Input value={condition.modeId} placeholder="Mode name or ID" aria-label="Required active mode" onChange={(event) => onChange({ ...condition, modeId: event.target.value })} />
    case 'idle':
      return <div className="flex flex-wrap items-center gap-2">
        <Select value={condition.operator} onValueChange={(operator) => onChange({ ...condition, operator: operator as 'atLeast' | 'lessThan' })}>
          <SelectTrigger className="w-44" aria-label="Idle comparison"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="atLeast">Idle at least</SelectItem><SelectItem value="lessThan">Idle less than</SelectItem></SelectContent>
        </Select>
        <Input className="w-24" type="number" min={1} max={1440} value={condition.minutes} aria-label="Idle minutes" onChange={(event) => onChange({ ...condition, minutes: Number(event.target.value) })} />
        <span className="text-xs text-muted-foreground">minutes</span>
      </div>
  }
}

function createCondition(type: RuleCondition['type']): RuleCondition {
  switch (type) {
    case 'acPower': return { type, connected: true }
    case 'batteryLevel': return { type, operator: 'above', percent: 50 }
    case 'timeWindow': return { type, start: '09:00', end: '17:00', weekdays: [1, 2, 3, 4, 5] }
    case 'wifi': return { type, connected: true }
    case 'appRunning': return { type, running: true, app: { mode: 'name', pattern: 'app.exe' } }
    case 'modeActive': return { type, modeId: '' }
    case 'idle': return { type, operator: 'atLeast', minutes: 5 }
  }
}
