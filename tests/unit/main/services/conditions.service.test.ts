import { describe, expect, it } from 'vitest'
import { AutomationRegistry } from '../../../../src/shared/registries'
import { registerBuiltinConditions, evaluateCondition, type ConditionSnapshot } from '../../../../src/main/services/conditions.service'

function snapshot(overrides: Partial<ConditionSnapshot> = {}): ConditionSnapshot {
  return {
    now: new Date('2030-01-07T23:30:00'), // Monday local time
    battery: { percent: 55, minutesRemaining: 90, pluggedIn: true, charging: true, minutesToFullCharge: null },
    wifi: { connected: true, name: 'Relay Test Wi-Fi' },
    processes: [{ name: 'editor.exe', path: 'C:\\Apps\\editor.exe', pid: 12, commandLine: 'editor.exe --profile work', windowTitle: 'Project - Editor' }],
    activeModeIds: ['focus'],
    idleSeconds: 420,
    ...overrides
  }
}

describe('D2 built-in conditions', () => {
  it('registers every supported condition through the shared registry', () => {
    const registry = new AutomationRegistry()
    registerBuiltinConditions(registry.conditions)
    expect(registry.conditions.list().map((definition) => definition.type)).toEqual([
      'acPower', 'batteryLevel', 'timeWindow', 'wifi', 'appRunning', 'modeActive', 'idle'
    ])
  })

  it('evaluates power, battery, weekday time windows, Wi-Fi, app selectors, modes, and idle time', () => {
    const state = snapshot()
    expect(evaluateCondition({ type: 'acPower', connected: true }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'batteryLevel', operator: 'above', percent: 50 }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'timeWindow', start: '22:00', end: '02:00', weekdays: [1] }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'wifi', connected: true, name: 'relay test wi-fi' }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'appRunning', running: true, app: { mode: 'windowTitle', pattern: '*Editor' } }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'modeActive', modeId: 'focus' }, state).satisfied).toBe(true)
    expect(evaluateCondition({ type: 'idle', operator: 'atLeast', minutes: 7 }, state).satisfied).toBe(true)
  })

  it('returns a direct reason when provider data or a requested condition is missing', () => {
    expect(evaluateCondition({ type: 'batteryLevel', operator: 'below', percent: 20 }, snapshot({ battery: null }))).toMatchObject({
      satisfied: false,
      reason: 'Battery level is unavailable on this PC'
    })
    expect(evaluateCondition({ type: 'wifi', connected: true, name: 'Office' }, snapshot({ wifi: { connected: true, name: 'Home' } })).reason).toContain('Office')
    expect(evaluateCondition({ type: 'appRunning', running: false, app: { mode: 'name', pattern: 'editor.exe' } }, snapshot()).satisfied).toBe(false)
  })
})
