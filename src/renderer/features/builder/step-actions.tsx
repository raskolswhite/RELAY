import { useState } from 'react'
import { motion } from 'motion/react'
import {
  AlertCircle,
  AppWindow,
  ArrowLeft,
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FileCode2,
  GitBranch,
  Hourglass,
  LayoutGrid,
  MessageSquare,
  Plus,
  Puzzle,
  SlidersHorizontal,
  Terminal,
  XCircle
} from 'lucide-react'
import { GuardedStepButton } from '../../components/guarded-step-button'
import type { AppGroup, RuleAction } from '@shared/types/domain'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { cn } from '../../lib/utils'
import { reducedFade, spring } from '../../lib/motion'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import { ActionListEditor, type ActionGroup } from './action-list-editor'
import type { BuilderState } from './rule-builder-types'

interface StepActionsProps {
  state: BuilderState
  setState: React.Dispatch<React.SetStateAction<BuilderState>>
  appGroups: AppGroup[]
  appIconPaths?: Record<string, string>
  blockedReason: string | null
  blockedNotice: string | null
  shakeKey: number
  onBlockedClick: (reason: string) => void
  onAddAppAction: (kind: 'startApp' | 'closeApp') => void
  onPickApp: (group: ActionGroup, index: number, kind: 'startApp' | 'closeApp') => void
  onPickProgram: (group: ActionGroup, index: number | null) => void
  onConfirmForce: (group: ActionGroup, index: number) => void
  onBack: () => void
  onNext: () => void
  onSkipToReview: () => void
}

interface ActionCardDef {
  id: string
  label: string
  hint: string
  icon: typeof AppWindow
  create: () => RuleAction
}

const CORE_ACTION_CARDS: ActionCardDef[] = [
  {
    id: 'startApp',
    label: 'Start app',
    hint: 'Open an application or tool',
    icon: AppWindow,
    create: () => ({ type: 'startApp', exePath: '', args: '', windowMode: 'normal', runAsAdmin: false })
  },
  {
    id: 'closeApp',
    label: 'Close app',
    hint: 'Exit a running application',
    icon: XCircle,
    create: () => ({ type: 'closeApp', exeName: '', mode: 'graceful', runAsAdmin: false })
  },
  {
    id: 'notify',
    label: 'Notify',
    hint: 'Show a desktop notification',
    icon: Bell,
    create: () => ({ type: 'notify', title: '', text: 'Your rule ran' })
  },
  {
    id: 'wait',
    label: 'Wait',
    hint: 'Pause before the next step',
    icon: Hourglass,
    create: () => ({ type: 'wait', seconds: 5 })
  },
  {
    id: 'systemAction',
    label: 'System setting',
    hint: 'Volume, theme, Wi-Fi, power',
    icon: SlidersHorizontal,
    create: () => ({ type: 'systemAction', operation: 'setTheme', value: 'dark', runAsAdmin: false })
  }
]

const MORE_ACTION_CARDS: ActionCardDef[] = [
  {
    id: 'windowAction',
    label: 'Window / desktop',
    hint: 'Snap, minimize, or move windows',
    icon: LayoutGrid,
    create: () => ({ type: 'windowAction', operation: 'showDesktop' })
  },
  {
    id: 'processAction',
    label: 'Process control',
    hint: 'Pause, resume, or set priority',
    icon: Cpu,
    create: () => ({ type: 'processAction', operation: 'pause', exeName: 'app.exe', timeoutMs: 5000, runAsAdmin: false })
  },
  {
    id: 'fileWebAction',
    label: 'File / web',
    hint: 'Open URL, copy, backup, webhook',
    icon: FileCode2,
    create: () => ({ type: 'fileWebAction', operation: 'openPath', sourcePath: '' })
  },
  {
    id: 'promptAction',
    label: 'Prompt / input',
    hint: 'Ask a choice, speak, or type text',
    icon: MessageSquare,
    create: () => ({ type: 'promptAction', operation: 'message', text: 'Ready?' })
  },
  {
    id: 'flowAction',
    label: 'Flow control',
    hint: 'If/else branch, repeat, or mode',
    icon: GitBranch,
    create: () => ({ type: 'flowAction', operation: 'stop' })
  },
  {
    id: 'pluginAction',
    label: 'Plug-in action',
    hint: 'Run a custom third-party plug-in feature',
    icon: Puzzle,
    create: () => ({ type: 'pluginAction', pluginId: '', actionId: '', params: {} })
  }
]

