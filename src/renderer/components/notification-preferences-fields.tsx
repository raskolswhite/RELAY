import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Switch } from './ui/switch'
import type { NotificationButton, NotificationOptions } from '@shared/types/domain'

const BUTTONS: Array<{ id: NotificationButton; label: string }> = [
  { id: 'run', label: 'Run' },
  { id: 'skip', label: 'Skip' },
  { id: 'snooze', label: 'Snooze' },
  { id: 'undo', label: 'Undo' },
  { id: 'stop', label: 'Stop' }
]

export function NotificationPreferencesFields({
  options,
  onChange
}: {
  options: NotificationOptions
  onChange: (next: NotificationOptions) => void
}): JSX.Element {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">
          Sound
          <Select value={typeof options.sound === 'object' ? 'custom' : options.sound} onValueChange={(value) => onChange({
            ...options,
            sound: value === 'custom' ? { customPath: typeof options.sound === 'object' ? options.sound.customPath : '' } : value as 'system' | 'none'
          })}>
            <SelectTrigger aria-label="Notification sound"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="system">System sound</SelectItem>
              <SelectItem value="none">Silent</SelectItem>
              <SelectItem value="custom">Custom WAV file</SelectItem>
            </SelectContent>
          </Select>
        </label>
        <label className="grid gap-1 text-xs">
          Urgency
          <Select value={options.urgency} onValueChange={(value) => onChange({ ...options, urgency: value as NotificationOptions['urgency'] })}>
            <SelectTrigger aria-label="Notification urgency"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="normal">Normal</SelectItem>
              <SelectItem value="persistent">Persistent until dismissed</SelectItem>
            </SelectContent>
          </Select>
        </label>
      </div>
      {typeof options.sound === 'object' && (
        <label className="grid gap-1 text-xs">
          Custom WAV path
          <Input aria-label="Custom notification sound path" value={options.sound.customPath}
            onChange={(event) => onChange({ ...options, sound: { customPath: event.target.value } })} placeholder="C:\\Sounds\\alert.wav" />
        </label>
      )}
      <div className="space-y-3 rounded-lg border p-3">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={options.quietHours.enabled} onCheckedChange={(enabled) => onChange({ ...options, quietHours: { ...options.quietHours, enabled } })} aria-label="Enable quiet hours" />
          Quiet hours
        </label>
        {options.quietHours.enabled && (
          <div className="flex flex-wrap items-center gap-3">
            <Label className="text-xs">From</Label>
            <Input aria-label="Quiet hours start" type="time" className="w-32" value={options.quietHours.start}
              onChange={(event) => onChange({ ...options, quietHours: { ...options.quietHours, start: event.target.value } })} />
            <Label className="text-xs">Until</Label>
            <Input aria-label="Quiet hours end" type="time" className="w-32" value={options.quietHours.end}
              onChange={(event) => onChange({ ...options, quietHours: { ...options.quietHours, end: event.target.value } })} />
          </div>
        )}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium">Notification buttons</legend>
        <div className="flex flex-wrap gap-3">
          {BUTTONS.map(({ id, label }) => (
            <label key={id} className="flex items-center gap-2 text-xs">
              <Checkbox checked={options.buttons.includes(id)} aria-label={`Show ${label} notification button`}
                onCheckedChange={(checked) => onChange({ ...options, buttons: checked ? [...new Set([...options.buttons, id])] : options.buttons.filter((button) => button !== id) })} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}
