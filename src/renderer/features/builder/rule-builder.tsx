import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Button } from '../../components/ui/button'
import { Switch } from '../../components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Checkbox } from '../../components/ui/checkbox'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../../components/ui/alert-dialog'
import { AlertInfo } from '../../components/alert-info'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { AppPickerDialog } from './app-picker-dialog'
import { ScheduleDate } from '../../components/schedule-date'
import { BuilderFooter } from '../../components/builder-footer'
import { Plus, Trash2, FolderOpen } from 'lucide-react'
import { RuleSchema } from '../../../shared/ipc/schemas'
import type { RuleAction, RuleTrigger } from '../../../shared/types/domain'
import { useToast } from '../../hooks/use-toast'

interface BuilderState {
  name: string
  enabled: boolean
  trigger: RuleTrigger
  actions: RuleAction[]
  undoWhenClosed: boolean
  reverseCloseMode: 'graceful' | 'force'
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleAction[]
  runIfAlreadyOpen: boolean
}

const DEFAULT_STATE: BuilderState = {
  name: '',
  enabled: false,
  trigger: { type: 'appOpens', exeName: '', exePath: null, displayName: null },
  actions: [],
  undoWhenClosed: false,
  reverseCloseMode: 'graceful',
  closeEvenIfNotStarted: false,
  onCloseActions: [],
  runIfAlreadyOpen: false
}

function sentence(s: BuilderState): string {
  const t = s.trigger
  let when: string
  if (t.type === 'appOpens') when = `When ${t.exeName || 'an app'} opens`
  else if (t.type === 'appCloses') when = `When ${t.exeName || 'an app'} closes`
  else if (t.mode === 'once') when = `At ${t.at}`
  else if (t.mode === 'daily') when = `Every day at ${t.time}`
  else when = `On ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].filter((_, i) => t.weekdays.includes(i)).join(', ') || 'chosen days'} at ${t.time}`
  const what = s.actions.length === 0 ? '…do nothing yet' : s.actions.map(describeAction).join(', then ')
  return `${when}, ${what}.`
}

function describeAction(a: RuleAction): string {
  switch (a.type) {
    case 'startApp': {
      const name = a.exePath.replace(/^.*[\\/]/, '')
      if (a.windowMode === 'minimized') return `start ${name} minimized`
      if (a.windowMode === 'hidden') return `start ${name} hidden`
      return `start ${name}`
    }
    case 'closeApp':
      return `${a.mode === 'force' ? 'force close' : 'close'} ${a.exeName}`
    case 'runCommand':
      return `run ${a.exePath.replace(/^.*[\\/]/, '')}`
    case 'wait':
      return `wait ${a.seconds}s`
    case 'notify':
      return `show a notification`
  }
}

function autoName(s: BuilderState): string {
  if (s.name && s.nameTouched) return s.name
  const t = s.trigger
  const first = s.actions[0]
  if (!first) return ''
  if (t.type === 'appOpens') {
    const target = first.type === 'startApp' ? first.exePath.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '') : first.type === 'closeApp' ? first.exeName.replace(/\.exe$/i, '') : first.type === 'runCommand' ? first.exePath.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '') : 'actions'
    return `When ${t.exeName.replace(/\.exe$/i, '') || 'app'} opens, ${first.type === 'startApp' ? `start ${target}` : first.type === 'closeApp' ? `close ${target}` : `run ${target}`}`
  }
  if (t.type === 'appCloses') return `When ${t.exeName.replace(/\.exe$/i, '')} closes`
  return s.name
}