export function StepActions({
  state,
  setState,
  appGroups,
  appIconPaths = {},
  blockedReason,
  blockedNotice,
  shakeKey,
  onBlockedClick,
  onAddAppAction,
  onPickApp,
  onPickProgram,
  onConfirmForce,
  onBack,
  onNext,
  onSkipToReview
}: StepActionsProps): JSX.Element {
  const ready = blockedReason === null
  const reduceMotion = useReducedMotionPref()
  const [pickerExpanded, setPickerExpanded] = useState(state.actions.length === 0)
  const [showMoreTypes, setShowMoreTypes] = useState(false)
  const [lastAdded, setLastAdded] = useState<string | null>(null)

  const addAction = (id: string, label: string, action: RuleAction): void => {
    if (id === 'startApp' || id === 'closeApp') {
      setLastAdded(label)
      setPickerExpanded(false)
      onAddAppAction(id)
      return
    }
    setState((current) => ({ ...current, actions: [...current.actions, action] }))
    setLastAdded(label)
    setPickerExpanded(false)
  }

  const pickProgramStep = (): void => {
    setLastAdded('Program / script')
    setPickerExpanded(false)
    onPickProgram('main', null)
  }

  return (
    <div className="space-y-4">
      {/* Visual Action Picker */}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base tracking-tight">
                {state.actions.length === 0 ? 'Pick your first action' : `Add another action (${state.actions.length} queued)`}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {state.actions.length === 0
                  ? 'Choose what happens when your trigger fires. You can add more steps anytime.'
                  : 'Click below to append another step to the sequence.'}
              </p>
            </div>
            {state.actions.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant={pickerExpanded ? 'secondary' : 'outline'}
                onClick={() => setPickerExpanded((v) => !v)}
              >
                <Plus className="mr-1.5 h-4 w-4" aria-hidden />
                {pickerExpanded ? 'Hide action choices' : 'Add another action'}
              </Button>
            )}
          </div>
        </CardHeader>

        {(pickerExpanded || state.actions.length === 0) && (
          <CardContent className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {CORE_ACTION_CARDS.map((card) => {
                const Icon = card.icon
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => addAction(card.id, card.label, card.create())}
                    className="group flex items-start gap-3 rounded-xl border border-border bg-card p-3.5 text-left transition-all duration-150 hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:bg-primary group-hover:text-primary-foreground">
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">{card.label}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{card.hint}</span>
                    </span>
                  </button>
                )
              })}

              <button
                type="button"
                onClick={pickProgramStep}
                className="group flex items-start gap-3 rounded-xl border border-border bg-card p-3.5 text-left transition-all duration-150 hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:bg-primary group-hover:text-primary-foreground">
                  <Terminal className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">Program / script</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">Run a CLI command or .ps1/.bat</span>
                </span>
              </button>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowMoreTypes((v) => !v)}
                aria-expanded={showMoreTypes}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>More specialized actions ({MORE_ACTION_CARDS.length})</span>
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-150', showMoreTypes && 'rotate-180')} aria-hidden />
              </button>

              {showMoreTypes && (
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {MORE_ACTION_CARDS.map((card) => {
                    const Icon = card.icon
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => addAction(card.id, card.label, card.create())}
                        className="group flex items-start gap-2.5 rounded-xl border border-border bg-muted/20 p-3 text-left transition-all duration-150 hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
                      >
                        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-foreground">{card.label}</span>
                          <span className="block text-[11px] text-muted-foreground">{card.hint}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      {/* Immediate interactive feedback when an action is added */}
      {lastAdded && state.actions.length > 0 && (
        <motion.div
          key={`${lastAdded}-${state.actions.length}`}
          initial={reduceMotion ? false : { transform: 'translateY(4px)', opacity: 0 }}
          animate={{ transform: 'none', opacity: 1 }}
          transition={reduceMotion ? reducedFade : spring(false)}
          className="flex items-center gap-2 rounded-xl border border-success/40 bg-success/10 px-3.5 py-2 text-xs font-medium text-foreground"
          role="status"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
          <span>Added “{lastAdded}” — configure its details below or add another step.</span>
        </motion.div>
      )}

      {/* Action Steps List */}
      {state.actions.length > 0 && (
        <Card className="rounded-xl shadow-sm">
          <CardContent className="pt-4">
            <ActionListEditor
              group="main"
              title="Action sequence"
              actions={state.actions}
              appGroups={appGroups}
              appIconPaths={appIconPaths}
              showQuickAdd={false}
              onChange={(actions) => setState((current) => ({ ...current, actions }))}
              onPickApp={onPickApp}
              onPickProgram={onPickProgram}
              onConfirmForce={onConfirmForce}
            />
          </CardContent>
        </Card>
      )}

      {/* Step Footer */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/80 px-4 py-3 transition-colors duration-150',
          blockedNotice && !ready && 'border-destructive/60 bg-destructive/10'
        )}
      >
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden /> Back
        </Button>

        <div className="min-w-0 flex-1 text-center text-xs" role={blockedNotice && !ready ? 'alert' : undefined}>
          {blockedNotice && !ready ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
              <span>{blockedNotice}</span>
            </span>
          ) : !ready ? (
            <span className="text-muted-foreground">{blockedReason}</span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GuardedStepButton
            variant="ghost"
            size="sm"
            ready={ready}
            blockedReason={blockedReason}
            shakeKey={shakeKey}
            onBlockedClick={onBlockedClick}
            onProceed={onSkipToReview}
          >
            Skip extras → Review
          </GuardedStepButton>
          <GuardedStepButton
            ready={ready}
            blockedReason={blockedReason}
            shakeKey={shakeKey}
            onBlockedClick={onBlockedClick}
            onProceed={onNext}
          >
            Next: Optional guards <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
          </GuardedStepButton>
        </div>
      </div>
    </div>
  )
}
