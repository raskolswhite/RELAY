import { useState } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, Bell, CheckCircle2, Keyboard, Palette, RotateCcw, Settings2, ShieldCheck, Zap } from 'lucide-react'
import { GuardedStepButton } from '../../components/guarded-step-button'
import type { AppGroup, RuleFolder } from '@shared/types/domain'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { NotificationPreferencesFields } from '../../components/notification-preferences-fields'
import { cn } from '../../lib/utils'
import { ContextualHint } from '../onboarding/contextual-hint'
import { ActionListEditor, type ActionGroup } from './action-list-editor'
import { HotkeyRecorderDialog } from './hotkey-recorder-dialog'
import { DEFAULT_RULE_NOTIFICATIONS, type BuilderState } from './rule-builder-types'

interface StepPolishProps {
  id?: string
  state: BuilderState
  setState: React.Dispatch<React.SetStateAction<BuilderState>>
  appGroups: AppGroup[]
  appIconPaths?: Record<string, string>
  ruleFolders: RuleFolder[]
  existingHotkeys: Array<{ name: string; hotkey: string }>
  hasErrors: boolean
  blockedReason: string | null
  blockedNotice: string | null
  shakeKey: number
  onBlockedClick: (reason: string) => void
  onPickApp: (group: ActionGroup, index: number, kind: 'startApp' | 'closeApp') => void
  onPickProgram: (group: ActionGroup, index: number | null) => void
  onConfirmForce: (group: ActionGroup, index: number) => void
  onCreateShortcut: (target: 'desktop' | 'startMenu') => void
  onBack: () => void
  onNext: () => void
}

type PolishTab = 'behavior' | 'shortcut' | 'notifications'

const ICON_PRESETS = ['⚡', '💻', '🎮', '🌙', '🔒', '🎵', '📁', '✨']
const COLOR_PRESETS = [
  { label: 'Ocean', hex: '#5B88B2' },
  { label: 'Midnight', hex: '#122C4F' },
  { label: 'Emerald', hex: '#28724F' },
  { label: 'Amber', hex: '#B87414' },
  { label: 'Rose', hex: '#B43B4E' },
  { label: 'Slate', hex: '#4B5563' }
]

