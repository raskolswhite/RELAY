import { Link } from 'react-router-dom'
import { Activity, ArrowRight, ChevronRight, CircleAlert, Clock3, ListChecks } from 'lucide-react'
import { EmptyState } from '../../components/empty-state'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Skeleton } from '../../components/ui/skeleton'
import { cn } from '../../lib/utils'
import type { RuleRow } from '@shared/types/domain'

interface DashboardRulesCardProps {
  rules: RuleRow[]
  loading: boolean
}

function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m`
  return `${seconds}s`
}

function healthOf(rule: RuleRow): 'good' | 'broken' | 'paused' {
  if (rule.status === 'paused') return 'paused'
  if (rule.status === 'errored' || rule.consecutive_failures > 0) return 'broken'
  return 'good'
}

function describeTrigger(rule: RuleRow): string {
  const trigger = rule.trigger
  if (trigger.type === 'time') {
    if (trigger.mode === 'once') return `Once · ${new Date(trigger.at).toLocaleString()}`
    if (trigger.mode === 'daily') return `Daily · ${trigger.time}`
    if (trigger.mode === 'weekly') return `Weekly · ${trigger.time}`
    if (trigger.mode === 'monthly') return `Monthly · ${trigger.lastDay ? 'last day' : `day ${trigger.day}`} · ${trigger.time}`
    if (trigger.mode === 'interval') return `Every ${trigger.every} ${trigger.unit}`
    return `${trigger.mode === 'sunrise' ? 'Sunrise' : 'Sunset'}${trigger.offsetMinutes ? ` ${trigger.offsetMinutes}m` : ''}`
  }
  if (trigger.type === 'battery') return `Battery · ${trigger.thresholds.length} condition${trigger.thresholds.length === 1 ? '' : 's'}`
  if (trigger.type === 'systemEvent') return `System · ${trigger.event}`
  if (trigger.type === 'fileEvent') return `File · ${trigger.events.join(', ')} in ${trigger.folderPath || 'a folder'}`
  if (trigger.type === 'pluginEvent') return `Plug-in · ${trigger.pluginId}.${trigger.triggerId}`
  const appName = trigger.displayName || trigger.exeName.replace(/\.exe$/i, '')
  return `When ${appName} ${trigger.type === 'appOpens' ? 'opens' : 'closes'}`
}

function RuleRowLink({ rule }: { rule: RuleRow }): JSX.Element {
  const health = healthOf(rule)
  const statusLabel = health === 'broken' ? 'Needs attention' : health === 'paused' || !rule.enabled ? 'Off' : 'On'

  return (
    <li>
      <Link
        to={`/rules/${rule.id}`}
        className="group flex min-w-0 items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
            health === 'broken' ? 'bg-destructive/10 text-destructive' :
              rule.enabled ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'
          )}
          aria-hidden
        >
          {health === 'broken' ? <CircleAlert className="h-4 w-4" /> :
            rule.enabled ? <Activity className="h-4 w-4" /> : <Clock3 className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{rule.name}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{describeTrigger(rule)}</span>
        </span>
        <span className="hidden shrink-0 text-right sm:block">
          <span className={cn('block text-xs font-medium', health === 'broken' ? 'text-destructive' : 'text-muted-foreground')}>
            {statusLabel}
          </span>
          <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
            {rule.enabled && rule.enabled_at ? `On ${formatDuration(Date.now() - rule.enabled_at)}` : ' '}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" aria-hidden />
      </Link>
    </li>
  )
}

function RuleListContent({ rules, loading }: DashboardRulesCardProps): JSX.Element {
  if (loading) {
    return (
      <div className="space-y-2 px-3 pb-4" role="status" aria-label="Loading rules">
        {[0, 1, 2].map((item) => <Skeleton key={item} className="h-[60px] w-full rounded-xl" />)}
      </div>
    )
  }

  if (rules.length === 0) {
    return (
      <div className="px-4 pb-4">
        <EmptyState
          icon={ListChecks}
          title="No rules yet"
          description="Start with a template or make a rule for an app or schedule."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="sm"><Link to="/rules/new">Create a rule</Link></Button>
              <Button asChild size="sm" variant="outline"><Link to="/templates">Browse templates</Link></Button>
            </div>
          }
        />
      </div>
    )
  }

  return (
    <ul className="divide-y divide-border/60 px-2 pb-2">
      {rules.slice(0, 5).map((rule) => <RuleRowLink key={rule.id} rule={rule} />)}
    </ul>
  )
}

export function DashboardRulesCard({ rules, loading }: DashboardRulesCardProps): JSX.Element {
  return (
    <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base font-semibold">Your rules</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">The automations you have set up for apps and schedules.</p>
        </div>
        {rules.length > 0 && (
          <Button asChild variant="ghost" size="sm">
            <Link to="/rules">All rules <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden /></Link>
          </Button>
        )}
      </CardHeader>
      <CardContent className="p-3 pt-1">
        <RuleListContent rules={rules} loading={loading} />
      </CardContent>
    </Card>
  )
}
