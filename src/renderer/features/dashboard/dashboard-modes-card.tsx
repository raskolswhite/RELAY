import { useCallback, useEffect, useState } from 'react'
import { Layers3 } from 'lucide-react'
import type { ModeRow, RuleRow } from '../../../shared/types/domain'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Skeleton } from '../../components/ui/skeleton'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

export function DashboardModesCard({ rules }: { rules: RuleRow[] }): JSX.Element {
  const [modes, setModes] = useState<ModeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const load = useCallback(async (): Promise<void> => {
    const result = await window.api.modesList()
    if (!result.ok) throw new Error(result.error ?? 'Could not load modes')
    setModes(result.data ?? [])
    setLoading(false)
  }, [])
  useEffect(() => { void load().catch((error: unknown) => { setLoading(false); toast.error('Could not load modes', { description: error instanceof Error ? error.message : String(error) }) }) }, [load])
  const toggle = async (mode: ModeRow): Promise<void> => {
    setBusyId(mode.id)
    try { const result = await window.api.modesSetActive(mode.id, mode.active_order === null); if (!result.ok) throw new Error(result.error); await load() }
    catch (error) { toast.error('Could not change mode', { description: error instanceof Error ? error.message : String(error) }) }
    finally { setBusyId(null) }
  }
  const activeModes = modes.filter((mode) => mode.active_order !== null).sort((left, right) => (left.active_order ?? 0) - (right.active_order ?? 0))
  const templates = rules.filter((rule) => rule.source === 'template')
  return <Card className="flex h-full flex-col overflow-hidden rounded-2xl border-border/70 shadow-sm">
    <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground"><Layers3 className="h-4 w-4" aria-hidden /></span>Active modes and templates</CardTitle><Link to="/templates" className="text-xs font-medium underline-offset-4 hover:underline">Manage templates</Link></CardHeader>
    <CardContent>{loading ? <Skeleton className="h-12 w-full" /> : <div className="grid gap-5 md:grid-cols-2">
      <div><p className="mb-2 text-xs font-medium text-muted-foreground">Modes · newest settings win</p>{activeModes.length ? <ul className="space-y-2">{activeModes.map((mode, index) => <li key={mode.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="min-w-0"><span className="block truncate text-sm font-medium">{mode.name}</span><span className="text-xs text-muted-foreground">Layer {index + 1} · {mode.actions.length} reversible setting{mode.actions.length === 1 ? '' : 's'}</span></span><Button size="sm" variant="outline" disabled={busyId === mode.id} onClick={() => void toggle(mode)}>{busyId === mode.id ? 'Restoring…' : 'Turn off'}</Button></li>)}</ul> : <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">No modes active. Turn one on from Templates or the tray.</p>}</div>
      <div><p className="mb-2 text-xs font-medium text-muted-foreground">Template rules</p>{templates.length ? <ul className="space-y-2">{templates.slice(0, 4).map((rule) => <li key={rule.id} className="flex items-center justify-between gap-3 rounded-lg border p-3"><span className="min-w-0"><span className="block truncate text-sm font-medium">{rule.name}</span><span className="text-xs text-muted-foreground">{rule.approval_mode === 'ask' ? 'Ask First' : 'Runs automatically'}</span></span><span className={`shrink-0 text-xs font-medium ${rule.enabled ? 'text-success' : 'text-muted-foreground'}`}>{rule.enabled ? 'On' : 'Off'}</span></li>)}</ul> : <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">No template rules yet.</p>}</div>
    </div>}</CardContent>
  </Card>
}
