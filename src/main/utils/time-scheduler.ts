import type { RuleTrigger, TimeTriggerOptions } from '../../shared/types/domain'

/** Time-trigger evaluation; all wall-clock comparison uses the trigger's zone or the OS local zone. */
export function isTimeDue(trigger: RuleTrigger, now: Date, lastFiredAt: number | null): boolean {
  if (trigger.type !== 'time') return false
  const zone = trigger.timeZone
  const parts = wallParts(now, zone)
  if (!parts || !inDateRange(trigger, parts.dateKey)) return false
  if (lastFiredAt !== null && sameWallMinute(new Date(lastFiredAt), now, zone)) return false
  const minute = parts.hour * 60 + parts.minute

  if (trigger.mode === 'once') {
    if (lastFiredAt !== null) return false
    const target = onceWallParts(trigger.at, zone)
    return !!target && target.dateKey === parts.dateKey && target.hour === parts.hour && target.minute === parts.minute
  }
  if (trigger.mode === 'daily') return minute === parseHHMM(trigger.time)
  if (trigger.mode === 'weekly') return trigger.weekdays.includes(parts.weekday) && minute === parseHHMM(trigger.time)
  if (trigger.mode === 'monthly') {
    const lastDay = new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate()
    return minute === parseHHMM(trigger.time) && (trigger.lastDay ? parts.day === lastDay : parts.day === trigger.day)
  }
  if (trigger.mode === 'interval') return intervalDue(trigger, minute)
  const solarMinute = solarEventMinute(parts, trigger, zone)
  return solarMinute !== null && minute === solarMinute
}

/** Most recent scheduled minute missed while Relay was asleep or stopped, within the selected limit. */
export function findMostRecentDueMinute(
  trigger: RuleTrigger,
  now: Date,
  lastFiredAt: number | null,
  maxAgeMinutes: number,
  enabledAt: number | null = null
): Date | null {
  if (trigger.type !== 'time' || lastFiredAt !== null && trigger.mode === 'once') return null
  const upper = Math.floor(now.getTime() / 60_000) * 60_000
  const lowerBound = Math.max(upper - Math.max(1, maxAgeMinutes) * 60_000, enabledAt ?? Number.NEGATIVE_INFINITY, lastFiredAt ?? Number.NEGATIVE_INFINITY)
  for (let timestamp = upper; timestamp >= lowerBound; timestamp -= 60_000) {
    const candidate = new Date(timestamp)
    if (isTimeDue(trigger, candidate, lastFiredAt)) return candidate
  }
  return null
}

/** Return the first future wall-clock run using the same timezone, date-range, solar, and DST rules as the engine. */
export function nextScheduledTime(trigger: RuleTrigger, now: Date, lastFiredAt: number | null): Date | null {
  if (trigger.type !== 'time') return null
  if (trigger.mode === 'once') {
    if (lastFiredAt !== null) return null
    const offsetValue = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trigger.at)
    const target = offsetValue
      ? new Date(trigger.at)
      : (() => {
          const wall = onceWallParts(trigger.at, trigger.timeZone)
          return wall ? wallMinuteInstant(wall.dateKey, wall.hour, wall.minute, trigger.timeZone) : null
        })()
    if (!target || !Number.isFinite(target.getTime()) || target.getTime() <= now.getTime()) return null
    const targetWall = wallParts(target, trigger.timeZone)
    return targetWall && inDateRange(trigger, targetWall.dateKey) ? target : null
  }

  const current = wallParts(now, trigger.timeZone)
  if (!current) return null
  for (let offset = 0; offset <= 366; offset += 1) {
    const date = new Date(Date.UTC(current.year, current.month - 1, current.day + offset))
    const dateKey = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
    if (!inDateRange(trigger, dateKey)) continue
    const weekday = date.getUTCDay()
    if (trigger.mode === 'weekly' && !trigger.weekdays.includes(weekday)) continue
    if (trigger.mode === 'monthly' && !(trigger.lastDay ? date.getUTCDate() === new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate() : date.getUTCDate() === trigger.day)) continue

    if (trigger.mode === 'interval') {
      const firstMinute = offset === 0 ? current.hour * 60 + current.minute + 1 : 0
      for (let minute = firstMinute; minute < 1440; minute += 1) {
        if (!intervalDue(trigger, minute)) continue
        const candidate = wallMinuteInstant(dateKey, Math.floor(minute / 60), minute % 60, trigger.timeZone)
        if (candidate && candidate.getTime() > now.getTime() && !(lastFiredAt !== null && sameWallMinute(new Date(lastFiredAt), candidate, trigger.timeZone))) return candidate
      }
      continue
    }

    let minuteOfDay: number | null
    if (trigger.mode === 'sunrise' || trigger.mode === 'sunset') {
      const dayParts: WallParts = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: 0, minute: 0, weekday, dateKey }
      minuteOfDay = solarEventMinute(dayParts, trigger, trigger.timeZone)
    } else if (trigger.mode === 'daily' || trigger.mode === 'weekly' || trigger.mode === 'monthly') minuteOfDay = parseHHMM(trigger.time)
    else minuteOfDay = null
    if (minuteOfDay === null) continue
    const candidate = wallMinuteInstant(dateKey, Math.floor(minuteOfDay / 60), minuteOfDay % 60, trigger.timeZone)
    if (candidate && candidate.getTime() > now.getTime() && !(lastFiredAt !== null && sameWallMinute(new Date(lastFiredAt), candidate, trigger.timeZone))) return candidate
  }
  return null
}

