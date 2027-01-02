import { motion } from 'motion/react'
import { ArrowRight, Check, Keyboard, RotateCcw, Shield, Sparkles, Zap } from 'lucide-react'
import { Card, CardContent } from '../../components/ui/card'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { cn } from '../../lib/utils'
import { reducedFade, spring } from '../../lib/motion'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import {
  WIZARD_STEPS,
  hasCustomOptions,
  isTriggerReady,
  triggerLabel,
  type BuilderState,
  type WizardStepId
} from './rule-builder-types'
import { validateCanNavigateToStep } from './step-validation'

interface RuleWizardHeaderProps {
  state: BuilderState
  activeStep: WizardStepId
  visitedSteps: ReadonlySet<WizardStepId>
  nameValue: string
  suggestedName: string
  previewSentence: string
  onStepChange: (step: WizardStepId) => void
  onNameChange: (name: string) => void
}

export function RuleWizardHeader({
  state,
  activeStep,
  visitedSteps,
  nameValue,
  suggestedName,
  previewSentence,
  onStepChange,
  onNameChange
}: RuleWizardHeaderProps): JSX.Element {
  const reduceMotion = useReducedMotionPref()
  const triggerReady = isTriggerReady(state.trigger)
  const actionsReady = state.actions.length > 0
  const guardsCount = state.conditions.length + state.additionalTriggers.length
  const optionsCustomized = hasCustomOptions(state)

  // Core readiness: 20% just for starting, +40% trigger ready, +40% action added
  const readiness = 0.2 + (triggerReady ? 0.4 : 0) + (actionsReady ? 0.4 : 0)

  const stepDone = (stepId: WizardStepId): boolean => {
    switch (stepId) {
      case 'trigger': return triggerReady
      case 'actions': return actionsReady
      case 'guards': return guardsCount > 0 || visitedSteps.has('guards')
      case 'polish': return optionsCustomized || visitedSteps.has('polish')
      case 'review': return triggerReady && actionsReady && activeStep === 'review'
    }
  }

  return (
    <div className="space-y-3">
      {/* Live Visual Story + Name */}
      <Card className="overflow-hidden rounded-xl border shadow-sm">
        <CardContent className="space-y-3 p-4">
          {/* Interactive visual pipeline */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Rule flow summary">
            <button
              type="button"
              onClick={() => onStepChange('trigger')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                triggerReady
                  ? 'border-success/40 bg-success/10 text-foreground hover:bg-success/15'
                  : 'border-dashed border-border bg-muted/40 text-muted-foreground hover:text-foreground'
              )}
            >
              <Zap className={cn('h-3.5 w-3.5', triggerReady ? 'text-success' : 'text-muted-foreground')} aria-hidden />
              <span className="max-w-[14rem] truncate">{triggerLabel(state.trigger)}</span>
            </button>

            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />

            {guardsCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onStepChange('guards')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 font-medium text-foreground transition-colors duration-150 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Shield className="h-3.5 w-3.5 text-primary" aria-hidden />
                  <span>{guardsCount} {guardsCount === 1 ? 'guard' : 'guards'}</span>
                </button>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
              </>
            )}

            <button
              type="button"
              onClick={() => onStepChange('actions')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                actionsReady
                  ? 'border-success/40 bg-success/10 text-foreground hover:bg-success/15'
                  : 'border-dashed border-border bg-muted/40 text-muted-foreground hover:text-foreground'
              )}
            >
              <Sparkles className={cn('h-3.5 w-3.5', actionsReady ? 'text-success' : 'text-muted-foreground')} aria-hidden />
              <span>{actionsReady ? `${state.actions.length} ${state.actions.length === 1 ? 'action' : 'actions'}` : 'Pick actions'}</span>
            </button>

            {state.undoWhenClosed && (
              <button
                type="button"
                onClick={() => onStepChange('polish')}
                className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2.5 py-1 text-muted-foreground transition-colors duration-150 hover:text-foreground"
              >
                <RotateCcw className="h-3 w-3" aria-hidden />
                <span>Auto-undo</span>
              </button>
            )}

            {state.hotkey && (
              <button
                type="button"
                onClick={() => onStepChange('polish')}
                className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2.5 py-1 font-mono text-[11px] text-foreground transition-colors duration-150 hover:bg-muted"
              >
                <Keyboard className="h-3 w-3 text-muted-foreground" aria-hidden />
                <span>{state.hotkey}</span>
              </button>
            )}
          </div>

          {/* Live plain-English sentence */}
          <p className="text-base leading-snug text-foreground sm:text-lg" aria-live="polite">
            {previewSentence}
          </p>

          {/* Compact inline rule name (always mounted for onboarding tour & quick editing) */}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {state.icon && (
              <span
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-base"
                style={state.color ? { borderColor: state.color, backgroundColor: `${state.color}1a` } : undefined}
                aria-hidden
              >
                {state.icon}
              </span>
            )}
            <Label htmlFor="rule-name" className="sr-only">Rule name</Label>
            <Input
              id="rule-name"
              data-tour="builder-name-input"
              className="h-8 max-w-md flex-1 text-sm"
              value={nameValue}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder={suggestedName || 'Name this rule (or leave blank to auto-name)'}
            />
            <span className="text-xs text-muted-foreground">
              {triggerReady && actionsReady ? 'Ready to save anytime' : `${(triggerReady ? 1 : 0) + (actionsReady ? 1 : 0)} of 2 required steps ready`}
            </span>
          </div>
        </CardContent>

        {/* GPU-accelerated readiness bar */}
        <div className="h-1 w-full bg-muted/60" aria-hidden>
          <motion.div
            className={cn(
              'h-full w-full origin-left transition-colors duration-200',
              triggerReady && actionsReady ? 'bg-success' : 'bg-primary'
            )}
            initial={false}
            animate={{ transform: `scaleX(${readiness})` }}
            transition={reduceMotion ? reducedFade : spring(false)}
          />
        </div>
      </Card>

      {/* Interactive Stepper Rail */}
      <nav aria-label="Rule creation steps" className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {WIZARD_STEPS.map((step) => {
          const isActive = step.id === activeStep
          const done = stepDone(step.id)
          const navCheck = validateCanNavigateToStep(activeStep, step.id, state)
          const locked = !isActive && !navCheck.valid
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => onStepChange(step.id)}
              aria-current={isActive ? 'step' : undefined}
              aria-disabled={locked || undefined}
              title={locked && navCheck.reason ? navCheck.reason : undefined}
              className={cn(
                'group flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                locked
                  ? 'cursor-not-allowed border-border/60 bg-muted/20 text-muted-foreground/60 opacity-60'
                  : 'active:scale-[0.98]',
                isActive
                  ? 'border-primary bg-primary/12 text-foreground shadow-sm ring-1 ring-primary/30'
                  : done && !locked
                    ? 'border-success/35 bg-card text-foreground hover:border-success/60 hover:bg-success/5'
                    : !locked
                      ? 'border-border bg-card/70 text-muted-foreground hover:border-foreground/25 hover:text-foreground'
                      : ''
              )}
            >
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-150',
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : done
                      ? 'bg-success text-success-foreground'
                      : 'bg-muted text-muted-foreground group-hover:text-foreground'
                )}
              >
                {done && !isActive ? (
                  <motion.span
                    key={`done-${step.id}`}
                    initial={reduceMotion ? false : { transform: 'scale(0.85)', opacity: 0 }}
                    animate={{ transform: 'scale(1)', opacity: 1 }}
                    transition={reduceMotion ? reducedFade : spring(true)}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  </motion.span>
                ) : (
                  step.number
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold leading-tight">{step.shortTitle}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {step.id === 'actions' && state.actions.length > 0
                    ? `${state.actions.length} added`
                    : step.id === 'guards' && guardsCount > 0
                      ? `${guardsCount} active`
                      : step.optional
                        ? 'Optional'
                        : done
                          ? 'Done'
                          : 'Required'}
                </span>
              </span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