export function StepPolish({
  id,
  state,
  setState,
  appGroups,
  appIconPaths = {},
  ruleFolders,
  existingHotkeys,
  hasErrors,
  blockedReason,
  blockedNotice,
  shakeKey,
  onBlockedClick,
  onPickApp,
  onPickProgram,
  onConfirmForce,
  onCreateShortcut,
  onBack,
  onNext
}: StepPolishProps): JSX.Element {
  const [tab, setTab] = useState<PolishTab>('behavior')
  const [hotkeyRecorderOpen, setHotkeyRecorderOpen] = useState(false)
  const isAppOpens = state.trigger.type === 'appOpens'
  const ready = blockedReason === null

  const tabs: Array<{ id: PolishTab; label: string; icon: typeof Zap; activeDot: boolean }> = [
    {
      id: 'behavior',
      label: 'Run & Undo',
      icon: RotateCcw,
      activeDot: state.approvalMode === 'ask' || state.undoWhenClosed || state.runIfAlreadyOpen || state.onCloseActions.length > 0
    },
    {
      id: 'shortcut',
      label: 'Shortcut & Look',
      icon: Palette,
      activeDot: Boolean(state.hotkey || state.folderId || state.tags.length || state.icon || state.color)
    },
    {
      id: 'notifications',
      label: 'Alerts & Priority',
      icon: Bell,
      activeDot: state.priority !== 0 || state.notificationOverride !== null
    }
  ]

  return (
    <div className="space-y-4">
      {/* Focused Sub-tab Selector (keeps 1-2 options in view at once) */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border bg-card/80 p-1.5" role="tablist" aria-label="Optional rule settings">
        {tabs.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={cn(
                'flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              <span>{item.label}</span>
              {item.activeDot && (
                <span
                  className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-primary-foreground' : 'bg-success')}
                  aria-label="Customized"
                />
              )}
            </button>
          )
        })}
      </div>

      {/* Tab 1: Run Approval & App-Close Undo */}
      {tab === 'behavior' && (
        <div className="space-y-4">
          <Card className="rounded-xl shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base tracking-tight">How should this rule run?</CardTitle>
              <p className="text-xs text-muted-foreground">Choose whether Relay runs immediately or asks you first.</p>
            </CardHeader>
            <CardContent>
              <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Run approval">
                <button
                  type="button"
                  role="radio"
                  aria-checked={state.approvalMode === 'automatic'}
                  onClick={() => setState((current) => ({ ...current, approvalMode: 'automatic' }))}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                    state.approvalMode === 'automatic'
                      ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:bg-muted/40'
                  )}
                >
                  <Zap className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span>
                    <span className="block text-sm font-semibold">Run automatically</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">Executes right away with no prompt.</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={state.approvalMode === 'ask'}
                  onClick={() => setState((current) => ({ ...current, approvalMode: 'ask' }))}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                    state.approvalMode === 'ask'
                      ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:bg-muted/40'
                  )}
                >
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span>
                    <span className="block text-sm font-semibold">Ask me before running</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">Waits for Run, Skip, or Snooze.</span>
                  </span>
                </button>
              </div>
            </CardContent>
          </Card>

          {isAppOpens && state.trigger.type === 'appOpens' && (
            <Card className="rounded-xl shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-base tracking-tight">When {state.trigger.displayName || state.trigger.exeName || 'the app'} closes again</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <ContextualHint id="hint-builder-undo" hasError={hasErrors} placement="top">
                  <label className="flex items-center gap-2.5 rounded-lg border bg-muted/20 p-3 text-sm">
                    <Switch
                      checked={state.undoWhenClosed}
                      onCheckedChange={(v) => setState((s) => ({ ...s, undoWhenClosed: v }))}
                      aria-label="Undo when closed"
                    />
                    <span>Undo this rule&apos;s actions when {state.trigger.exeName || 'the app'} closes</span>
                  </label>
                </ContextualHint>

                {state.undoWhenClosed && (
                  <div className="space-y-3 rounded-lg border p-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <Label className="text-xs font-medium">How to close started apps</Label>
                      <Select value={state.reverseCloseMode} onValueChange={(v) => setState((s) => ({ ...s, reverseCloseMode: v as 'graceful' | 'force' }))}>
                        <SelectTrigger className="w-36" aria-label="Reverse close mode"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="graceful">Graceful</SelectItem>
                          <SelectItem value="force">Force</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <label className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={state.closeEvenIfNotStarted}
                        onCheckedChange={(v) => setState((s) => ({ ...s, closeEvenIfNotStarted: !!v }))}
                        aria-label="Close even if not started"
                      />
                      Also close the started apps even if this rule didn&apos;t start them
                    </label>
                  </div>
                )}

                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={state.runIfAlreadyOpen}
                    onCheckedChange={(v) => setState((s) => ({ ...s, runIfAlreadyOpen: !!v }))}
                    aria-label="Run if already open"
                  />
                  Run now if the app is already open
                </label>

                <div className="border-t pt-3">
                  <ActionListEditor
                    group="onClose"
                    title="Extra actions when it closes"
                    actions={state.onCloseActions}
                    appGroups={appGroups}
                    appIconPaths={appIconPaths}
                    onChange={(onCloseActions) => setState((current) => ({ ...current, onCloseActions }))}
                    onPickApp={onPickApp}
                    onPickProgram={onPickProgram}
                    onConfirmForce={onConfirmForce}
                  />
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Tab 2: Shortcut & Organization */}
      {tab === 'shortcut' && (
        <div className="space-y-4">
          <Card className="rounded-xl shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base tracking-tight">
                <Keyboard className="h-4 w-4" aria-hidden /> Manual shortcuts
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 min-w-[14rem] justify-start font-mono text-sm"
                  onClick={() => setHotkeyRecorderOpen(true)}
                >
                  {state.hotkey ? (
                    <span className="flex items-center gap-1">
                      {state.hotkey.split('+').map((key, i) => (
                        <span key={i}>
                          {i > 0 && <span className="mx-0.5 text-muted-foreground">+</span>}
                          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-xs">{key === 'Super' ? '⊞ Win' : key}</kbd>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Click to record global hotkey…</span>
                  )}
                </Button>
                {state.hotkey && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    aria-label="Clear hotkey"
                    onClick={() => setState((current) => ({ ...current, hotkey: '' }))}
                  >
                    <Settings2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Active only while this rule is enabled.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={!id} onClick={() => onCreateShortcut('desktop')}>Create desktop shortcut</Button>
                <Button type="button" size="sm" variant="outline" disabled={!id} onClick={() => onCreateShortcut('startMenu')}>Create Start menu shortcut</Button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-xl shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-base tracking-tight">Look & organization</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Visual Icon & Color Presets */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <span className="text-xs font-medium text-muted-foreground">Pick an icon</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ICON_PRESETS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setState((current) => ({ ...current, icon: current.icon === emoji ? null : emoji }))}
                        aria-pressed={state.icon === emoji}
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-lg border text-sm transition-transform duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          state.icon === emoji ? 'border-primary bg-primary/15 ring-1 ring-primary/40' : 'border-border bg-card'
                        )}
                      >
                        {emoji}
                      </button>
                    ))}
                    <Input
                      value={state.icon ?? ''}
                      maxLength={8}
                      placeholder="Custom"
                      aria-label="Rule icon"
                      className="h-8 w-20 text-center text-xs"
                      onChange={(event) => setState((current) => ({ ...current, icon: event.target.value || null }))}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-medium text-muted-foreground">Accent color</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {COLOR_PRESETS.map((swatch) => (
                      <button
                        key={swatch.hex}
                        type="button"
                        title={swatch.label}
                        aria-label={`Color ${swatch.label}`}
                        aria-pressed={state.color === swatch.hex}
                        onClick={() => setState((current) => ({ ...current, color: swatch.hex }))}
                        className={cn(
                          'h-7 w-7 rounded-full border-2 transition-transform duration-150 hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          state.color === swatch.hex ? 'border-foreground scale-110' : 'border-transparent'
                        )}
                        style={{ backgroundColor: swatch.hex }}
                      />
                    ))}
                    <Input
                      type="color"
                      className="h-8 w-12 p-0.5"
                      value={state.color ?? '#5B88B2'}
                      aria-label="Rule color"
                      onChange={(event) => setState((current) => ({ ...current, color: event.target.value }))}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs">
                  Folder
                  <Select value={state.folderId ?? 'none'} onValueChange={(value) => setState((current) => ({ ...current, folderId: value === 'none' ? null : value }))}>
                    <SelectTrigger aria-label="Rule folder"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No folder</SelectItem>
                      {ruleFolders.map((folder) => <SelectItem key={folder.id} value={folder.id}>{folder.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </label>
                <label className="grid gap-1 text-xs">
                  Tags
                  <Input
                    value={state.tags.join(', ')}
                    placeholder="work, routine"
                    aria-label="Rule tags"
                    onChange={(event) => setState((current) => ({ ...current, tags: [...new Set(event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 20) }))}
                  />
                </label>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 3: Notifications & Priority */}
      {tab === 'notifications' && (
        <Card className="rounded-xl shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base tracking-tight">Notifications & priority</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="grid max-w-xs gap-1 text-xs">
              Priority when actions contend (-100 to 100)
              <Input
                type="number"
                min={-100}
                max={100}
                value={state.priority}
                aria-label="Rule priority"
                onChange={(event) => setState((current) => ({ ...current, priority: Number(event.target.value) }))}
              />
            </label>

            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={state.notificationOverride !== null}
                onCheckedChange={(enabled) => setState((current) => ({
                  ...current,
                  notificationOverride: enabled ? current.notificationOverride ?? DEFAULT_RULE_NOTIFICATIONS : null
                }))}
                aria-label="Override notification preferences for this rule"
              />
              Override notification preferences for this rule
            </label>

            {state.notificationOverride && (
              <NotificationPreferencesFields
                options={state.notificationOverride}
                onChange={(notificationOverride) => setState((current) => ({ ...current, notificationOverride }))}
              />
            )}
          </CardContent>
        </Card>
      )}

      <HotkeyRecorderDialog
        open={hotkeyRecorderOpen}
        currentHotkey={state.hotkey}
        existingHotkeys={existingHotkeys}
        editingRuleId={id}
        onAccept={(hotkey) => { setState((current) => ({ ...current, hotkey })); setHotkeyRecorderOpen(false) }}
        onClear={() => { setState((current) => ({ ...current, hotkey: '' })); setHotkeyRecorderOpen(false) }}
        onCancel={() => setHotkeyRecorderOpen(false)}
      />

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
              <span className="text-muted-foreground">{state.approvalMode === 'ask' ? 'Asks before running' : 'Runs automatically'}{state.hotkey ? ` · ${state.hotkey}` : ''}</span>
            </>
          )}
        </div>

        <GuardedStepButton
          ready={ready}
          blockedReason={blockedReason}
          shakeKey={shakeKey}
          onBlockedClick={onBlockedClick}
          onProceed={onNext}
        >
          Next: Review & save <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
        </GuardedStepButton>
      </div>
    </div>
  )
}
