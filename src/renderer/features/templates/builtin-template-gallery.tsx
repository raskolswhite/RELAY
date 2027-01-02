import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Check, Search } from 'lucide-react'
import { GuardedStepButton } from '../../components/guarded-step-button'
import type { AppGroup, ModeRow, RuleRow, TemplateRequirementStatus } from '../../../shared/types/domain'
import type { ModePreview, RulePreview, RulePreviewInput } from '../../../shared/ipc/contract'
import { BUILT_IN_TEMPLATES, createBuiltInActivation, type BuiltInActivation, type BuiltInTemplate, type TemplateValues } from '../../../shared/registries/builtin-templates'
import { AppPickerDialog } from '../builder/app-picker-dialog'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { LiquidScroll } from '../../components/liquid-scroll'
import { unwrap } from '../../lib/ipc'
import { toast } from 'sonner'

const CATEGORIES = ['All', ...new Set(BUILT_IN_TEMPLATES.map((template) => template.category))]

type PreviewState = { mode: 'rule'; data: RulePreview } | { mode: 'mode'; data: ModePreview }

export function BuiltInTemplateGallery(): JSX.Element {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [selected, setSelected] = useState<BuiltInTemplate | null>(null)
  const [step, setStep] = useState(0)
  const [values, setValues] = useState<TemplateValues>({})
  const [enabledChoices, setEnabledChoices] = useState<string[]>([])
  const [approvalMode, setApprovalMode] = useState<'ask' | 'automatic'>('ask')
  const [modes, setModes] = useState<ModeRow[]>([])
  const [rules, setRules] = useState<RuleRow[]>([])
  const [appGroups, setAppGroups] = useState<AppGroup[]>([])
  const [requirements, setRequirements] = useState<Record<string, TemplateRequirementStatus>>({})
  const [busy, setBusy] = useState(false)
  const [appPickerSlot, setAppPickerSlot] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [stepBlockedNotice, setStepBlockedNotice] = useState<string | null>(null)
  const [stepShakeKey, setStepShakeKey] = useState(0)

  const filtered = useMemo(() => BUILT_IN_TEMPLATES.filter((template) =>
    (category === 'All' || template.category === category) &&
    `${template.name} ${template.description} ${template.category}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  ), [category, query])

  const refresh = async (): Promise<void> => {
    const [modeResult, ruleResult, settingsResult] = await Promise.all([window.api.modesList(), window.api.rulesList(), window.api.settingsGet()])
    if (modeResult.ok && modeResult.data) setModes(modeResult.data)
    if (ruleResult.ok && ruleResult.data) setRules(ruleResult.data)
    if (settingsResult.ok && settingsResult.data) setAppGroups(settingsResult.data.appGroups)
  }

  const loadRequirements = async (): Promise<void> => {
    const entries = await Promise.all(BUILT_IN_TEMPLATES.map(async (template) => {
      if (!template.requirements.length) return [template.id, { available: true, reasons: {} }] as const
      try {
        return [template.id, unwrap(await window.api.templatesRequirements(template.requirements))] as const
      } catch (error) {
        return [template.id, { available: false, reasons: Object.fromEntries(template.requirements.map((item) => [item, error instanceof Error ? error.message : 'Requirement check failed.'])) }] as const
      }
    }))
    setRequirements(Object.fromEntries(entries))
  }

  useEffect(() => { void refresh(); void loadRequirements() }, [])

  const openWizard = (template: BuiltInTemplate): void => {
    setSelected(template)
    setStep(0)
    setStepBlockedNotice(null)
    setValues(Object.fromEntries(template.slots.map((slot) => [slot.id, slot.defaultValue ?? (slot.type === 'number' ? 1 : '')])))
    setEnabledChoices(template.choices.filter((choice) => choice.enabled).map((choice) => choice.id))
    setApprovalMode('ask')
  }

  const templateStepValidation = useMemo((): { valid: boolean; reason: string | null } => {
    if (!selected) return { valid: true, reason: null }
    if (step === 0) {
      for (const slot of selected.slots) {
        if (!slot.required) continue
        const raw = values[slot.id]
        if (slot.type === 'number') {
          if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
            return { valid: false, reason: `Enter a valid number for "${slot.label}" before continuing.` }
          }
        } else if (!String(raw ?? '').trim()) {
          return {
            valid: false,
            reason: slot.type === 'app'
              ? `Choose an app for "${slot.label}" before continuing.`
              : `Fill in "${slot.label}" before continuing.`
          }
        }
      }
      return { valid: true, reason: null }
    }
    if (step === 1 && selected.choices.length > 0 && enabledChoices.length === 0) {
      return { valid: false, reason: 'Select at least one action before continuing.' }
    }
    if (step === 2 && selected.requirements.length > 0 && !requirements[selected.id]?.available) {
      return {
        valid: false,
        reason: Object.values(requirements[selected.id]?.reasons ?? {})[0] ?? 'A required capability is unavailable on this PC.'
      }
    }
    return { valid: true, reason: null }
  }, [selected, step, values, enabledChoices, requirements])

  useEffect(() => {
    if (templateStepValidation.valid && stepBlockedNotice) {
      setStepBlockedNotice(null)
    }
  }, [templateStepValidation.valid, stepBlockedNotice])

  const handleTemplateBlocked = (reason: string): void => {
    setStepBlockedNotice(reason)
    setStepShakeKey((count) => count + 1)
  }

  const setSlot = (slotId: string, value: string | number): void => setValues((current) => ({ ...current, [slotId]: value }))

  const getActivation = (): BuiltInActivation => {
    if (!selected) throw new Error('Choose a template first.')
    return createBuiltInActivation(selected.id, values, enabledChoices, approvalMode)
  }

  const requestPreview = async (): Promise<void> => {
    try {
      const activation = getActivation()
      if (activation.target === 'mode') {
        setPreview({ mode: 'mode', data: unwrap(await window.api.modesPreview(activation.mode)) })
      } else {
        const input: RulePreviewInput = { trigger: activation.rule.trigger, conditions: activation.rule.conditions, actions: activation.rule.actions, onCloseActions: [] }
        setPreview({ mode: 'rule', data: unwrap(await window.api.rulesPreview(input)) })
      }
    } catch (error) {
      toast.error('Could not preview template', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const activate = async (): Promise<void> => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const requirement = selected.requirements.length
        ? unwrap(await window.api.templatesRequirements(selected.requirements))
        : { available: true, reasons: {} }
      setRequirements((current) => ({ ...current, [selected.id]: requirement }))
      if (!requirement.available) throw new Error(Object.values(requirement.reasons)[0] ?? 'This template requirement is unavailable.')
      const activation = getActivation()
      if (activation.target === 'mode') {
        const mode = unwrap(await window.api.modesCreate(activation.mode))
        const result = await window.api.modesSetActive(mode.id, true)
        if (!result.ok) {
          await window.api.modesDelete(mode.id)
          throw new Error(result.error ?? 'Could not activate this mode.')
        }
      } else {
        unwrap(await window.api.rulesCreate(activation.rule))
      }
      toast.success('Template activated', { description: `${selected.name} is ready. You can edit its ${activation.target === 'mode' ? 'mode actions' : 'rule'} any time.` })
      setSelected(null)
      await refresh()
    } catch (error) {
      toast.error('Could not activate template', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  const renderSlot = (slot: BuiltInTemplate['slots'][number]): JSX.Element => {
    const value = values[slot.id]
    const fieldLabel = `${slot.label}${slot.required ? '' : ' (optional)'}`
    if (slot.type === 'app') return (
      <div className="grid gap-2" key={slot.id}>
        <label className="text-sm font-medium" htmlFor={`template-slot-${slot.id}`}>{fieldLabel}</label>
        <div className="flex gap-2">
          <Input id={`template-slot-${slot.id}`} value={String(value ?? '')} readOnly placeholder="Choose an app…" aria-label={fieldLabel} />
          <Button type="button" variant="outline" onClick={() => setAppPickerSlot(slot.id)}>Browse</Button>
        </div>
        {slot.help && <p className="text-xs text-muted-foreground">{slot.help}</p>}
      </div>
    )
    if (slot.type === 'appGroup') return (
      <div className="grid gap-2" key={slot.id}>
        <label className="text-sm font-medium">{fieldLabel}</label>
        <Select value={String(value || '__none')} onValueChange={(next) => setSlot(slot.id, next === '__none' ? '' : next)}>
          <SelectTrigger aria-label={fieldLabel}><SelectValue placeholder="Choose an app group" /></SelectTrigger>
          <SelectContent><SelectItem value="__none">Use the selected app</SelectItem>{appGroups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent>
        </Select>
        {slot.help && <p className="text-xs text-muted-foreground">{slot.help}</p>}
      </div>
    )
    const inputType = slot.type === 'time' ? 'time' : slot.type === 'number' ? 'number' : 'text'
    return <div className="grid gap-2" key={slot.id}>
      <label className="text-sm font-medium" htmlFor={`template-slot-${slot.id}`}>{fieldLabel}</label>
      <Input id={`template-slot-${slot.id}`} type={inputType} value={String(value ?? '')} min={slot.type === 'number' ? 1 : undefined} max={slot.type === 'number' ? 10000 : undefined} onChange={(event) => setSlot(slot.id, slot.type === 'number' ? Number(event.target.value) : event.target.value)} />
      {slot.help && <p className="text-xs text-muted-foreground">{slot.help}</p>}
    </div>
  }

  const isActive = (template: BuiltInTemplate): boolean => template.target === 'mode'
    ? modes.some((mode) => mode.source_template_id === template.id && mode.active_order !== null)
    : rules.some((rule) => rule.source_ref === template.id && rule.enabled)

  return (
    <section aria-labelledby="built-in-catalog-title" className="mb-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><h2 id="built-in-catalog-title" className="text-lg font-semibold">Built-in templates</h2><p className="mt-1 text-sm text-muted-foreground">Fill the slots, choose the actions, preview the effects, then activate.</p></div>
        <div className="flex flex-wrap gap-2">
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input className="pl-9" aria-label="Search built-in templates" placeholder="Search templates" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          <Select value={category} onValueChange={setCategory}><SelectTrigger className="w-36" aria-label="Filter template category"><SelectValue /></SelectTrigger><SelectContent>{CATEGORIES.map((item) => <SelectItem value={item} key={item}>{item}</SelectItem>)}</SelectContent></Select>
        </div>
      </div>
      {filtered.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filtered.map((template) => {
          const status = requirements[template.id] ?? { available: template.requirements.length === 0, reasons: {} }
          const active = isActive(template)
          return <Card key={template.id} className="flex min-h-52 flex-col rounded-xl">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2"><span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{template.category}</span>{active && <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-1 text-xs font-medium text-success"><Check className="h-3 w-3" aria-hidden />Active</span>}</div>
              <CardTitle className="text-base">{template.name}</CardTitle><CardDescription>{template.description}</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto space-y-3">
              <div className="flex flex-wrap gap-1.5">{template.requirements.map((requirement) => <span key={requirement} className="rounded-full border px-2 py-1 text-[11px] text-muted-foreground">Needs {requirement === 'wifi' ? 'Wi-Fi' : requirement}</span>)}</div>
              {!status.available && <p className="text-xs text-destructive">{Object.values(status.reasons)[0] ?? 'Requirement unavailable.'}</p>}
              <Button className="w-full" variant={active ? 'outline' : 'default'} disabled={!status.available} onClick={() => openWizard(template)}>{active ? 'Configure again' : `Set up ${template.target}`}</Button>
            </CardContent>
          </Card>
        })}
      </div> : <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No templates match this search.</p>}

      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open && !busy) setSelected(null) }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-hidden p-0">
          <LiquidScroll maxHeight="90vh" viewportClassName="p-6">
            {selected && <>
            <DialogHeader><DialogTitle>Set up {selected.name}</DialogTitle><DialogDescription>Step {step + 1} of 3 · {selected.target === 'mode' ? 'This creates and activates a reversible mode.' : 'This creates an enabled rule with your approval choice.'}</DialogDescription></DialogHeader>
            <div className="mb-4 flex gap-2" aria-label="Template activation steps">{['Fill slots', 'Choose actions', 'Activation'].map((label, index) => <div key={label} aria-current={step === index ? 'step' : undefined} className={`flex-1 rounded-lg px-3 py-2 text-center text-xs ${index === step ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{index + 1}. {label}</div>)}</div>
            {step === 0 && <div className="grid gap-4">{selected.slots.length ? selected.slots.map(renderSlot) : <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">This template has no setup slots.</p>}</div>}
            {step === 1 && <div className="grid gap-3">{selected.choices.map((choice) => <label key={choice.id} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm"><Checkbox checked={enabledChoices.includes(choice.id)} onCheckedChange={(checked) => setEnabledChoices((current) => checked ? [...current, choice.id] : current.filter((id) => id !== choice.id))} /><span><span className="font-medium">{choice.label}</span><span className="mt-1 block text-xs text-muted-foreground">{selected.target === 'mode' ? 'Will be restored when the mode is turned off.' : choice.id === 'shutdown' ? 'Starts a cancelable countdown; Ask First stays on unless you change it.' : 'Can be changed later in the rule editor.'}</span></span></label>)}</div>}
            {step === 2 && <div className="grid gap-4">
              {selected.target === 'rule' ? <div className="grid gap-2"><label className="text-sm font-medium">When the rule fires</label><Select value={approvalMode} onValueChange={(value) => setApprovalMode(value as 'ask' | 'automatic')}><SelectTrigger aria-label="Rule approval mode"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ask">Ask first (recommended)</SelectItem><SelectItem value="automatic">Run automatically</SelectItem></SelectContent></Select><p className="text-xs text-muted-foreground">The rule is enabled after activation. Ask First is selected by default.</p></div> : <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">Relay applies this mode now and records reversible state. It appears in the tray and dashboard while active.</p>}
              {selected.requirements.length > 0 && <div className={`rounded-lg border p-3 text-sm ${requirements[selected.id]?.available ? 'text-success' : 'text-destructive'}`}>{requirements[selected.id]?.available ? 'All template requirements are available.' : Object.values(requirements[selected.id]?.reasons ?? {})[0] ?? 'Checking template requirements…'}</div>}
            </div>}
            {stepBlockedNotice && !templateStepValidation.valid && (
              <p role="alert" className="mt-3 flex items-center gap-2 rounded-lg border border-destructive/60 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                <span>{stepBlockedNotice}</span>
              </p>
            )}
            <DialogFooter className="mt-4 flex-col gap-2 sm:flex-row sm:justify-between">
              <Button type="button" variant="outline" onClick={() => void requestPreview()}>Preview</Button>
              <div className="flex gap-2">
                {step > 0 && <Button type="button" variant="ghost" onClick={() => { setStepBlockedNotice(null); setStep((current) => current - 1) }}>Back</Button>}
                {step < 2 ? (
                  <GuardedStepButton
                    ready={templateStepValidation.valid}
                    blockedReason={templateStepValidation.reason}
                    shakeKey={stepShakeKey}
                    onBlockedClick={handleTemplateBlocked}
                    onProceed={() => { setStepBlockedNotice(null); setStep((current) => current + 1) }}
                  >
                    Continue
                  </GuardedStepButton>
                ) : (
                  <GuardedStepButton
                    ready={!busy && templateStepValidation.valid}
                    blockedReason={busy ? 'Activating template…' : templateStepValidation.reason}
                    shakeKey={stepShakeKey}
                    onBlockedClick={handleTemplateBlocked}
                    onProceed={() => void activate()}
                  >
                    {busy ? 'Activating…' : 'Activate template'}
                  </GuardedStepButton>
                )}
              </div>
            </DialogFooter>
            </>}
          </LiquidScroll>
        </DialogContent>
      </Dialog>

      <Dialog open={preview !== null} onOpenChange={(open) => { if (!open) setPreview(null) }}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-hidden p-0">
          <LiquidScroll maxHeight="85vh" viewportClassName="p-6">
            <DialogHeader><DialogTitle>Preview · {selected?.name}</DialogTitle><DialogDescription>Preview is read-only. Relay has not run these actions.</DialogDescription></DialogHeader>
            {preview?.mode === 'mode' ? <ol className="space-y-2">{preview.data.steps.map((item, index) => <li key={`${item.actionType}-${index}`} className="rounded-lg border p-3 text-sm"><span className="font-medium">{index + 1}. {item.description}</span><span className="mt-1 block text-xs text-muted-foreground">{item.reversible ? 'Undo supported' : 'Undo unavailable'}</span></li>)}</ol> : preview?.mode === 'rule' ? <div className="space-y-3"><p className="text-sm"><span className="font-medium">Trigger:</span> {preview.data.triggerDescription}</p><ol className="space-y-2">{preview.data.steps.map((item, index) => <li key={`${item.actionType}-${index}`} className="rounded-lg border p-3 text-sm"><span className="font-medium">{item.phase}: {item.description}</span><span className="mt-1 block text-xs text-muted-foreground">{item.changesSystemState ? 'Changes system state' : 'No system change'} · {item.reversible ? 'Undo supported' : 'Undo unavailable'}</span></li>)}</ol></div> : null}
            <DialogFooter><Button onClick={() => setPreview(null)}>Close preview</Button></DialogFooter>
          </LiquidScroll>
        </DialogContent>
      </Dialog>

      <AppPickerDialog open={appPickerSlot !== null} onOpenChange={(open) => { if (!open) setAppPickerSlot(null) }} onPick={(app) => { if (appPickerSlot) setSlot(appPickerSlot, app.path); setAppPickerSlot(null) }} />
    </section>
  )
}
