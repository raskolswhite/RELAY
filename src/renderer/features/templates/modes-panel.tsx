import { useEffect, useState } from 'react'
import { Keyboard, Layers3, Plus } from 'lucide-react'
import type { ModeRow, RuleAction } from '../../../shared/types/domain'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Checkbox } from '../../components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Textarea } from '../../components/ui/textarea'
import { unwrap } from '../../lib/ipc'
import { toast } from 'sonner'

export function ModesPanel(): JSX.Element {
  const [modes, setModes] = useState<ModeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [hotkey, setHotkey] = useState('')
  const [darkTheme, setDarkTheme] = useState(true)
  const [muteMic, setMuteMic] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [hotkeyMode, setHotkeyMode] = useState<ModeRow | null>(null)
  const [hotkeyDraft, setHotkeyDraft] = useState('')

  const load = async (): Promise<void> => {
    try { setModes(unwrap(await window.api.modesList())) }
    catch (error) { toast.error('Could not load modes', { description: error instanceof Error ? error.message : String(error) }) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  const create = async (): Promise<void> => {
    const actions: RuleAction[] = []
    if (darkTheme) actions.push({ type: 'systemAction', operation: 'setTheme', value: 'dark' })
    if (muteMic) actions.push({ type: 'systemAction', operation: 'setMicrophoneMuted', value: true })
    if (!name.trim() || !actions.length) { toast.error('Add a name and at least one reversible setting.'); return }
    try {
      const mode = unwrap(await window.api.modesCreate({ name: name.trim(), description: description.trim(), actions, hotkey: hotkey.trim() }))
      setModes((current) => [...current, mode].sort((left, right) => left.name.localeCompare(right.name)))
      setCreateOpen(false)
      setName('')
      setDescription('')
      setHotkey('')
      toast.success('Mode created', { description: 'Turn it on from this page or the Relay tray menu.' })
    } catch (error) { toast.error('Could not create mode', { description: error instanceof Error ? error.message : String(error) }) }
  }

  const toggle = async (mode: ModeRow): Promise<void> => {
    setBusyId(mode.id)
    try {
      unwrap(await window.api.modesSetActive(mode.id, mode.active_order === null))
      await load()
    } catch (error) { toast.error('Could not change mode', { description: error instanceof Error ? error.message : String(error) }) }
    finally { setBusyId(null) }
  }

  const remove = async (mode: ModeRow): Promise<void> => {
    try {
      unwrap(await window.api.modesDelete(mode.id))
      setModes((current) => current.filter((item) => item.id !== mode.id))
      toast.success('Mode deleted')
    } catch (error) { toast.error('Could not delete mode', { description: error instanceof Error ? error.message : String(error) }) }
  }

  const saveHotkey = async (): Promise<void> => {
    if (!hotkeyMode) return
    try {
      unwrap(await window.api.modesUpdate(hotkeyMode.id, { name: hotkeyMode.name, description: hotkeyMode.description, actions: hotkeyMode.actions, hotkey: hotkeyDraft.trim() }))
      await load()
      toast.success(hotkeyDraft.trim() ? 'Mode hotkey saved' : 'Mode hotkey removed')
    } catch (error) { toast.error('Could not update hotkey', { description: error instanceof Error ? error.message : String(error) }) }
    finally { setHotkeyMode(null) }
  }

  return <section aria-labelledby="modes-title" data-tour="modes-section" className="mb-8">
    <div className="mb-4 flex items-end justify-between gap-3">
      <div><h2 id="modes-title" className="text-lg font-semibold">Modes</h2><p className="mt-1 text-sm text-muted-foreground">Layer reversible settings. The newest mode takes priority; turning one off restores the remaining stack.</p></div>
      <Button variant="outline" onClick={() => setCreateOpen(true)}><Plus className="mr-2 h-4 w-4" aria-hidden />Create mode</Button>
    </div>
    {loading ? <p className="text-sm text-muted-foreground" role="status">Loading modes…</p> : modes.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {modes.map((mode) => <Card key={mode.id} className="rounded-xl">
        <CardHeader className="pb-3"><div className="flex items-center justify-between gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted"><Layers3 className="h-4 w-4" aria-hidden /></span>{mode.active_order !== null && <span className="rounded-full bg-success/10 px-2 py-1 text-xs font-medium text-success">Active · {mode.active_order + 1}</span>}</div><CardTitle className="text-base">{mode.name}</CardTitle><CardDescription>{mode.description || `${mode.actions.length} reversible setting${mode.actions.length === 1 ? '' : 's'}`}</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">{mode.hotkey && <span className="flex w-full items-center gap-1 text-xs text-muted-foreground"><Keyboard className="h-3.5 w-3.5" aria-hidden />{mode.hotkey}</span>}<Button className="flex-1" variant={mode.active_order !== null ? 'outline' : 'default'} disabled={busyId === mode.id} onClick={() => void toggle(mode)}>{busyId === mode.id ? 'Applying…' : mode.active_order !== null ? 'Turn off and restore' : 'Turn on'}</Button>{mode.active_order === null && <><Button variant="ghost" size="sm" onClick={() => { setHotkeyMode(mode); setHotkeyDraft(mode.hotkey) }}>Hotkey</Button><HoldToDeleteButton aria-label={`Delete ${mode.name}`} onDelete={() => void remove(mode)} /></>}</CardContent>
      </Card>)}
    </div> : <Card className="border-dashed bg-transparent shadow-none"><CardContent className="flex items-center gap-3 p-5 text-sm text-muted-foreground"><Layers3 className="h-5 w-5" aria-hidden />Activate a built-in mode template or create a mode to start stacking settings.</CardContent></Card>}

    <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Create a mode</DialogTitle><DialogDescription>Choose reversible system settings. Relay stores their previous values and restores them when the mode turns off.</DialogDescription></DialogHeader>
        <div className="grid gap-4"><div className="grid gap-2"><label className="text-sm font-medium" htmlFor="mode-name">Name</label><Input id="mode-name" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Focus, Meeting, Night…" /></div><div className="grid gap-2"><label className="text-sm font-medium" htmlFor="mode-description">Description</label><Textarea id="mode-description" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></div><div className="grid gap-2"><label className="text-sm font-medium" htmlFor="mode-hotkey">Optional global hotkey</label><Input id="mode-hotkey" value={hotkey} onChange={(event) => setHotkey(event.target.value)} placeholder="Control+Alt+M" /><p className="text-xs text-muted-foreground">Press the same shortcut again to turn the mode off. Relay logs when Windows cannot register it.</p></div>
        <div className="grid gap-3"><label className="flex items-center gap-3 rounded-lg border p-3 text-sm"><Checkbox checked={darkTheme} onCheckedChange={(checked) => setDarkTheme(checked === true)} />Use Windows dark mode</label><label className="flex items-center gap-3 rounded-lg border p-3 text-sm"><Checkbox checked={muteMic} onCheckedChange={(checked) => setMuteMic(checked === true)} />Mute microphone</label></div></div>
      <DialogFooter><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={() => void create()}>Create mode</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={hotkeyMode !== null} onOpenChange={(open) => { if (!open) setHotkeyMode(null) }}><DialogContent><DialogHeader><DialogTitle>Mode hotkey</DialogTitle><DialogDescription>Choose a modifier and one key, such as Control+Alt+M. Pressing it toggles this mode.</DialogDescription></DialogHeader><Input aria-label="Mode global hotkey" value={hotkeyDraft} onChange={(event) => setHotkeyDraft(event.target.value)} placeholder="Control+Alt+M" /><DialogFooter><Button variant="ghost" onClick={() => setHotkeyMode(null)}>Cancel</Button><Button onClick={() => void saveHotkey()}>Save hotkey</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
