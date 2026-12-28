import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Battery, BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, BatteryWarning, ChevronDown, Clock3, HeartPulse, Plug, Zap } from 'lucide-react'
import type { BatteryDetails, BatterySnapshot, RuleHealthSummary, RuleRow } from '@shared/types/domain'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Button } from '../../components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../components/ui/collapsible'
import { Progress } from '../../components/ui/progress'
import { Skeleton } from '../../components/ui/skeleton'
import { nextScheduledTime } from '../../../main/utils/time-scheduler'
import { cn } from '../../lib/utils'

export function DashboardNextRunCard({ rules }: { rules: RuleRow[] }): JSX.Element {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(timer) }, [])
  const upcoming = useMemo(() => rules.map((rule) => ({ rule, at: rule.enabled ? nextScheduledTime(rule.trigger, now, rule.last_fired_at) : null })).filter((item): item is { rule: RuleRow; at: Date } => item.at !== null).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 4), [rules, now])
  return <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
    <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Clock3 className="h-4 w-4" aria-hidden /> Next scheduled runs</CardTitle></CardHeader>
    <CardContent>{upcoming.length ? <ul className="space-y-3">{upcoming.map(({ rule, at }) => <li key={rule.id} className="flex items-center justify-between gap-3"><span className="truncate text-sm font-medium">{rule.name}</span><time className="shrink-0 text-xs tabular-nums text-muted-foreground">{at.toLocaleString()}</time></li>)}</ul> : <p className="text-sm text-muted-foreground">No enabled time triggers are scheduled.</p>}</CardContent>
  </Card>
}