export function parseHHMM(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour < 24 && minute < 60 ? hour * 60 + minute : null
}

export function weekdayOf(date: Date): number {
  return date.getDay()
}

function intervalDue(trigger: Extract<RuleTrigger, { type: 'time'; mode: 'interval' }>, minute: number): boolean {
  const start = trigger.windowStart ? parseHHMM(trigger.windowStart) : 0
  const end = trigger.windowEnd ? parseHHMM(trigger.windowEnd) : 1439
  if (start === null || end === null) return false
  const step = trigger.every * (trigger.unit === 'hours' ? 60 : 1)
  if (!trigger.windowStart || !trigger.windowEnd) return minute % step === 0
  const crossesMidnight = start > end
  if (!crossesMidnight && (minute < start || minute > end)) return false
  if (crossesMidnight && minute < start && minute > end) return false
  const elapsed = crossesMidnight && minute < start ? 1440 - start + minute : minute - start
  return elapsed % step === 0
}

function inDateRange(trigger: TimeTriggerOptions, dateKey: string): boolean {
  const { startDate, endDate } = trigger.dateRange ?? {}
  return (!startDate || dateKey >= startDate) && (!endDate || dateKey <= endDate)
}

interface WallParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
  dateKey: string
}

function wallParts(date: Date, timeZone?: string): WallParts | null {
  try {
    const formatter = formatters.get(timeZone ?? '<local>') ?? new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    })
    formatters.set(timeZone ?? '<local>', formatter)
    const parts = formatter.formatToParts(date)
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    const year = Number(values.year)
    const month = Number(values.month)
    const day = Number(values.day)
    const hour = Number(values.hour)
    const minute = Number(values.minute)
    if (![year, month, day, hour, minute].every(Number.isFinite)) return null
    return { year, month, day, hour, minute, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), dateKey: `${year}-${pad(month)}-${pad(day)}` }
  } catch {
    return null
  }
}

function onceWallParts(value: string, timeZone?: string): Pick<WallParts, 'dateKey' | 'hour' | 'minute'> | null {
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
  if (hasOffset) {
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return null
    return wallParts(date, timeZone)
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute] = match
  return { dateKey: `${year}-${month}-${day}`, hour: Number(hour), minute: Number(minute) }
}

function sameWallMinute(a: Date, b: Date, zone?: string): boolean {
  const left = wallParts(a, zone)
  const right = wallParts(b, zone)
  return !!left && !!right && left.dateKey === right.dateKey && left.hour === right.hour && left.minute === right.minute
}

