import { create } from 'zustand'
import type { AppSettings, EngineState, OnboardingMode, OnboardingState, RelayLanguage, ThemeSetting } from '@shared/types/domain'
import {
  CURRENT_TOUR_VERSION,
  DEFAULT_ONBOARDING_STATE,
  TOUR_STEPS,
  canShowContextualHint,
  isFirstRunFinished,
  resolveTourBootPlan,
  type TourStep
} from '@shared/onboarding/tour-config'
import { unwrap } from '../lib/ipc'

interface HintCheckFlags {
  isTyping: boolean
  isLoading: boolean
  hasError: boolean
  hasModalOpen: boolean
}

interface AppState {
  theme: ThemeSetting
  language: RelayLanguage
  resolvedTheme: 'light' | 'dark'
  onboardingDone: boolean
  onboardingLoaded: boolean
  onboarding: OnboardingState
  tourOpen: boolean
  tourMode: OnboardingMode
  tourPhase: 'welcome' | 'step'
  tourStepIndex: number
  tourSteps: TourStep[]
  activeHintId: string | null
  sessionShownHintIds: string[]
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  engineState: EngineState['state']
  counts: { total: number; on: number; off: number; broken: number }
  loadTheme: () => Promise<void>
  applyTheme: (t: ThemeSetting) => void
  applyLanguage: (language: RelayLanguage) => void
  applyAppearance: (appearance: AppSettings['appearance']) => void
  loadOnboarding: () => Promise<void>
  completeOnboarding: () => Promise<void>
  startTour: (mode?: OnboardingMode) => Promise<void>
  beginTourFromWelcome: () => Promise<void>
  setTourStepIndex: (index: number) => Promise<void>
  finishTour: () => Promise<void>
  skipTour: () => Promise<void>
  setShowTips: (showTips: boolean) => Promise<void>
  resetHints: () => Promise<void>
  syncOnboarding: (onboarding: OnboardingState) => void
  tryActivateHint: (hintId: string, flags: HintCheckFlags) => boolean
  clearActiveHint: (hintId?: string) => void
  dismissHint: (hintId: string) => Promise<void>
  refreshEngineState: () => Promise<void>
  refreshCounts: () => Promise<void>
}

async function persistOnboarding(next: OnboardingState): Promise<OnboardingState> {
  try {
    const res = await window.api.settingsUpdate({ onboarding: next })
    if (res.ok && res.data?.onboarding) return res.data.onboarding
  } catch {
    // Keep optimistic state if IPC fails transiently
  }
  return next
}

