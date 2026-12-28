import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Layers3, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { CreateUserTemplateInput, RuleRow, RuleTemplateDefinition, UserTemplateRow } from '../../../shared/types/domain'
import type { RulePreview, RulePreviewInput } from '../../../shared/ipc/contract'
import { Button } from '../../components/ui/button'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Textarea } from '../../components/ui/textarea'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { PageHeader } from '../../components/page-header'
import { AutomationReviewDialogs } from '../../components/automation-review-dialogs'
import { AppPickerDialog } from '../builder/app-picker-dialog'
import { unwrap } from '../../lib/ipc'
import { BuiltInTemplateGallery } from './builtin-template-gallery'
import { ModesPanel } from './modes-panel'

/** Preserved browser/VPN automation template. The parameterized catalog lives in builtin-templates.ts. */
const VPN_TEMPLATE = {
  name: 'Run a VPN only while a browser is open',
  description: 'When a browser opens, start your VPN; when the browser closes, the VPN is closed again.',
  defaults: {
    trigger: { type: 'appOpens' as const, exeName: '', exePath: null, displayName: null },
    actions: [] as never[],
    undoWhenClosed: true,
    reverseCloseMode: 'graceful' as const,
    closeEvenIfNotStarted: true,
    onCloseActions: [],
    runIfAlreadyOpen: false,
    approvalMode: 'ask' as const
  }
}

function definitionFromRule(rule: RuleRow): RuleTemplateDefinition {
  return {
    trigger: rule.trigger,
    additionalTriggers: rule.additional_triggers ?? [],
    triggerCombination: rule.trigger_combination ?? 'any',
    conditions: rule.conditions ?? [],
    actions: rule.actions,
    undoWhenClosed: rule.undo_when_closed,
    reverseCloseMode: rule.reverse_close_mode,
    closeEvenIfNotStarted: rule.close_even_if_not_started,
    onCloseActions: rule.on_close_actions,
    runIfAlreadyOpen: rule.run_if_already_open,
    approvalMode: rule.approval_mode,
    priority: rule.priority,
    notificationOverride: rule.notification_override
  }
}

interface TemplateRunDraft {
  name: string
  enabled: false
  trigger: RuleTemplateDefinition['trigger']
  actions: RuleTemplateDefinition['actions']
  undoWhenClosed: boolean
  reverseCloseMode: RuleTemplateDefinition['reverseCloseMode']
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleTemplateDefinition['onCloseActions']
  runIfAlreadyOpen: boolean
  approvalMode?: RuleTemplateDefinition['approvalMode']
  priority?: RuleTemplateDefinition['priority']
  notificationOverride?: RuleTemplateDefinition['notificationOverride']
  source: 'template'
  sourceRef: string | null
}

interface TemplateReview {
  mode: 'preview' | 'confirm'
  preview: RulePreview
  title: string
  draft: TemplateRunDraft
}

