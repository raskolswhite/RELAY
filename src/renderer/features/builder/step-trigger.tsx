import { useState } from 'react'
import { motion } from 'motion/react'
import { AlertCircle, AppWindow, ArrowRight, BatteryCharging, CheckCircle2, ChevronDown, Clock, FolderSync, LogOut, Puzzle, SlidersHorizontal, Wifi } from 'lucide-react'
import { GuardedStepButton } from '../../components/guarded-step-button'
import type { AppGroup, RuleTrigger, SystemEventName } from '@shared/types/domain'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { ScheduleDate } from '../../components/schedule-date'
import { cn } from '../../lib/utils'
import { reducedFade, spring } from '../../lib/motion'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import { AppSlotControl } from './app-slot-control'
import { BatteryTriggerEditor } from './battery-trigger-editor'
import { FileEventFields, SystemEventFields } from './additional-triggers-editor'
import { PluginTriggerFields } from './plugin-fields'
import { defaultBatteryTrigger, triggerLabel, type BuilderState } from './rule-builder-types'

interface StepTriggerProps {
  state: BuilderState
  setState: React.Dispatch<React.SetStateAction<BuilderState>>
  appGroups: AppGroup[]
  batteryAvailable: boolean
  blockedReason: string | null
  blockedNotice: string | null
  shakeKey: number
  onBlockedClick: (reason: string) => void
  onPickTriggerApp: () => void
  onNext: () => void
}

interface TriggerCardOption {
  type: RuleTrigger['type']
  title: string
  hint: string
  icon: typeof AppWindow
}

const TRIGGER_CARDS: TriggerCardOption[] = [
  { type: 'appOpens', title: 'An app opens', hint: 'e.g. When VS Code launches', icon: AppWindow },
  { type: 'appCloses', title: 'An app closes', hint: 'e.g. When a game exits', icon: LogOut },
  { type: 'time', title: 'On a schedule', hint: 'Daily, weekly, sunrise, or interval', icon: Clock },
  { type: 'battery', title: 'Battery or power', hint: 'Charger plugged in or low %', icon: BatteryCharging },
  { type: 'systemEvent', title: 'System event', hint: 'Wi-Fi, USB, lock, idle, display', icon: Wifi },
  { type: 'fileEvent', title: 'File or folder change', hint: 'Watch for created or edited files', icon: FolderSync },
  { type: 'pluginEvent', title: 'Plug-in event', hint: 'Custom trigger from a third-party plug-in', icon: Puzzle }
]

const QUICK_SYSTEM_EVENTS: Array<{ event: SystemEventName; label: string }> = [
  { event: 'wifiConnected', label: 'Wi-Fi connects' },
  { event: 'wifiDisconnected', label: 'Wi-Fi disconnects' },
  { event: 'usbConnected', label: 'USB connects' },
  { event: 'locked', label: 'PC locks' },
  { event: 'unlocked', label: 'PC unlocks' },
  { event: 'monitorConnected', label: 'Monitor connects' }
]

const TRIGGER_STEP_COPY: Record<RuleTrigger['type'], { heading: string; cardTitle: string; cardText: string; footer: string }> = {
  appOpens: {
    heading: '2. Which app opening should start this rule?',
    cardTitle: 'Choose an app to watch…',
    cardText: 'Pick a running or installed app, or browse for an .exe file.',
    footer: 'Pick an app above to complete this step.'
  },
  appCloses: {
    heading: '2. Which app closing should start this rule?',
    cardTitle: 'Choose an app to watch for exit…',
    cardText: 'Pick a running or installed app, or browse for an .exe file.',
    footer: 'Pick an app above to complete this step.'
  },
  time: {
    heading: '2. When should this rule run?',
    cardTitle: 'Set a schedule…',
    cardText: 'Once, daily, weekly, monthly, interval, sunrise, or sunset.',
    footer: 'Set a schedule above to complete this step.'
  },
  battery: {
    heading: '2. What power change should start this rule?',
    cardTitle: 'Choose a battery condition…',
    cardText: 'React to the charger or a battery level.',
    footer: 'Choose a battery condition to complete this step.'
  },
  systemEvent: {
    heading: '2. Which system event should Relay listen for?',
    cardTitle: 'Choose a system event…',
    cardText: 'Wi-Fi, USB, lock, sleep, idle, sign-in, or monitor.',
    footer: 'Choose an event above to complete this step.'
  },
  fileEvent: {
    heading: '2. Which file or folder should Relay watch?',
    cardTitle: 'Choose a file or folder…',
    cardText: 'Browse to it, then pick which changes start the rule.',
    footer: 'Choose a location above to complete this step.'
  },
  pluginEvent: {
    heading: '2. Which plug-in event should start this rule?',
    cardTitle: 'Choose a plug-in event…',
    cardText: 'Pick from the events your installed plug-ins provide.',
    footer: 'Choose a plug-in event to complete this step.'
  }
}