function solarEventMinute(
  date: WallParts,
  trigger: Extract<RuleTrigger, { type: 'time'; mode: 'sunrise' | 'sunset' }>,
  zone?: string
): number | null {
  const dayOfYear = Math.floor((Date.UTC(date.year, date.month - 1, date.day) - Date.UTC(date.year, 0, 0)) / 86_400_000)
  const longitudeHour = trigger.longitude / 15
  const sunrise = trigger.mode === 'sunrise'
  const approximate = dayOfYear + ((sunrise ? 6 : 18) - longitudeHour) / 24
  const meanAnomaly = 0.9856 * approximate - 3.289
  const trueLongitude = normalize(meanAnomaly + 1.916 * Math.sin(toRadians(meanAnomaly)) + 0.020 * Math.sin(2 * toRadians(meanAnomaly)) + 282.634, 360)
  let rightAscension = normalize(toDegrees(Math.atan(0.91764 * Math.tan(toRadians(trueLongitude)))), 360)
  rightAscension += Math.floor(trueLongitude / 90) * 90 - Math.floor(rightAscension / 90) * 90
  rightAscension /= 15
  const sinDeclination = 0.39782 * Math.sin(toRadians(trueLongitude))
  const cosDeclination = Math.cos(Math.asin(sinDeclination))
  const cosHourAngle = (Math.cos(toRadians(90.833)) - sinDeclination * Math.sin(toRadians(trigger.latitude))) /
    (cosDeclination * Math.cos(toRadians(trigger.latitude)))
  if (cosHourAngle > 1 || cosHourAngle < -1) return null // Polar day/night: no rise/set event.
  const hourAngle = (sunrise ? 360 - toDegrees(Math.acos(cosHourAngle)) : toDegrees(Math.acos(cosHourAngle))) / 15
  const localMeanTime = hourAngle + rightAscension - 0.06571 * approximate - 6.622
  const utcHour = normalize(localMeanTime - longitudeHour, 24)
  const offset = timeZoneOffsetAtLocalNoon(date, zone)
  if (offset === null) return null
  return Math.round(utcHour * 60 + offset + (trigger.offsetMinutes ?? 0) + 1440 * 2) % 1440
}

function timeZoneOffsetAtLocalNoon(date: WallParts, timeZone?: string): number | null {
  if (!timeZone) return -new Date(date.year, date.month - 1, date.day, 12).getTimezoneOffset()
  try {
    let instant = Date.UTC(date.year, date.month - 1, date.day, 12)
    for (let i = 0; i < 3; i++) {
      const local = wallParts(new Date(instant), timeZone)
      if (!local) return null
      const targetAsUtc = Date.UTC(date.year, date.month - 1, date.day, 12)
      const actualAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute)
      instant += targetAsUtc - actualAsUtc
    }
    const local = wallParts(new Date(instant), timeZone)
    if (!local) return null
    return (Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - instant) / 60_000
  } catch {
    return null
  }
}

function wallMinuteInstant(dateKey: string, hour: number, minute: number, timeZone?: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  if (!timeZone) {
    const candidate = new Date(year, month - 1, day, hour, minute, 0, 0)
    const actual = wallParts(candidate)
    return actual?.dateKey === dateKey && actual.hour === hour && actual.minute === minute ? candidate : null
  }
  const target = Date.UTC(year, month - 1, day, hour, minute)
  let instant = target
  for (let i = 0; i < 5; i += 1) {
    const local = wallParts(new Date(instant), timeZone)
    if (!local) return null
    const actual = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute)
    instant += target - actual
  }
  const candidate = new Date(instant)
  const actual = wallParts(candidate, timeZone)
  return actual?.dateKey === dateKey && actual.hour === hour && actual.minute === minute ? candidate : null
}

function normalize(value: number, range: number): number {
  return ((value % range) + range) % range
}
function toRadians(degrees: number): number { return degrees * Math.PI / 180 }
function toDegrees(radians: number): number { return radians * 180 / Math.PI }
function pad(value: number): string { return String(value).padStart(2, '0') }

const formatters = new Map<string, Intl.DateTimeFormat>()
