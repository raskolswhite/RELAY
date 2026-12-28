import { describe, expect, it } from 'vitest'
import { evaluateStartupSafety } from '../../../../src/main/utils/startup-safety'

describe('startup safe-mode evaluation', () => {
  it('resets crash counter when previous shutdown was clean', () => {
    const decision = evaluateStartupSafety({
      uncleanShutdown: false,
      consecutiveCrashes: 2,
      safeMode: false
    })

    expect(decision.consecutiveCrashes).toBe(0)
    expect(decision.enteringSafeMode).toBe(false)
    expect(decision.patch).toEqual({ consecutiveCrashes: 0, uncleanShutdown: true })
  })

  it('enters safe mode on the third consecutive unclean start', () => {
    const first = evaluateStartupSafety({ uncleanShutdown: true, consecutiveCrashes: 0, safeMode: false })
    expect(first).toMatchObject({ consecutiveCrashes: 1, enteringSafeMode: false })

    const second = evaluateStartupSafety({ uncleanShutdown: true, consecutiveCrashes: 1, safeMode: false })
    expect(second).toMatchObject({ consecutiveCrashes: 2, enteringSafeMode: false })

    const third = evaluateStartupSafety({ uncleanShutdown: true, consecutiveCrashes: 2, safeMode: false })
    expect(third.consecutiveCrashes).toBe(3)
    expect(third.enteringSafeMode).toBe(true)
    expect(third.patch).toMatchObject({
      consecutiveCrashes: 3,
      uncleanShutdown: true,
      safeMode: true,
      allRulesPaused: true,
      globalPauseUntil: null
    })
  })

  it('does not re-enter or re-log safe mode when already in safe mode', () => {
    const decision = evaluateStartupSafety({
      uncleanShutdown: true,
      consecutiveCrashes: 3,
      safeMode: true
    })

    expect(decision.consecutiveCrashes).toBe(4)
    expect(decision.enteringSafeMode).toBe(false)
    expect(decision.patch).toEqual({ consecutiveCrashes: 4, uncleanShutdown: true })
  })
})
