'use client'

import React, { useState } from 'react'
import { motion } from 'motion/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import type { RuleTrigger } from '../../../shared/types'

/**
 * Date/time picker for the time trigger (registry schedule-date, adapted per
 * spec §10.2 to select once / daily / weekly schedules in local time).
 */

interface ScheduleDateProps {
  trigger: RuleTrigger & { type: 'time' }
  onChange: (trigger: RuleTrigger) => void
}

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export const ScheduleDate: React.FC<ScheduleDateProps> = ({ trigger, onChange }) => {
  const [viewDate, setViewDate] = useState(() => {
    if (trigger.mode === 'once') {
      const d = new Date(trigger.at)
      if (!isNaN(d.getTime())) return new Date(d.getFullYear(), d.getMonth(), 1)
    }
    return new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  })
  const time = trigger.mode === 'once' ? hhmmOf(trigger.at) : trigger.time
  const weekdays = trigger.mode === 'weekly' ? trigger.weekdays : []

  function hhmmOf(at: string): string {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(at)
    return m ? m[2] : '08:00'
  }

  const setTime = (t: string): void => {
    if (trigger.mode === 'once') {
      const datePart = localDateKey(viewDate)
      onChange({ type: 'time', mode: 'once', at: `${datePart}T${t}` })
    } else if (trigger.mode === 'daily') {
      onChange({ type: 'time', mode: 'daily', time: t })
    } else {
      onChange({ type: 'time', mode: 'weekly', weekdays: weekdays.length ? weekdays : [new Date().getDay()], time: t })
    }
  }

  const toggleWeekday = (d: number): void => {
    const next = weekdays.includes(d) ? weekdays.filter((w) => w !== d) : [...weekdays, d].sort()
    onChange({ type: 'time', mode: 'weekly', weekdays: next.length ? next : [d], time })
  }

  const pickOnceDay = (day: number): void => {
    const key = `${viewDate.getFullYear()}-${pad(viewDate.getMonth() + 1)}-${pad(day)}`
    onChange({ type: 'time', mode: 'once', at: `${key}T${time}` })
  }

  const year = viewDate.getFullYear()
  const month = viewDate.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const monthName = viewDate.toLocaleString('default', { month: 'long', year: 'numeric' })
  const selectedOnceDay = trigger.mode === 'once' ? Number(/^(\d{4})-(\d{2})-(\d{2})/.exec(trigger.at)?.[3] ?? NaN) : NaN
  const selectedMonthMatches = trigger.mode === 'once' && Number(/^(\d{4})-(\d{2})/.exec(trigger.at)?.[2] ?? NaN) === month + 1

  return (
    <div className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white font-sans text-neutral-600 shadow-sm dark:border-neutral-800 dark:bg-black dark:text-neutral-400">
      <div className="flex flex-col gap-3 p-4">
        {/* Mode selector */}
        <div className="flex gap-1 rounded-full bg-neutral-100 p-1 dark:bg-neutral-900">
          {(['once', 'daily', 'weekly'] as const).map((m) => (
            <button
              key={m}
              onClick={() =>
                onChange(
                  m === 'once'
                    ? { type: 'time', mode: 'once', at: `${localDateKey(viewDate)}T${time}` }
                    : m === 'daily'
                      ? { type: 'time', mode: 'daily', time }
                      : { type: 'time', mode: 'weekly', weekdays: weekdays.length ? weekdays : [new Date().getDay()], time }
                )
              }
              className={cn(
                'flex-1 rounded-full px-3 py-1.5 text-xs font-medium capitalize transition-colors',
                trigger.mode === m
                  ? 'bg-white text-neutral-900 shadow dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              )}
            >
              {m}
            </button>
          ))}
        </div>

        {/* Month grid (once and weekly) */}
        {trigger.mode !== 'daily' && (
          <div>
            <div className="mb-2 flex items-center justify-between px-2">
              <button
                title="Previous month"
                aria-label="Previous month"
                onClick={() => setViewDate(new Date(year, month - 1, 1))}
                className="p-1 text-neutral-400 transition-colors hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-white"
              >
                <ChevronLeft size={18} strokeWidth={2.5} />
              </button>
              <span className="text-[13px] font-semibold tracking-tight text-neutral-800 dark:text-neutral-200">{monthName}</span>
              <button
                title="Next month"
                aria-label="Next month"
                onClick={() => setViewDate(new Date(year, month + 1, 1))}
                className="p-1 text-neutral-400 transition-colors hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-white"
              >
                <ChevronRight size={18} strokeWidth={2.5} />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {DAYS.map((d) => (
                <span key={d} className="mb-1 text-[11px] font-medium text-neutral-400 dark:text-neutral-600">
                  {d}
                </span>
              ))}
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} className="h-8" />
              ))}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1
                const weekday = new Date(year, month, day).getDay()
                if (trigger.mode === 'once') {
                  const selected = selectedMonthMatches && day === selectedOnceDay
                  return (
                    <button
                      key={day}
                      onClick={() => pickOnceDay(day)}
                      className={cn(
                        'mx-auto flex h-8 w-8 items-center justify-center rounded-lg text-[13px] transition-colors',
                        selected
                          ? 'border border-neutral-600 bg-linear-to-b from-neutral-700 to-neutral-900 font-bold text-white dark:border-white/10'
                          : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900'
                      )}
                    >
                      {day}
                    </button>
                  )
                }
                const active = weekdays.includes(weekday)
                return (
                  <button
                    key={day}
                    onClick={() => toggleWeekday(weekday)}
                    className={cn(
                      'mx-auto flex h-8 w-8 items-center justify-center rounded-lg text-[13px] transition-colors',
                      active
                        ? 'bg-neutral-900 font-medium text-white dark:bg-neutral-100 dark:text-black'
                        : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900'
                    )}
                  >
                    {day}
                  </button>
                )
              })}
            </div>
            {trigger.mode === 'weekly' && (
              <p className="mt-2 px-2 text-xs text-neutral-400 dark:text-neutral-500">
                Tip: clicking any date toggles that weekday.
              </p>
            )}
          </div>
        )}

        {/* Time picker */}
        <div className="flex items-center gap-2 px-2">
          <label className="text-xs text-neutral-400 dark:text-neutral-500" htmlFor="schedule-time">
            Time
          </label>
          <input
            id="schedule-time"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-ring dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
          />
        </div>
      </div>

      <footer className="flex h-12 shrink-0 items-center justify-end gap-3 border-t border-neutral-200 bg-neutral-50/50 px-4 dark:border-neutral-800 dark:bg-neutral-950/50">
        <motion.span layoutId="schedule-indicator" className="text-xs text-neutral-400 dark:text-neutral-500">
          {describeSchedule(trigger)}
        </motion.span>
      </footer>
    </div>
  )
}

function describeSchedule(t: RuleTrigger & { type: 'time' }): string {
  if (t.mode === 'once') return `Runs once at ${t.at.replace('T', ' ')}`
  if (t.mode === 'daily') return `Runs every day at ${t.time}`
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `Runs weekly on ${t.weekdays.map((d) => names[d]).join(', ')} at ${t.time}`
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
