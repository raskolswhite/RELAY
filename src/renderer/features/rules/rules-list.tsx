import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '../../components/ui/badge'
import { Switch } from '../../components/ui/switch'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { FilterButtonGroup } from '../../components/filter-button-group'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { EmptyState } from '../../components/empty-state'
import { PageHeader } from '../../components/page-header'
import { AutomationReviewDialogs } from '../../components/automation-review-dialogs'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { ShufflePinnedList } from '../../components/shuffle-pinned-item'
import { ContextualHint } from '../onboarding/contextual-hint'
import { AppWindow, Clock, Copy, Eye, ListChecks, Pencil, Play } from 'lucide-react'
import { unwrap } from '../../lib/ipc'
import type { RuleFolder, RuleRow } from '@shared/types/domain'
import type { RulePreview, RulePreviewInput } from '@shared/ipc/contract'

type Filter = 'all' | 'on' | 'off' | 'errored'

function triggerIcon(r: RuleRow): JSX.Element {
  return r.trigger.type === 'time' ? <Clock className="h-4 w-4" aria-hidden /> : r.trigger.type === 'systemEvent' || r.trigger.type === 'fileEvent' ? <ListChecks className="h-4 w-4" aria-hidden /> : <AppWindow className="h-4 w-4" aria-hidden />
}

function describeTrigger(r: RuleRow): string {
  const t = r.trigger
  if (t.type === 'time') {
    if (t.mode === 'once') return `Once at ${t.at.replace('T', ' ')}`
    if (t.mode === 'daily') return `Daily at ${t.time}`
    if (t.mode === 'weekly') return `Weekly at ${t.time}`
    if (t.mode === 'monthly') return `Monthly · ${t.lastDay ? 'last day' : `day ${t.day}`} at ${t.time}`
    if (t.mode === 'interval') return `Every ${t.every} ${t.unit}`
    return `${t.mode === 'sunrise' ? 'Sunrise' : 'Sunset'}${t.offsetMinutes ? ` ${t.offsetMinutes}m` : ''}`
  }
  if (t.type === 'battery') return `When battery ${t.thresholds.map((threshold) => threshold.event).join(' or ')}`
  if (t.type === 'systemEvent') return `When system ${t.event}`
  if (t.type === 'fileEvent') return `When files ${t.events.join(' or ')} in ${t.folderPath || 'a folder'}`
  if (t.type === 'pluginEvent') return `When plug-in ${t.pluginId} emits ${t.triggerId}`
  return t.type === 'appOpens' ? `When ${t.exeName} opens` : `When ${t.exeName} closes`
}

