import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Breadcrumbs } from '../../components/layout/Breadcrumbs'
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { useToast } from '../../hooks/use-toast'
import type { ActivityEntry, RuleRow } from '../../../../shared/types'

const PAGE_SIZE = 50

const RESULT_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  success: 'secondary',
  failed: 'destructive',
  skipped: 'outline',
  info: 'default'
}

export function ActivityLog(): JSX.Element {
  const [entries, setEntries] = useState<ActivityEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [rules, setRules] = useState<RuleRow[]>([])
  const [ruleFilter, setRuleFilter] = useState<string>('all')
  const [resultFilter, setResultFilter] = useState<string>('all')
  const { toast } = useToast()

  const load = useCallback(async () => {
    const res = await window.api.activityList(page, PAGE_SIZE, ruleFilter === 'all' ? null : ruleFilter, resultFilter === 'all' ? null : resultFilter)
    if (res && typeof res === 'object' && 'data' in res && res.data) {
      const d = res.data as { entries: ActivityEntry[]; total: number }
      setEntries(d.entries)
      setTotal(d.total)
    }
  }, [page, ruleFilter, resultFilter])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void window.api.rulesList().then((r) => setRules(Array.isArray(r) ? r : []))
  }, [])

  const clear = async (): Promise<void> => {
    await window.api.activityClear()
    toast({ title: 'Log cleared' })
    await load()
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Activity' }]} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Activity</h1>
        <div className="flex items-center gap-2">
          <Select value={ruleFilter} onValueChange={(v) => { setRuleFilter(v); setPage(1) }}>
            <SelectTrigger className="w-48" aria-label="Filter by rule"><SelectValue placeholder="All rules" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All rules</SelectItem>
              {rules.map((r) => (
                <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={resultFilter} onValueChange={(v) => { setResultFilter(v); setPage(1) }}>
            <SelectTrigger className="w-40" aria-label="Filter by result"><SelectValue placeholder="All results" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All results</SelectItem>
              <SelectItem value="success">Success</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
              <SelectItem value="skipped">Skipped</SelectItem>
              <SelectItem value="info">Info</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => void clear()}>
            <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Clear log
          </Button>
        </div>
      </div>

      <Card className="rounded-xl shadow-sm">
        <CardContent className="p-0">
          {entries.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">No activity matches the current filters.</p>
          ) : (
            <ul className="divide-y">
              {entries.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-4 p-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{e.rule_name ?? 'Relay'}</span>
                      <Badge variant={RESULT_VARIANT[e.result] ?? 'default'}>{e.is_test ? `${e.result} (test)` : e.result}</Badge>
                      {e.action_type && <span className="text-muted-foreground">{e.action_type}</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{e.message}</p>
                    {e.result === 'failed' && e.suggested_fix && <p className="mt-0.5 text-sm text-warning">Suggested fix: {e.suggested_fix}</p>}
                  </div>
                  <time className="shrink-0 text-xs text-muted-foreground">{new Date(e.ts).toLocaleString()}</time>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="mt-4 flex items-center justify-between">
        <span className="text-sm text-muted-foreground">{total} entries</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
