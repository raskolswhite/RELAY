import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import './lib/gsap'
import { Dashboard } from './features/dashboard/Dashboard'
import { RulesList } from './features/rules/RulesList'
import { RuleBuilder } from './features/builder/RuleBuilder'
import { Templates } from './features/templates/Templates'
import { ActivityLog } from './features/activity/ActivityLog'
import { ImportedFiles } from './features/files/ImportedFiles'
import { Settings } from './features/settings/Settings'
import { Onboarding } from './features/onboarding/Onboarding'
import { useAppStore } from './store/appStore'
import { AppLayout } from './components/layout/AppLayout'

export default function App(): JSX.Element {
  const { loadTheme, loadOnboarding, onboardingDone } = useAppStore()

  useEffect(() => {
    void loadTheme()
    void loadOnboarding()
  }, [loadTheme, loadOnboarding])

  return (
    <AppLayout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/rules" element={<RulesList />} />
        <Route path="/rules/new" element={<RuleBuilder />} />
        <Route path="/rules/:id" element={<RuleBuilder />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="/activity" element={<ActivityLog />} />
        <Route path="/files" element={<ImportedFiles />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!onboardingDone && <Onboarding />}
    </AppLayout>
  )
}
