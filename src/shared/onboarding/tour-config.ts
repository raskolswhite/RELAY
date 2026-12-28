import type { OnboardingMode, OnboardingState } from '../types/domain'

export const CURRENT_TOUR_VERSION = 1

export const MAX_HINTS_PER_SESSION = 2

export interface TourStepAction {
  type: 'click' | 'input'
  targetSelector?: string
  hint: string
}

export interface TourStep {
  id: string
  anchor: string
  title: string
  intro: string
  pro: string
  action?: TourStepAction
  route?: string
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto'
  addedInVersion: number
  isFinal?: boolean
}

export interface ContextualHintDefinition {
  id: string
  title: string
  body: string
}

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  version: CURRENT_TOUR_VERSION,
  status: 'not_started',
  stepIndex: 0,
  seenHints: [],
  lastMode: null,
  completedAt: null,
  showTips: true
}

export const TOUR_WELCOME = {
  title: 'Welcome to Relay',
  sentence: 'Relay automates your Windows apps, schedules, and system modes locally on your PC.',
  startLabel: 'Start tour',
  skipLabel: 'Skip'
} as const

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'engine-overview',
    anchor: '[data-tour="engine-overview"]',
    title: 'Automation engine',
    intro: 'Relay watches your PC locally and shows here whether your rules are active or paused.',
    pro: 'Press Ctrl+Alt+Escape anywhere for Stop Everything—it pauses all rules and restores reversible changes immediately.',
    route: '/',
    placement: 'bottom',
    addedInVersion: 1
  },
  {
    id: 'new-rule',
    anchor: '[data-tour="new-rule-action"]',
    title: 'Create a rule',
    intro: 'Click New rule to connect a trigger—like an app opening or a schedule—to the actions you want.',
    pro: 'In the builder, combine Any/All triggers, guard runs with Wi-Fi or battery conditions, and bind global hotkeys.',
    action: {
      type: 'click',
      hint: 'Click "New rule" to open the builder, or press Next'
    },
    route: '/',
    placement: 'bottom',
    addedInVersion: 1
  },
  {
    id: 'builder-sentence',
    anchor: '[data-tour="builder-name-input"]',
    title: 'Name and preview',
    intro: 'Name your rule and watch it read like a plain sentence as you add triggers and actions.',
    pro: 'Leave the name blank for an auto-suggestion, use Preview before running, and turn on "Undo when closed" for automatic cleanup.',
    action: {
      type: 'input',
      hint: 'Type a rule name to advance, or press Next'
    },
    route: '/rules/new',
    placement: 'bottom',
    addedInVersion: 1
  },
  {
    id: 'templates-modes',
    anchor: '[data-tour="modes-section"]',
    title: 'Modes & Templates',
    intro: 'Start quickly from a template, or toggle Modes that apply reversible settings like Dark Mode or a muted mic.',
    pro: 'Stack multiple Modes—newest settings win—and assign a global hotkey to toggle any Mode from anywhere.',
    route: '/templates',
    placement: 'bottom',
    addedInVersion: 1
  },
  {
    id: 'command-palette',
    anchor: '[data-tour="command-palette-trigger"]',
    title: 'Command palette',
    intro: 'Open the command palette anytime to search rules, toggle modes, or jump to any screen.',
    pro: 'Press Ctrl+K anywhere to preview and run enabled rules, toggle Modes, or jump straight to Settings.',
    route: '/',
    placement: 'bottom',
    addedInVersion: 1
  },
  {
    id: 'youre-set',
    anchor: '[data-tour="settings-onboarding"]',
    title: "You're set",
    intro: 'You are ready to automate with Relay. Replay this tour anytime or manage tips in Settings > Onboarding.',
    pro: 'Refresher complete. Toggle "Show tips and hints" or reset contextual tips below whenever you want a fresh start.',
    route: '/settings',
    placement: 'top',
    addedInVersion: 1,
    isFinal: true
  }
]