export function RuleBuilder(): JSX.Element {
  const { id } = useParams()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [state, setState] = useState<BuilderState>(DEFAULT_STATE)
  const [nameTouched, setNameTouched] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTarget, setPickerTarget] = useState<'trigger' | 'action' | 'close' | 'onClose'>('trigger')
  const [forceConfirm, setForceConfirm] = useState<{ index: number } | null>(null)
  const [errors, setErrors] = useState<string[]>([])

  useEffect(() => {
    if (!id) return
    void window.api.rulesGet(id).then((rule) => {
      if (!rule) return
      setState({
        name: rule.name,
        enabled: rule.enabled,
        trigger: rule.trigger,
        actions: rule.actions,
        undoWhenClosed: rule.undo_when_closed,
        reverseCloseMode: rule.reverse_close_mode,
        closeEvenIfNotStarted: rule.close_even_if_not_started,
        onCloseActions: rule.on_close_actions,
        runIfAlreadyOpen: rule.run_if_already_open
      })
      setNameTouched(true)
    })
  }, [id])

  const isAppTrigger = state.trigger.type === 'appOpens' || state.trigger.type === 'appCloses'
  const preview = useMemo(() => sentence(state), [state])
  const nameValue = useMemo(() => autoName({ ...state, nameTouched }), [state, nameTouched])

  const pickApp = (picked: { name: string; path: string }): void => {
    setPickerOpen(false)
    if (pickerTarget === 'trigger') {
      setState((s) => ({
        ...s,
        trigger: { type: s.trigger.type === 'time' ? 'appOpens' : s.trigger.type, exeName: picked.name, exePath: picked.path, displayName: picked.name }
      }))
    } else if (pickerTarget === 'action') {
      setState((s) => ({
        ...s,
        actions: [...s.actions, { type: 'startApp', exePath: picked.path, args: '', windowMode: 'normal', runAsAdmin: false }]
      }))
    } else if (pickerTarget === 'close') {
      setState((s) => ({ ...s, actions: [...s.actions, { type: 'closeApp', exeName: picked.name, mode: 'graceful', runAsAdmin: false }] }))
    }
  }

  const validate = (): string[] => {
    const errs: string[] = []
    const parsed = RuleSchema.safeParse({
      name: nameValue || state.name || 'Untitled rule',
      enabled: state.enabled,
      trigger: state.trigger,
      actions: state.actions,
      undoWhenClosed: state.undoWhenClosed,
      reverseCloseMode: state.reverseCloseMode,
      closeEvenIfNotStarted: state.closeEvenIfNotStarted,
      onCloseActions: state.onCloseActions,
      runIfAlreadyOpen: state.runIfAlreadyOpen
    })
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.')
        errs.push(path ? `${path}: ${issue.message}` : issue.message)
      }
    }
    return errs
  }

  const save = async (enable: boolean): Promise<void> => {
    const errs = validate()
    setErrors(errs)
    if (errs.length > 0) return
    const payload = {
      name: nameValue || state.name || 'Untitled rule',
      enabled: enable,
      trigger: state.trigger,
      actions: state.actions,
      undoWhenClosed: state.undoWhenClosed,
      reverseCloseMode: state.reverseCloseMode,
      closeEvenIfNotStarted: state.closeEvenIfNotStarted,
      onCloseActions: state.onCloseActions,
      runIfAlreadyOpen: state.runIfAlreadyOpen
    }
    try {
      if (id) {
        await window.api.rulesUpdate(id, payload)
      } else {
        await window.api.rulesCreate(payload)
      }
      navigate('/rules')
    } catch (e) {
      toast({ title: 'Could not save rule', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }

  const updateAction = (index: number, patch: Partial<RuleAction>): void => {
    setState((s) => ({
      ...s,
      actions: s.actions.map((a, i) => (i === index ? ({ ...a, ...patch } as RuleAction) : a))
    }))
  }

  const requestForce = (index: number): void => {
    setForceConfirm({ index })
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Rules', to: '/rules' }, { label: id ? 'Edit' : 'New' }]} />
      <h1 className="mb-4 text-2xl font-semibold">{id ? 'Edit rule' : 'New rule'}</h1>

      <Card className="mb-4 rounded-xl shadow-sm">
        <CardContent className="p-4">
          <p className="text-lg" aria-live="polite">{preview}</p>
          <div className="mt-2">
            <Label htmlFor="rule-name" className="text-sm text-muted-foreground">Rule name</Label>
            <Input
              id="rule-name"
              className="mt-1 max-w-md"
              value={nameValue}
              onChange={(e) => {
                setNameTouched(true)
                setState((s) => ({ ...s, name: e.target.value }))
              }}
              placeholder={autoName({ ...state, nameTouched: false }) || 'Give this rule a name'}
            />
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4 rounded-xl shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">When</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={state.trigger.type}
              onValueChange={(v) => {
                const type = v as RuleTrigger['type']
                setState((s) => ({
                  ...s,
                  trigger:
                    type === 'time'
                      ? { type: 'time', mode: 'daily', time: '08:00' }
                      : { type, exeName: s.trigger.type === 'time' ? '' : s.trigger.exeName, exePath: s.trigger.type === 'time' ? null : s.trigger.exePath, displayName: null }
                }))
              }}
            >
              <SelectTrigger className="w-40" aria-label="Trigger type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="appOpens">an app opens</SelectItem>
                <SelectItem value="appCloses">an app closes</SelectItem>
                <SelectItem value="time">the time is right</SelectItem>
              </SelectContent>
            </Select>
            {isAppTrigger && (
              <Button variant="outline" onClick={() => { setPickerTarget('trigger'); setPickerOpen(true) }}>
                <FolderOpen className="mr-2 h-4 w-4" aria-hidden /> {state.trigger.type !== 'time' && state.trigger.exeName ? state.trigger.exeName : 'Choose app…'}
              </Button>
            )}
          </div>
          {state.trigger.type === 'time' && (
            <ScheduleDate
              trigger={state.trigger}
              onChange={(t) => setState((s) => ({ ...s, trigger: t }))}
            />
          )}
          {isAppTrigger && state.trigger.type !== 'time' && !state.trigger.exeName && (
            <AlertInfo title="Pick an app" description="Choose which app this rule watches. Only .exe files can be watched." />
          )}
        </CardContent>
      </Card>

      <Card className="mb-4 rounded-xl shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-base">Do this</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {state.actions.map((a, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
              <span className="min-w-40 text-sm font-medium">{describeAction(a)}</span>
              {a.type === 'startApp' && (
                <>
                  <Select value={a.windowMode} onValueChange={(v) => updateAction(i, { windowMode: v as 'normal' | 'minimized' | 'hidden' })}>
                    <SelectTrigger className="w-36" aria-label="Window mode"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="normal">Normal window</SelectItem>
                      <SelectItem value="minimized">Minimized</SelectItem>
                      <SelectItem value="hidden">Hidden</SelectItem>
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={a.runAsAdmin} onCheckedChange={(v) => updateAction(i, { runAsAdmin: !!v })} aria-label={`Run as administrator`} /> Run as administrator
                  </label>
                </>
              )}
              {a.type === 'closeApp' && (
                <>
                  <Select value={a.mode} onValueChange={(v) => {
                    if (v === 'force') requestForce(i)
                    else updateAction(i, { mode: 'graceful' })
                  }}>
                    <SelectTrigger className="w-36" aria-label="Close mode"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="graceful">Graceful</SelectItem>
                      <SelectItem value={a.mode === 'force' ? 'force' : 'graceful'} disabled={a.mode !== 'force'}>{a.mode === 'force' ? 'Force' : 'Force (confirm)'}</SelectItem>
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={a.runAsAdmin} onCheckedChange={(v) => updateAction(i, { runAsAdmin: !!v })} aria-label={`Run as administrator`} /> Run as administrator
                  </label>
                </>
              )}
              <Button variant="ghost" size="icon" aria-label={`Remove action ${i + 1}`} onClick={() => setState((s) => ({ ...s, actions: s.actions.filter((_, j) => j !== i) }))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setPickerTarget('action'); setPickerOpen(true) }}>
              <Plus className="mr-1 h-4 w-4" aria-hidden /> Start an app
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setPickerTarget('close'); setPickerOpen(true) }}>
              <Plus className="mr-1 h-4 w-4" aria-hidden /> Close an app
            </Button>
            <Button variant="outline" size="sm" onClick={() => setState((s) => ({ ...s, actions: [...s.actions, { type: 'wait', seconds: 5 }] }))}>
              <Plus className="mr-1 h-4 w-4" aria-hidden /> Wait
            </Button>
            <Button variant="outline" size="sm" onClick={() => setState((s) => ({ ...s, actions: [...s.actions, { type: 'notify', text: 'Your rule ran' }] }))}>
              <Plus className="mr-1 h-4 w-4" aria-hidden /> Notify
            </Button>
          </div>
        </CardContent>
      </Card>

      {isAppTrigger && state.trigger.type === 'appOpens' && (
        <Card className="mb-4 rounded-xl shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">When the app closes again</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={state.undoWhenClosed} onCheckedChange={(v) => setState((s) => ({ ...s, undoWhenClosed: v }))} aria-label="Undo when closed" />
              Undo this rule's actions when {state.trigger.exeName || 'the app'} closes
            </label>
            {state.undoWhenClosed && (
              <>
                <div className="flex items-center gap-3">
                  <Label className="text-sm">How to close started apps</Label>
                  <Select value={state.reverseCloseMode} onValueChange={(v) => setState((s) => ({ ...s, reverseCloseMode: v as 'graceful' | 'force' }))}>
                    <SelectTrigger className="w-36" aria-label="Reverse close mode"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="graceful">Graceful</SelectItem>
                      <SelectItem value="force">Force</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={state.closeEvenIfNotStarted} onCheckedChange={(v) => setState((s) => ({ ...s, closeEvenIfNotStarted: !!v }))} aria-label="Close even if not started" />
                  Also close the started apps even if this rule didn't start them
                </label>
              </>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={state.runIfAlreadyOpen} onCheckedChange={(v) => setState((s) => ({ ...s, runIfAlreadyOpen: !!v }))} aria-label="Run if already open" />
              Run now if the app is already open
            </label>
          </CardContent>
        </Card>
      )}

      {errors.length > 0 && (
        <AlertInfo title="Fix these before saving" description={errors.join(' • ')} variant="destructive" />
      )}

      <div className="mt-6">
        <BuilderFooter
          onCancel={() => navigate('/rules')}
          onSave={() => void save(false)}
          onSaveAndEnable={() => void save(true)}
          saveDisabled={state.actions.length === 0}
        />
      </div>

      <AppPickerDialog open={pickerOpen} onOpenChange={setPickerOpen} onPick={pickApp} />

      <AlertDialog open={forceConfirm !== null} onOpenChange={(o) => !o && setForceConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use force close?</AlertDialogTitle>
            <AlertDialogDescription>
              Force close terminates the app immediately without letting it save. Unsaved work can be lost. Graceful close asks the app to exit first and is safer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setForceConfirm(null)}>Keep graceful</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (forceConfirm) updateAction(forceConfirm.index, { mode: 'force' })
                setForceConfirm(null)
              }}
            >
              Use force close
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}