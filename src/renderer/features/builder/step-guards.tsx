import { useState } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, BatteryCharging, CheckCircle2, ChevronDown, Clock, Layers, Plug, Shield, ShieldCheck, Wifi } from 'lucide-react'
import { GuardedStepButton } from '../../components/guarded-step-button'
import type { AppGroup, RuleCondition } from '@shared/types/domain'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { cn } from '../../lib/utils'
import { ConditionsEditor } from './conditions-editor'
import { AdditionalTriggersEditor } from './additional-triggers-editor'
import type { BuilderState } from './rule-builder-types'

interface StepGuardsProps {
  state: BuilderState
  setState: React.Dispatch<React.SetStateAction<BuilderState>>
  appGroups: AppGroup[]
  batteryAvailable: boolean
  blockedReason: string | null
  blockedNotice: string | null
  shakeKey: number
  onBlockedClick: (reason: string) => void
  onBack: () => void
  onNext: () => void
  onSkipToReview: () => void
}

const QUICK_GUARDS: Array<{ label: string; icon: typeof Plug; create: () => RuleCondition }> = [
  { label: 'On AC power', icon: Plug, create: () => ({ type: 'acPower', connected: true }) },
  { label: 'Specific Wi-Fi', icon: Wifi, create: () => ({ type: 'wifi', connected: true }) },
  { label: 'Work hours (9–5)', icon: Clock, create: () => ({ type: 'timeWindow', start: '09:00', end: '17:00', weekdays: [1, 2, 3, 4, 5] }) },
  { label: 'Battery above 50%', icon: BatteryCharging, create: () => ({ type: 'batteryLevel', operator: 'above', percent: 50 }) }
]

export function StepGuards({
  state,
  setState,
  appGroups,
  batteryAvailable,
  blockedReason,
  blockedNotice,
  shakeKey,
  onBlockedClick,
  onBack,
  onNext,
  onSkipToReview
}: StepGuardsProps): JSX.Element {
  const [useGuards, setUseGuards] = useState(state.conditions.length > 0)
  const [multiTriggerOpen, setMultiTriggerOpen] = useState(state.additionalTriggers.length > 0)
  const ready = blockedReason === null

  const addQuickGuard = (condition: RuleCondition): void => {
    setUseGuards(true)
    setState((current) => ({ ...current, conditions: [...current.conditions, condition] }))
  }

  return (
    <div className="space-y-4">
      {/* Choice 1: Simple Run Anytime vs Conditional */}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base tracking-tight">Should anything else be checked first?</CardTitle>
          <p className="text-xs text-muted-foreground">Optional — skip this if your rule should run every time the trigger fires.</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Guard mode">
            <button
              type="button"
              role="radio"
              aria-checked={!useGuards && state.conditions.length === 0}
              onClick={() => {
                setUseGuards(false)
                setState((current) => ({ ...current, conditions: [] }))
              }}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                !useGuards && state.conditions.length === 0
                  ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/40'
              )}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-foreground">
                <ShieldCheck className="h-4 w-4" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-semibold">Run every time</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">No extra checks — fire whenever triggered.</span>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={useGuards || state.conditions.length > 0}
              onClick={() => setUseGuards(true)}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                useGuards || state.conditions.length > 0
                  ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/40'
              )}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-foreground">
                <Shield className="h-4 w-4" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-semibold">Only when conditions pass</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">Limit to specific Wi-Fi, power, or times.</span>
              </span>
            </button>
          </div>

          {/* 1-tap quick guard presets */}
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">Quick guards (1 click to add)</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_GUARDS.map((preset) => {
                const Icon = preset.icon
                return (
                  <Button
                    key={preset.label}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => addQuickGuard(preset.create())}
                  >
                    <Icon className="mr-1.5 h-3.5 w-3.5" aria-hidden /> + {preset.label}
                  </Button>
                )
              })}
            </div>
          </div>

          {(useGuards || state.conditions.length > 0) && (
            <div className="border-t pt-4">
              <ConditionsEditor
                conditions={state.conditions}
                appGroups={appGroups}
                onChange={(conditions) => setState((current) => ({ ...current, conditions }))}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Secondary collapsible: Combine multiple triggers */}
      <Card className="rounded-xl shadow-sm">
        <CardContent className="p-4">
          <button
            type="button"
            onClick={() => setMultiTriggerOpen((v) => !v)}
            aria-expanded={multiTriggerOpen}
            className="flex w-full items-center justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-muted-foreground" aria-hidden />
              <span className="text-sm font-medium">
                Combine with additional triggers
                {state.additionalTriggers.length > 0 ? ` (${state.additionalTriggers.length} added)` : ' (optional)'}
              </span>
            </span>
            <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform duration-150', multiTriggerOpen && 'rotate-180')} aria-hidden />
          </button>

          {multiTriggerOpen && (
            <div className="mt-4 border-t pt-4">
              <AdditionalTriggersEditor
                triggers={state.additionalTriggers}
                combination={state.triggerCombination}
                batteryAvailable={batteryAvailable}
                appGroups={appGroups}
                onChange={(additionalTriggers) => setState((current) => ({ ...current, additionalTriggers }))}
                onCombinationChange={(triggerCombination) => setState((current) => ({ ...current, triggerCombination }))}
              />
            </div>
          )}
        </CardContent>
      </Card>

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

        <div className="flex items-center gap-2 text-xs" role={blockedNotice && !ready ? 'alert' : undefined}>
          {blockedNotice && !ready ? (
            <>
              <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden />
              <span className="font-medium text-destructive">{blockedNotice}</span>
            </>
          ) : !ready ? (
            <span className="text-muted-foreground">{blockedReason}</span>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
              <span className="text-muted-foreground">
                {state.conditions.length === 0 && state.additionalTriggers.length === 0
                  ? 'No extra guards — ready whenever triggered'
                  : `${state.conditions.length} condition(s), ${state.additionalTriggers.length} extra trigger(s)`}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <GuardedStepButton
            variant="ghost"
            size="sm"
            ready={ready}
            blockedReason={blockedReason}
            shakeKey={shakeKey}
            onBlockedClick={onBlockedClick}
            onProceed={onSkipToReview}
          >
            Skip to Review
          </GuardedStepButton>
          <GuardedStepButton
            ready={ready}
            blockedReason={blockedReason}
            shakeKey={shakeKey}
            onBlockedClick={onBlockedClick}
            onProceed={onNext}
          >
            Next: Options <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
          </GuardedStepButton>
        </div>
      </div>
    </div>
  )
}
