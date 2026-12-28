import { ArrowLeft, Eye, History, Keyboard, Pencil, Play, RotateCcw, Shield, Sparkles, Zap } from 'lucide-react'
import type { RuleHistoryEntry } from '@shared/types/domain'
import { AlertInfo } from '../../components/alert-info'
import { BuilderFooter } from '../../components/builder-footer'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { describeAction, triggerLabel, type BuilderState, type WizardStepId } from './rule-builder-types'

interface StepReviewProps {
  id?: string
  state: BuilderState
  nameValue: string
  errors: string[]
  runBusy: boolean
  history: RuleHistoryEntry[]
  onJumpToStep: (step: WizardStepId) => void
  onRequestReview: (mode: 'preview' | 'confirm') => void
  onRestoreHistory: (entry: RuleHistoryEntry) => void
  onCancel: () => void
  onSave: (enable: boolean) => void
  onBack: () => void
}

export function StepReview({
  id,
  state,
  nameValue,
  errors,
  runBusy,
  history,
  onJumpToStep,
  onRequestReview,
  onRestoreHistory,
  onCancel,
  onSave,
  onBack
}: StepReviewProps): JSX.Element {
  return (
    <div className="space-y-4">
      {/* Visual Blueprint Summary */}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                {state.icon && <span aria-hidden>{state.icon}</span>}
                <span>{nameValue || 'Untitled rule'}</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">Check each block below or click Edit to adjust any step.</p>
            </div>
            {state.color && (
              <span
                className="h-3.5 w-3.5 rounded-full border"
                style={{ backgroundColor: state.color }}
                aria-label="Rule accent color"
              />
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {/* 1. Trigger block */}
          <div className="flex items-start justify-between gap-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex items-start gap-2.5">
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">When</p>
                <p className="text-sm font-medium">{triggerLabel(state.trigger)}</p>
                {state.additionalTriggers.length > 0 && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    + {state.additionalTriggers.length} extra trigger(s) ({state.triggerCombination})
                  </p>
                )}
              </div>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => onJumpToStep('trigger')}>
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          </div>

          {/* 2. Guards block */}
          <div className="flex items-start justify-between gap-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex items-start gap-2.5">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Guards</p>
                <p className="text-sm">
                  {state.conditions.length === 0
                    ? 'Runs anytime the trigger fires'
                    : `${state.conditions.length} condition(s) must pass`}
                </p>
              </div>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => onJumpToStep('guards')}>
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          </div>

          {/* 3. Actions block */}
          <div className="flex items-start justify-between gap-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex items-start gap-2.5">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Then do</p>
                {state.actions.length === 0 ? (
                  <p className="text-sm text-destructive">No actions added yet — add at least one.</p>
                ) : (
                  <ol className="mt-1 space-y-1 text-sm">
                    {state.actions.map((action, index) => (
                      <li key={index} className="flex items-center gap-2">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">
                          {index + 1}
                        </span>
                        <span className="capitalize">{describeAction(action)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => onJumpToStep('actions')}>
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          </div>

          {/* 4. Options block */}
          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">{state.approvalMode === 'ask' ? 'Ask before running' : 'Automatic'}</Badge>
              {state.undoWhenClosed && (
                <Badge variant="outline" className="gap-1">
                  <RotateCcw className="h-3 w-3" aria-hidden /> Undo on close
                </Badge>
              )}
              {state.hotkey && (
                <Badge variant="outline" className="gap-1 font-mono">
                  <Keyboard className="h-3 w-3" aria-hidden /> {state.hotkey}
                </Badge>
              )}
              {state.tags.map((tag) => (
                <Badge key={tag} variant="outline">{tag}</Badge>
              ))}
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => onJumpToStep('polish')}>
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden /> Edit
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Interactive Test Drive */}
      <Card className="rounded-xl shadow-sm">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-sm font-semibold">Test before enabling</p>
            <p className="text-xs text-muted-foreground">Preview simulates every step safely without changing your PC.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={state.actions.length === 0 || runBusy} onClick={() => onRequestReview('preview')}>
              <Eye className="mr-1.5 h-4 w-4" aria-hidden /> Preview
            </Button>
            <Button type="button" variant="secondary" disabled={state.actions.length === 0 || runBusy} onClick={() => onRequestReview('confirm')}>
              <Play className="mr-1.5 h-4 w-4" aria-hidden /> Run for real
            </Button>
          </div>
        </CardContent>
      </Card>

      {id && (
        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base tracking-tight">
              <History className="h-4 w-4" aria-hidden /> Version history
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">Relay saves the previous rule definition before each edit.</p>
            {history.length ? history.slice(0, 10).map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 rounded-lg border p-2">
                <span className="text-sm">Saved {new Date(entry.saved_at).toLocaleString()}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => onRestoreHistory(entry)}>Restore</Button>
              </div>
            )) : <p className="text-sm text-muted-foreground">No previous versions yet.</p>}
          </CardContent>
        </Card>
      )}

      {errors.length > 0 && (
        <AlertInfo title="Fix these before saving" description={errors.join(' • ')} variant="destructive" />
      )}

      {/* Final Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/80 px-4 py-3">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden /> Back
        </Button>

        <BuilderFooter
          onCancel={onCancel}
          onSave={() => onSave(false)}
          onSaveAndEnable={() => onSave(true)}
          saveDisabled={state.actions.length === 0}
        />
      </div>
    </div>
  )
}
