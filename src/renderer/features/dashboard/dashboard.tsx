import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { PageHeader } from '../../components/page-header'
import { Button } from '../../components/ui/button'
import { unwrap } from '../../lib/ipc'
import { useAppStore } from '../../stores/app.store'
import { BentoDashboard } from './bento-dashboard'
import type { ActivityEntry, RuleRow } from '@shared/types/domain'
import type { DashboardWidgetId } from '@shared/types/domain'

export function Dashboard(): JSX.Element {
  const { counts, engineState, refreshCounts, refreshEngineState } = useAppStore()
  const [rules, setRules] = useState<RuleRow[]>([])
  const [recent, setRecent] = useState<ActivityEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [widgets, setWidgets] = useState<DashboardWidgetId[]>(['modes', 'rules', 'nextRun', 'battery', 'activity', 'health'])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const [rulesResult, activityResult, settingsResult] = await Promise.all([
        window.api.rulesList(),
        window.api.activityList(1, 10),
        window.api.settingsGet()
      ])
      setRules(unwrap(rulesResult))
      setRecent(unwrap(activityResult).entries)
      const settings = unwrap(settingsResult)
      setWidgets(settings.dashboardWidgets)
      await Promise.all([refreshCounts(), refreshEngineState()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Relay could not load the dashboard.')
    } finally {
      setLoading(false)
    }
  }, [refreshCounts, refreshEngineState])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <Breadcrumbs items={[]} />
      <PageHeader
        title="Dashboard"
        description="Your automations, at a glance."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/templates">Browse templates</Link>
            </Button>
            <Button asChild data-tour="new-rule-action">
              <Link to="/rules/new">
                <Plus aria-hidden />
                New rule
              </Link>
            </Button>
          </>
        }
      />

      <BentoDashboard
        counts={counts}
        engineState={engineState}
        rules={rules}
        recent={recent}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        widgets={widgets}
        onWidgetsChange={async (next) => {
          const previous = widgets
          setWidgets(next)
          try {
            const saved = unwrap(await window.api.settingsUpdate({ dashboardWidgets: next }))
            setWidgets(saved.dashboardWidgets)
          } catch (cause) {
            setWidgets(previous)
            throw cause
          }
        }}
      />
    </div>
  )
}
