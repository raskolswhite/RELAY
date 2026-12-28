import { useState } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { cn } from '../lib/utils'
import { Calendar } from './ui/calendar'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Checkbox } from './ui/checkbox'
import type { RuleTrigger, ScheduleDateRange } from '@shared/types/domain'

/**
 * Date/time picker for the time trigger — uses the watermelon-style Calendar
 * (react-day-picker) with popover date pickers for once / daily / weekly /
 * monthly / interval / sunrise / sunset modes.
 */

type TimeTrigger = Extract<RuleTrigger, { type: 'time' }>

interface ScheduleDateProps {
  trigger: TimeTrigger
  onChange: (trigger: TimeTrigger) => void
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function hhmmOf(at: string): string {
  const m = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(at)
  return m ? m[1] : '08:00'
}

function describeSchedule(t: TimeTrigger): string {
  if (t.mode === 'once') return `Runs once at ${t.at.replace('T', ' ')}`
  if (t.mode === 'daily') return `Runs every day at ${t.time}`
  if (t.mode === 'weekly') return `Runs weekly on ${t.weekdays.map((d) => DAY_NAMES[d]).join(', ')} at ${t.time}`
  if (t.mode === 'monthly') return `Runs monthly on ${t.lastDay ? 'the last day' : `day ${t.day}`} at ${t.time}`
  if (t.mode === 'interval') return `Runs every ${t.every} ${t.unit}${t.windowStart ? ` between ${t.windowStart} and ${t.windowEnd}` : ''}`
  return `Runs at ${t.mode}${t.offsetMinutes ? ` with a ${t.offsetMinutes}-minute offset` : ''}`
}

function optionsOf(trigger: TimeTrigger) {
  return { cooldownSeconds: trigger.cooldownSeconds, timeZone: trigger.timeZone, dateRange: trigger.dateRange, catchUp: trigger.catchUp }
}

function updateRange(range: ScheduleDateRange | undefined, key: 'startDate' | 'endDate', value: string): ScheduleDateRange | undefined {
  const next = { ...range, [key]: value || undefined }
  return next.startDate || next.endDate ? next : undefined
}

function makeTimeTrigger(mode: TimeTrigger['mode'], current: TimeTrigger, date: Date, time: string): TimeTrigger {
  const common = optionsOf(current)
  if (mode === 'once') return { type: 'time', mode, at: `${localDateKey(date)}T${time}`, ...common }
  if (mode === 'daily') return { type: 'time', mode, time, ...common }
  if (mode === 'weekly') return { type: 'time', mode, weekdays: current.mode === 'weekly' && current.weekdays.length ? current.weekdays : [date.getDay()], time, ...common }
  if (mode === 'monthly') return { type: 'time', mode, day: current.mode === 'monthly' ? current.day : date.getDate(), lastDay: current.mode === 'monthly' ? current.lastDay : false, time, ...common }
  if (mode === 'interval') return { type: 'time', mode, every: current.mode === 'interval' ? current.every : 60, unit: current.mode === 'interval' ? current.unit : 'minutes', windowStart: current.mode === 'interval' ? current.windowStart : '09:00', windowEnd: current.mode === 'interval' ? current.windowEnd : '17:00', ...common }
  return { type: 'time', mode, latitude: current.mode === 'sunrise' || current.mode === 'sunset' ? current.latitude : 0, longitude: current.mode === 'sunrise' || current.mode === 'sunset' ? current.longitude : 0, offsetMinutes: current.mode === 'sunrise' || current.mode === 'sunset' ? current.offsetMinutes : 0, ...common }
}

/** Parse once-mode `at` to a Date (local). */
function onceDate(at: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(at)
  if (!m) return undefined
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

/** Format a date for the trigger button. */
function fmtDate(d: Date | undefined): string {
  if (!d) return 'Pick a date'
  return d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function ScheduleDate({ trigger, onChange }: ScheduleDateProps): JSX.Element {
  const [calendarOpen, setCalendarOpen] = useState(false)
  const now = new Date()
  const time = trigger.mode === 'once' ? hhmmOf(trigger.at) : 'time' in trigger ? trigger.time : '08:00'
  const weekdays = trigger.mode === 'weekly' ? trigger.weekdays : []

  const selectedOnceDate = trigger.mode === 'once' ? onceDate(trigger.at) : undefined

  const setTime = (t: string): void => {
    if (trigger.mode === 'interval' || trigger.mode === 'sunrise' || trigger.mode === 'sunset') return
    onChange(makeTimeTrigger(trigger.mode, trigger, selectedOnceDate ?? now, t))
  }

  const toggleWeekday = (d: number): void => {
    if (trigger.mode !== 'weekly') return
    const next = weekdays.includes(d) ? weekdays.filter((w) => w !== d) : [...weekdays, d].sort()
    onChange({ ...trigger, weekdays: next.length ? next : [d] })
  }

  const pickOnceDay = (day: Date | undefined): void => {
    if (!day) return
    const key = localDateKey(day)
    onChange({ ...trigger, mode: 'once', at: `${key}T${time}` })
    setCalendarOpen(false)
  }

  return (
    <div className="w-full max-w-md overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm">
      <div className="flex flex-col gap-3 p-4">
        {/* Mode selector */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:grid-cols-4" role="group" aria-label="Schedule mode">
          {(['once', 'daily', 'weekly', 'monthly', 'interval', 'sunrise', 'sunset'] as const).map((m) => (
            <button
              key={m}
              aria-pressed={trigger.mode === m}
              onClick={() => onChange(makeTimeTrigger(m, trigger, selectedOnceDate ?? now, time))}
              className={cn(
                'flex-1 rounded-full px-3 py-1.5 text-xs font-medium capitalize transition duration-150 ease-out active:scale-[0.97]',
                trigger.mode === m ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {m}
            </button>
          ))}
        </div>

        {/* Once mode — popover calendar date picker */}
        {trigger.mode === 'once' && (
          <div className="flex gap-4">
            <div className="flex flex-1 flex-col gap-2">
              <Label htmlFor="schedule-once-date" className="px-1 text-sm font-semibold text-primary">
                Date
              </Label>
              <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    id="schedule-once-date"
                    className="w-full justify-between font-normal rounded-2xl h-11 shadow-xs border-border/60 focus:ring-2 focus:ring-primary/30"
                  >
                    {fmtDate(selectedOnceDate)}
                    <ChevronDownIcon className="ml-2 size-4 text-primary/80" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto overflow-hidden p-0 rounded-2xl shadow-lg border-border/60" align="start">
                  <Calendar
                    mode="single"
                    selected={selectedOnceDate}
                    onSelect={pickOnceDay}
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="schedule-once-time" className="px-1 text-sm font-semibold text-primary">
                Time
              </Label>
              <Input
                type="time"
                id="schedule-once-time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="h-11 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs focus:ring-2 focus:ring-primary/30 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
              />
            </div>
          </div>
        )}

        {/* Daily mode — just time */}
        {trigger.mode === 'daily' && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-daily-time" className="px-1 text-sm font-semibold text-primary">
              Every day at
            </Label>
            <Input
              type="time"
              id="schedule-daily-time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="h-11 max-w-48 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs focus:ring-2 focus:ring-primary/30 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
            />
          </div>
        )}

        {/* Weekly mode — calendar weekday picker + time */}
        {trigger.mode === 'weekly' && (
          <div className="space-y-3">
            <Label className="px-1 text-sm font-semibold text-primary">
              Repeat on
            </Label>
            <div className="grid grid-cols-7 gap-1">
              {DAY_NAMES.map((day, i) => (
                <button
                  key={day}
                  aria-pressed={weekdays.includes(i)}
                  onClick={() => toggleWeekday(i)}
                  className={cn(
                    'rounded-xl py-2 text-xs font-medium transition duration-150 ease-out active:scale-[0.95]',
                    weekdays.includes(i)
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'bg-muted text-muted-foreground hover:text-foreground hover:bg-muted/80'
                  )}
                >
                  {day.slice(0, 3)}
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="schedule-weekly-time" className="px-1 text-sm font-semibold text-primary">
                At
              </Label>
              <Input
                type="time"
                id="schedule-weekly-time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="h-11 max-w-48 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs focus:ring-2 focus:ring-primary/30 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
              />
            </div>
          </div>
        )}

        {/* Monthly mode */}
        {trigger.mode === 'monthly' && (
          <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              Day of month
              <Input
                type="number"
                min={1}
                max={31}
                value={trigger.day}
                aria-label="Monthly day"
                onChange={(event) => onChange({ ...trigger, day: Number(event.target.value) })}
                className="h-11 rounded-2xl border-border/60"
              />
            </label>
            <div className="flex items-center gap-2 self-end pb-2">
              <Checkbox
                id="schedule-monthly-last"
                checked={!!trigger.lastDay}
                onCheckedChange={(checked) => onChange({ ...trigger, lastDay: !!checked })}
              />
              <label htmlFor="schedule-monthly-last" className="text-xs text-muted-foreground">Use the last day of each month</label>
            </div>
            <div className="sm:col-span-2 flex flex-col gap-2">
              <Label htmlFor="schedule-monthly-time" className="px-1 text-sm font-semibold text-primary">
                At
              </Label>
              <Input
                type="time"
                id="schedule-monthly-time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="h-11 max-w-48 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs focus:ring-2 focus:ring-primary/30 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
              />
            </div>
          </div>
        )}

        {/* Interval mode */}
        {trigger.mode === 'interval' && (
          <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              Repeat every
              <Input
                type="number"
                min={1}
                max={trigger.unit === 'hours' ? 24 : 1440}
                value={trigger.every}
                aria-label="Repeat interval"
                onChange={(event) => onChange({ ...trigger, every: Number(event.target.value) })}
                className="h-11 rounded-2xl border-border/60"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Unit
              <Select value={trigger.unit} onValueChange={(unit) => onChange({ ...trigger, unit: unit as 'minutes' | 'hours', every: unit === 'hours' ? Math.min(trigger.every, 24) : trigger.every })}>
                <SelectTrigger className="h-11 rounded-2xl border-border/60" aria-label="Interval unit"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="minutes">Minutes</SelectItem>
                  <SelectItem value="hours">Hours</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Window starts (optional)
              <Input
                type="time"
                value={trigger.windowStart ?? ''}
                aria-label="Interval window start"
                onChange={(event) => onChange(event.target.value ? { ...trigger, windowStart: event.target.value } : { ...trigger, windowStart: undefined, windowEnd: undefined })}
                className="h-11 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Window ends (optional)
              <Input
                type="time"
                value={trigger.windowEnd ?? ''}
                aria-label="Interval window end"
                onChange={(event) => onChange(event.target.value ? { ...trigger, windowEnd: event.target.value } : { ...trigger, windowStart: undefined, windowEnd: undefined })}
                className="h-11 rounded-2xl border-border/60 bg-background appearance-none pl-4 pr-3 shadow-xs [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
              />
            </label>
          </div>
        )}

        {/* Sunrise / Sunset modes */}
        {(trigger.mode === 'sunrise' || trigger.mode === 'sunset') && (
          <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
            <label className="grid gap-1 text-xs text-muted-foreground">
              Latitude
              <Input type="number" min={-90} max={90} step="any" value={trigger.latitude} aria-label="Solar latitude" onChange={(event) => onChange({ ...trigger, latitude: Number(event.target.value) })} className="h-11 rounded-2xl border-border/60" />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Longitude
              <Input type="number" min={-180} max={180} step="any" value={trigger.longitude} aria-label="Solar longitude" onChange={(event) => onChange({ ...trigger, longitude: Number(event.target.value) })} className="h-11 rounded-2xl border-border/60" />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Offset (minutes)
              <Input type="number" min={-720} max={720} value={trigger.offsetMinutes ?? 0} aria-label="Solar event offset" onChange={(event) => onChange({ ...trigger, offsetMinutes: Number(event.target.value) })} className="h-11 rounded-2xl border-border/60" />
            </label>
            <p className="sm:col-span-3 text-xs text-muted-foreground">Solar times are calculated locally from these coordinates; Relay does not contact a location service.</p>
          </div>
        )}

        {/* Time zone and date limits */}
        <div className="space-y-3 rounded-xl border p-3">
          <p className="text-xs font-medium">Time zone and date limits</p>
          <label className="grid gap-1 text-xs text-muted-foreground">
            IANA time zone (blank uses this PC)
            <Input
              value={trigger.timeZone ?? ''}
              placeholder={Intl.DateTimeFormat().resolvedOptions().timeZone}
              aria-label="Schedule time zone"
              onChange={(event) => onChange({ ...trigger, timeZone: event.target.value.trim() || undefined })}
              className="h-11 rounded-2xl border-border/60"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              Start date (optional)
              <Input
                type="date"
                value={trigger.dateRange?.startDate ?? ''}
                aria-label="Schedule start date"
                onChange={(event) => onChange({ ...trigger, dateRange: updateRange(trigger.dateRange, 'startDate', event.target.value) })}
                className="h-11 rounded-2xl border-border/60"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              End date (optional)
              <Input
                type="date"
                value={trigger.dateRange?.endDate ?? ''}
                aria-label="Schedule end date"
                onChange={(event) => onChange({ ...trigger, dateRange: updateRange(trigger.dateRange, 'endDate', event.target.value) })}
                className="h-11 rounded-2xl border-border/60"
              />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="schedule-catch-up"
              checked={trigger.catchUp?.enabled ?? false}
              onCheckedChange={(checked) => onChange({ ...trigger, catchUp: { enabled: !!checked, maxAgeMinutes: trigger.catchUp?.maxAgeMinutes ?? 60 } })}
            />
            <label htmlFor="schedule-catch-up" className="text-xs text-muted-foreground">Catch up one missed run after sleep or shutdown</label>
          </div>
          {trigger.catchUp?.enabled && (
            <label className="grid max-w-xs gap-1 text-xs text-muted-foreground">
              Only if missed within (minutes)
              <Input
                type="number"
                min={1}
                max={10080}
                value={trigger.catchUp.maxAgeMinutes}
                aria-label="Catch-up limit minutes"
                onChange={(event) => onChange({ ...trigger, catchUp: { ...trigger.catchUp!, maxAgeMinutes: Number(event.target.value) } })}
                className="h-11 rounded-2xl border-border/60"
              />
            </label>
          )}
        </div>
      </div>

      <footer className="flex h-12 shrink-0 items-center justify-end border-t bg-muted/40 px-4">
        <span className="text-xs text-muted-foreground">{describeSchedule(trigger)}</span>
      </footer>
    </div>
  )
}