export const useAppStore = create<AppState>((set, get) => ({
  theme: 'system',
  language: 'en',
  resolvedTheme: 'light',
  onboardingDone: true,
  onboardingLoaded: false,
  onboarding: { ...DEFAULT_ONBOARDING_STATE, status: 'completed' },
  tourOpen: false,
  tourMode: 'first',
  tourPhase: 'welcome',
  tourStepIndex: 0,
  tourSteps: TOUR_STEPS,
  activeHintId: null,
  sessionShownHintIds: [],
  sidebarCollapsed: localStorage.getItem('relay.sidebarCollapsed') === '1',
  toggleSidebar: () =>
    set((s) => {
      const sidebarCollapsed = !s.sidebarCollapsed
      localStorage.setItem('relay.sidebarCollapsed', sidebarCollapsed ? '1' : '0')
      return { sidebarCollapsed }
    }),
  engineState: 'running',
  counts: { total: 0, on: 0, off: 0, broken: 0 },

  loadTheme: async () => {
    try {
      const settings: AppSettings = unwrap(await window.api.settingsGet())
      set({ theme: settings.theme })
      get().applyTheme(settings.theme)
      get().applyAppearance(settings.appearance)
      get().applyLanguage(settings.language)
    } catch {
      // settings unavailable: keep defaults
    }
  },

  applyTheme: (t) => {
    const root = document.documentElement
    root.classList.remove('light', 'dark')
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    root.classList.add(dark ? 'dark' : 'light')
    set({ resolvedTheme: dark ? 'dark' : 'light' })
  },

  applyLanguage: (language) => {
    set({ language })
  },

  applyAppearance: (appearance) => {
    const root = document.documentElement
    root.dataset.textScale = appearance.textScale
    root.dataset.highContrast = String(appearance.highContrast)
    root.dataset.reducedMotion = String(appearance.reducedMotion)
    root.style.setProperty('--relay-ocean', hexToHsl(appearance.accent))
  },

  loadOnboarding: async () => {
    try {
      const settings = unwrap(await window.api.settingsGet())
      const onboarding = settings.onboarding ?? {
        ...DEFAULT_ONBOARDING_STATE,
        status: settings.onboardingDone ? 'completed' : 'not_started'
      }
      const plan = resolveTourBootPlan(onboarding, CURRENT_TOUR_VERSION, TOUR_STEPS)
      set({
        onboarding,
        onboardingLoaded: true,
        onboardingDone: settings.onboardingDone && !plan.shouldOpen,
        tourOpen: plan.shouldOpen,
        tourMode: plan.mode,
        tourPhase: plan.phase,
        tourStepIndex: plan.stepIndex,
        tourSteps: plan.steps
      })
    } catch {
      set({
        onboardingLoaded: true,
        onboardingDone: true,
        tourOpen: false
      })
    }
  },

  completeOnboarding: async () => {
    await get().finishTour()
  },

  startTour: async (mode = 'refresher') => {
    const next: OnboardingState = {
      ...get().onboarding,
      version: CURRENT_TOUR_VERSION,
      status: 'in_progress',
      lastMode: mode,
      stepIndex: 0
    }
    set({
      onboarding: next,
      onboardingDone: isFirstRunFinished(next),
      tourOpen: true,
      tourMode: mode,
      tourPhase: mode === 'first' ? 'welcome' : 'step',
      tourStepIndex: 0,
      tourSteps: TOUR_STEPS,
      activeHintId: null
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  beginTourFromWelcome: async () => {
    const next: OnboardingState = {
      ...get().onboarding,
      version: CURRENT_TOUR_VERSION,
      status: 'in_progress',
      lastMode: get().tourMode,
      stepIndex: 0
    }
    set({
      onboarding: next,
      tourPhase: 'step',
      tourStepIndex: 0
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  setTourStepIndex: async (index) => {
    const steps = get().tourSteps
    const clamped = Math.min(Math.max(0, index), Math.max(0, steps.length - 1))
    const next: OnboardingState = {
      ...get().onboarding,
      status: 'in_progress',
      lastMode: get().tourMode,
      stepIndex: clamped
    }
    set({
      onboarding: next,
      tourStepIndex: clamped
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  finishTour: async () => {
    const current = get().onboarding
    const next: OnboardingState = {
      ...current,
      version: CURRENT_TOUR_VERSION,
      status: 'completed',
      lastMode: get().tourMode,
      stepIndex: 0,
      completedAt: current.completedAt ?? Date.now()
    }
    set({
      onboarding: next,
      onboardingDone: true,
      tourOpen: false,
      tourStepIndex: 0
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  skipTour: async () => {
    const current = get().onboarding
    const next: OnboardingState = {
      ...current,
      version: CURRENT_TOUR_VERSION,
      status: 'skipped',
      lastMode: get().tourMode,
      stepIndex: 0
    }
    set({
      onboarding: next,
      onboardingDone: true,
      tourOpen: false,
      tourStepIndex: 0
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  setShowTips: async (showTips) => {
    const next: OnboardingState = { ...get().onboarding, showTips }
    set((state) => ({
      onboarding: next,
      activeHintId: showTips ? state.activeHintId : null
    }))
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  resetHints: async () => {
    const next: OnboardingState = { ...get().onboarding, seenHints: [] }
    set({
      onboarding: next,
      activeHintId: null,
      sessionShownHintIds: []
    })
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  syncOnboarding: (onboarding) => {
    set({
      onboarding,
      onboardingDone: isFirstRunFinished(onboarding)
    })
  },

  tryActivateHint: (hintId, flags) => {
    const state = get()
    const allowed = canShowContextualHint({
      hintId,
      onboarding: state.onboarding,
      tourOpen: state.tourOpen,
      activeHintId: state.activeHintId,
      sessionShownCount: state.sessionShownHintIds.length,
      ...flags
    })
    if (!allowed) return false
    set({
      activeHintId: hintId,
      sessionShownHintIds: state.sessionShownHintIds.includes(hintId)
        ? state.sessionShownHintIds
        : [...state.sessionShownHintIds, hintId]
    })
    return true
  },

  clearActiveHint: (hintId) => {
    set((state) => {
      if (!hintId || state.activeHintId === hintId) return { activeHintId: null }
      return state
    })
  },

  dismissHint: async (hintId) => {
    const current = get().onboarding
    const seenHints = current.seenHints.includes(hintId)
      ? current.seenHints
      : [...current.seenHints, hintId]
    const next: OnboardingState = { ...current, seenHints }
    set((state) => ({
      onboarding: next,
      activeHintId: state.activeHintId === hintId ? null : state.activeHintId
    }))
    const saved = await persistOnboarding(next)
    set({ onboarding: saved })
  },

  refreshEngineState: async () => {
    const state = unwrap(await window.api.engineState())
    set({ engineState: state.state })
  },

  refreshCounts: async () => {
    set({ counts: unwrap(await window.api.counts()) })
  }
}))

function hexToHsl(hex: string): string {
  const value = hex.replace('#', '')
  const red = parseInt(value.slice(0, 2), 16) / 255
  const green = parseInt(value.slice(2, 4), 16) / 255
  const blue = parseInt(value.slice(4, 6), 16) / 255
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue)
  const delta = max - min
  let hue = 0
  const lightness = (max + min) / 2
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1))
  if (delta !== 0) {
    if (max === red) hue = ((green - blue) / delta) % 6
    else if (max === green) hue = (blue - red) / delta + 2
    else hue = (red - green) / delta + 4
    hue *= 60
    if (hue < 0) hue += 360
  }
  return `${hue.toFixed(1)} ${Math.round(saturation * 1000) / 10}% ${Math.round(lightness * 1000) / 10}%`
}
