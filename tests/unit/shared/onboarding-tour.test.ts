import { describe, expect, it } from 'vitest'
import {
  CURRENT_TOUR_VERSION,
  DEFAULT_ONBOARDING_STATE,
  MAX_HINTS_PER_SESSION,
  TOUR_STEPS,
  canShowContextualHint,
  getStepText,
  resolveTourBootPlan,
  type TourStep
} from '../../../src/shared/onboarding/tour-config'
import { computeTooltipPosition } from '../../../src/shared/onboarding/tour-positioning'

describe('onboarding tour configuration and engine', () => {
  it('keeps first-run tour between 4 and 6 steps with distinct intro and pro copy', () => {
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(4)
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(6)

    for (const step of TOUR_STEPS) {
      expect(step.id.length).toBeGreaterThan(0)
      expect(step.anchor).toMatch(/^\[data-tour="[^"]+"\]$/)
      expect(step.title.length).toBeGreaterThan(0)
      expect(getStepText(step, 'first')).toBe(step.intro)
      expect(getStepText(step, 'refresher')).toBe(step.pro)
      expect(step.pro).not.toBe(step.intro)
    }
  })

  it('auto-opens welcome card on first run, resumes mid-tour, and never re-prompts skipped or completed users', () => {
    const firstRun = resolveTourBootPlan(DEFAULT_ONBOARDING_STATE, CURRENT_TOUR_VERSION, TOUR_STEPS)
    expect(firstRun.shouldOpen).toBe(true)
    expect(firstRun.mode).toBe('first')
    expect(firstRun.phase).toBe('welcome')

    const resumed = resolveTourBootPlan(
      { ...DEFAULT_ONBOARDING_STATE, status: 'in_progress', stepIndex: 2, lastMode: 'first' },
      CURRENT_TOUR_VERSION,
      TOUR_STEPS
    )
    expect(resumed).toMatchObject({ shouldOpen: true, mode: 'first', phase: 'step', stepIndex: 2 })

    const skipped = resolveTourBootPlan(
      { ...DEFAULT_ONBOARDING_STATE, status: 'skipped', version: 0 },
      CURRENT_TOUR_VERSION,
      TOUR_STEPS
    )
    expect(skipped.shouldOpen).toBe(false)

    const completed = resolveTourBootPlan(
      { ...DEFAULT_ONBOARDING_STATE, status: 'completed', version: CURRENT_TOUR_VERSION, completedAt: 1000 },
      CURRENT_TOUR_VERSION,
      TOUR_STEPS
    )
    expect(completed.shouldOpen).toBe(false)
  })

  it('shows only newly added steps in whats_new mode when tour version bumps', () => {
    const v2Steps: TourStep[] = [
      ...TOUR_STEPS,
      {
        id: 'new-v2-feature',
        anchor: '[data-tour="new-v2"]',
        title: 'New feature',
        intro: 'Added in v2.',
        pro: 'Pro shortcut for v2.',
        addedInVersion: 2
      }
    ]
    const plan = resolveTourBootPlan(
      { ...DEFAULT_ONBOARDING_STATE, status: 'completed', version: 1, completedAt: 1000 },
      2,
      v2Steps
    )
    expect(plan.shouldOpen).toBe(true)
    expect(plan.mode).toBe('whats_new')
    expect(plan.steps.map((s) => s.id)).toEqual(['new-v2-feature'])
  })

  it('enforces contextual hint gating rules (after tour, max 1 visible, max 2/session, idle only)', () => {
    const finished = { ...DEFAULT_ONBOARDING_STATE, status: 'completed' as const }
    const baseFlags = {
      hintId: 'hint-dashboard-customize',
      onboarding: finished,
      tourOpen: false,
      activeHintId: null,
      sessionShownCount: 0,
      isTyping: false,
      isLoading: false,
      hasError: false,
      hasModalOpen: false
    }

    expect(canShowContextualHint(baseFlags)).toBe(true)
    expect(canShowContextualHint({ ...baseFlags, onboarding: { ...finished, status: 'not_started' } })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, onboarding: { ...finished, showTips: false } })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, onboarding: { ...finished, seenHints: ['hint-dashboard-customize'] } })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, tourOpen: true })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, activeHintId: 'hint-rules-bulk' })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, sessionShownCount: MAX_HINTS_PER_SESSION })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, isTyping: true })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, isLoading: true })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, hasError: true })).toBe(false)
    expect(canShowContextualHint({ ...baseFlags, hasModalOpen: true })).toBe(false)
  })

  it('clamps tooltip coordinates inside narrow mobile and desktop viewports', () => {
    const mobile = computeTooltipPosition({
      targetRect: { top: 500, left: 260, width: 50, height: 40, right: 310, bottom: 540 },
      tooltipSize: { width: 296, height: 180 },
      viewport: { width: 320, height: 568 },
      preferred: 'bottom'
    })
    expect(mobile.left).toBeGreaterThanOrEqual(12)
    expect(mobile.left + 296).toBeLessThanOrEqual(320 - 12)
    expect(mobile.top).toBeGreaterThanOrEqual(44)
    expect(mobile.top + 180).toBeLessThanOrEqual(568 - 12)
    expect(mobile.placement).toBe('top')
  })
})
