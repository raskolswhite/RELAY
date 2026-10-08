import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, CardContent } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Switch } from '../../components/ui/switch'
import { Button } from '../../components/ui/button'
import { FilterButtonGroup } from '../../components/filter-button-group'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { Copy, FlaskConical, Pencil, Trash2 } from 'lucide-react'
import { useToast } from '../../hooks/use-toast'
import type { RuleRow } from '../../../shared/types/domain'

type Filter = 'all' | 'on' | 'off' | 'errored'

function describeTrigger(r: RuleRow): string {
  const t = r.trigger
  if (t.type === 'appOpens') return `When ${t.exeName} opens`
  if (t.type === 'appCloses') return `When ${t.exeName} closes`
  if (t.mode === 'once') return `Once at ${t.at}`
  if (t.mode === 'daily') return `Daily at ${t.time}`
  return `Weekly at ${t.time}`
}

export function RulesList(): JSX.Element {
  const [rules, setRules] = useState<RuleRow[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const { toast } = useToast()
  const navigate = useNavigate()

  const load = useCallback(async () => {
    setRules(await window.api.rulesList())
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = rules.filter((r) => {
    if (filter === 'on') return r.enabled
    if (filter === 'off') return !r.enabled
    if (filter === 'errored') return r.status === 'errored' || r.consecutive_failures > 0 || r.status === 'paused'
    return true
  })

  const setEnabled = async (r: RuleRow, enabled: boolean): Promise<void> => {
    const res = await window.api.rulesSetEnabled(r.id, enabled)
    if (res && typeof res === 'object' && 'error' in res && res.error) {
      toast({ title: "Can't enable rule", description: String(res.error), variant: 'destructive' })
      await load()
      return
    }
    await load()
  }

  const testRun = async (r: RuleRow): Promise<void> => {
    await window.api.rulesTest(r.id)
    toast({ title: 'Test run started', description: `${r.name} is running its actions once (test run, nothing is tracked).` })
  }

  const duplicate = async (r: RuleRow): Promise<void> => {
    await window.api.rulesCreate({
      name: `${r.name} (copy)`,
      enabled: false,
      trigger: r.trigger,
      actions: r.actions,
      undoWhenClosed: r.undo_when_closed,
      reverseCloseMode: r.reverse_close_mode,
      closeEvenIfNotStarted: r.close_even_if_not_started,
      onCloseActions: r.on_close_actions,
      runIfAlreadyOpen: r.run_if_already_open
    })
    await load()
    toast({ title: 'Rule duplicated', description: `${r.name} (copy) was created, disabled.` })
  }

  const remove = async (r: RuleRow): Promise<void> => {
    const res = await window.api.rulesDelete(r.id)
    await load()
    if (res && typeof res === 'object' && 'data' in res && res.data) {
      const data = res.data as { ruleName: string }
      toast({
        title: 'Rule deleted',
        description: `${data.ruleName} was deleted.`,
        action: (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void window.api.rulesDeleteUndo(r.id).then(load)
            }}
          >
            Undo
          </Button>
        )
      })
      setTimeout(() => void load(), 10500)
    }
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Rules' }]} />
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Rules</h1>
        <Button asChild>
          <Link to="/rules/new">New rule</Link>
        </Button>
      </div>
      <div className="mb-4">
        <FilterButtonGroup value={filter} onChange={(v) => setFilter(v as Filter)} />
      </div>
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <Card>
            <CardContent className="p-8 text-center text-sm text-muted-foreground">
              No rules here yet. Create a rule or start from a template.
            </CardContent>
          </Card>
        ) : (
          filtered.map((r) => (
            <Card key={r.id} className="rounded-xl shadow-sm">
              <CardContent className="flex items-center justify-between p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <Badge variant="outline">{r.trigger.type === 'time' ? 'Time' : r.trigger.type === 'appOpens' ? 'App opens' : 'App closes'}</Badge>
                    {r.status === 'paused' && <Badge variant="destructive">Paused</Badge>}
                    {r.status === 'errored' && <Badge variant="destructive">Errored</Badge>}
                  </div>
                  <p className="mt-1 truncate text-sm text-muted-foreground">{describeTrigger(r)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch checked={r.enabled} onCheckedChange={(v) => void setEnabled(r, v)} aria-label={`Toggle ${r.name}`} />
                  <Button variant="ghost" size="icon" aria-label={`Test run ${r.name}`} onClick={() => void testRun(r)}>
                    <FlaskConical className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`Edit ${r.name}`} onClick={() => navigate(`/rules/${r.id}`)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`Duplicate ${r.name}`} onClick={() => void duplicate(r)}>
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`Delete ${r.name}`} onClick={() => void remove(r)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}