export function DashboardBatteryCard(): JSX.Element {
  const [battery, setBattery] = useState<BatterySnapshot | null>(null)
  const [details, setDetails] = useState<BatteryDetails | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [detailsLoaded, setDetailsLoaded] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const refreshBattery = async (): Promise<void> => {
    try {
      const result = await window.api.batteryRead()
      setBattery(result.ok ? result.data ?? null : null)
    } catch {
      setBattery(null)
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    void refreshBattery()
    const timer = window.setInterval(() => void refreshBattery(), 4_000)
    const handleFocus = (): void => void refreshBattery()
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') void refreshBattery()
    }

    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])

  useEffect(() => {
    if (!expanded) return
    let active = true
    setDetailsLoaded(false)
    const refreshDetails = (): void => {
      void window.api.batteryDetailsRead().then((result) => {
        if (active) setDetails(result.ok ? result.data ?? null : null)
      }).catch(() => {
        if (active) setDetails(null)
      }).finally(() => {
        if (active) setDetailsLoaded(true)
      })
    }

    void refreshBattery()
    refreshDetails()
    const detailsTimer = window.setInterval(refreshDetails, 8_000)
    return () => {
      active = false
      window.clearInterval(detailsTimer)
    }
  }, [expanded])

  const isCharging = Boolean(battery?.charging)
  const isPluggedIn = Boolean(battery?.pluggedIn)
  const isFullyCharged = isPluggedIn && (battery?.percent ?? 0) >= 99 && !isCharging

  const formatMinutes = (mins: number): string => {
    if (mins < 60) return `${mins} min`
    const hours = Math.floor(mins / 60)
    const remaining = mins % 60
    return remaining > 0 ? `${hours}h ${remaining}m` : `${hours}h`
  }

  const heroStatusText = !battery
    ? ''
    : isCharging
      ? battery.minutesToFullCharge
        ? `~${formatMinutes(battery.minutesToFullCharge)} until full`
        : 'Charging…'
      : isFullyCharged
        ? 'Fully charged'
        : isPluggedIn
          ? 'Plugged in (idle)'
          : battery.minutesRemaining !== null
            ? `~${formatMinutes(battery.minutesRemaining)} left`
            : 'Calculating…'

  const metricLabel = isCharging
    ? 'Time to full'
    : isPluggedIn
      ? 'Power mode'
      : 'Runtime estimate'

  const metricValue = !battery
    ? ''
    : isCharging
      ? battery.minutesToFullCharge
        ? formatMinutes(battery.minutesToFullCharge)
        : 'Estimating…'
      : isFullyCharged
        ? 'Fully charged'
        : isPluggedIn
          ? 'Not discharging'
          : battery.minutesRemaining !== null
            ? formatMinutes(battery.minutesRemaining)
            : 'Estimating…'

  const batteryIcon = !battery
    ? Battery
    : isCharging
      ? BatteryCharging
      : battery.percent >= 95
        ? BatteryFull
        : battery.percent >= 50
          ? BatteryMedium
          : battery.percent >= 20
            ? BatteryLow
            : BatteryWarning

  const BatteryIcon = batteryIcon

  const progressColor = !battery
    ? ''
    : isCharging
      ? '[&>[data-slot=indicator]]:bg-emerald-500'
      : isPluggedIn
        ? '[&>[data-slot=indicator]]:bg-primary/80'
        : battery.percent <= 15
          ? '[&>[data-slot=indicator]]:bg-destructive'
          : battery.percent <= 30
            ? '[&>[data-slot=indicator]]:bg-orange-500'
            : ''

  const capacityRetained = details?.designCapacityMwh && details.fullChargeCapacityMwh
    ? Math.round((details.fullChargeCapacityMwh / details.designCapacityMwh) * 100)
    : null
  const formatCapacity = (capacityMwh: number | null | undefined): string => capacityMwh && capacityMwh > 0
    ? `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(capacityMwh / 1000)} Wh`
    : 'Not reported by Windows'

  return <Collapsible open={expanded} onOpenChange={setExpanded} className="h-full">
    <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <BatteryIcon className={cn('h-4 w-4', isCharging && 'text-emerald-500')} aria-hidden />
          Battery
          {isCharging && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Zap className="h-3 w-3" aria-hidden />Charging
            </span>
          )}
          {isFullyCharged && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-blue-600 dark:text-blue-400">
              <Plug className="h-3 w-3" aria-hidden />Full
            </span>
          )}
          {isPluggedIn && !isCharging && !isFullyCharged && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              <Plug className="h-3 w-3" aria-hidden />AC power
            </span>
          )}
        </CardTitle>
        {loaded && battery && <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground">
            {expanded ? 'Less' : 'More'}
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} aria-hidden />
          </Button>
        </CollapsibleTrigger>}
      </CardHeader>
      <CardContent>
        {!loaded ? (
          <div className="space-y-3"><Skeleton className="h-10 w-24" /><Skeleton className="h-2 w-full" /><Skeleton className="h-12 w-full" /></div>
        ) : battery ? (
          <div className="space-y-4">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Charge level</p>
                <p className="mt-1 text-4xl font-semibold leading-none tracking-tight tabular-nums">{battery.percent}%</p>
              </div>
              <p className={cn(
                'text-sm font-medium tabular-nums',
                isCharging && 'text-emerald-600 dark:text-emerald-400',
                isFullyCharged && 'text-blue-600 dark:text-blue-400',
                !isPluggedIn && battery.percent <= 15 && 'text-destructive',
                !isCharging && !isFullyCharged && 'text-muted-foreground'
              )}>
                {heroStatusText}
              </p>
            </div>
            <Progress value={battery.percent} className={cn('h-2', progressColor)} aria-label={`${battery.percent}% battery charge`} />
            <dl className="grid grid-cols-2 gap-3 border-t border-border/60 pt-3">
              <div>
                <dt className="text-xs text-muted-foreground">Power source</dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm font-medium">
                  {battery.pluggedIn ? <><Plug className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />AC power</> : 'Battery'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{metricLabel}</dt>
                <dd className="mt-1 text-sm font-medium tabular-nums">{metricValue}</dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center">
            <span className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Battery className="h-4 w-4" aria-hidden />
            </span>
            <p className="text-sm font-medium">No battery data available</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Relay shows charge and power status when Windows reports a battery for this device.
            </p>
            <Button asChild size="sm" variant="outline" className="mt-3">
              <Link to="/rules/new">Create a battery rule</Link>
            </Button>
          </div>
        )}
      </CardContent>
      {loaded && battery && <CollapsibleContent className="overflow-hidden data-[state=open]:animate-battery-details-down data-[state=closed]:animate-battery-details-up motion-reduce:animate-none">
        <div className="space-y-3 border-t border-border/60 px-6 pb-5 pt-4">
          {!detailsLoaded ? (
            <div className="grid grid-cols-2 gap-3" role="status" aria-label="Loading battery details">
              {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-16 rounded-xl" />)}
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">Battery status</dt>
                  <dd className="mt-1.5 text-sm font-medium">{details?.status ?? (isCharging ? 'Charging' : battery.pluggedIn ? 'On AC power' : 'Discharging')}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">Chemistry</dt>
                  <dd className="mt-1.5 text-sm font-medium">{details?.chemistry ?? 'Not reported by Windows'}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">Full-charge capacity</dt>
                  <dd className="mt-1.5 text-sm font-medium tabular-nums">{formatCapacity(details?.fullChargeCapacityMwh)}</dd>
                </div>
                <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                  <dt className="text-xs text-muted-foreground">Original design capacity</dt>
                  <dd className="mt-1.5 text-sm font-medium tabular-nums">{formatCapacity(details?.designCapacityMwh)}</dd>
                </div>
              </dl>
              {capacityRetained !== null && <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">Capacity retained</span>
                  <span className="text-sm font-semibold tabular-nums">{capacityRetained}%</span>
                </div>
                <Progress value={capacityRetained} className="h-1.5" aria-label={`${capacityRetained}% of design capacity retained`} />
                <p className="mt-2 text-[11px] leading-4 text-muted-foreground">Full-charge capacity compared with the battery’s original design capacity.</p>
              </div>}
            </>
          )}
          <p className="text-xs leading-5 text-muted-foreground">Windows does not provide app-by-app power use through this battery feed.</p>
        </div>
      </CollapsibleContent>}
    </Card>
  </Collapsible>
}

export function DashboardHealthCard({ rules }: { rules: RuleRow[] }): JSX.Element {
  const [health, setHealth] = useState<RuleHealthSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { let active = true; void window.api.activityHealth().then((result) => { if (active) { setHealth(result.ok ? result.data ?? [] : []); setLoaded(true) } }); return () => { active = false } }, [])
  const byId = new Map(health.map((item) => [item.rule_id, item]))
  const monitored = rules.filter((rule) => rule.enabled || rule.status === 'errored' || rule.status === 'paused')
    .map((rule) => ({ rule, health: byId.get(rule.id) }))
    .sort((left, right) => Number(right.rule.status === 'errored' || right.health?.last_result === 'failed') - Number(left.rule.status === 'errored' || left.health?.last_result === 'failed'))
    .slice(0, 5)
  return <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
    <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><HeartPulse className="h-4 w-4" aria-hidden /> Rule health</CardTitle></CardHeader>
    <CardContent>{!loaded ? <Skeleton className="h-12 w-full" /> : monitored.length ? <ul className="space-y-3">{monitored.map(({ rule, health: row }) => {
      const needsAttention = rule.status === 'errored' || row?.last_result === 'failed'
      const outcome = row?.last_result ? `Last ${row.last_result}` : 'No run data'
      const status = rule.status === 'paused' ? 'paused' : needsAttention ? 'needs attention' : rule.enabled ? 'healthy' : 'off'
      return <li key={rule.id} className="flex items-center justify-between gap-3"><span className="min-w-0"><span className="block truncate text-sm font-medium">{rule.name}</span><span className="text-xs text-muted-foreground">{outcome} · {status}</span></span><span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">{row ? `${Math.round(row.success_rate * 100)}% · ${Math.round(row.average_duration_ms ?? 0)} ms avg` : 'No run data'}</span></li>
    })}</ul> : <p className="text-sm text-muted-foreground">No enabled rules have run yet.</p>}</CardContent>
  </Card>
}
