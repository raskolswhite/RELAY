import { describe, expect, it } from 'vitest'
import { TimeTriggerSchema } from '../../../src/shared/ipc/schemas'

describe('D4 schedule validation', () => {
  it('accepts wall-clock once times and rejects impossible dates or times', () => {
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'once', at: '2030-02-28T09:30' }).success).toBe(true)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'once', at: '2030-02-30T09:30' }).success).toBe(false)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'daily', time: '24:00' }).success).toBe(false)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'weekly', weekdays: [1], time: '09:60' }).success).toBe(false)
  })

  it('rejects invalid time zones, reversed date ranges, and partial interval windows', () => {
    const base = { type: 'time' as const, mode: 'daily' as const, time: '09:00' }
    expect(TimeTriggerSchema.safeParse({ ...base, timeZone: 'Not/A_Time_Zone' }).success).toBe(false)
    expect(TimeTriggerSchema.safeParse({ ...base, dateRange: { startDate: '2030-03-02', endDate: '2030-03-01' } }).success).toBe(false)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'interval', every: 30, unit: 'minutes', windowStart: '09:00' }).success).toBe(false)
  })

  it('accepts valid interval and solar schedules with bounded values', () => {
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'interval', every: 2, unit: 'hours', windowStart: '22:00', windowEnd: '02:00' }).success).toBe(true)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'sunrise', latitude: 23.8, longitude: 90.4, timeZone: 'Asia/Dhaka' }).success).toBe(true)
    expect(TimeTriggerSchema.safeParse({ type: 'time', mode: 'sunrise', latitude: 91, longitude: 90.4 }).success).toBe(false)
  })
})
