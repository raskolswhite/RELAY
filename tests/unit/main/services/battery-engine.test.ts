import { afterEach, describe, expect, it } from 'vitest'
import { AutomationHarness } from '../../../harness/automation-harness'

let harness: AutomationHarness | undefined

afterEach(async () => {
  await harness?.stop()
  harness = undefined
})

describe('battery trigger engine', () => {
  it('alerts once below a threshold, resolves battery variables, and rearms after hysteresis recovery', async () => {
    harness = new AutomationHarness()
    harness.providers.battery.set({ percent: 25, minutesRemaining: 90, pluggedIn: false, charging: false, minutesToFullCharge: null })
    const rule = harness.rules.create({
      name: 'Low battery helper',
      enabled: true,
      trigger: {
        type: 'battery',
        thresholds: [{
          id: 'low',
          event: 'below',
          percent: 20,
          onlyDischarging: true,
          hysteresis: 5,
          alert: {
            title: 'Battery warning',
            message: 'Battery at {battery.percent}% with {battery.minutes} minutes left',
            sound: 'none',
            urgency: 'normal',
            quietHours: { enabled: false, start: '22:00', end: '07:00' }
          }
        }]
      },
      actions: [{ type: 'notify', text: 'Rule saw {battery.percent}% and {battery.minutes} minutes' }],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })

    await harness.start()
    await harness.engine.pollBatteryNow()
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()

    expect(harness.notifications).toEqual([
      'Battery trigger: Battery at 19% with 36 minutes left',
      'Rule saw 19% and 36 minutes'
    ])

    harness.providers.battery.set({ percent: 18, minutesRemaining: 34, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    expect(harness.notifications).toHaveLength(2)

    harness.providers.battery.set({ percent: 25, minutesRemaining: 70, pluggedIn: true, charging: true, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: true, charging: true, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    expect(harness.notifications).toHaveLength(2)
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()

    expect(harness.notifications).toHaveLength(4)
    expect(harness.activity.list(1, 50).entries.filter((entry) => entry.rule_id === rule.id && entry.message.startsWith('Fired battery below alert'))).toHaveLength(2)
    expect(harness.activity.list(1, 50).entries.filter((entry) => entry.rule_id === rule.id && entry.action_type === 'notify' && entry.result === 'success')).toHaveLength(2)
  })
})
