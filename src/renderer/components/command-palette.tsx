import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { toast } from 'sonner'
import type { RulePreview } from '../../shared/ipc/contract'
import type { InstalledPlugin, ModeRow, RuleRow } from '@shared/types/domain'
import { acceleratorMatches, matchesCommandQuery } from '../lib/command-search'

type CommandItem = { id: string; label: string; detail: string; run: () => Promise<void> | void }

export function CommandPalette(): JSX.Element {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rules, setRules] = useState<RuleRow[]>([])
  const [modes, setModes] = useState<ModeRow[]>([])
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [hotkey, setHotkey] = useState('Control+K')
  const [activeIndex, setActiveIndex] = useState(0)
  const [runReview, setRunReview] = useState<{ rule: RuleRow; preview: RulePreview } | null>(null)

  useEffect(() => {
    void window.api.settingsGet().then((result) => { if (result.ok && result.data) setHotkey(result.data.shortcuts.commandPalette || 'Control+K') })
    const onShortcutUpdate = (event: Event): void => {
      const shortcuts = (event as CustomEvent<Record<string, string>>).detail
      if (shortcuts?.commandPalette) setHotkey(shortcuts.commandPalette)
    }
    const onOpenCommandPalette = (): void => {
      setOpen(true)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { setOpen(false); return }
      if (acceleratorMatches(event, hotkey)) { event.preventDefault(); setOpen((value) => !value) }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('relay:shortcutsChanged', onShortcutUpdate)
    window.addEventListener('relay:openCommandPalette', onOpenCommandPalette)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('relay:shortcutsChanged', onShortcutUpdate)
      window.removeEventListener('relay:openCommandPalette', onOpenCommandPalette)
    }
  }, [hotkey])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    void Promise.all([window.api.rulesList(), window.api.modesList(), window.api.pluginsList()]).then(([ruleResult, modeResult, pluginResult]) => {
      if (ruleResult.ok) setRules(ruleResult.data ?? [])
      if (modeResult.ok) setModes(modeResult.data ?? [])
      if (pluginResult.ok) setPlugins(pluginResult.data ?? [])
    }).catch((error: unknown) => toast.error('Could not load commands', { description: error instanceof Error ? error.message : String(error) }))
  }, [open])

  useEffect(() => { setActiveIndex(0) }, [query])

  const items = useMemo<CommandItem[]>(() => {
    const navigation: CommandItem[] = [
      { id: 'nav:dashboard', label: 'Open dashboard', detail: 'Navigation', run: () => navigate('/') },
      { id: 'nav:rules', label: 'Open rules', detail: 'Navigation', run: () => navigate('/rules') },
      { id: 'nav:templates', label: 'Open templates', detail: 'Navigation', run: () => navigate('/templates') },
      { id: 'nav:activity', label: 'Open activity', detail: 'Navigation', run: () => navigate('/activity') },
      { id: 'nav:files', label: 'Open imported files', detail: 'Navigation', run: () => navigate('/files') },
      { id: 'nav:plugins', label: 'Open plug-ins', detail: 'Navigation', run: () => navigate('/plugins') },
      { id: 'nav:settings', label: 'Open settings', detail: 'Navigation', run: () => navigate('/settings') }
    ]
    const pluginItems: CommandItem[] = plugins
      .filter((plugin) => plugin.enabled)
      .flatMap((plugin) => plugin.manifest.commands.map((command) => ({
        id: `plugin:${plugin.manifest.id}:${command.id}`,
        label: `Plug-in · ${plugin.manifest.name}: ${command.name}`,
        detail: 'Plug-in command',
        run: async () => {
          const res = await window.api.pluginsRunCommand(plugin.manifest.id, command.id)
          if (!res.ok || !res.data?.ok) throw new Error(res.error ?? res.data?.message ?? 'Plug-in command failed')
          toast.success(command.name, { description: res.data.message })
        }
      })))
    const modeItems: CommandItem[] = modes.map((mode) => ({ id: `mode:${mode.id}`, label: `${mode.active_order === null ? 'Enable' : 'Disable'} mode · ${mode.name}`, detail: 'Toggle mode', run: async () => { const result = await window.api.modesSetActive(mode.id, mode.active_order === null); if (!result.ok) throw new Error(result.error ?? 'Could not toggle mode') } }))
    const ruleItems: CommandItem[] = rules.map((rule) => ({ id: `rule:${rule.id}`, label: `Run · ${rule.name}`, detail: `${rule.enabled ? 'Enabled' : 'Disabled'} rule · ${rule.actions.length} action(s)`, run: () => undefined }))
    return [...navigation, ...pluginItems, ...modeItems, ...ruleItems]
  }, [modes, navigate, plugins, rules])
  const filtered = items.filter((item) => matchesCommandQuery(item.label, item.detail, query)).slice(0, 12)

  const choose = async (item: CommandItem): Promise<void> => {
    try {
      if (item.id.startsWith('rule:')) {
        const rule = rules.find((candidate) => candidate.id === item.id.slice('rule:'.length))
        if (!rule) throw new Error('That rule is no longer available')
        if (!rule.enabled) throw new Error('Enable this rule before running it from the palette')
        const preview = await window.api.rulesPreview({
          ruleName: rule.name, trigger: rule.trigger, additionalTriggers: rule.additional_triggers,
          triggerCombination: rule.trigger_combination, conditions: rule.conditions,
          actions: rule.actions, onCloseActions: rule.on_close_actions
        })
        if (!preview.ok || !preview.data) throw new Error(preview.error ?? 'Could not review this rule')
        setRunReview({ rule, preview: preview.data })
        return
      }
      await item.run(); setOpen(false)
    }
    catch (error) { toast.error('Command failed', { description: error instanceof Error ? error.message : String(error) }) }
  }

  const runReviewedRule = async (): Promise<void> => {
    if (!runReview) return
    const result = await window.api.rulesRun(runReview.rule.id, true)
    if (!result.ok) { toast.error('Could not run rule', { description: result.error }); return }
    toast.success(`Rule started: ${runReview.rule.name}`)
    setRunReview(null)
    setOpen(false)
  }

  return <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) setRunReview(null) }}>
    <DialogContent className="top-[20%] translate-y-0 p-0 sm:max-w-xl">
      <DialogHeader className="sr-only"><DialogTitle>{runReview ? `Review ${runReview.rule.name}` : 'Command palette'}</DialogTitle><DialogDescription>{runReview ? 'Review what the rule will do before it runs.' : 'Find a rule, mode or Relay page.'}</DialogDescription></DialogHeader>
      {runReview ? <div className="space-y-4 p-5">
        <div><h2 className="text-lg font-semibold">Review rule run</h2><p className="text-sm text-muted-foreground">{runReview.rule.name} · {runReview.preview.triggerDescription}</p></div>
        <section className="rounded-lg border p-3"><h3 className="mb-2 text-sm font-semibold">Actions</h3><ul className="space-y-2 text-sm">{runReview.preview.steps.map((step, index) => <li key={index}>{step.description}</li>)}</ul></section>
        <section className="rounded-lg bg-muted/50 p-3"><h3 className="mb-2 text-sm font-semibold">Permissions</h3><ul className="space-y-1 text-sm text-muted-foreground">{runReview.preview.permissions.map((permission, index) => <li key={index}>{permission}</li>)}{runReview.preview.permissions.length === 0 && <li>No additional permissions.</li>}</ul></section>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setRunReview(null)}>Back</Button><Button onClick={() => void runReviewedRule()}>Run this rule</Button></div>
      </div> : <>
      <div className="flex items-center gap-3 border-b px-4"><Search className="h-4 w-4 text-muted-foreground" aria-hidden /><Input
        autoFocus value={query} onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (!filtered.length) return
          if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => Math.min(index + 1, filtered.length - 1)) }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)) }
          else if (event.key === 'Enter') { event.preventDefault(); void choose(filtered[activeIndex] ?? filtered[0]) }
        }}
        role="combobox" aria-expanded={filtered.length > 0} aria-controls="command-palette-list"
        aria-activedescendant={filtered[activeIndex] ? `command-${filtered[activeIndex].id}` : undefined}
        placeholder="Find a rule, mode or setting…" aria-label="Search commands" className="border-0 shadow-none focus-visible:ring-0"
      /></div>
      <div id="command-palette-list" role="listbox" aria-label="Commands" className="max-h-[55vh] overflow-y-auto p-2">
        {filtered.length ? filtered.map((item, index) => <Button key={item.id} id={`command-${item.id}`} role="option" aria-selected={index === activeIndex} variant="ghost" className="h-auto w-full justify-between gap-4 px-3 py-2 text-left" onMouseMove={() => setActiveIndex(index)} onClick={() => void choose(item)}><span className="truncate">{item.label}</span><span className="shrink-0 text-xs text-muted-foreground">{item.detail}</span></Button>) : <p className="p-6 text-center text-sm text-muted-foreground">No matching commands.</p>}
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">Press Escape to close. Search rules, toggle modes and open pages.</p>
      </>}
    </DialogContent>
  </Dialog>
}
