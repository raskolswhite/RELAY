import { create } from 'zustand'
import type { AppSettings, EngineState, ThemeSetting } from '../../../shared/types/domain'

interface AppState {
  theme: ThemeSetting
  onboardingDone: boolean
  engineState: EngineState['state']
  counts: { total: number; on: number; off: number; broken: number }
  loadTheme: () => Promise<void>
  applyTheme: (t: ThemeSetting) => void
  loadOnboarding: () => Promise<void>
  completeOnboarding: () => Promise<void>
  refreshEngineState: () => Promise<void>
  refreshCounts: () => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  theme: 'system',
  onboardingDone: true,
  engineState: 'running',
  counts: { total: 0, on: 0, off: 0, broken: 0 },

  loadTheme: async () => {
    try {
      const settings: AppSettings = await window.api.settingsGet()
      set({ theme: settings.theme })
      get().applyTheme(settings.theme)
    } catch {
      // settings unavailable: keep defaults
    }
  },

  applyTheme: (t) => {
    const root = document.documentElement
    root.classList.remove('light', 'dark')
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    root.classList.add(dark ? 'dark' : 'light')
  },

  loadOnboarding: async () => {
    try {
      const settings = await window.api.settingsGet()
      set({ onboardingDone: settings.onboardingDone })
    } catch {
      set({ onboardingDone: true })
    }
  },

  completeOnboarding: async () => {
    await window.api.onboardingDone()
    set({ onboardingDone: true })
  },

  refreshEngineState: async () => {
    const state = await window.api.engineState()
    set({ engineState: state.state })
  },

  refreshCounts: async () => {
    const counts = await window.api.counts()
    set({ counts })
  }
}))