export function RulesList(): JSX.Element {
  const [rules, setRules] = useState<RuleRow[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [review, setReview] = useState<{ mode: 'preview' | 'confirm'; rule: RuleRow; preview: RulePreview } | null>(null)
  const [runBusy, setRunBusy] = useState(false)
  const [folders, setFolders] = useState<RuleFolder[]>([])
  const [search, setSearch] = useState('')
  const [folderFilter, setFolderFilter] = useState('all')
  const [sortMode, setSortMode] = useState<'custom' | 'priority' | 'name'>('custom')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [folderName, setFolderName] = useState('')
  const [moveFolder, setMoveFolder] = useState('none')
  const [snoozeMinutes, setSnoozeMinutes] = useState(5)
  const navigate = useNavigate()

  const load = useCallback(async () => {
    const [ruleResult, settingsResult] = await Promise.all([window.api.rulesList(), window.api.settingsGet()])
    setRules(unwrap(ruleResult))
    if (settingsResult.ok && settingsResult.data) setFolders(settingsResult.data.ruleFolders ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = rules.filter((r) => {
    if (filter === 'on' && !r.enabled) return false
    if (filter === 'off' && r.enabled) return false
    if (filter === 'errored' && !(r.status === 'errored' || r.consecutive_failures > 0 || r.status === 'paused')) return false
    if (folderFilter === 'none' && r.folder_id) return false
    if (folderFilter !== 'all' && folderFilter !== 'none' && r.folder_id !== folderFilter) return false
    return `${r.name} ${(r.tags ?? []).join(' ')}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  }).sort((a, b) => sortMode === 'name'
    ? a.name.localeCompare(b.name)
    : sortMode === 'priority'
      ? b.priority - a.priority || a.sort_order - b.sort_order
      : a.sort_order - b.sort_order)

  const createFolder = async (): Promise<void> => {
    const name = folderName.trim()
    if (!name) return
    const existing = unwrap(await window.api.settingsGet())
    const next = [...(existing.ruleFolders ?? []), { id: globalThis.crypto.randomUUID(), name }]
    const result = await window.api.settingsUpdate({ ruleFolders: next })
    if (!result.ok || !result.data) {
      toast.error('Could not create folder', { description: result.error ?? 'Relay could not save the folder.' })
      return
    }
    setFolders(next)
    setFolderName('')
  }

  const applyBulk = async (patch: { enabled?: boolean; folderId?: string | null }): Promise<void> => {
    if (!selectedIds.length) return
    const result = await window.api.rulesBulkUpdate(selectedIds, patch)
    if (!result.ok) {
      toast.error('Could not update selected rules', { description: result.error ?? 'Relay could not apply the bulk change.' })
      return
    }
    setSelectedIds([])
    await load()
  }

  const toggleSelected = (id: string, selected: boolean): void => {
    setSelectedIds((current) => selected ? [...new Set([...current, id])] : current.filter((value) => value !== id))
  }

  const snoozeSelected = async (): Promise<void> => {
    const results = await Promise.all(selectedIds.map((id) => window.api.rulesSnooze(id, snoozeMinutes)))
    const failed = results.filter((result) => !result.ok)
    if (failed.length) toast.error('Some rules could not be snoozed', { description: failed[0].error ?? 'Relay could not schedule the snoozed run.' })
    else toast.success(`${selectedIds.length} rule(s) snoozed`, { description: `They will resume in ${snoozeMinutes} minutes.` })
    setSelectedIds([])
  }

  const setEnabled = async (r: RuleRow, enabled: boolean): Promise<void> => {
    const res = await window.api.rulesSetEnabled(r.id, enabled)
    if (!res.ok) {
      toast.error("Can't enable rule", { description: res.error ?? 'Relay could not enable this rule.' })
      await load()
      return
    }
    await load()
  }

  const requestReview = async (rule: RuleRow, mode: 'preview' | 'confirm'): Promise<void> => {
    const input: RulePreviewInput = {
      trigger: rule.trigger,
      actions: rule.actions,
      onCloseActions: rule.on_close_actions
    }
    try {
      const preview = unwrap(await window.api.rulesPreview(input))
      setReview({ mode, rule, preview })
    } catch (error) {
      toast.error('Could not preview this rule', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const runReviewedRule = async (): Promise<void> => {
    if (!review || runBusy) return
    setRunBusy(true)
    try {
      const result = unwrap(await window.api.rulesRun(review.rule.id, true))
      setReview(null)
      if (result.success) toast.success('Rule ran once', { description: `${review.rule.name} completed its actions.` })
      else toast.error('Rule actions failed', { description: 'One or more actions failed. See Activity for details.' })
      await load()
    } catch (error) {
      toast.error('Could not run this rule', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setRunBusy(false)
    }
  }

  const duplicate = async (r: RuleRow): Promise<void> => {
    const res = await window.api.rulesCreate({
      name: `${r.name} (copy)`,
      enabled: false,
      trigger: r.trigger,
      actions: r.actions,
      undoWhenClosed: r.undo_when_closed,
      reverseCloseMode: r.reverse_close_mode,
      closeEvenIfNotStarted: r.close_even_if_not_started,
      onCloseActions: r.on_close_actions,
      runIfAlreadyOpen: r.run_if_already_open,
      folderId: r.folder_id,
      tags: r.tags,
      priority: r.priority
    })
    await load()
    if (!res.ok) {
      toast.error('Could not duplicate rule', { description: res.error ?? 'Relay could not create the copy.' })
      return
    }
    toast.success('Rule duplicated', { description: `${r.name} (copy) was created, disabled.` })
  }

  const togglePin = async (id: string, pinned: boolean): Promise<void> => {
    const res = await window.api.rulesSetPinned(id, pinned)
    if (!res.ok) {
      toast.error("Couldn't update pin", { description: res.error ?? 'Relay could not save this pin.' })
      await load()
      return
    }
    await load()
  }

  const reorder = async (orderedIds: string[]): Promise<void> => {
    // Optimistic: rows already animated into place, so the list follows instantly.
    setRules((prev) => {
      const byId = new Map(prev.map((r) => [r.id, r]))
      const next = orderedIds.map((id) => byId.get(id)).filter((r): r is RuleRow => !!r)
      return [...next, ...prev.filter((r) => !orderedIds.includes(r.id))]
    })
    const res = await window.api.rulesReorder(orderedIds)
    if (!res.ok) {
      toast.error('Could not reorder rules', { description: res.error ?? 'Relay could not save the new order.' })
      await load()
    }
  }

  const remove = async (r: RuleRow): Promise<void> => {
    const res = await window.api.rulesDelete(r.id)
    await load()
    if (!res.ok || !res.data) return
    toast('Rule deleted', {
      description: `${res.data.ruleName} was deleted.`,
      action: { label: 'Undo', onClick: () => void window.api.rulesDeleteUndo(r.id).then(load) }
    })
    setTimeout(() => void load(), 10500)
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Rules' }]} />
      <PageHeader
        title="Rules"
        description="Each rule watches one trigger and runs its actions in order."
        actions={
          <Button asChild>
            <Link to="/rules/new">New rule</Link>
          </Button>
        }
      />
      <div className="mb-4">
        <ContextualHint id="hint-rules-bulk" placement="bottom">
          <FilterButtonGroup value={filter} onChange={(v) => setFilter(v as Filter)} />
        </ContextualHint>
      </div>
      <div className="mb-4 grid gap-2 rounded-xl border bg-card p-3 md:grid-cols-[minmax(12rem,1fr)_12rem_12rem]">
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search rule names and tags" aria-label="Search rules" />
        <Select value={folderFilter} onValueChange={setFolderFilter}>
          <SelectTrigger aria-label="Filter by folder"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All folders</SelectItem>
            <SelectItem value="none">No folder</SelectItem>
            {folders.map((folder) => <SelectItem key={folder.id} value={folder.id}>{folder.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sortMode} onValueChange={(value) => setSortMode(value as typeof sortMode)}>
          <SelectTrigger aria-label="Sort rules"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="custom">Custom order</SelectItem>
            <SelectItem value="priority">Priority</SelectItem>
            <SelectItem value="name">Name</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex flex-wrap items-center gap-2 md:col-span-3">
          <Input className="max-w-56" value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder="New folder name" aria-label="New folder name" />
          <Button size="sm" variant="outline" disabled={!folderName.trim()} onClick={() => void createFolder()}>Create folder</Button>
          {selectedIds.length > 0 && <>
            <span className="text-xs text-muted-foreground">{selectedIds.length} selected</span>
            <Button size="sm" variant="outline" onClick={() => void applyBulk({ enabled: true })}>Enable</Button>
            <Button size="sm" variant="outline" onClick={() => void applyBulk({ enabled: false })}>Disable</Button>
            <Select value={String(snoozeMinutes)} onValueChange={(value) => setSnoozeMinutes(Number(value))}>
              <SelectTrigger className="w-32" aria-label="Snooze duration"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="5">5 minutes</SelectItem><SelectItem value="15">15 minutes</SelectItem><SelectItem value="30">30 minutes</SelectItem><SelectItem value="60">1 hour</SelectItem></SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => void snoozeSelected()}>Snooze</Button>
            <Select value={moveFolder} onValueChange={setMoveFolder}>
              <SelectTrigger className="w-44" aria-label="Move selected rules to folder"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">No folder</SelectItem>{folders.map((folder) => <SelectItem key={folder.id} value={folder.id}>{folder.name}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => void applyBulk({ folderId: moveFolder === 'none' ? null : moveFolder })}>Move</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear selection</Button>
          </>}
        </div>
      </div>
      <div className="space-y-3">
        {filtered.length === 0 ? (
          rules.length === 0 ? (
            <EmptyState
              icon={ListChecks}
              title="No rules yet"
              description="Create a rule, or browse built-in and personal templates."
              action={
                <div className="flex gap-2">
                  <Button asChild size="sm">
                    <Link to="/rules/new">Create a rule</Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/templates">Browse templates</Link>
                  </Button>
                </div>
              }
            />
          ) : (
            <EmptyState icon={ListChecks} title="Nothing matches this filter" description="Try another filter to see the other rules." />
          )
        ) : (
          <ShufflePinnedList
            items={filtered.map((r) => ({
              id: r.id,
              name: r.name,
              isPinned: r.pinned,
              icon: <span style={{ color: r.color ?? undefined }} aria-hidden>{r.icon ?? triggerIcon(r)}</span>,
              badges: (
                <>
                  <Checkbox checked={selectedIds.includes(r.id)} onCheckedChange={(checked) => toggleSelected(r.id, checked === true)} aria-label={`Select ${r.name}`} />
                  <span className="text-xs text-muted-foreground">{describeTrigger(r)}</span>
                  {r.folder_id && folders.find((folder) => folder.id === r.folder_id) && <Badge variant="outline">{folders.find((folder) => folder.id === r.folder_id)?.name}</Badge>}
                  {(r.tags ?? []).map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
                  <Badge variant="outline">
                    {r.trigger.type === 'time' ? 'Time' : r.trigger.type === 'appOpens' ? 'App opens' : 'App closes'}
                  </Badge>
                  {r.status === 'paused' && <Badge variant="destructive">Paused</Badge>}
                  {r.status === 'errored' && <Badge variant="destructive">Errored</Badge>}
                </>
              ),
              trailing: (
                <>
                  <Switch checked={r.enabled} onCheckedChange={(v) => void setEnabled(r, v)} aria-label={`Toggle ${r.name}`} />
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" title="Preview actions" aria-label={`Preview ${r.name}`} onClick={() => void requestReview(r, 'preview')}>
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" title="Run actions for real" aria-label={`Run ${r.name} for real`} onClick={() => void requestReview(r, 'confirm')}>
                    <Play className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label={`Edit ${r.name}`} onClick={() => navigate(`/rules/${r.id}`)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label={`Duplicate ${r.name}`} onClick={() => void duplicate(r)}>
                    <Copy className="h-4 w-4" />
                  </Button>
                  <HoldToDeleteButton className="h-8 w-8" aria-label={`Delete ${r.name}`} onDelete={() => void remove(r)} />
                </>
              )
            }))}
            onTogglePin={togglePin}
            onReorder={filter === 'all' && !search && folderFilter === 'all' && sortMode === 'custom' ? (ids) => void reorder(ids) : undefined}
          />
        )}
      </div>
      <AutomationReviewDialogs
        preview={review?.preview ?? null}
        confirmOpen={review?.mode === 'confirm'}
        confirmDescription="Relay will perform these real actions now. The rule's saved trigger settings will not be changed."
        running={runBusy}
        onClosePreview={() => setReview(null)}
        onRunForReal={() => setReview((current) => current ? { ...current, mode: 'confirm' } : null)}
        onCancelRun={() => setReview(null)}
        onConfirmRun={() => void runReviewedRule()}
      />
    </div>
  )
}
