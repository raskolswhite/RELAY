import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { RuleSchema } from '@shared/ipc/schemas'
import type { RulePreview, RulePreviewInput } from '@shared/ipc/contract'
import type { AppGroup, RuleAction, RuleFolder, RuleHistoryEntry } from '@shared/types/domain'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../../components/ui/alert-dialog'
import { AutomationReviewDialogs } from '../../components/automation-review-dialogs'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { PageHeader } from '../../components/page-header'
import { unwrap } from '../../lib/ipc'
import { reducedFade } from '../../lib/motion'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import type { ActionGroup } from './action-list-editor'
import { AppPickerDialog, type PickedApp } from './app-picker-dialog'
import {
  DEFAULT_STATE,
  WIZARD_STEPS,
  autoName,
  effectiveName,
  sentence,
  type BuilderState,
  type WizardStepId
} from './rule-builder-types'
import { RuleWizardHeader } from './rule-wizard-header'
import { StepTrigger } from './step-trigger'
import { StepActions } from './step-actions'
import { StepGuards } from './step-guards'
import { StepPolish } from './step-polish'
import { StepReview } from './step-review'
import { validateCanNavigateToStep, validateWizardStep } from './step-validation'

function toRulePayload(state: BuilderState, name: string, enabled: boolean) {
  return {
    name: name || 'Untitled rule',
    enabled,
    hotkey: state.hotkey,
    trigger: state.trigger,
    additionalTriggers: state.additionalTriggers,
    triggerCombination: state.triggerCombination,
    conditions: state.conditions,
    actions: state.actions,
    undoWhenClosed: state.undoWhenClosed,
    reverseCloseMode: state.reverseCloseMode,
    closeEvenIfNotStarted: state.closeEvenIfNotStarted,
    onCloseActions: state.onCloseActions,
    runIfAlreadyOpen: state.runIfAlreadyOpen,
    approvalMode: state.approvalMode,
    priority: state.priority,
    notificationOverride: state.notificationOverride,
    folderId: state.folderId,
    tags: state.tags,
    icon: state.icon,
    color: state.color
  }
}