export function StepTrigger({
  state,
  setState,
  appGroups,
  batteryAvailable,
  blockedReason,
  blockedNotice,
  shakeKey,
  onBlockedClick,
  onPickTriggerApp,
  onNext
}: StepTriggerProps): JSX.Element {
  const reduceMotion = useReducedMotionPref()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const isAppTrigger = state.trigger.type === 'appOpens' || state.trigger.type === 'appCloses'
  const ready = blockedReason === null
  const copy = TRIGGER_STEP_COPY[state.trigger.type]

  const visibleTriggerCards = TRIGGER_CARDS.filter(
    (item) => item.type !== 'battery' || batteryAvailable || state.trigger.type === 'battery'
  )

  const selectTriggerType = (type: RuleTrigger['type']): void => {
    setState((s) => ({
      ...s,
      trigger:
        type === 'time'
          ? { type: 'time', mode: 'daily', time: '08:00' }
          : type === 'battery'
            ? defaultBatteryTrigger()
            : type === 'systemEvent'
              ? { type, event: 'wifiConnected' }
              : type === 'fileEvent'
                ? { type, folderPath: '', events: ['created'], pattern: '*', recursive: true, stableForSeconds: 0, ignoreTemporary: true }
                : type === 'pluginEvent'
                  ? { type, pluginId: '', triggerId: '' }
                  : {
                    type: type as 'appOpens' | 'appCloses',
                    exeName: s.trigger.type === 'appOpens' || s.trigger.type === 'appCloses' ? s.trigger.exeName : '',
                    exePath: s.trigger.type === 'appOpens' || s.trigger.type === 'appCloses' ? s.trigger.exePath : null,
                    displayName: s.trigger.type === 'appOpens' || s.trigger.type === 'appCloses' ? s.trigger.displayName : null
                  }
    }))
  }

  return (
    <div className="space-y-4">
      {/* Choice 1: Visual Trigger Type Grid */}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base tracking-tight">1. Choose what starts this rule</CardTitle>
          <p className="text-xs text-muted-foreground">Tap one trigger card below to begin.</p>
        </CardHeader>
        <CardContent>
          <div
            role="radiogroup"
            aria-label="Trigger type"
            className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {visibleTriggerCards.map((option) => {
              const Icon = option.icon
              const selected = state.trigger.type === option.type
              return (
                <button
                  key={option.type}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => selectTriggerType(option.type)}
                  className={cn(
                    'group relative flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                    selected
                      ? 'border-primary bg-primary/10 shadow-sm ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-foreground/25 hover:bg-muted/40'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150',
                      selected
                        ? 'border-primary/40 bg-primary text-primary-foreground'
                        : 'border-border bg-muted/50 text-muted-foreground group-hover:text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1">
                      <span className="text-sm font-semibold text-foreground">{option.title}</span>
                      {selected && (
                        <motion.span
                          initial={reduceMotion ? false : { transform: 'scale(0.85)', opacity: 0 }}
                          animate={{ transform: 'scale(1)', opacity: 1 }}
                          transition={reduceMotion ? reducedFade : spring(true)}
                          className="text-primary"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden />
                        </motion.span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{option.hint}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Choice 2: Focused Configuration for Selected Trigger */}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base tracking-tight">{copy.heading}</CardTitle>
          {!isAppTrigger && state.trigger.type !== 'fileEvent' && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{copy.cardTitle}</span> {copy.cardText}
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {isAppTrigger && (state.trigger.type === 'appOpens' || state.trigger.type === 'appCloses') && (
            <div className="space-y-3">
              <AppSlotControl
                value={state.trigger.match?.mode === 'group' ? state.trigger.displayName || state.trigger.match.pattern : state.trigger.exePath || state.trigger.exeName}
                iconPath={state.trigger.exePath}
                displayName={state.trigger.displayName || (state.trigger.exeName ? state.trigger.exeName.replace(/\.exe$/i, '') : null)}
                emptyLabel={copy.cardTitle}
                emptyHint={copy.cardText}
                manualLabel="Executable name"
                manualPlaceholder="e.g. notepad.exe or chrome.exe"
                inputAriaLabel="Watched app executable name"
                pickAriaLabel={copy.cardTitle}
                onPick={onPickTriggerApp}
                onChangeManual={(next) => setState((current) => {
                  if (current.trigger.type !== 'appOpens' && current.trigger.type !== 'appCloses') return current
                  const trimmed = next.trim()
                  const looksLikePath = trimmed.includes('\\') || trimmed.includes('/')
                  const exeName = looksLikePath ? trimmed.replace(/^.*[\\/]/, '') : trimmed
                  return {
                    ...current,
                    trigger: {
                      ...current.trigger,
                      exeName,
                      exePath: looksLikePath ? trimmed : null,
                      displayName: exeName ? exeName.replace(/\.exe$/i, '') : null,
                      match: current.trigger.match?.mode === 'group' ? undefined : current.trigger.match
                    }
                  }
                })}
              />
              {ready && (
                <p className="text-xs text-muted-foreground">
                  Watching when this {state.trigger.match?.mode === 'group' ? 'app group' : 'app'} {state.trigger.type === 'appOpens' ? 'opens' : 'closes'}.
                </p>
              )}
            </div>
          )}

          {state.trigger.type === 'time' && (
            <div className="space-y-3">
              <ScheduleDate
                trigger={state.trigger}
                onChange={(t) => setState((s) => ({ ...s, trigger: t }))}
              />
            </div>
          )}

          {state.trigger.type === 'battery' && (
            <BatteryTriggerEditor
              trigger={state.trigger}
              onChange={(trigger) => setState((current) => ({ ...current, trigger }))}
            />
          )}

          {state.trigger.type === 'systemEvent' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Popular system events">
                {QUICK_SYSTEM_EVENTS.map((item) => {
                  const active = state.trigger.type === 'systemEvent' && state.trigger.event === item.event
                  return (
                    <Button
                      key={item.event}
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      onClick={() => setState((current) => ({ ...current, trigger: { type: 'systemEvent', event: item.event } }))}
                    >
                      {item.label}
                    </Button>
                  )
                })}
              </div>
              <SystemEventFields
                trigger={state.trigger}
                onChange={(trigger) => setState((current) => ({ ...current, trigger }))}
              />
            </div>
          )}

          {state.trigger.type === 'fileEvent' && (
            <FileEventFields
              trigger={state.trigger}
              onChange={(trigger) => setState((current) => ({ ...current, trigger }))}
            />
          )}

          {state.trigger.type === 'pluginEvent' && (
            <PluginTriggerFields
              trigger={state.trigger}
              onChange={(trigger) => setState((current) => ({ ...current, trigger }))}
            />
          )}

          {/* Collapsible fine-tuning */}
          <div className="border-t pt-3">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
              <span>Fine-tune matching & timing</span>
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-150', advancedOpen && 'rotate-180')} aria-hidden />
            </button>

            {advancedOpen && (
              <div className="mt-3 space-y-3 rounded-xl border bg-muted/20 p-3">
                <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs text-muted-foreground">
                    Cooldown between automatic runs (seconds)
                    <Input
                      type="number"
                      min={0}
                      max={86400}
                      step={1}
                      value={state.trigger.cooldownSeconds ?? 0}
                      onChange={(event) => setState((current) => ({
                        ...current,
                        trigger: { ...current.trigger, cooldownSeconds: Number(event.target.value) }
                      }))}
                      aria-label="Trigger cooldown seconds"
                    />
                  </label>
                  {isAppTrigger && (state.trigger.type === 'appOpens' || state.trigger.type === 'appCloses') && (
                    <label className="grid gap-1 text-xs text-muted-foreground">
                      Require the app to stay open (seconds)
                      <Input
                        type="number"
                        min={0}
                        max={86400}
                        step={1}
                        value={state.trigger.minimumOpenSeconds ?? 0}
                        onChange={(event) => setState((current) => current.trigger.type === 'appOpens' || current.trigger.type === 'appCloses'
                          ? { ...current, trigger: { ...current.trigger, minimumOpenSeconds: Number(event.target.value) } }
                          : current)}
                        aria-label="Minimum app open seconds"
                      />
                    </label>
                  )}
                </div>

                {isAppTrigger && (state.trigger.type === 'appOpens' || state.trigger.type === 'appCloses') && (
                  <div className="grid max-w-2xl gap-3 sm:grid-cols-[12rem_1fr]">
                    <label className="grid gap-1 text-xs text-muted-foreground">
                      Match apps by
                      <Select
                        value={state.trigger.match?.mode ?? 'name'}
                        onValueChange={(mode) => setState((current) => {
                          if (current.trigger.type !== 'appOpens' && current.trigger.type !== 'appCloses') return current
                          const matchMode = mode as NonNullable<typeof current.trigger.match>['mode']
                          const pattern = matchMode === 'name'
                            ? current.trigger.exeName
                            : matchMode === 'path'
                              ? current.trigger.exePath ?? ''
                              : matchMode === 'group'
                                ? appGroups[0]?.id ?? ''
                                : current.trigger.match?.pattern ?? ''
                          const selectedGroup = matchMode === 'group' ? appGroups.find((group) => group.id === pattern) : undefined
                          return { ...current, trigger: { ...current.trigger, match: { mode: matchMode, pattern }, displayName: selectedGroup?.name ?? current.trigger.displayName } }
                        })}
                      >
                        <SelectTrigger aria-label="App match field"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="name">Executable name</SelectItem>
                          <SelectItem value="path">Full path</SelectItem>
                          <SelectItem value="windowTitle">Window title</SelectItem>
                          <SelectItem value="commandLine">Command line</SelectItem>
                          <SelectItem value="appId">Store app ID</SelectItem>
                          <SelectItem value="group">App group</SelectItem>
                        </SelectContent>
                      </Select>
                    </label>
                    {state.trigger.match?.mode === 'name' || state.trigger.match?.mode === 'path' || !state.trigger.match ? (
                      <p className="self-end pb-2 text-xs text-muted-foreground">
                        {state.trigger.match?.mode === 'path'
                          ? 'Matches the selected executable path. Supports * or ? wildcards.'
                          : 'Matches the selected executable name. Supports * or ? wildcards.'}
                      </p>
                    ) : state.trigger.match.mode === 'group' ? (
                      <label className="grid gap-1 text-xs text-muted-foreground">Named app group
                        <Select value={state.trigger.match.pattern} onValueChange={(pattern) => {
                          const selectedGroup = appGroups.find((group) => group.id === pattern)
                          setState((current) => current.trigger.type === 'appOpens' || current.trigger.type === 'appCloses'
                            ? { ...current, trigger: { ...current.trigger, match: { mode: 'group', pattern }, displayName: selectedGroup?.name ?? current.trigger.displayName } }
                            : current)
                        }}>
                          <SelectTrigger aria-label="Named app group"><SelectValue placeholder="Choose a saved group" /></SelectTrigger>
                          <SelectContent>{appGroups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </label>
                    ) : (
                      <label className="grid gap-1 text-xs text-muted-foreground">
                        {state.trigger.match.mode === 'windowTitle' ? 'Window title pattern' : state.trigger.match.mode === 'appId' ? 'Store app ID (AUMID)' : 'Command-line pattern'}
                        <Input
                          value={state.trigger.match.pattern ?? ''}
                          onChange={(event) => setState((current) => current.trigger.type === 'appOpens' || current.trigger.type === 'appCloses'
                            ? { ...current, trigger: { ...current.trigger, match: { mode: current.trigger.match?.mode ?? 'windowTitle', pattern: event.target.value } } }
                            : current)}
                          placeholder={state.trigger.match.mode === 'windowTitle' ? '* - Visual Studio Code' : state.trigger.match.mode === 'appId' ? 'PackageFamilyName!ApplicationId' : '* --profile work'}
                          aria-label="App match pattern"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Step Feedback + Next */}
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/80 px-4 py-3 transition-colors duration-150',
          blockedNotice && !ready && 'border-destructive/60 bg-destructive/10'
        )}
      >
        <div className="flex items-center gap-2 text-xs" role={blockedNotice && !ready ? 'alert' : undefined}>
          {ready ? (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
              <span className="font-medium text-foreground">Trigger ready: {triggerLabel(state.trigger)}</span>
            </>
          ) : blockedNotice ? (
            <>
              <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden />
              <span className="font-medium text-destructive">{blockedNotice}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{copy.footer}</span>
          )}
        </div>
        <GuardedStepButton
          ready={ready}
          blockedReason={blockedReason}
          shakeKey={shakeKey}
          onBlockedClick={onBlockedClick}
          onProceed={onNext}
        >
          Next: Choose actions <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
        </GuardedStepButton>
      </div>
    </div>
  )
}