export function Templates(): JSX.Element {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [step, setStep] = useState<'idle' | 'pickBrowser' | 'pickVpn'>('idle')
  const [browser, setBrowser] = useState<{ name: string; path: string } | null>(null)
  const [templates, setTemplates] = useState<UserTemplateRow[]>([])
  const [rules, setRules] = useState<RuleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [templateDescription, setTemplateDescription] = useState('')
  const [sourceRuleId, setSourceRuleId] = useState('')
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null)
  const [review, setReview] = useState<TemplateReview | null>(null)
  const [workflowMode, setWorkflowMode] = useState<'apply' | 'preview' | 'run'>('apply')
  const [runBusy, setRunBusy] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    void Promise.all([window.api.templatesList(), window.api.rulesList()])
      .then(([templateResult, ruleResult]) => {
        if (cancelled) return
        setTemplates(unwrap(templateResult))
        setRules(unwrap(ruleResult))
      })
      .catch((error: unknown) => {
        if (!cancelled) toast.error('Could not load templates', { description: error instanceof Error ? error.message : String(error) })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const pickBrowser = (picked: { name: string; path: string }): void => {
    setBrowser(picked)
    setStep('pickVpn')
  }

  const pickVpn = async (picked: { name: string; path: string }): Promise<void> => {
    setPickerOpen(false)
    setStep('idle')
    if (!browser) return
    const draft: TemplateRunDraft = {
      name: VPN_TEMPLATE.name,
      enabled: false,
      trigger: { type: 'appOpens', exeName: browser.name, exePath: browser.path, displayName: browser.name },
      actions: [{ type: 'startApp', exePath: picked.path, args: '', windowMode: 'normal', runAsAdmin: false }],
      undoWhenClosed: true,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: true,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      approvalMode: 'ask',
      source: 'template',
      sourceRef: null
    }
    if (workflowMode === 'apply') {
      const res = await window.api.rulesCreate(draft)
      if (!res.ok) {
        toast.error('Could not apply template', { description: res.error ?? 'Relay could not create the rule.' })
        return
      }
      toast.success('Template applied', {
        description: `${VPN_TEMPLATE.name} was created as a disabled rule. Review it and enable it when ready.`
      })
      if (res.data) navigate(`/rules/${res.data.id}`)
      return
    }

    const previewInput: RulePreviewInput = {
      trigger: draft.trigger,
      actions: draft.actions,
      onCloseActions: draft.onCloseActions
    }
    try {
      const preview = unwrap(await window.api.rulesPreview(previewInput))
      setReview({
        mode: workflowMode === 'preview' ? 'preview' : 'confirm',
        preview,
        title: VPN_TEMPLATE.name,
        draft
      })
    } catch (error) {
      toast.error('Could not preview this template', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const startBuiltInWorkflow = (mode: 'apply' | 'preview' | 'run'): void => {
    setWorkflowMode(mode)
    setStep('pickBrowser')
    setPickerOpen(true)
  }

  const templateDraft = (template: UserTemplateRow): TemplateRunDraft => ({
    name: template.name,
    enabled: false,
    ...template.definition,
    source: 'template',
    sourceRef: template.id
  })

  const reviewTemplate = async (template: UserTemplateRow, mode: 'preview' | 'confirm'): Promise<void> => {
    const draft = templateDraft(template)
    const input: RulePreviewInput = {
      trigger: draft.trigger,
      actions: draft.actions,
      onCloseActions: draft.onCloseActions
    }
    try {
      const preview = unwrap(await window.api.rulesPreview(input))
      setReview({ mode, preview, title: template.name, draft })
    } catch (error) {
      toast.error('Could not preview this template', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const runReviewedTemplate = async (): Promise<void> => {
    if (!review || runBusy) return
    setRunBusy(true)
    try {
      const rule = unwrap(await window.api.rulesCreate(review.draft))
      const result = unwrap(await window.api.rulesRun(rule.id, true))
      setReview(null)
      if (result.success) {
        toast.success('Template ran once', { description: `${rule.name} was saved disabled and completed its actions once.` })
      } else {
        toast.error('Template actions failed', { description: 'The disabled rule was saved, but one or more actions failed. See Activity for details.' })
      }
      navigate(`/rules/${rule.id}`)
    } catch (error) {
      toast.error('Could not run this template', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setRunBusy(false)
    }
  }

  const openCreateDialog = (): void => {
    const firstRule = rules[0]
    setSourceRuleId(firstRule?.id ?? '')
    setTemplateName(firstRule?.name ?? '')
    setTemplateDescription('')
    setCreateOpen(true)
  }

  const saveTemplate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const sourceRule = rules.find((rule) => rule.id === sourceRuleId)
    if (!sourceRule) {
      toast.error('Choose a rule to use as the starting point')
      return
    }

    const input: CreateUserTemplateInput = {
      name: templateName.trim(),
      description: templateDescription.trim(),
      definition: definitionFromRule(sourceRule)
    }
    setSavingTemplate(true)
    try {
      const created = unwrap(await window.api.templatesCreate(input))
      setTemplates((current) => [created, ...current])
      setCreateOpen(false)
      toast.success('Template saved', { description: 'You can reuse it any time from this page.' })
    } catch (error) {
      toast.error('Could not save template', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setSavingTemplate(false)
    }
  }

  const applyTemplate = async (template: UserTemplateRow): Promise<void> => {
    setApplyingTemplateId(template.id)
    try {
      const rule = unwrap(await window.api.rulesCreate({
        name: template.name,
        enabled: false,
        ...template.definition,
        source: 'template',
        sourceRef: template.id
      }))
      toast.success('Template applied', { description: 'A disabled rule was created for you to review.' })
      navigate(`/rules/${rule.id}`)
    } catch (error) {
      toast.error('Could not apply template', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setApplyingTemplateId(null)
    }
  }

  const deleteTemplate = async (target: UserTemplateRow): Promise<void> => {
    try {
      unwrap(await window.api.templatesDelete(target.id))
      setTemplates((current) => current.filter((template) => template.id !== target.id))
      toast.success('Template deleted')
    } catch (error) {
      toast.error('Could not delete template', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Templates' }]} />
      <PageHeader
        title="Templates"
        description="Set up a built-in automation, stack a mode, or save your own reusable rule template."
        actions={(
          <Button onClick={openCreateDialog} disabled={loading}>
            <Plus className="mr-2 h-4 w-4" aria-hidden /> Create template
          </Button>
        )}
      />

      <ModesPanel />
      <BuiltInTemplateGallery />

      <section aria-labelledby="built-in-templates-title" className="mb-8">
        <h2 id="built-in-templates-title" className="mb-3 text-sm font-semibold text-muted-foreground">Browser and VPN template</h2>
        <Card className="max-w-xl rounded-xl shadow-sm transition-shadow duration-150 ease-out hover:shadow-md">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{VPN_TEMPLATE.name}</CardTitle>
            <CardDescription>{VPN_TEMPLATE.description}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" disabled={step !== 'idle'} onClick={() => startBuiltInWorkflow('preview')}>
                Preview
              </Button>
              <Button disabled={step !== 'idle'} onClick={() => startBuiltInWorkflow('run')}>
                Run for real
              </Button>
              <Button variant="ghost" disabled={step !== 'idle'} onClick={() => startBuiltInWorkflow('apply')}>
                Use this template
              </Button>
              {step !== 'idle' && (
                <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
                  {step === 'pickBrowser' ? 'Choose your browser…' : 'Now choose your VPN app…'}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="your-templates-title">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="your-templates-title" className="text-sm font-semibold text-muted-foreground">Your templates</h2>
          {!loading && templates.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{templates.length}</span>}
        </div>
        {loading ? (
          <p className="text-sm text-muted-foreground" role="status">Loading templates…</p>
        ) : templates.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((template) => (
              <Card key={template.id} className="flex min-h-48 flex-col rounded-xl shadow-sm transition-shadow duration-150 ease-out hover:shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-base leading-snug">{template.name}</CardTitle>
                    <HoldToDeleteButton
                      className="-mr-2 -mt-2 shrink-0"
                      aria-label={`Delete ${template.name}`}
                      title="Hold to delete template"
                      onDelete={() => void deleteTemplate(template)}
                    />
                  </div>
                  <CardDescription>{template.description || 'Saved from one of your rules.'}</CardDescription>
                </CardHeader>
                <CardContent className="mt-auto pt-0">
                  <div className="flex items-center justify-between gap-3 border-t pt-4">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" aria-label={`Preview template ${template.name}`} onClick={() => void reviewTemplate(template, 'preview')} disabled={applyingTemplateId !== null || runBusy}>
                        Preview
                      </Button>
                      <Button size="sm" aria-label={`Run template ${template.name} for real`} onClick={() => void reviewTemplate(template, 'confirm')} disabled={applyingTemplateId !== null || runBusy}>
                        Run for real
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void applyTemplate(template)} disabled={applyingTemplateId !== null || runBusy}>
                        {applyingTemplateId === template.id ? 'Creating…' : 'Use template'}
                      </Button>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">Starts disabled</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card className="border-dashed bg-transparent shadow-none">
            <CardContent className="flex flex-col items-center px-6 py-10 text-center">
              <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <Layers3 className="h-5 w-5" aria-hidden />
              </span>
              <p className="font-medium">No personal templates yet</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Create a rule first, then save its trigger and actions here as a reusable starting point.
              </p>
              {rules.length === 0 && (
                <Button asChild variant="outline" className="mt-4">
                  <Link to="/rules/new">Create your first rule</Link>
                </Button>
              )}
            </CardContent>
          </Card>
        )}
      </section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create a template</DialogTitle>
            <DialogDescription>Choose one of your rules as the starting point. Saving a template won’t change that rule.</DialogDescription>
          </DialogHeader>
          {rules.length === 0 ? (
            <div className="rounded-lg border border-dashed p-4 text-sm">
              <p className="text-muted-foreground">Create a rule with at least one action first. You can then save it here as a reusable template.</p>
              <Button asChild variant="outline" className="mt-4" onClick={() => setCreateOpen(false)}>
                <Link to="/rules/new">Create a rule</Link>
              </Button>
            </div>
          ) : (
            <form id="create-template-form" onSubmit={(event) => void saveTemplate(event)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="template-name">Template name</Label>
                <Input
                  id="template-name"
                  value={templateName}
                  onChange={(event) => setTemplateName(event.target.value)}
                  placeholder="e.g. Focus mode setup"
                  maxLength={120}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="template-description">Description <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea
                  id="template-description"
                  value={templateDescription}
                  onChange={(event) => setTemplateDescription(event.target.value)}
                  placeholder="What does this rule setup do?"
                  maxLength={500}
                  rows={3}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="template-source-rule">Start from rule</Label>
                <Select
                  value={sourceRuleId}
                  onValueChange={(id) => {
                    setSourceRuleId(id)
                    const source = rules.find((rule) => rule.id === id)
                    if (source) setTemplateName(source.name)
                  }}
                >
                  <SelectTrigger id="template-source-rule" aria-label="Choose a rule to save as a template">
                    <SelectValue placeholder="Choose a rule" />
                  </SelectTrigger>
                  <SelectContent>
                    {rules.map((rule) => <SelectItem key={rule.id} value={rule.id}>{rule.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </form>
          )}
          {rules.length > 0 && (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" form="create-template-form" disabled={savingTemplate || !templateName.trim()}>
                {savingTemplate ? 'Saving…' : 'Save template'}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <AutomationReviewDialogs
        preview={review?.preview ?? null}
        confirmOpen={review?.mode === 'confirm'}
        confirmDescription="Relay will save this template as a disabled rule, then perform its real actions once. Automatic triggers will stay off."
        running={runBusy}
        onClosePreview={() => setReview(null)}
        onRunForReal={() => setReview((current) => current ? { ...current, mode: 'confirm' } : null)}
        onCancelRun={() => setReview(null)}
        onConfirmRun={() => void runReviewedTemplate()}
      />

      <AppPickerDialog
        open={pickerOpen}
        onOpenChange={(open) => {
          setPickerOpen(open)
          if (!open) setStep('idle')
        }}
        onPick={step === 'pickBrowser' ? pickBrowser : (picked) => void pickVpn(picked)}
      />
    </div>
  )
}
