import type { AppSettings } from '../../shared/types/domain'

export const STARTUP_STABILITY_MS = 15_000

export interface StartupSafetyDecision {
  consecutiveCrashes: number
  enteringSafeMode: boolean
  patch: Partial<AppSettings>
}

/**
 * Evaluate crash count on startup. Re-entering safe mode when already in safe mode
 * is suppressed so Activity is not flooded on subsequent launches.
 */
export function evaluateStartupSafety(
  settings: Pick<AppSettings, 'uncleanShutdown' | 'consecutiveCrashes' | 'safeMode'>
): StartupSafetyDecision {
  const consecutiveCrashes = settings.uncleanShutdown ? settings.consecutiveCrashes + 1 : 0
  const enteringSafeMode = !settings.safeMode && consecutiveCrashes >= 3

  return {
    consecutiveCrashes,
    enteringSafeMode,
    patch: enteringSafeMode
      ? {
          consecutiveCrashes,
          uncleanShutdown: true,
          safeMode: true,
          allRulesPaused: true,
          globalPauseUntil: null
        }
      : {
          consecutiveCrashes,
          uncleanShutdown: true
        }
  }
}
