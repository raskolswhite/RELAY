import { Plus } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import type { BatteryAlertOptions, BatteryThreshold, BatteryTrigger, NotificationSound } from '../../../shared/types/domain'

interface Props {
  trigger: BatteryTrigger
  onChange: (trigger: BatteryTrigger) => void
}

const DEFAULT_ALERT: BatteryAlertOptions = {
  message: 'Battery is at {battery.percent}%.',
  sound: 'system',
  urgency: 'normal',
  quietHours: { enabled: false, start: '22:00', end: '07:00' }
}

export function BatteryTriggerEditor({ trigger, onChange }: Props): JSX.Element {
  const update = (index: number, patch: Partial<BatteryThreshold>): void => {
    onChange({ ...trigger, thresholds: trigger.thresholds.map((threshold, current) => current === index ? { ...threshold, ...patch } : threshold) })
  }
  const updateAlert = (index: number, patch: Partial<BatteryAlertOptions>): void => {
    const current = trigger.thresholds[index]
    update(index, { alert: { ...current.alert, ...patch } })
  }
  const addThreshold = (): void => {
    onChange({
      ...trigger,
      thresholds: [...trigger.thresholds, {
        id: globalThis.crypto.randomUUID(),
        event: 'below', percent: 20, hysteresis: 5,
        onlyDischarging: false, alert: { ...DEFAULT_ALERT }
      }]
    })
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/15 p-3">
      <div className="flex items-center justify-between gap-2">
        <div><p className="text-sm font-medium">Battery conditions</p><p className="text-xs text-muted-foreground">Each threshold has its own alert. Crossings fire once and re-arm after recovery.</p></div>
        <Button variant="outline" size="sm" onClick={addThreshold}><Plus className="mr-1 h-3.5 w-3.5" /> Add condition</Button>
      </div>
      {trigger.thresholds.map((threshold, index) => (
        <div key={threshold.id} className="space-y-3 rounded-md border bg-card p-3">
          <div className="flex items-center gap-2">
            <span className="mr-auto text-xs font-semibold uppercase tracking-wide text-muted-foreground">Condition {index + 1}</span>
            <HoldToDeleteButton aria-label={`Remove battery condition ${index + 1}`} disabled={trigger.thresholds.length === 1} onDelete={() => onChange({ ...trigger, thresholds: trigger.thresholds.filter((_item, current) => current !== index) })} />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-xs">Event
              <Select value={threshold.event} onValueChange={(event) => update(index, {
                event: event as BatteryThreshold['event'],
                percent: event === 'below' ? 20 : event === 'above' ? 80 : undefined,
                onlyDischarging: event === 'below' || event === 'above' ? threshold.onlyDischarging : false,
                repeatMinutes: event === 'below' ? threshold.repeatMinutes : undefined
              })}>
                <SelectTrigger aria-label={`Battery event for condition ${index + 1}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="below">Drops below</SelectItem>
                  <SelectItem value="above">Rises above</SelectItem>
                  <SelectItem value="pluggedIn">Plugged in</SelectItem>
                  <SelectItem value="unplugged">Unplugged</SelectItem>
                  <SelectItem value="fullyCharged">Fully charged</SelectItem>
                </SelectContent>
              </Select>
            </label>
            {(threshold.event === 'below' || threshold.event === 'above') && <label className="grid gap-1 text-xs">Percent
              <Input type="number" min={1} max={100} value={threshold.percent ?? ''} aria-label={`Battery percent for condition ${index + 1}`} onChange={(event) => update(index, { percent: event.target.value === '' ? undefined : Number(event.target.value) })} />
            </label>}
            {(threshold.event === 'below' || threshold.event === 'above') && <label className="grid gap-1 text-xs">Recovery before re-arming (percentage points)
              <Input type="number" min={0} max={25} value={threshold.hysteresis ?? 5} aria-label={`Battery recovery amount for condition ${index + 1}`} onChange={(event) => update(index, { hysteresis: Number(event.target.value) })} />
            </label>}
            {(threshold.event === 'below' || threshold.event === 'above') && <label className="flex items-center gap-2 self-end text-sm"><Checkbox checked={threshold.onlyDischarging ?? false} onCheckedChange={(checked) => update(index, { onlyDischarging: !!checked })} aria-label={`Only while discharging for condition ${index + 1}`} />Only while discharging</label>}
            {threshold.event === 'below' && <label className="grid gap-1 text-xs">Repeat reminder every N minutes (optional)
              <Input type="number" min={1} max={1440} value={threshold.repeatMinutes ?? ''} aria-label={`Battery repeat interval for condition ${index + 1}`} onChange={(event) => update(index, { repeatMinutes: event.target.value === '' ? undefined : Number(event.target.value) })} />
            </label>}
          </div>

          <div className="grid gap-3 border-t pt-3 md:grid-cols-2">
            <label className="grid gap-1 text-xs">Alert title (optional)<Input value={threshold.alert.title ?? ''} aria-label={`Battery alert title for condition ${index + 1}`} onChange={(event) => updateAlert(index, { title: event.target.value || undefined })} /></label>
            <label className="grid gap-1 text-xs">Alert message<Input value={threshold.alert.message} aria-label={`Battery alert message for condition ${index + 1}`} onChange={(event) => updateAlert(index, { message: event.target.value })} /></label>
            <label className="grid gap-1 text-xs">Sound
              <Select value={soundKey(threshold.alert.sound)} onValueChange={(value) => updateAlert(index, { sound: value === 'custom' ? { customPath: typeof threshold.alert.sound === 'object' ? threshold.alert.sound.customPath : '' } : value as NotificationSound })}>
                <SelectTrigger aria-label={`Battery sound for condition ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="system">System sound</SelectItem><SelectItem value="none">Silent</SelectItem><SelectItem value="custom">Custom WAV path</SelectItem></SelectContent>
              </Select>
            </label>
            {typeof threshold.alert.sound === 'object' && <label className="grid gap-1 text-xs">Custom WAV file path<Input value={threshold.alert.sound.customPath} aria-label={`Custom battery sound path for condition ${index + 1}`} onChange={(event) => updateAlert(index, { sound: { customPath: event.target.value } })} /></label>}
            <label className="grid gap-1 text-xs">Urgency
              <Select value={threshold.alert.urgency} onValueChange={(urgency) => updateAlert(index, { urgency: urgency as BatteryAlertOptions['urgency'] })}><SelectTrigger aria-label={`Battery urgency for condition ${index + 1}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="normal">Normal</SelectItem><SelectItem value="persistent">Persistent</SelectItem></SelectContent></Select>
            </label>
            <label className="flex items-center gap-2 self-end text-sm"><Checkbox checked={threshold.alert.quietHours.enabled} onCheckedChange={(enabled) => updateAlert(index, { quietHours: { ...threshold.alert.quietHours, enabled: !!enabled } })} aria-label={`Quiet hours for battery condition ${index + 1}`} />Respect quiet hours</label>
            {threshold.alert.quietHours.enabled && <div className="flex gap-2">
              <label className="grid flex-1 gap-1 text-xs">Quiet hours start<Input type="time" value={threshold.alert.quietHours.start} aria-label={`Quiet hours start for battery condition ${index + 1}`} onChange={(event) => updateAlert(index, { quietHours: { ...threshold.alert.quietHours, start: event.target.value } })} /></label>
              <label className="grid flex-1 gap-1 text-xs">Quiet hours end<Input type="time" value={threshold.alert.quietHours.end} aria-label={`Quiet hours end for battery condition ${index + 1}`} onChange={(event) => updateAlert(index, { quietHours: { ...threshold.alert.quietHours, end: event.target.value } })} /></label>
            </div>}
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Available placeholders: {'{battery.percent}'} and {'{battery.minutes}'}. The custom sound path must point to a WAV file.</p>
    </div>
  )
}

function soundKey(sound: NotificationSound): string {
  return typeof sound === 'string' ? sound : 'custom'
}
