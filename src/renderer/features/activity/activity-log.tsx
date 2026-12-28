import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AnimatePresence, motion } from 'motion/react'
import { Card, CardContent } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { EmptyState } from '../../components/empty-state'
import { PageHeader } from '../../components/page-header'
import { DatePicker } from '../../components/ui/date-picker'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { ChevronDown, ChevronLeft, ChevronRight, Clock, Download, Lightbulb, ScrollText, Terminal, Trash2 } from 'lucide-react'
import { unwrap } from '../../lib/ipc'
import { ContextualHint } from '../onboarding/contextual-hint'
import type { ActivityEntry, RuleRow } from '@shared/types/domain'
import { cn } from '../../lib/utils'

const PAGE_SIZE = 50

const RESULT_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  success: 'secondary',
  failed: 'destructive',
  skipped: 'outline',
  info: 'default'
}

/** Derive a human-readable explanation of what went wrong for failed entries. */
function describeFailure(entry: ActivityEntry): { what: string; howToFix: string } {
  const msg = entry.message.toLowerCase()

  if (msg.includes('safe mode')) {
    return {
      what: 'Relay crashed three times in a row on startup and entered safe mode to protect your system.',
      howToFix: 'Open the Rules page. Check each rule for misconfigured triggers or actions (especially apps that no longer exist). Re-enable rules one at a time, restarting between each, to isolate the problem rule.'
    }
  }
  if (entry.exit_code !== null && entry.exit_code !== undefined && entry.exit_code !== 0) {
    return {
      what: `The action exited with code ${entry.exit_code}, meaning it did not complete successfully.`,
      howToFix: entry.suggested_fix ?? 'Check the command output below. Verify the target program exists and the arguments are correct. Try running it manually in a terminal to see the full error.'
    }
  }
  if (msg.includes('not found') || msg.includes('no such file') || msg.includes('cannot find')) {
    return {
      what: 'The target file or program could not be found at the specified path.',
      howToFix: entry.suggested_fix ?? 'Open the rule and update the action\'s path to point to the correct file. The program may have been moved, renamed, or uninstalled.'
    }
  }
  if (msg.includes('access') || msg.includes('permission') || msg.includes('denied')) {
    return {
      what: 'The action was blocked by a permissions or access control issue.',
      howToFix: entry.suggested_fix ?? 'Try enabling "Run as administrator" on the action, or check that the target file is not locked by another program.'
    }
  }
  if (msg.includes('timeout') || msg.includes('timed out')) {
    return {
      what: 'The action took too long and was terminated.',
      howToFix: entry.suggested_fix ?? 'The target program may be hanging. Try increasing the timeout or check if the program requires user interaction to proceed.'
    }
  }
  return {
    what: entry.message,
    howToFix: entry.suggested_fix ?? 'Review the error message and check that the rule\'s trigger and actions are configured correctly. Test the rule manually using the "Run once" button in the rule editor.'
  }
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

export function ActivityLog(): JSX.Element {
  const [entries, setEntries] = useState<ActivityEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [rules, setRules] = useState<RuleRow[]>([])
  const [ruleFilter, setRuleFilter] = useState<string>('all')
  const [resultFilter, setResultFilter] = useState<string>('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [expandedId, setExpandedId] = useState<number | null>(null)

  const load = useCallback(async () => {
    const { entries: rows, total: count } = unwrap(
      await window.api.activityList(page, PAGE_SIZE, ruleFilter === 'all' ? null : ruleFilter, resultFilter === 'all' ? null : resultFilter, startDate || null, endDate || null)
    )
    setEntries(rows)
    setTotal(count)
  }, [page, ruleFilter, resultFilter, startDate, endDate])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void window.api.rulesList().then((res) => setRules(res.ok && res.data ? res.data : []))
  }, [])

  const clear = async (): Promise<void> => {
    unwrap(await window.api.activityClear())
    toast.success('Log cleared', { description: 'Every entry was removed.' })
    await load()
  }

  const exportCsv = async (): Promise<void> => {
    const result = unwrap(await window.api.activityExportCsv(
      ruleFilter === 'all' ? null : ruleFilter,
      resultFilter === 'all' ? null : resultFilter,
      startDate || null,
      endDate || null
    ))
    if (result.savedPath) toast.success('Activity exported', { description: result.savedPath })
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const hasDetails = (e: ActivityEntry): boolean =>
    !!(e.output || (e.exit_code !== null && e.exit_code !== undefined) || e.suggested_fix || e.duration_ms || e.result === 'failed')

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Activity' }]} />
      <PageHeader
        title="Activity"
        description="Every trigger, action and failure Relay recorded."
        actions={
          <>
            <ContextualHint id="hint-activity-filters" placement="bottom">
              <Select value={ruleFilter} onValueChange={(v) => { setRuleFilter(v); setPage(1) }}>
                <SelectTrigger className="w-44" aria-label="Filter by rule"><SelectValue placeholder="All rules" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All rules</SelectItem>
                  {rules.map((r) => (
                    <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ContextualHint>
            <Select value={resultFilter} onValueChange={(v) => { setResultFilter(v); setPage(1) }}>
              <SelectTrigger className="w-36" aria-label="Filter by result"><SelectValue placeholder="All results" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All results</SelectItem>
                <SelectItem value="success">Success</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
                <SelectItem value="skipped">Skipped</SelectItem>
                <SelectItem value="info">Info</SelectItem>
              </SelectContent>
            </Select>
            <DatePicker
              label="From"
              placeholder="From date"
              value={startDate}
              onChange={(v) => { setStartDate(v); setPage(1) }}
              className="w-40"
            />
            <DatePicker
              label="To"
              placeholder="To date"
              value={endDate}
              onChange={(v) => { setEndDate(v); setPage(1) }}
              className="w-40"
            />
            <Button variant="outline" onClick={() => void exportCsv()}>
              <Download className="mr-2 h-4 w-4" aria-hidden /> Export CSV
            </Button>
            <HoldToDeleteButton variant="outline" size="default" title="Hold to clear log" onDelete={() => void clear()}>
              <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Clear log
            </HoldToDeleteButton>
          </>
        }
      />

      <Card className="rounded-xl shadow-sm">
        <CardContent className="p-0">
          {entries.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={ScrollText}
                title={total === 0 ? 'No activity yet' : 'Nothing matches these filters'}
                description={
                  total === 0
                    ? 'When a rule fires, or an action fails, the entry lands here.'
                    : 'Widen the rule or result filter to see more.'
                }
              />
            </div>
          ) : (
            <ul className="stagger divide-y divide-border/50">
              {entries.map((e) => {
                const expanded = expandedId === e.id
                const expandable = hasDetails(e)
                const failure = e.result === 'failed' ? describeFailure(e) : null

                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={cn(
                        'flex w-full items-start justify-between gap-4 p-3 text-left transition-colors',
                        expandable && 'cursor-pointer hover:bg-muted/40',
                        !expandable && 'cursor-default',
                        expanded && 'bg-muted/30'
                      )}
                      onClick={() => expandable && setExpandedId(expanded ? null : e.id)}
                      aria-expanded={expandable ? expanded : undefined}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium">{e.rule_name ?? 'Relay'}</span>
                          <Badge variant={RESULT_VARIANT[e.result] ?? 'default'}>{e.is_test ? `${e.result} (test)` : e.result}</Badge>
                          {e.action_type && <span className="text-muted-foreground">{e.action_type}</span>}
                          {e.duration_ms != null && e.duration_ms > 0 && (
                            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                              <Clock className="h-3 w-3" aria-hidden />{formatDuration(e.duration_ms)}
                            </span>
                          )}
                        </div>
                        <p className={cn('mt-0.5 text-sm text-muted-foreground', !expanded && 'line-clamp-2')}>{e.message}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <time className="text-xs tabular-nums text-muted-foreground">{new Date(e.ts).toLocaleString()}</time>
                        {expandable && (
                          <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform duration-200', expanded && 'rotate-180')} aria-hidden />
                        )}
                      </div>
                    </button>

                    <AnimatePresence initial={false}>
                      {expanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                          className="overflow-hidden border-t border-border/40 bg-muted/20"
                        >
                          <div className="px-4 pb-4 pt-3 space-y-3">
                            {/* Full message */}
                            <div>
                              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Details</p>
                              <p className="mt-1 text-sm">{e.message}</p>
                            </div>

                            {/* What went wrong (failed entries) */}
                            {failure && (
                              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                                <div>
                                  <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-destructive">
                                    <Terminal className="h-3.5 w-3.5" aria-hidden />What went wrong
                                  </p>
                                  <p className="mt-1 text-sm">{failure.what}</p>
                                </div>
                                <div>
                                  <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-green-600 dark:text-green-400">
                                    <Lightbulb className="h-3.5 w-3.5" aria-hidden />How to fix
                                  </p>
                                  <p className="mt-1 text-sm">{failure.howToFix}</p>
                                </div>
                              </div>
                            )}

                            {/* Command output */}
                            {e.output && (
                              <div>
                                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Output</p>
                                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-3 font-mono text-xs" aria-label="Command output">{e.output}</pre>
                              </div>
                            )}

                            {/* Exit code */}
                            {e.exit_code !== null && e.exit_code !== undefined && (
                              <div className="flex items-center gap-4">
                                <div>
                                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Exit code</p>
                                  <p className={cn('mt-0.5 font-mono text-sm tabular-nums', e.exit_code !== 0 && 'text-destructive')}>{e.exit_code}</p>
                                </div>
                                {e.duration_ms != null && e.duration_ms > 0 && (
                                  <div>
                                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Duration</p>
                                    <p className="mt-0.5 text-sm tabular-nums">{formatDuration(e.duration_ms)}</p>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                )
              })}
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
          <span className="text-sm tabular-nums">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
