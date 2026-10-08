import type { RuleTrigger } from '../../shared/types/domain'

/** Pure time-trigger helpers — no Electron (spec §5). */

/** Local-timezone evaluation helpers (spec §6.4: local time). */
export function weekdayOf(date: Date): number {
  return date.getDay() // 0=Sunday..6=Saturday
}

function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

export function parseHHMM(hhmm: string): { h: number; m: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm)
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (h > 23 || m > 59) return null
  return { h, m }
}

/**
 * Evaluate a single time trigger against `now`.
 * Returns true when the trigger's minute has arrived and is due; the caller
 * guarantees a once-per-minute evaluation slot so 'once' fires exactly once.
 * A schedule missed while Relay was off is skipped by the caller (never run late).
 */
export function isTimeDue(trigger: RuleTrigger, now: Date, lastFiredAt: number | null): boolean {
  if (trigger.type !== 'time') return false
  const nowMin = minutesOfDay(now)
  const target = parseHHMM(trigger.mode === 'once' ? toHHMMString(new Date(trigger.at)) : trigger.time)
  if (!target) return false
  const targetMin = target.h * 60 + target.m

  if (trigger.mode === 'once') {
    const at = new Date(trigger.at)
    if (lastFiredAt !== null) return false // already fired
    const sameMinute = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate() && minutesOfDay(at) === nowMin
    return sameMinute
  }
  if (lastFiredAt !== null && sameClockMinute(new Date(lastFiredAt), now)) return false
  if (trigger.mode === 'daily') {
    return nowMin === targetMin
  }
  // weekly
  return trigger.weekdays.includes(weekdayOf(now)) && nowMin === targetMin
}

function toHHMMString(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function sameClockMinute(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate() && a.getHours() === b.getHours() && a.getMinutes() === b.getMinutes()
}