export const CONTEXTUAL_HINTS: Record<string, ContextualHintDefinition> = {
  'hint-dashboard-customize': {
    id: 'hint-dashboard-customize',
    title: 'Customize your Dashboard',
    body: 'Click Customize to toggle widgets or drag them into the order you prefer.'
  },
  'hint-rules-bulk': {
    id: 'hint-rules-bulk',
    title: 'Bulk actions & folders',
    body: 'Select multiple rules to enable, pause, snooze, or move them to a folder at once.'
  },
  'hint-builder-undo': {
    id: 'hint-builder-undo',
    title: 'Automatic cleanup',
    body: 'Turn on "Undo when closed" so Relay closes apps it started when the trigger app exits.'
  },
  'hint-activity-filters': {
    id: 'hint-activity-filters',
    title: 'Diagnose failed runs',
    body: 'Filter by rule, result, or date—and expand failed entries to inspect exit codes and fixes.'
  },
  'hint-files-import': {
    id: 'hint-files-import',
    title: 'Review before enabling',
    body: 'Imported rules from Task Scheduler XML or .relaypack files stay off until you review and enable them.'
  }
}

export interface TourSessionPlan {
  shouldOpen: boolean
  mode: OnboardingMode
  phase: 'welcome' | 'step'
  stepIndex: number
  steps: TourStep[]
}

/** Determine whether the tour should auto-open on startup and which steps/mode to show. */
export function resolveTourBootPlan(
  onboarding: OnboardingState,
  currentVersion: number = CURRENT_TOUR_VERSION,
  allSteps: TourStep[] = TOUR_STEPS
): TourSessionPlan {
  if (onboarding.status === 'not_started') {
    return {
      shouldOpen: true,
      mode: 'first',
      phase: 'welcome',
      stepIndex: 0,
      steps: allSteps
    }
  }

  if (onboarding.status === 'in_progress') {
    const mode: OnboardingMode = onboarding.lastMode ?? 'first'
    const steps = mode === 'whats_new'
      ? allSteps.filter((step) => step.addedInVersion > onboarding.version)
      : allSteps
    if (steps.length === 0) {
      return { shouldOpen: false, mode, phase: 'step', stepIndex: 0, steps: [] }
    }
    const clampedIndex = Math.min(Math.max(0, onboarding.stepIndex), steps.length - 1)
    return {
      shouldOpen: true,
      mode,
      phase: 'step',
      stepIndex: clampedIndex,
      steps
    }
  }

  if (onboarding.status === 'completed' && onboarding.version < currentVersion) {
    const addedSteps = allSteps.filter((step) => step.addedInVersion > onboarding.version)
    if (addedSteps.length > 0) {
      return {
        shouldOpen: true,
        mode: 'whats_new',
        phase: 'step',
        stepIndex: 0,
        steps: addedSteps
      }
    }
  }

  return {
    shouldOpen: false,
    mode: onboarding.lastMode ?? 'first',
    phase: 'step',
    stepIndex: 0,
    steps: allSteps
  }
}

/** Return mode-appropriate copy for a tour step. */
export function getStepText(step: TourStep, mode: OnboardingMode): string {
  return mode === 'refresher' ? step.pro : step.intro
}

/** Check whether a contextual hint may appear given all suppression rules. */
export function canShowContextualHint(params: {
  hintId: string
  onboarding: OnboardingState
  tourOpen: boolean
  activeHintId: string | null
  sessionShownCount: number
  isTyping: boolean
  isLoading: boolean
  hasError: boolean
  hasModalOpen: boolean
}): boolean {
  const {
    hintId,
    onboarding,
    tourOpen,
    activeHintId,
    sessionShownCount,
    isTyping,
    isLoading,
    hasError,
    hasModalOpen
  } = params

  if (!onboarding.showTips) return false
  if (tourOpen) return false
  if (onboarding.status !== 'completed' && onboarding.status !== 'skipped') return false
  if (onboarding.seenHints.includes(hintId)) return false
  if (activeHintId !== null && activeHintId !== hintId) return false
  if (activeHintId !== hintId && sessionShownCount >= MAX_HINTS_PER_SESSION) return false
  if (isTyping || isLoading || hasError || hasModalOpen) return false
  return Boolean(CONTEXTUAL_HINTS[hintId])
}

export function isFirstRunFinished(onboarding: OnboardingState): boolean {
  return (
    onboarding.status === 'completed' ||
    onboarding.status === 'skipped' ||
    onboarding.lastMode === 'refresher' ||
    onboarding.lastMode === 'whats_new'
  )
}
