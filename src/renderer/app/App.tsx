import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Dashboard } from '../features/dashboard/dashboard'
import { RulesList } from '../features/rules/rules-list'
import { RuleBuilder } from '../features/builder/rule-builder'
import { Templates } from '../features/templates/templates'
import { ActivityLog } from '../features/activity/activity-log'
import { ImportedFiles } from '../features/files/imported-files'
import { Plugins } from '../features/plugins/plugins'
import { Settings } from '../features/settings/settings'
import { Onboarding } from '../features/onboarding/onboarding'
import { useAppStore } from '../stores/app.store'
import { AppLayout } from '../components/app-layout'

export default function App(): JSX.Element {
  const { loadTheme, loadOnboarding, tourOpen } = useAppStore()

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
        <Route path="/plugins" element={<Plugins />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {tourOpen && <Onboarding />}
    </AppLayout>
  )
}