export function RuleBuilder(): JSX.Element {
  const { id } = useParams()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotionPref()

  const [state, setState] = useState<BuilderState>(DEFAULT_STATE)
  const [nameTouched, setNameTouched] = useState(false)
  const [activeStep, setActiveStep] = useState<WizardStepId>('trigger')
  const [stepDirection, setStepDirection] = useState<1 | -1>(1)
  const [visitedSteps, setVisitedSteps] = useState<Set<WizardStepId>>(() => new Set(['trigger']))

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTarget, setPickerTarget] = useState<'trigger' | 'mainStart' | 'mainClose' | 'onCloseStart' | 'onCloseClose'>('trigger')
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const [appIconPaths, setAppIconPaths] = useState<Record<string, string>>({})
  const [forceConfirm, setForceConfirm] = useState<{ group: ActionGroup; index: number } | null>(null)
  const [batteryAvailable, setBatteryAvailable] = useState(false)
  const [appGroups, setAppGroups] = useState<AppGroup[]>([])
  const [ruleFolders, setRuleFolders] = useState<RuleFolder[]>([])
  const [review, setReview] = useState<{ mode: 'preview' | 'confirm'; preview: RulePreview } | null>(null)
  const [runBusy, setRunBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null)
  const [blockedShakeKey, setBlockedShakeKey] = useState(0)
  const [history, setHistory] = useState<RuleHistoryEntry[]>([])
  const [existingHotkeys, setExistingHotkeys] = useState<Array<{ name: string; hotkey: string }>>([])

  useEffect(() => {
    void window.api.batteryRead().then((result) => setBatteryAvailable(result.ok && result.data !== null)).catch(() => setBatteryAvailable(false))
    void window.api.settingsGet().then((result) => {
      if (result.ok && result.data) {
        setAppGroups(result.data.appGroups ?? [])
        setRuleFolders(result.data.ruleFolders ?? [])
      }
    }).catch(() => { setAppGroups([]); setRuleFolders([]) })
    void window.api.rulesList().then((result) => {
      if (result.ok && result.data) {
        setExistingHotkeys(
          result.data
            .filter((rule) => rule.hotkey?.trim() && rule.id !== id)
            .map((rule) => ({ name: rule.name, hotkey: rule.hotkey!.trim() }))
        )
      }
    }).catch(() => setExistingHotkeys([]))
  }, [id])

  useEffect(() => {
    if (!id) return
    void (async () => {
      try {
        const rule = unwrap(await window.api.rulesGet(id))
        if (!rule) {
          toast.error('That rule no longer exists')
          navigate('/rules')
          return
        }
        setHistory(unwrap(await window.api.rulesHistory(id)))
        setState({
          name: rule.name,
          enabled: rule.enabled,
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
          notificationOverride: rule.notification_override,
          hotkey: rule.hotkey ?? '',
          folderId: rule.folder_id,
          tags: rule.tags ?? [],
          icon: rule.icon,
          color: rule.color
        })
        setNameTouched(true)
        setVisitedSteps(new Set(['trigger', 'actions', 'guards', 'polish']))
      } catch (e) {
        toast.error('Could not open that rule', { description: e instanceof Error ? e.message : String(e) })
      }
    })()
  }, [id, navigate])

  const preview = useMemo(() => sentence(state), [state])
  const nameValue = effectiveName(state, nameTouched)
  const suggestedName = autoName(state)
  const currentStepMeta = WIZARD_STEPS.find((step) => step.id === activeStep) ?? WIZARD_STEPS[0]

  const currentStepValidation = useMemo(() => validateWizardStep(activeStep, state), [activeStep, state])

  useEffect(() => {
    if (currentStepValidation.valid && blockedNotice) {
      setBlockedNotice(null)
    }
  }, [currentStepValidation.valid, blockedNotice])

  const triggerBlockedFeedback = (reason: string): void => {
    setBlockedNotice(reason)
    setBlockedShakeKey((count) => count + 1)
  }

  const goToStep = (nextStep: WizardStepId): void => {
    if (nextStep === activeStep) return
    const check = validateCanNavigateToStep(activeStep, nextStep, state)
    if (!check.valid) {
      if (check.blockingStep && check.blockingStep !== activeStep) {
        const currentIndex = WIZARD_STEPS.findIndex((s) => s.id === activeStep)
        const blockIndex = WIZARD_STEPS.findIndex((s) => s.id === check.blockingStep)
        setStepDirection(blockIndex >= currentIndex ? 1 : -1)
        setActiveStep(check.blockingStep)
      }
      triggerBlockedFeedback(check.reason ?? 'Complete the required step before continuing.')
      return
    }
    const currentIndex = WIZARD_STEPS.findIndex((s) => s.id === activeStep)
    const nextIndex = WIZARD_STEPS.findIndex((s) => s.id === nextStep)
    setStepDirection(nextIndex >= currentIndex ? 1 : -1)
    setVisitedSteps((prev) => new Set([...prev, activeStep, nextStep]))
    setBlockedNotice(null)
    setActiveStep(nextStep)
  }

  const pickApp = (picked: PickedApp): void => {
    setPickerOpen(false)
    const exeName = picked.path && picked.path.toLowerCase().endsWith('.exe')
      ? picked.path.replace(/^.*[\\/]/, '')
      : picked.name
    const friendly = picked.displayName || exeName.replace(/\.exe$/i, '')

    if (picked.path && picked.path.toLowerCase().endsWith('.exe')) {
      setAppIconPaths((prev) => ({ ...prev, [exeName.toLowerCase()]: picked.path }))
    }

    if (pickerTarget === 'trigger') {
      setState((s) => ({
        ...s,
        trigger: s.trigger.type === 'appOpens' || s.trigger.type === 'appCloses'
          ? {
            ...s.trigger,
            exeName: picked.path ? exeName : 'ApplicationFrameHost.exe',
            exePath: picked.path || null,
            displayName: friendly,
            match: picked.appId ? { mode: 'appId', pattern: picked.appId } : undefined
          }
          : { type: 'appOpens', exeName: picked.path ? exeName : 'ApplicationFrameHost.exe', exePath: picked.path || null, displayName: friendly, match: picked.appId ? { mode: 'appId', pattern: picked.appId } : undefined }
      }))
    } else {
      const isStart = pickerTarget === 'mainStart' || pickerTarget === 'onCloseStart'
      if (!picked.path) {
        toast.error('This Store app cannot be started or closed by path', {
          description: 'Pick a regular desktop app (.exe), or use this Store app as a watch trigger.'
        })
        setPickerIndex(null)
        return
      }
      const group = pickerTarget.startsWith('onClose') ? 'onClose' : 'main'
      setState((s) => {
        const list = group === 'main' ? s.actions : s.onCloseActions
        const item: RuleAction = isStart
          ? { type: 'startApp', exePath: picked.path, args: '', windowMode: 'normal', runAsAdmin: false }
          : { type: 'closeApp', exeName, mode: 'graceful', runAsAdmin: false }
        const next = pickerIndex === null
          ? [...list, item]
          : list.map((action, index) => index !== pickerIndex ? action : isStart && action.type === 'startApp'
            ? { ...action, exePath: picked.path }
            : !isStart && action.type === 'closeApp' ? { ...action, exeName } : action)
        return group === 'main' ? { ...s, actions: next } : { ...s, onCloseActions: next }
      })
    }
    setPickerIndex(null)
  }

  const addAppAction = (kind: 'startApp' | 'closeApp'): void => {
    const newIndex = state.actions.length
    const placeholder: RuleAction = kind === 'startApp'
      ? { type: 'startApp', exePath: '', args: '', windowMode: 'normal', runAsAdmin: false }
      : { type: 'closeApp', exeName: '', mode: 'graceful', runAsAdmin: false }
    setState((current) => ({ ...current, actions: [...current.actions, placeholder] }))
    setPickerIndex(newIndex)
    setPickerTarget(kind === 'startApp' ? 'mainStart' : 'mainClose')
    setPickerOpen(true)
  }

  const pickProgram = async (group: ActionGroup, index: number | null): Promise<void> => {
    try {
      const programPath = unwrap(await window.api.programPick())
      if (!programPath) return
      setState((current) => {
        const list = group === 'main' ? current.actions : current.onCloseActions
        const defaultAction: RuleAction = { type: 'runCommand', exePath: programPath, args: [], windowMode: 'normal', runAsAdmin: false }
        const next = index === null
          ? [...list, defaultAction]
          : list.map((action, currentIndex) => currentIndex === index && action.type === 'runCommand' ? { ...action, exePath: programPath } : action)
        return group === 'main' ? { ...current, actions: next } : { ...current, onCloseActions: next }
      })
    } catch (error) {
      toast.error('Could not choose a program', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const requestAppPick = (group: ActionGroup, index: number, kind: 'startApp' | 'closeApp'): void => {
    setPickerIndex(index)
    setPickerTarget(`${group === 'main' ? 'main' : 'onClose'}${kind === 'startApp' ? 'Start' : 'Close'}` as typeof pickerTarget)
    setPickerOpen(true)
  }

  const updateGroupAction = (group: ActionGroup, index: number, patch: Partial<RuleAction>): void => {
    setState((current) => {
      const list = group === 'main' ? current.actions : current.onCloseActions
      const next = list.map((action, currentIndex) => currentIndex === index ? ({ ...action, ...patch } as RuleAction) : action)
      return group === 'main' ? { ...current, actions: next } : { ...current, onCloseActions: next }
    })
  }

  const createShortcut = async (target: 'desktop' | 'startMenu'): Promise<void> => {
    if (!id) {
      toast.error('Save this rule first', { description: 'Relay needs a saved rule before creating its shortcut.' })
      return
    }
    try {
      const result = unwrap(await window.api.rulesCreateShortcut(id, target))
      toast.success(target === 'desktop' ? 'Desktop shortcut created' : 'Start menu shortcut created', { description: result.path })
    } catch (error) {
      toast.error('Could not create shortcut', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const validate = (): string[] => {
    const parsed = RuleSchema.safeParse(toRulePayload(state, nameValue, state.enabled))
    if (parsed.success) return []
    return parsed.error.issues.map((issue) => {
      const path = issue.path.join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    })
  }

  const save = async (enable: boolean): Promise<void> => {
    const errs = validate()
    setErrors(errs)
    if (errs.length > 0) return
    const payload = toRulePayload(state, nameValue, enable)
    try {
      if (id) unwrap(await window.api.rulesUpdate(id, payload))
      else unwrap(await window.api.rulesCreate(payload))
      toast.success(enable ? 'Rule saved and enabled' : 'Rule saved')
      navigate('/rules')
    } catch (e) {
      toast.error('Could not save rule', { description: e instanceof Error ? e.message : String(e) })
    }
  }

  const restoreHistory = async (entry: RuleHistoryEntry): Promise<void> => {
    if (!id) return
    try {
      const restored = unwrap(await window.api.rulesHistoryRestore(id, entry.id))
      if (!restored) throw new Error('That version is no longer available')
      toast.success('Previous rule version restored')
      navigate(0)
    } catch (error) {
      toast.error('Could not restore rule version', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const requestReview = async (mode: 'preview' | 'confirm'): Promise<void> => {
    const errs = validate()
    setErrors(errs)
    if (errs.length > 0) return
    const input: RulePreviewInput = {
      trigger: state.trigger,
      additionalTriggers: state.additionalTriggers,
      triggerCombination: state.triggerCombination,
      conditions: state.conditions,
      actions: state.actions,
      onCloseActions: state.onCloseActions,
      ruleName: nameValue || 'Untitled rule'
    }
    try {
      const previewResult = unwrap(await window.api.rulesPreview(input))
      setReview({ mode, preview: previewResult })
    } catch (error) {
      toast.error('Could not preview this rule', { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const confirmRunForReal = async (): Promise<void> => {
    if (!review || runBusy) return
    const errs = validate()
    setErrors(errs)
    if (errs.length > 0) {
      setReview(null)
      return
    }
    setRunBusy(true)
    const payload = toRulePayload(state, nameValue, id ? state.enabled : false)
    try {
      const saved = id
        ? unwrap(await window.api.rulesUpdate(id, payload))
        : unwrap(await window.api.rulesCreate(payload))
      if (!saved) throw new Error('Relay could not save this rule before running it')
      const result = unwrap(await window.api.rulesRun(saved.id, true))
      setReview(null)
      if (result.success) {
        toast.success(id ? 'Rule ran once' : 'Rule saved disabled and ran once', {
          description: id ? `${saved.name} completed its actions.` : `${saved.name} ran once; automatic triggers remain disabled.`
        })
      } else {
        toast.error('Rule actions failed', { description: `${saved.name} ran, but one or more actions failed. See Activity for details.` })
      }
      navigate('/rules')
    } catch (error) {
      toast.error('Could not run this rule', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setRunBusy(false)
    }
  }

  const stepTransition = reduceMotion
    ? reducedFade
    : { duration: 0.2, ease: [0.23, 1, 0.32, 1] as const }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Rules', to: '/rules' }, { label: id ? 'Edit' : 'New' }]} />
      <PageHeader
        title={id ? 'Edit rule' : 'New rule'}
        description={`Step ${currentStepMeta.number} of ${WIZARD_STEPS.length} — ${currentStepMeta.title} ${currentStepMeta.subtitle}`}
      />

      <div className="grid max-w-3xl gap-4 pb-6">
        <RuleWizardHeader
          state={state}
          activeStep={activeStep}
          visitedSteps={visitedSteps}
          nameValue={nameValue}
          suggestedName={suggestedName}
          previewSentence={preview}
          onStepChange={goToStep}
          onNameChange={(name) => {
            setNameTouched(true)
            setState((s) => ({ ...s, name }))
          }}
        />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeStep}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: `translateX(${stepDirection * 12}px)` }}
            animate={{ opacity: 1, transform: 'translateX(0px)' }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: `translateX(${stepDirection * -12}px)` }}
            transition={stepTransition}
          >
            {activeStep === 'trigger' && (
              <StepTrigger
                state={state}
                setState={setState}
                appGroups={appGroups}
                batteryAvailable={batteryAvailable}
                blockedReason={currentStepValidation.reason}
                blockedNotice={blockedNotice}
                shakeKey={blockedShakeKey}
                onBlockedClick={triggerBlockedFeedback}
                onPickTriggerApp={() => { setPickerTarget('trigger'); setPickerIndex(null); setPickerOpen(true) }}
                onNext={() => goToStep('actions')}
              />
            )}

            {activeStep === 'actions' && (
              <StepActions
                state={state}
                setState={setState}
                appGroups={appGroups}
                appIconPaths={appIconPaths}
                blockedReason={currentStepValidation.reason}
                blockedNotice={blockedNotice}
                shakeKey={blockedShakeKey}
                onBlockedClick={triggerBlockedFeedback}
                onAddAppAction={addAppAction}
                onPickApp={requestAppPick}
                onPickProgram={(group, index) => void pickProgram(group, index)}
                onConfirmForce={(group, index) => setForceConfirm({ group, index })}
                onBack={() => goToStep('trigger')}
                onNext={() => goToStep('guards')}
                onSkipToReview={() => goToStep('review')}
              />
            )}

            {activeStep === 'guards' && (
              <StepGuards
                state={state}
                setState={setState}
                appGroups={appGroups}
                batteryAvailable={batteryAvailable}
                blockedReason={currentStepValidation.reason}
                blockedNotice={blockedNotice}
                shakeKey={blockedShakeKey}
                onBlockedClick={triggerBlockedFeedback}
                onBack={() => goToStep('actions')}
                onNext={() => goToStep('polish')}
                onSkipToReview={() => goToStep('review')}
              />
            )}

            {activeStep === 'polish' && (
              <StepPolish
                id={id}
                state={state}
                setState={setState}
                appGroups={appGroups}
                appIconPaths={appIconPaths}
                ruleFolders={ruleFolders}
                existingHotkeys={existingHotkeys}
                hasErrors={errors.length > 0}
                blockedReason={currentStepValidation.reason}
                blockedNotice={blockedNotice}
                shakeKey={blockedShakeKey}
                onBlockedClick={triggerBlockedFeedback}
                onPickApp={requestAppPick}
                onPickProgram={(group, index) => void pickProgram(group, index)}
                onConfirmForce={(group, index) => setForceConfirm({ group, index })}
                onCreateShortcut={(target) => void createShortcut(target)}
                onBack={() => goToStep('guards')}
                onNext={() => goToStep('review')}
              />
            )}

            {activeStep === 'review' && (
              <StepReview
                id={id}
                state={state}
                nameValue={nameValue}
                errors={errors}
                runBusy={runBusy}
                history={history}
                onJumpToStep={goToStep}
                onRequestReview={(mode) => void requestReview(mode)}
                onRestoreHistory={(entry) => void restoreHistory(entry)}
                onCancel={() => navigate('/rules')}
                onSave={(enable) => void save(enable)}
                onBack={() => goToStep('polish')}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <AppPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        requireExePath={pickerTarget !== 'trigger'}
        title={
          pickerTarget === 'trigger'
            ? 'Choose an app to watch'
            : pickerTarget.endsWith('Close')
              ? 'Choose an app to close'
              : 'Choose an app to open'
        }
        onPick={pickApp}
      />

      <AutomationReviewDialogs
        preview={review?.preview ?? null}
        confirmOpen={review?.mode === 'confirm'}
        confirmDescription={id
          ? 'Relay will perform these real actions now. Existing trigger settings stay as saved.'
          : 'Relay will save this rule disabled, then perform these actions once. Automatic triggers will stay off.'}
        running={runBusy}
        onClosePreview={() => setReview(null)}
        onRunForReal={() => setReview((current) => current ? { ...current, mode: 'confirm' } : null)}
        onCancelRun={() => setReview(null)}
        onConfirmRun={() => void confirmRunForReal()}
      />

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
                if (forceConfirm) updateGroupAction(forceConfirm.group, forceConfirm.index, { mode: 'force' })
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
