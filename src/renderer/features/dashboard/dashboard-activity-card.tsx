import { Link } from 'react-router-dom'
import { ArrowRight, ScrollText } from 'lucide-react'
import { EmptyState } from '../../components/empty-state'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Skeleton } from '../../components/ui/skeleton'
import { cn } from '../../lib/utils'
import type { ActivityEntry } from '@shared/types/domain'

interface DashboardActivityCardProps {
  recent: ActivityEntry[]
  loading: boolean
}

function resultVariant(result: ActivityEntry['result']): 'secondary' | 'destructive' | 'outline' {
  if (result === 'failed') return 'destructive'
  if (result === 'success') return 'secondary'
  return 'outline'
}

function ActivityContent({ recent, loading }: DashboardActivityCardProps): JSX.Element {
  if (loading) {
    return (
      <div className="space-y-3 px-5 pb-5" role="status" aria-label="Loading activity">
        {[0, 1, 2].map((item) => (
          <div key={item} className="flex gap-3">
            <Skeleton className="mt-1 h-2 w-2 rounded-full" />
            <div className="flex-1 space-y-2"><Skeleton className="h-3 w-2/5" /><Skeleton className="h-3 w-4/5" /></div>
          </div>
        ))}
      </div>
    )
  }

  if (recent.length === 0) {
    return (
      <div className="px-4 pb-4">
        <EmptyState icon={ScrollText} title="Nothing has happened yet" description="Rule runs and action results will appear here." />
      </div>
    )
  }

  return (
    <ul className="divide-y divide-border/60 px-5 pb-2">
      {recent.slice(0, 4).map((entry) => (
        <li key={entry.id} className="flex min-w-0 items-start gap-3 py-3">
          <span
            className={cn(
              'mt-1.5 h-2 w-2 shrink-0 rounded-full',
              entry.result === 'failed' ? 'bg-destructive' : entry.result === 'success' ? 'bg-success' : 'bg-muted-foreground/50'
            )}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{entry.rule_name ?? 'Relay'}</p>
            <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{entry.message}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <Badge variant={resultVariant(entry.result)} className="px-2 py-0 text-[10px] font-medium">
              {entry.is_test ? `${entry.result} test` : entry.result}
            </Badge>
            <time dateTime={new Date(entry.ts).toISOString()} className="text-[10px] tabular-nums text-muted-foreground">
              {new Date(entry.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function DashboardActivityCard({ recent, loading }: DashboardActivityCardProps): JSX.Element {
  return (
    <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-base font-semibold">Recent activity</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">What Relay did most recently.</p>
        </div>
        {recent.length > 0 && (
          <Button asChild variant="ghost" size="sm">
            <Link to="/activity">View all <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden /></Link>
          </Button>
        )}
      </CardHeader>
      <CardContent className="p-0 pt-1">
        <ActivityContent recent={recent} loading={loading} />
      </CardContent>
    </Card>
  )
}
