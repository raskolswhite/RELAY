import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Breadcrumbs } from '../../components/layout/Breadcrumbs'
import { useAppStore } from '../../store/appStore'
import type { ActivityEntry, RuleRow } from '../../../../shared/types'

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${sec}s`
  return `${sec}s`
}

export function healthOf(rule: RuleRow): 'good' | 'broken' | 'paused' {
  if (rule.status === 'paused') return 'paused'
  if (rule.status === 'errored' || rule.consecutive_failures > 0) return 'broken'
  return 'good'
}

const SOURCE_LABEL: Record<string, string> = { manual: 'Rule', template: 'Template', imported: 'Imported workflow' }

export function Dashboard(): JSX.Element {
  const { counts, engineState, refreshCounts, refreshEngineState } = useAppStore()
  const [rules, setRules] = useState<RuleRow[]>([])
  const [recent, setRecent] = useState<ActivityEntry[]>([])
  const [, setTick] = useState(0)

  const load = useCallback(async () => {
    setRules(await window.api.rulesList())
    const { entries } = await window.api.activityList(1, 10)
    setRecent(entries)
    await refreshCounts()
    await refreshEngineState()
  }, [refreshCounts, refreshEngineState])

  useEffect(() => {
    void load()
    const interval = setInterval(() => setTick((t) => t + 1), 1000) // live durations (spec §10.3)
    return () => clearInterval(interval)
  }, [load])

  const tiles = [
    { label: 'Total rules', value: counts.total },
    { label: 'On', value: counts.on },
    { label: 'Off', value: counts.off },
    { label: 'Broken', value: counts.broken }
  ]

  return (
    <div>
      <Breadcrumbs items={[]} />
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <Badge variant={engineState === 'running' ? 'secondary' : 'destructive'}>
          {engineState === 'running' ? 'Engine running' : 'All rules paused'}
        </Badge>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label} className="rounded-xl border shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">{t.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-semibold">{t.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mb-6 rounded-xl shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Status</CardTitle>
        </CardHeader>
        <CardContent>
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rules yet. <Link className="underline" to="/rules/new">Create your first rule</Link> or pick a template.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Source</th>
                  <th className="py-2 pr-4 font-medium">On/Off</th>
                  <th className="py-2 pr-4 font-medium">Health</th>
                  <th className="py-2 pr-4 font-medium">On for</th>
                  <th className="py-2 pr-4 font-medium">Active for</th>
                  <th className="py-2 font-medium">Last fired</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => {
                  const health = healthOf(r)
                  return (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-4">
                        <Link to={`/rules/${r.id}`} className="hover:underline">
                          {r.name}
                        </Link>
                      </td>
                      <td className="py-2 pr-4">
                        <Badge variant="outline">{SOURCE_LABEL[r.source] ?? r.source}</Badge>
                      </td>
                      <td className="py-2 pr-4">{r.enabled ? 'On' : 'Off'}</td>
                      <td className="py-2 pr-4">
                        <span className={health === 'good' ? 'text-success' : health === 'broken' ? 'text-destructive' : 'text-warning'}>
                          {health === 'good' ? 'Good' : health === 'broken' ? 'Broken' : 'Paused'}
                        </span>
                      </td>
                      <td className="py-2 pr-4">{r.enabled && r.enabled_at ? formatDuration(Date.now() - r.enabled_at) : ''}</td>
                      <td className="py-2 pr-4">{r.active_since ? formatDuration(Date.now() - r.active_since) : ''}</td>
                      <td className="py-2">{r.last_fired_at ? formatDuration(Date.now() - r.last_fired_at) + ' ago' : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-xl shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-base">Recent activity</CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link to="/activity">View all</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
          ) : (
            <ul className="space-y-2">
              {recent.map((e) => (
                <li key={e.id} className="flex items-center justify-between text-sm">
                  <span>
                    {e.rule_name ?? 'Relay'} — {e.message}
                  </span>
                  <span className={e.result === 'failed' ? 'text-destructive' : e.result === 'skipped' ? 'text-warning' : 'text-muted-foreground'}>{e.result}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
