import { describe, expect, it } from 'vitest'
import { findMostRecentDueMinute, isTimeDue, nextScheduledTime } from '../../../../src/main/utils/time-scheduler'

describe('D4 schedule evaluation', () => {
  it('uses an explicit timezone for daily/weekly wall clock schedules and prevents a DST fall-back duplicate', () => {
    const daily = { type: 'time' as const, mode: 'daily' as const, time: '09:30', timeZone: 'America/New_York' }
    expect(isTimeDue(daily, new Date('2030-01-07T14:30:00Z'), null)).toBe(true)
    expect(isTimeDue({ ...daily, mode: 'weekly', weekdays: [1] }, new Date('2030-01-07T14:30:00Z'), null)).toBe(true)

    const firstOccurrence = new Date('2026-11-01T05:30:00Z') // 01:30 EDT
    const secondOccurrence = new Date('2026-11-01T06:30:00Z') // 01:30 EST
    const fallBack = { ...daily, time: '01:30' }
    expect(isTimeDue(fallBack, firstOccurrence, null)).toBe(true)
    expect(isTimeDue(fallBack, secondOccurrence, firstOccurrence.getTime())).toBe(false)
  })

  it('evaluates monthly dates, including the last day, and applies date ranges', () => {
    const monthly = { type: 'time' as const, mode: 'monthly' as const, day: 31, time: '08:00', timeZone: 'UTC' }
    expect(isTimeDue(monthly, new Date('2030-04-30T08:00:00Z'), null)).toBe(false)
    expect(isTimeDue({ ...monthly, lastDay: true }, new Date('2030-04-30T08:00:00Z'), null)).toBe(true)
    expect(isTimeDue({ ...monthly, lastDay: true, dateRange: { startDate: '2030-05-01' } }, new Date('2030-04-30T08:00:00Z'), null)).toBe(false)
  })

  it('repeats within same-day and overnight windows', () => {
    const daytime = { type: 'time' as const, mode: 'interval' as const, every: 2, unit: 'hours' as const, windowStart: '09:00', windowEnd: '17:00', timeZone: 'UTC' }
    expect(isTimeDue(daytime, new Date('2030-01-01T11:00:00Z'), null)).toBe(true)
    expect(isTimeDue(daytime, new Date('2030-01-01T12:00:00Z'), null)).toBe(false)
    const overnight = { ...daytime, every: 60, unit: 'minutes' as const, windowStart: '22:00', windowEnd: '02:00' }
    expect(isTimeDue(overnight, new Date('2030-01-02T00:00:00Z'), null)).toBe(true)
    expect(isTimeDue(overnight, new Date('2030-01-02T03:00:00Z'), null)).toBe(false)
  })

  it('finds one recent missed run only within its age and enable window', () => {
    const trigger = { type: 'time' as const, mode: 'daily' as const, time: '09:00', timeZone: 'UTC' }
    const now = new Date('2030-01-01T09:05:00Z')
    expect(findMostRecentDueMinute(trigger, now, null, 10)?.toISOString()).toBe('2030-01-01T09:00:00.000Z')
    expect(findMostRecentDueMinute(trigger, now, null, 4)).toBeNull()
    expect(findMostRecentDueMinute(trigger, now, null, 10, Date.parse('2030-01-01T09:01:00Z'))).toBeNull()
  })

  it('calculates sunrise offline from the supplied coordinates', () => {
    const trigger = { type: 'time' as const, mode: 'sunrise' as const, latitude: 23.8103, longitude: 90.4125, timeZone: 'Asia/Dhaka' }
    const dayStart = Date.UTC(2030, 0, 15)
    const matches = Array.from({ length: 1440 }, (_, minute) => new Date(dayStart + minute * 60_000)).filter((date) => isTimeDue(trigger, date, null))
    expect(matches).toHaveLength(1)
    const localMinute = matches[0].getUTCHours() * 60 + matches[0].getUTCMinutes() + 6 * 60
    expect(localMinute).toBeGreaterThanOrEqual(6 * 60)
    expect(localMinute).toBeLessThan(7 * 60 + 30)
  })

  it('estimates the next run with the trigger timezone and skips a nonexistent DST wall time', () => {
    const daily = { type: 'time' as const, mode: 'daily' as const, time: '09:30', timeZone: 'America/New_York' }
    expect(nextScheduledTime(daily, new Date('2030-01-07T14:30:00Z'), null)?.toISOString()).toBe('2030-01-08T14:30:00.000Z')

    const skipped = { ...daily, time: '02:30' }
    expect(nextScheduledTime(skipped, new Date('2026-03-08T05:00:00Z'), null)?.toISOString()).toBe('2026-03-09T06:30:00.000Z')
  })

  it('estimates offline solar runs and respects monthly last-day schedules', () => {
    const solar = { type: 'time' as const, mode: 'sunrise' as const, latitude: 23.8103, longitude: 90.4125, timeZone: 'Asia/Dhaka' }
    const sunrise = nextScheduledTime(solar, new Date('2030-01-14T00:00:00Z'), null)
    expect(sunrise).not.toBeNull()
    expect(isTimeDue(solar, sunrise!, null)).toBe(true)

    const monthly = { type: 'time' as const, mode: 'monthly' as const, day: 1, lastDay: true, time: '08:00', timeZone: 'UTC' }
    expect(nextScheduledTime(monthly, new Date('2030-04-30T09:00:00Z'), null)?.toISOString()).toBe('2030-05-31T08:00:00.000Z')
  })
})
