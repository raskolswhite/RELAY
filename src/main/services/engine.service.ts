import type { AppTrigger, BatterySnapshot, ModeRow, NotificationButton, NotificationOptions, PluginAction, PluginExecutionResult, RuleCondition, RuleRow, RuleTrigger, BatteryThreshold } from '../../shared/types/domain'
import { AppTriggerSchema, BatteryTriggerSchema, FileEventTriggerSchema, PluginEventTriggerSchema, SystemEventTriggerSchema, TimeTriggerSchema } from '../../shared/ipc/schemas'
import {
  AutomationRegistry,
  AUTOMATION_CONTRACT_VERSION,
  type TriggerOf,
  type TriggerType,
  type ValidationResult
} from '../../shared/registries'
import type { ZodTypeAny } from 'zod'
import { ProcessWatcher, type SnapshotProcess } from './watcher.service'
import { RuleRunner } from './runner.service'
import { findMostRecentDueMinute, isTimeDue } from '../utils/time-scheduler'
import { detectCycle } from '../utils/loop-guard'
import type { ActivityRepository, AskSuppressionRepository, ModeRepository, OwnedProcessRepository, RuleRepository, SettingsRepository, UndoSnapshotRepository } from './repositories.service'
import type { OwnedProcess } from '../../shared/types/domain'
import { currentBootId } from './recovery.service'
import type { Clock } from './clock.service'
import { systemClock } from './clock.service'
import path from 'node:path'
import { automationRegistry, type ActionContext, type PlatformActionActions } from './actions.service'
import type { NotificationChoice } from './notification.service'
import type { ElevationRequest, ElevationResult } from './elevation-helper.service'
import type { BatteryProvider } from './battery.service'
import { windowsBatteryProvider } from './battery.service'
import { createVariableContext, resolveActionVariables } from './variables.service'
import type { VariableContext } from './variables.service'
import { matchesAppTrigger } from '../../shared/utils/app-matching'
import { describeCondition, registerBuiltinConditions, windowsWifiProvider, type WifiProvider } from './conditions.service'
import type { ConditionSnapshot } from './conditions.service'
import { matchesFilePattern, matchesSystemTrigger, type FileEventSource, type FileTriggerOccurrence, type SystemEventSource, type SystemTriggerOccurrence } from './external-triggers.service'
import { ModesService } from './modes.service'

export interface EngineDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  settings: SettingsRepository
  askSuppressions?: AskSuppressionRepository
  undoSnapshots?: UndoSnapshotRepository
  modes?: ModeRepository
  confirmRule?: (rule: RuleRow, appKey: string) => Promise<NotificationChoice>
  confirmRecovery?: (record: OwnedProcess) => Promise<boolean>
  confirmForceClose?: (exeName: string) => Promise<boolean>
  elevatedOperation?: (request: ElevationRequest, signal?: AbortSignal) => Promise<ElevationResult>
  networkActionsEnabled?: () => boolean
  platformActions?: PlatformActionActions
  changeMode?: (modeId: string, active: boolean) => Promise<boolean>
  batteryProvider?: BatteryProvider
  wifiProvider?: WifiProvider
  activeModeIds?: () => string[]
  idleSeconds?: () => number
  systemEventSource?: SystemEventSource
  fileEventSource?: FileEventSource
  executePluginAction?: (action: PluginAction, context: ActionContext) => Promise<PluginExecutionResult>
  /** Optional seams used by deterministic tests; production defaults remain the Windows providers. */
  watcher?: ProcessWatcher
  clock?: Clock
  registry?: AutomationRegistry<ActionContext>
  /** Explicit `notify` action from a rule (spec §6.5): always shown. */
  notifyAction: (text: string, options?: { title?: string; buttons?: NotificationButton[]; ruleId?: string; notificationOptions?: NotificationOptions }) => void
  /** A rule run completed successfully (spec §6.7). */
  onRuleFired: (ruleId: string, ruleName: string, message: string) => void
  /** A rule run failed; later actions were skipped (spec §6.7). */
  onRuleFailed: (ruleId: string, ruleName: string, message: string, suggestedFix: string | null) => void
  /** Rule paused by loop guard or repeated failures (spec §6.8). */
  onRulePaused: (ruleId: string, ruleName: string, message: string) => void
  onStateChange: (state: 'running' | 'allPaused') => void
}

function validateTrigger<Type extends TriggerType>(
  type: Type,
  schema: ZodTypeAny,
  input: unknown
): ValidationResult<TriggerOf<Type>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        code: issue.code,
        message: issue.message
      }))
    }
  }
  if (parsed.data.type !== type) {
    return { success: false, issues: [{ path: 'type', code: 'invalid_type', message: `Expected trigger type "${type}"` }] }
  }
  return { success: true, value: parsed.data as TriggerOf<Type>, issues: [] }
}

function describeTimeTrigger(trigger: Extract<RuleTrigger, { type: 'time' }>): string {
  if (trigger.mode === 'once') return `At ${trigger.at}`
  if (trigger.mode === 'daily') return `Daily at ${trigger.time}`
  if (trigger.mode === 'weekly') return `Weekly on ${trigger.weekdays.join(', ')} at ${trigger.time}`
  if (trigger.mode === 'monthly') return `Monthly on ${trigger.lastDay ? 'the last day' : `day ${trigger.day}`} at ${trigger.time}`
  if (trigger.mode === 'interval') return `Every ${trigger.every} ${trigger.unit}${trigger.every === 1 ? '' : ''}${trigger.windowStart ? ` between ${trigger.windowStart} and ${trigger.windowEnd}` : ''}`
  return `${trigger.mode === 'sunrise' ? 'At sunrise' : 'At sunset'}${trigger.offsetMinutes ? ` with a ${trigger.offsetMinutes}-minute offset` : ''}`
}

function describeAppTrigger(trigger: Extract<RuleTrigger, { type: 'appOpens' | 'appCloses' }>): string {
  const verb = trigger.type === 'appOpens' ? 'opens' : 'closes'
  if (!trigger.match || trigger.match.mode === 'name') return `When ${trigger.exeName} ${verb}`
  if (trigger.match.mode === 'group') return `When an app in ${trigger.displayName || 'the selected group'} ${verb}`
  if (trigger.match.mode === 'appId') return `When ${trigger.displayName || 'the Store app'} ${verb}`
  return `When an app ${trigger.match.mode} matches "${trigger.match.pattern}" ${verb}`
}

export function registerBuiltinTriggers(registry: AutomationRegistry<ActionContext> = automationRegistry): void {
  if (!registry.triggers.has('appOpens')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'appOpens',
      validate: (input) => validateTrigger('appOpens', AppTriggerSchema, input),
      describe: (trigger) => describeAppTrigger(trigger),
      matches: (trigger, event) => event.type === 'app' && event.state === 'open' && matchesAppTrigger(trigger, {
        name: event.exeName, path: event.path, windowTitle: event.windowTitle, commandLine: event.commandLine, appId: event.appId
      }, event.appGroups)
    })
  }
  if (!registry.triggers.has('appCloses')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'appCloses',
      validate: (input) => validateTrigger('appCloses', AppTriggerSchema, input),
      describe: (trigger) => describeAppTrigger(trigger),
      matches: (trigger, event) => event.type === 'app' && event.state === 'close' && matchesAppTrigger(trigger, {
        name: event.exeName, path: event.path, windowTitle: event.windowTitle, commandLine: event.commandLine, appId: event.appId
      }, event.appGroups)
    })
  }
  if (!registry.triggers.has('time')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'time',
      validate: (input) => validateTrigger('time', TimeTriggerSchema, input),
      describe: (trigger) => describeTimeTrigger(trigger),
      matches: (trigger, event) => event.type === 'schedule' && isTimeDue(trigger, event.now, event.lastFiredAt)
    })
  }
  if (!registry.triggers.has('battery')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'battery',
      validate: (input) => validateTrigger('battery', BatteryTriggerSchema, input),
      describe: (trigger) => `When ${trigger.thresholds.length} battery condition${trigger.thresholds.length === 1 ? '' : 's'} is met`,
      matches: (trigger, event) => event.type === 'battery' && trigger.thresholds.some((threshold) => threshold.id === event.thresholdId)
    })
  }
  if (!registry.triggers.has('systemEvent')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'systemEvent',
      validate: (input) => validateTrigger('systemEvent', SystemEventTriggerSchema, input),
      describe: (trigger) => `When ${describeSystemEvent(trigger)}`,
      matches: (trigger, event) => event.type === 'system' && matchesSystemTrigger(trigger, {
        ...event,
        networkName: event.networkName ?? undefined,
        deviceName: event.deviceName ?? undefined
      })
    })
  }
  if (!registry.triggers.has('fileEvent')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'fileEvent',
      validate: (input) => validateTrigger('fileEvent', FileEventTriggerSchema, input),
      describe: (trigger) => `When ${trigger.events.join(', ')} file matching ${trigger.pattern} changes in ${trigger.folderPath}`,
      matches: (trigger, event) => event.type === 'file' && trigger.events.includes(event.event) && matchesFilePattern(trigger, event.path)
    })
  }
  if (!registry.triggers.has('pluginEvent')) {
    registry.triggers.register({
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'pluginEvent',
      validate: (input) => validateTrigger('pluginEvent', PluginEventTriggerSchema, input),
      describe: (trigger) => `When plug-in ${trigger.pluginId} emits ${trigger.triggerId}`,
      matches: (trigger, event) => event.type === 'plugin' && trigger.pluginId === event.pluginId && trigger.triggerId === event.triggerId
    })
  }
}

function describeSystemEvent(trigger: Extract<RuleTrigger, { type: 'systemEvent' }>): string {
  const labels: Record<Extract<RuleTrigger, { type: 'systemEvent' }>['event'], string> = {
    wifiConnected: 'Wi-Fi connects', wifiDisconnected: 'Wi-Fi disconnects', wifiTrusted: 'a trusted Wi-Fi connects', wifiUntrusted: 'an untrusted Wi-Fi connects',
    usbConnected: 'a USB device connects', usbDisconnected: 'a USB device disconnects', locked: 'the PC locks', unlocked: 'the PC unlocks',
    sleep: 'the PC goes to sleep', resume: 'the PC resumes', idle: `the PC has been idle for ${trigger.idleMinutes ?? 1} minutes`, active: 'the PC becomes active',
    signIn: 'a user signs in', signOut: 'a user signs out', monitorConnected: 'a monitor connects', monitorRemoved: 'a monitor disconnects'
  }
  return `${labels[trigger.event]}${trigger.networkName ? ` on ${trigger.networkName}` : ''}${trigger.devicePattern ? ` (${trigger.devicePattern})` : ''}`
}

registerBuiltinTriggers()

/**
 * Engine: owns the watcher timer, evaluates time triggers once per second,
 * handles startup recovery and pause-all. No Electron imports (spec §5, §6.1).
 */
export class Engine {
  private watcher: ProcessWatcher
  private runner: RuleRunner
  private schedTimer: NodeJS.Timeout | null = null
  private lastMinuteKey: string | null = null
  private running = false
  private readonly registry: AutomationRegistry<ActionContext>
  private readonly clock: Clock
  private readonly batteryProvider: BatteryProvider
  private readonly wifiProvider: WifiProvider
  private batteryTimer: NodeJS.Timeout | null = null
  private previousBattery: BatterySnapshot | null = null
  private readonly batteryThresholds = new Map<string, { armed: boolean; nextRepeatAt: number | null }>()
  private batteryPollInFlight = false
  private externalTriggerTimer: NodeJS.Timeout | null = null
  private pauseTimer: NodeJS.Timeout | null = null
  private externalSourceSignature = ''
  private readonly appMatchActive = new Map<string, boolean>()
  private readonly appMatchStartedAt = new Map<string, number>()
  private readonly pendingAppOpenRuns = new Map<string, { ruleId: string; triggerIndex: number; fireAt: number; pid?: number; message: string }>()
  private readonly appOpenTriggered = new Set<string>()
  private readonly triggerMatches = new Map<string, Set<number>>()
  private readonly sessionModes = new Set<string>()
  private modeService: ModesService | null = null
  private processWatcherRunning = false
  private processWatcherSync: Promise<void> = Promise.resolve()

  constructor(private deps: EngineDeps) {
    this.registry = deps.registry ?? automationRegistry
    this.clock = deps.clock ?? systemClock
    this.batteryProvider = deps.batteryProvider ?? windowsBatteryProvider
    this.wifiProvider = deps.wifiProvider ?? windowsWifiProvider
    registerBuiltinTriggers(this.registry)
    registerBuiltinConditions(this.registry.conditions)
    this.watcher = deps.watcher ?? new ProcessWatcher({ checkInterval: 1000, closeDelaySeconds: 3, clock: this.clock })
    this.runner = new RuleRunner({
      rules: deps.rules,
      owned: deps.owned,
      activity: deps.activity,
      watcher: this.watcher,
      notify: (text, options) => deps.notifyAction(text, options),
      registry: this.registry,
      clock: this.clock,
      userVariables: () => deps.settings.getAll().userVariables,
      appGroups: () => deps.settings.getAll().appGroups,
      askSuppressions: deps.askSuppressions,
      undoSnapshots: deps.undoSnapshots,
      bootId: currentBootId(),
      maxUndoAgeHours: () => deps.settings.getAll().undoRecordMaxAgeHours,
      confirmRule: deps.confirmRule,
      confirmForceClose: deps.confirmForceClose,
      elevatedOperation: deps.elevatedOperation,
      networkActionsEnabled: deps.networkActionsEnabled,
      platformActions: deps.platformActions,
      conditionsSatisfied: (conditions, combination) => this.evaluateConditions(conditions, combination),
      changeMode: deps.changeMode ?? ((modeId, active) => this.setModeActive(modeId, active)),
      executePluginAction: deps.executePluginAction,
      onRulePaused: (ruleId, ruleName, message) => deps.onRulePaused(ruleId, ruleName, message),
      onRuleFired: (ruleId, ruleName, message) => deps.onRuleFired(ruleId, ruleName, message),
      onRuleFailed: (ruleId, ruleName, message, fix) => deps.onRuleFailed(ruleId, ruleName, message, fix)
    })
    if (deps.modes) {
      this.modeService = new ModesService(deps.modes, deps.activity, {
        apply: (mode) => this.applyMode(mode),
        undo: (mode) => this.undoMode(mode)
      }, currentBootId)
    }
    this.watcher.onInstance((kind, exeName, proc, observedAt) => void this.onProcessEvent(kind, exeName, proc, observedAt))
  }

  /** Startup recovery (spec §6.2). */
  async start(): Promise<void> {
    this.modeService?.reconcileBoot()
    let settings = this.deps.settings.getAll()
    if (settings.globalPauseUntil !== null && settings.globalPauseUntil <= this.clock.nowMs()) {
      settings = this.deps.settings.update({ allRulesPaused: false, globalPauseUntil: null })
    }
    // Seed one process snapshot for startup recovery. Keep recurring process
    // enumeration dormant until an enabled rule needs app open/close events.
    await this.watcher.refreshSnapshotWithoutEmitting()

    this.applyPausedState(settings.allRulesPaused, false)
    if (settings.allRulesPaused && settings.globalPauseUntil !== null) this.schedulePauseExpiry(settings.globalPauseUntil)

    const rules = this.deps.rules.list()
    for (const rule of rules) {
      if (!rule.enabled) continue
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (!isAppTrigger(trigger)) continue
        const matching = this.matchingAppProcesses(trigger)
        const stateKey = appStateKey(rule, triggerIndex, trigger)
        this.appMatchActive.set(stateKey, matching.length > 0)
        if (matching.length === 0) continue
        this.appMatchStartedAt.set(stateKey, this.clock.nowMs())
        if (rule.run_if_already_open && trigger.type === 'appOpens') {
          const message = `Relay started while ${trigger.exeName} was already open`
          const minimumOpenSeconds = trigger.minimumOpenSeconds ?? 0
          if (minimumOpenSeconds > 0) {
            this.pendingAppOpenRuns.set(stateKey, { ruleId: rule.id, triggerIndex, fireAt: this.clock.nowMs() + minimumOpenSeconds * 1000, pid: matching[0].pid, message })
          } else {
            void this.runForTrigger(rule, triggerIndex, message, { 'trigger.pid': matching[0].pid, 'trigger.app': matching[0].name })
          }
        } else if (triggerIndex === 0 && !rule.run_if_already_open) {
          this.deps.rules.update(rule.id, { activeSince: this.clock.nowMs() })
        }
      }
    }

    await this.syncProcessWatcher(false)
    await this.recoverPersistedState()
    if (this.running) await this.catchUpMissedSchedules()

    this.schedTimer = setInterval(() => this.evaluateSchedules(), 1000)
    this.updateBatteryPolling()
    this.deps.systemEventSource?.start((event) => void this.handleSystemEvent(event))
    this.deps.fileEventSource?.start(
      (event) => void this.handleFileEvent(event),
      (folder, message) => {
        const target = path.resolve(folder).toLowerCase()
        for (const rule of this.deps.rules.list().filter((item) => item.enabled)) {
          for (const trigger of ruleTriggers(rule)) {
            if (trigger.type !== 'fileEvent' || path.resolve(trigger.folderPath).toLowerCase() !== target) continue
            this.deps.activity.log({
              rule_id: rule.id, rule_name: rule.name, event: 'trigger', result: 'failed',
              message: `Could not watch ${folder}: ${message}`
            })
          }
        }
      }
    )
    this.syncExternalTriggerSources()
    this.externalTriggerTimer = setInterval(() => this.syncExternalTriggerSources(), 5000)
  }

  private async recoverPersistedState(): Promise<void> {
    const now = this.clock.nowMs()
    const bootId = currentBootId()
    const maxAgeMs = Math.max(1, this.deps.settings.getAll().undoRecordMaxAgeHours) * 60 * 60 * 1000

    for (const snapshot of this.deps.undoSnapshots?.listAll() ?? []) {
      if (snapshot.boot_id !== bootId || now - snapshot.captured_at > maxAgeMs) {
        this.deps.undoSnapshots?.delete(snapshot.id)
        this.deps.activity.log({
          rule_id: snapshot.rule_id,
          rule_name: this.deps.rules.get(snapshot.rule_id)?.name ?? null,
          event: 'system',
          result: 'info',
          message: `Expired an undo snapshot for ${snapshot.action_type} after a reboot or its retention period`
        })
      }
    }

    for (const record of this.deps.owned.listAll()) {
      const expired = record.boot_id !== bootId || now - record.started_at > maxAgeMs
      if (expired) {
        this.deps.owned.delete(record)
        this.deps.activity.log({ rule_id: record.rule_id, event: 'system', result: 'info', message: `Expired Relay process tracking for ${record.exe_name} after a reboot or its retention period` })
        continue
      }
      const matches = this.watcher.getProcesses(record.exe_name)
      if (matches.some((process) => samePath(process.path, record.exe_path))) continue
      if (matches.length) {
        const recoveryKey = `recovery:${record.exe_path.toLowerCase()}`
        const alreadyApproved = this.deps.askSuppressions?.isSuppressed(recoveryKey, now) ?? false
        const keep = alreadyApproved || (await this.deps.confirmRecovery?.(record) ?? false)
        if (keep && !alreadyApproved) this.deps.askSuppressions?.suppress(recoveryKey, record.started_at + maxAgeMs)
        this.deps.activity.log({
          rule_id: record.rule_id,
          rule_name: this.deps.rules.get(record.rule_id)?.name ?? null,
          event: 'system',
          result: keep ? 'info' : 'skipped',
          message: keep
            ? `Kept tracking ${record.exe_name}; its current path differs from the saved process path${alreadyApproved ? ' (previous approval reused)' : ''}`
            : `Discarded uncertain process tracking for ${record.exe_name}; its current path differs from the saved path`
        })
        if (!keep) this.deps.owned.delete(record)
        continue
      }
      this.deps.owned.delete(record)
      this.deps.activity.log({ rule_id: record.rule_id, event: 'system', result: 'info', message: `Dropped stale process tracking for ${record.exe_name}; it is no longer running` })
    }
  }

  async stop(): Promise<void> {
    this.running = false
    this.runner.stop()
    if (this.schedTimer) {
      clearInterval(this.schedTimer)
      this.schedTimer = null
    }
    if (this.batteryTimer) clearTimeout(this.batteryTimer)
    this.batteryTimer = null
    if (this.externalTriggerTimer) clearInterval(this.externalTriggerTimer)
    this.externalTriggerTimer = null
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.pauseTimer = null
    this.runner.setPaused(true, true)
    this.deps.systemEventSource?.stop()
    this.deps.fileEventSource?.stop()
    this.externalSourceSignature = ''
    await this.syncProcessWatcher()
    await this.watcher.stop()
    this.processWatcherRunning = false
  }

  setPaused(paused: boolean): void {
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.pauseTimer = null
    this.deps.settings.update({ allRulesPaused: paused, globalPauseUntil: null })
    this.applyPausedState(paused)
    this.deps.activity.log({ event: 'system', result: 'info', message: paused ? 'All rules paused until resumed' : 'All rules resumed' })
  }

  pauseFor(durationMs: number): number {
    if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > 7 * 24 * 60 * 60 * 1000) throw new Error('Pause duration must be between 1 second and 7 days.')
    const until = this.clock.nowMs() + Math.floor(durationMs)
    this.deps.settings.update({ allRulesPaused: true, globalPauseUntil: until })
    this.applyPausedState(true)
    this.schedulePauseExpiry(until)
    this.deps.activity.log({ event: 'system', result: 'info', message: `All rules paused until ${new Date(until).toLocaleString()}` })
    return until
  }

  async panic(): Promise<{ restored: number }> {
    return this.restorePendingState('Stop Everything')
  }

  private async restorePendingState(label: string): Promise<{ restored: number }> {
    this.setPaused(true)
    this.runner.setPaused(true, true)
    let restored = 0
    for (const mode of [...(this.modeService?.active() ?? [])].reverse()) {
      if (await this.setModeActive(mode.id, false)) restored += 1
    }
    for (const rule of this.deps.rules.listAllIncludingDeleted()) restored += await this.runner.undoPendingForRule(rule.id)
    this.deps.activity.log({ event: 'system', result: 'info', message: `${label} completed: rules are paused and ${restored} pending restore operation(s) ran.` })
    return { restored }
  }

  /** Restore valid pending state for the NSIS uninstaller without starting trigger sources. */
  async prepareUninstallRestore(): Promise<{ restored: number; remaining: number }> {
    this.runner.setPaused(true, true)
    const now = this.clock.nowMs()
    const bootId = currentBootId()
    const maxAgeMs = Math.max(1, this.deps.settings.getAll().undoRecordMaxAgeHours) * 60 * 60 * 1000
    for (const snapshot of this.deps.undoSnapshots?.listAll() ?? []) {
      if (snapshot.boot_id === bootId && now - snapshot.captured_at <= maxAgeMs) continue
      this.deps.undoSnapshots?.delete(snapshot.id)
      this.deps.activity.log({
        rule_id: snapshot.rule_id,
        rule_name: this.deps.rules.get(snapshot.rule_id)?.name ?? null,
        event: 'system',
        result: 'info',
        message: `Expired an undo snapshot for ${snapshot.action_type} before uninstall because it was from another boot or beyond its retention period`
      })
    }
    this.modeService?.reconcileBoot()
    await this.watcher.refreshSnapshotWithoutEmitting()
    const result = await this.restorePendingState('Uninstall restore')
    const remaining = (this.deps.undoSnapshots?.listAll().length ?? 0) + (this.modeService?.active().length ?? 0)
    return { restored: result.restored, remaining }
  }

  private applyPausedState(paused: boolean, syncProcessWatcher = true): void {
    this.running = !paused
    this.runner.setPaused(paused)
    this.deps.onStateChange(paused ? 'allPaused' : 'running')
    this.updateBatteryPolling()
    this.syncExternalTriggerSources()
    if (syncProcessWatcher) this.scheduleProcessWatcherSync()
  }

  private schedulePauseExpiry(until: number): void {
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null
      const settings = this.deps.settings.getAll()
      if (settings.allRulesPaused && settings.globalPauseUntil === until) this.setPaused(false)
    }, Math.max(1, until - this.clock.nowMs()))
  }

  isPaused(): boolean {
    return !this.running
  }

  getWatcher(): ProcessWatcher {
    return this.watcher
  }

  getRunner(): RuleRunner {
    return this.runner
  }

  private syncProcessWatcher(primeSnapshot = true): Promise<void> {
    const operation = this.processWatcherSync.then(async () => {
      const settings = this.deps.settings.getAll()
      const needsWatcher = this.running
        && !settings.allRulesPaused
        && this.deps.rules.list().some((rule) => rule.enabled && ruleTriggers(rule).some(isAppTrigger))

      if (needsWatcher === this.processWatcherRunning) return
      if (!needsWatcher) {
        await this.watcher.stop({ preserveListeners: true })
        this.processWatcherRunning = false
        return
      }

      if (primeSnapshot) await this.watcher.refreshSnapshotWithoutEmitting()
      this.watcher.start(settings.checkInterval, settings.closeDelay, { initialTick: false })
      this.processWatcherRunning = true
    })
    this.processWatcherSync = operation.catch(() => undefined)
    return operation
  }

  private scheduleProcessWatcherSync(): void {
    void this.syncProcessWatcher().catch((error: unknown) => {
      this.deps.activity.log({
        event: 'system',
        result: 'failed',
        message: `Could not synchronize app trigger monitoring: ${error instanceof Error ? error.message : String(error)}`
      })
    })
  }

  async updateIntervals(): Promise<void> {
    const s = this.deps.settings.getAll()
    this.watcher.updateIntervals(s.checkInterval, s.closeDelay)
  }

  /** Refresh event-source subscriptions after rule edits without replaying app startup behavior. */
  async refreshRuleSubscriptions(): Promise<void> {
    this.updateBatteryPolling()
    this.syncExternalTriggerSources()
    await this.syncProcessWatcher()
  }

  /** Re-apply startup-recovery logic when a rule is created enabled or re-enabled (spec §6.2). */
  async refreshStartupRecoveryForRule(rule: RuleRow): Promise<void> {
    this.updateBatteryPolling()
    this.syncExternalTriggerSources()
    if (!rule.enabled) return
    await this.syncProcessWatcher()
    for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
      if (!isAppTrigger(trigger)) continue
      const matchingProcesses = this.matchingAppProcesses(trigger)
      const stateKey = appStateKey(rule, triggerIndex, trigger)
      this.appMatchActive.set(stateKey, matchingProcesses.length > 0)
      if (matchingProcesses.length === 0) continue
      this.appMatchStartedAt.set(stateKey, this.clock.nowMs())
      if (rule.run_if_already_open && trigger.type === 'appOpens') {
        const message = `${trigger.exeName} was already open when the rule was enabled`
        const minimumOpenSeconds = trigger.minimumOpenSeconds ?? 0
        if (minimumOpenSeconds > 0) {
          this.pendingAppOpenRuns.set(stateKey, { ruleId: rule.id, triggerIndex, fireAt: this.clock.nowMs() + minimumOpenSeconds * 1000, pid: matchingProcesses[0].pid, message })
        } else {
          void this.runForTrigger(rule, triggerIndex, message, { 'trigger.pid': matchingProcesses[0].pid, 'trigger.app': matchingProcesses[0].name })
        }
      }
    }
  }

  /** Cycle check used by IPC save/enable (spec §6.8). */
  checkLoopOnSave(candidate: RuleRow, all: RuleRow[]): string | null {
    const cycle = detectCycle([...all.filter((r) => r.id !== candidate.id), candidate])
    return cycle ? cycle.description : null
  }

  private async onProcessEvent(kind: 'open' | 'close', exeName: string, proc: SnapshotProcess | null, observedAt = this.clock.nowMs()): Promise<void> {
    if (!this.running) return
    const event = {
      type: 'app' as const,
      state: kind,
      exeName,
      path: proc?.path,
      windowTitle: proc?.windowTitle,
      commandLine: proc?.commandLine,
      appId: proc?.appId,
      appGroups: this.deps.settings.getAll().appGroups
    }
    const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some(isAppTrigger))
    const triggerRuns: Array<{ rule: RuleRow; triggerIndex: number; message: string }> = []
    const reverseRuns: Array<{ rule: RuleRow; stateKey: string }> = []
    for (const rule of rules) {
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (!isAppTrigger(trigger)) continue
        const eventTrigger = { ...trigger, type: kind === 'open' ? 'appOpens' : 'appCloses' } as AppTrigger
        const candidateMatches = !!proc && this.registry.triggers.matches(eventTrigger, event)
        if (!candidateMatches) continue
        const matchingNow = this.matchingAppProcesses(trigger)
        const stateKey = appStateKey(rule, triggerIndex, trigger)
        const wasActive = this.appMatchActive.get(stateKey) ?? (kind === 'close')
        const isActive = matchingNow.length > 0
        this.appMatchActive.set(stateKey, isActive)

        if (kind === 'open' && !wasActive && isActive) {
          this.appMatchStartedAt.set(stateKey, observedAt)
          if (trigger.type === 'appOpens') {
            const minimumOpenSeconds = trigger.minimumOpenSeconds ?? 0
            if (minimumOpenSeconds > 0) {
              this.pendingAppOpenRuns.set(stateKey, {
                ruleId: rule.id,
                triggerIndex,
                fireAt: observedAt + minimumOpenSeconds * 1000,
                pid: proc.pid,
                message: `${exeName} opened after its minimum-open delay`
              })
            } else {
              triggerRuns.push({ rule, triggerIndex, message: `${exeName} opened` })
            }
          }
        }
        if (kind === 'close' && wasActive && !isActive) {
          const openedAt = this.appMatchStartedAt.get(stateKey)
          const openDurationMs = openedAt === undefined ? Number.POSITIVE_INFINITY : observedAt - openedAt
          this.appMatchStartedAt.delete(stateKey)
          const pendingOpen = this.pendingAppOpenRuns.get(stateKey)
          let pendingOpenReachedDuration = false
          if (pendingOpen) {
            this.pendingAppOpenRuns.delete(stateKey)
            if (observedAt >= pendingOpen.fireAt) {
              pendingOpenReachedDuration = true
              triggerRuns.push({ rule, triggerIndex, message: pendingOpen.message })
            } else {
              this.logTriggerSkipped(rule, `Ignored ${exeName}: it closed before staying open for ${trigger.minimumOpenSeconds ?? 0} seconds`)
            }
          }
          if (trigger.type === 'appCloses') {
            const minimumOpenSeconds = trigger.minimumOpenSeconds ?? 0
            if (openDurationMs < minimumOpenSeconds * 1000) {
              this.logTriggerSkipped(rule, `Ignored ${exeName} close: it was open for less than ${minimumOpenSeconds} seconds`)
            } else {
              triggerRuns.push({ rule, triggerIndex, message: `${exeName} closed` })
            }
          }
          if (trigger.type === 'appOpens' && (pendingOpenReachedDuration || (!pendingOpen && this.appOpenTriggered.has(stateKey)))) {
            if (rule.undo_when_closed || rule.on_close_actions.length > 0) reverseRuns.push({ rule, stateKey })
            else this.appOpenTriggered.delete(stateKey)
          }
          if (rule.trigger_combination === 'all' && !this.appOpenTriggered.has(stateKey)) this.triggerMatches.get(rule.id)?.delete(triggerIndex)
        }
      }
    }

    // Rules fired by the same event run sequentially in creation order.
    for (const pending of triggerRuns) {
      if (!this.running) return
      await this.runForTrigger(pending.rule, pending.triggerIndex, pending.message, { 'trigger.pid': proc?.pid, 'trigger.app': proc?.name })
    }
    for (const pending of reverseRuns) {
      if (!this.running) return
      await this.runner.reverseForRule(pending.rule)
      this.appOpenTriggered.delete(pending.stateKey)
    }
  }

  /** Deliver an OS event to every matching enabled system trigger. */
  async handleSystemEvent(event: SystemTriggerOccurrence): Promise<void> {
    if (!this.running) return
    const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'systemEvent'))
    const runs: Array<{ rule: RuleRow; triggerIndex: number }> = []
    for (const rule of rules) {
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (trigger.type !== 'systemEvent') continue
        const eventMatches = this.registry.triggers.matches(trigger, { type: 'system', ...event })
        if (eventMatches) runs.push({ rule, triggerIndex })
      }
    }
    for (const { rule, triggerIndex } of runs) {
      if (!this.running) return
      const description = event.networkName ? ` on ${event.networkName}` : event.deviceName ? `: ${event.deviceName}` : ''
      const variables: Partial<VariableContext> = event.networkName ? { 'wifi.name': event.networkName } : {}
      await this.runForTrigger(rule, triggerIndex, `System event: ${event.event}${description}`, variables)
    }
  }

  /** Deliver a file event already filtered and stabilized for its subscribed trigger. */
  async handleFileEvent(event: FileTriggerOccurrence): Promise<void> {
    if (!this.running) return
    const rule = this.deps.rules.get(event.ruleId)
    if (!rule?.enabled) return
    const trigger = ruleTriggers(rule)[event.triggerIndex]
    if (trigger?.type !== 'fileEvent') return
    if (!this.registry.triggers.matches(trigger, { type: 'file', event: event.event, path: event.path })) return
    await this.runForTrigger(rule, event.triggerIndex, `File ${event.event}: ${event.path}`, { 'file.path': event.path })
  }

  /** Deliver a third-party plug-in trigger emission to matching enabled rules. */
  async handlePluginTrigger(pluginId: string, triggerId: string, payload: Record<string, unknown> = {}): Promise<void> {
    if (!this.running) return
    const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'pluginEvent'))
    const runs: Array<{ rule: RuleRow; triggerIndex: number }> = []
    for (const rule of rules) {
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (trigger.type !== 'pluginEvent') continue
        if (this.registry.triggers.matches(trigger, { type: 'plugin', pluginId, triggerId, payload })) {
          runs.push({ rule, triggerIndex })
        }
      }
    }
    for (const { rule, triggerIndex } of runs) {
      if (!this.running) return
      await this.runForTrigger(rule, triggerIndex, `Plug-in ${pluginId} emitted ${triggerId}`)
    }
  }

  private syncExternalTriggerSources(): void {
    if (!this.deps.systemEventSource && !this.deps.fileEventSource) return
    const subscriptions = this.running
      ? this.deps.rules.list().filter((rule) => rule.enabled)
      : []
    const system = subscriptions.flatMap((rule) => ruleTriggers(rule).flatMap((trigger, triggerIndex) => trigger.type === 'systemEvent'
      ? [{ ruleId: rule.id, triggerIndex, trigger }]
      : []))
    const files = subscriptions.flatMap((rule) => ruleTriggers(rule).flatMap((trigger, triggerIndex) => trigger.type === 'fileEvent'
      ? [{ ruleId: rule.id, triggerIndex, trigger }]
      : []))
    const signature = JSON.stringify({ system, files })
    if (signature === this.externalSourceSignature) return
    this.externalSourceSignature = signature
    this.deps.systemEventSource?.configure(system)
    this.deps.fileEventSource?.configure(files)
  }

  private matchingAppProcesses(trigger: AppTrigger): SnapshotProcess[] {
    const groups = this.deps.settings.getAll().appGroups
    return this.watcher.getAllProcesses().filter((process) => matchesAppTrigger(trigger, {
      name: process.name,
      path: process.path,
      commandLine: process.commandLine,
      windowTitle: process.windowTitle,
      appId: process.appId
    }, groups))
  }

  private async runForTrigger(rule: RuleRow, triggerIndex: number, message: string, variables: Partial<VariableContext> = {}): Promise<boolean> {
    const latest = this.deps.rules.get(rule.id) ?? rule
    if (!latest.enabled) return false
    if (!this.running) {
      this.logTriggerSkipped(latest, 'This trigger matched while all rules were paused; resume rules before this trigger occurs again')
      return false
    }
    let matchedIndexes = [triggerIndex]
    if ((latest.trigger_combination ?? 'any') === 'all') {
      const matches = this.triggerMatches.get(latest.id) ?? new Set<number>()
      matches.add(triggerIndex)
      this.triggerMatches.set(latest.id, matches)
      if (matches.size < ruleTriggers(latest).length) {
        this.logTriggerSkipped(latest, `Waiting for ${ruleTriggers(latest).length - matches.size} other trigger${ruleTriggers(latest).length - matches.size === 1 ? '' : 's'} before running`)
        return false
      }
      matchedIndexes = [...matches]
      this.triggerMatches.delete(latest.id)
    }
    if (this.cooldownActive(latest, matchedIndexes)) return false
    if (!await this.conditionsSatisfied(latest)) return false
    for (const index of matchedIndexes) {
      const trigger = ruleTriggers(latest)[index]
      if (trigger?.type === 'appOpens') this.appOpenTriggered.add(appStateKey(latest, index, trigger))
    }
    const sourceTrigger = ruleTriggers(latest)[triggerIndex]
    const activeModes = this.modeService?.active() ?? []
    const runtimeVariables: Partial<VariableContext> = {
      ...variables,
      'mode.name': variables['mode.name'] ?? activeModes[activeModes.length - 1]?.name ?? 'None'
    }
    if ((sourceTrigger?.type === 'appOpens' || sourceTrigger?.type === 'appCloses') && runtimeVariables['trigger.app'] === undefined) {
      const pid = runtimeVariables['trigger.pid']
      const process = typeof pid === 'number' ? this.watcher.getAllProcesses().find((candidate) => candidate.pid === pid) : undefined
      runtimeVariables['trigger.app'] = process?.name ?? sourceTrigger.exeName
    }
    await this.runner.run(latest, message, false, runtimeVariables)
    return true
  }

  private async conditionsSatisfied(rule: RuleRow): Promise<boolean> {
    const conditions = rule.conditions ?? []
    return this.evaluateConditions(conditions, 'all', rule)
  }

  private async evaluateConditions(conditions: RuleCondition[], combination: 'any' | 'all', logRule?: RuleRow): Promise<boolean> {
    if (conditions.length === 0) return true
    const battery = await this.readBattery()
    const snapshot: ConditionSnapshot = {
      now: this.clock.now(),
      battery,
      wifi: await this.wifiProvider.read(),
      processes: this.watcher.getAllProcesses(),
      appGroups: this.deps.settings.getAll().appGroups,
      activeModeIds: this.getActiveModeIds(),
      idleSeconds: Math.max(0, this.deps.idleSeconds?.() ?? 0)
    }
    let firstFailure: string | null = null
    for (const condition of conditions) {
      const definition = this.registry.conditions.get(condition.type)
      if (!definition) {
        firstFailure ??= `${condition.type} has no registered evaluator`
        if (combination === 'all') break
        continue
      }
      const result = await definition.evaluate(condition, snapshot)
      if (!result.satisfied) {
        const description = describeCondition(condition)
        firstFailure ??= `${description}${result.reason ? ` — ${result.reason}` : ''}`
        if (combination === 'all') break
      } else if (combination === 'any') {
        return true
      }
    }
    if (firstFailure && logRule) this.logTriggerSkipped(logRule, `Condition blocked this run: ${firstFailure}`)
    return combination === 'all' ? firstFailure === null : false
  }

  getActiveModeIds(): string[] {
    return [...new Set([...(this.deps.activeModeIds?.() ?? []), ...(this.modeService?.activeIds() ?? []), ...this.sessionModes])]
  }

  getModesService(): ModesService | null {
    return this.modeService
  }

  async setModeActive(modeId: string, active: boolean): Promise<boolean> {
    const id = modeId.trim()
    if (!id) return false
    if (this.modeService?.get(id)) return this.modeService.setActive(id, active)
    if (active) this.sessionModes.add(id)
    else this.sessionModes.delete(id)
    return true
  }

  private applyMode(mode: ModeRow): Promise<boolean> {
    return this.runner.run(modeAsRule(mode), `Entered mode ${mode.name}`, false, { 'mode.name': mode.name }, true)
  }

  private async undoMode(mode: ModeRow): Promise<void> {
    await this.runner.reverseForRule(modeAsRule(mode))
  }

  private cooldownActive(rule: RuleRow, triggerIndexes: number[] = ruleTriggers(rule).map((_, index) => index)): boolean {
    const latest = this.deps.rules.get(rule.id) ?? rule
    const triggers = ruleTriggers(latest)
    const cooldownSeconds = Math.max(0, ...triggerIndexes.map((index) => triggers[index]?.cooldownSeconds ?? 0))
    if (cooldownSeconds <= 0 || latest.last_fired_at === null) return false
    const remaining = latest.last_fired_at + cooldownSeconds * 1000 - this.clock.nowMs()
    if (remaining <= 0) return false
    this.logTriggerSkipped(rule, `Cooldown blocked this run for another ${Math.ceil(remaining / 1000)} seconds`)
    return true
  }

  private logTriggerSkipped(rule: RuleRow, message: string): void {
    this.deps.activity.log({
      rule_id: rule.id,
      rule_name: rule.name,
      event: 'trigger',
      result: 'skipped',
      message
    })
  }

  private evaluatePendingAppOpenRuns(now: number): void {
    for (const [stateKey, pending] of this.pendingAppOpenRuns) {
      const rule = this.deps.rules.get(pending.ruleId)
      const trigger = rule ? ruleTriggers(rule)[pending.triggerIndex] : undefined
      if (!rule || !rule.enabled || !isAppTrigger(trigger) || appStateKey(rule, pending.triggerIndex, trigger) !== stateKey) {
        this.pendingAppOpenRuns.delete(stateKey)
        continue
      }
      if (this.matchingAppProcesses(trigger).length === 0) {
        const closedAt = pending.pid === undefined ? null : this.watcher.getPendingCloseObservedAt(pending.pid)
        if (closedAt !== null && closedAt < pending.fireAt) {
          this.pendingAppOpenRuns.delete(stateKey)
          this.logTriggerSkipped(rule, `Ignored ${trigger.exeName}: it closed before staying open for ${trigger.minimumOpenSeconds ?? 0} seconds`)
        } else if (closedAt !== null && now >= pending.fireAt) {
          this.pendingAppOpenRuns.delete(stateKey)
          void this.runForTrigger(rule, pending.triggerIndex, pending.message, { 'trigger.pid': pending.pid })
        }
        continue
      }
      if (now < pending.fireAt) continue
      this.pendingAppOpenRuns.delete(stateKey)
      void this.runForTrigger(rule, pending.triggerIndex, pending.message, { 'trigger.pid': pending.pid })
    }
  }

  /** Time triggers: evaluate once per second; missed schedules are skipped (spec §6.4). */
  private evaluateSchedules(): void {
    if (!this.running) return
    this.evaluatePendingAppOpenRuns(this.clock.nowMs())
    const now = this.clock.now()
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`
    if (minuteKey === this.lastMinuteKey) return

    const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'time'))
    const newMinute = this.lastMinuteKey !== null
    this.lastMinuteKey = minuteKey
    if (!newMinute) return // first tick after start: skip to avoid running schedules that fired while off

    for (const rule of rules) {
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (trigger.type !== 'time') continue
        if (this.registry.triggers.matches(trigger, { type: 'schedule', now, lastFiredAt: rule.last_fired_at })) {
          void this.runForTrigger(rule, triggerIndex, `Scheduled time reached (${describeTimeTrigger(trigger)})`)
        } else if (trigger.mode === 'once' && scheduleInPast({ ...rule, trigger }, now) && rule.last_fired_at === null) {
          this.deps.rules.update(rule.id, { lastFiredAt: 0 })
          this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'trigger', result: 'skipped', message: `Missed schedule skipped: ${describeTimeTrigger(trigger)} was in the past` })
        }
      }
    }
  }

  private async catchUpMissedSchedules(): Promise<void> {
    const now = this.clock.now()
    for (const rule of this.deps.rules.list().filter((candidate) => candidate.enabled)) {
      const missed: Array<{ triggerIndex: number; occurrence: Date }> = []
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (trigger.type !== 'time' || !trigger.catchUp?.enabled) continue
        const occurrence = findMostRecentDueMinute(trigger, now, rule.last_fired_at, trigger.catchUp.maxAgeMinutes, rule.enabled_at)
        if (occurrence) missed.push({ triggerIndex, occurrence })
      }
      if (missed.length === 0) continue
      if ((rule.trigger_combination ?? 'any') === 'any') {
        const mostRecent = missed.sort((left, right) => right.occurrence.getTime() - left.occurrence.getTime())[0]
        const trigger = ruleTriggers(rule)[mostRecent.triggerIndex] as Extract<RuleTrigger, { type: 'time' }>
        await this.runForTrigger(rule, mostRecent.triggerIndex, `Catch-up run for ${describeTimeTrigger(trigger)} missed at ${mostRecent.occurrence.toLocaleString()}`)
      } else {
        for (const item of missed.sort((left, right) => left.occurrence.getTime() - right.occurrence.getTime())) {
          const trigger = ruleTriggers(rule)[item.triggerIndex] as Extract<RuleTrigger, { type: 'time' }>
          await this.runForTrigger(rule, item.triggerIndex, `Catch-up run for ${describeTimeTrigger(trigger)} missed at ${item.occurrence.toLocaleString()}`)
        }
      }
    }
  }

  /** Read the same provider used by the trigger engine; a null result means no supported battery. */
  readBattery(): Promise<BatterySnapshot | null> {
    return Promise.resolve(this.batteryProvider.read())
  }

  /** Called after Windows resume to reconcile once without replaying a stale event. */
  async recheckBattery(): Promise<void> {
    await this.pollBatteryNow()
  }

  async recheckSchedules(): Promise<void> {
    if (this.running) await this.catchUpMissedSchedules()
  }

  /** Deterministic sample seam for resume handling and the A4 harness. */
  async pollBatteryNow(): Promise<void> {
    while (this.batteryPollInFlight) await new Promise((resolve) => setTimeout(resolve, 5))
    await this.pollBattery()
  }

  private updateBatteryPolling(): void {
    const needed = this.running && this.deps.rules.list().some((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'battery'))
    if (!needed) {
      if (this.batteryTimer) clearTimeout(this.batteryTimer)
      this.batteryTimer = null
      return
    }
    if (!this.batteryTimer && !this.batteryPollInFlight) void this.pollBattery()
  }

  private async pollBattery(): Promise<void> {
    if (!this.running || this.batteryPollInFlight) return
    if (this.batteryTimer) clearTimeout(this.batteryTimer)
    this.batteryTimer = null
    this.batteryPollInFlight = true
    let current: BatterySnapshot | null = null
    try {
      current = await this.readBattery()
      if (current) await this.handleBatteryReading(current)
    } catch (error) {
      this.deps.activity.log({ event: 'system', result: 'failed', message: `Battery status could not be read: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      this.batteryPollInFlight = false
      const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'battery'))
      if (this.running && rules.length) {
        const nearThreshold = current !== null && rules.some((rule) => ruleTriggers(rule).some((trigger) => trigger.type === 'battery' && trigger.thresholds.some((threshold) =>
          (threshold.event === 'below' || threshold.event === 'above') && Math.abs(current!.percent - (threshold.percent ?? 0)) <= 3
        )))
        this.batteryTimer = setTimeout(() => { void this.pollBattery() }, nearThreshold ? 15_000 : 60_000)
      }
    }
  }

  private async handleBatteryReading(current: BatterySnapshot): Promise<void> {
    const previous = this.previousBattery
    const now = this.clock.nowMs()
    const rules = this.deps.rules.list().filter((rule) => rule.enabled && ruleTriggers(rule).some((trigger) => trigger.type === 'battery'))
    if (!previous) {
      for (const rule of rules) {
        for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
          if (trigger.type !== 'battery') continue
          for (const threshold of trigger.thresholds) this.batteryThresholds.set(batteryKey(rule.id, triggerIndex, threshold.id), initialBatteryState(threshold, current))
        }
      }
      this.previousBattery = current
      return
    }

    for (const rule of rules) {
      for (const [triggerIndex, trigger] of ruleTriggers(rule).entries()) {
        if (trigger.type !== 'battery') continue
        for (const threshold of trigger.thresholds) {
        const key = batteryKey(rule.id, triggerIndex, threshold.id)
        const state = this.batteryThresholds.get(key) ?? initialBatteryState(threshold, previous)
        const crossing = batteryCrossing(threshold, previous, current)
        const isPercentThreshold = threshold.event === 'below' || threshold.event === 'above'
        const hysteresis = threshold.hysteresis ?? 5
        if (!state.armed) {
          const recovered = threshold.event === 'below'
            ? current.percent >= (threshold.percent ?? 0) + hysteresis
            : threshold.event === 'above'
              ? current.percent <= (threshold.percent ?? 0) - hysteresis
              : threshold.event === 'pluggedIn'
                ? !current.pluggedIn
                : threshold.event === 'unplugged'
                  ? current.pluggedIn
                  : current.percent <= 100 - hysteresis
          if (recovered) {
            state.armed = true
            state.nextRepeatAt = null
          } else if (threshold.event === 'below' && threshold.repeatMinutes && current.percent < (threshold.percent ?? 0) && state.nextRepeatAt !== null && now >= state.nextRepeatAt && (!threshold.onlyDischarging || !current.pluggedIn)) {
            state.nextRepeatAt = now + threshold.repeatMinutes * 60_000
            await this.fireBatteryThreshold(rule, trigger, triggerIndex, threshold, current, true)
          }
        }

        if (state.armed && crossing && (!threshold.onlyDischarging || !current.pluggedIn)) {
          state.armed = false
          state.nextRepeatAt = threshold.event === 'below' && threshold.repeatMinutes ? now + threshold.repeatMinutes * 60_000 : null
          await this.fireBatteryThreshold(rule, trigger, triggerIndex, threshold, current, false)
        }
        if (!isPercentThreshold && threshold.event === 'fullyCharged' && state.armed && current.percent >= 100 && previous.percent < 100) {
          state.armed = false
          await this.fireBatteryThreshold(rule, trigger, triggerIndex, threshold, current, false)
        }
        this.batteryThresholds.set(key, state)
        }
      }
    }
    this.previousBattery = current
  }

  private async fireBatteryThreshold(rule: RuleRow, trigger: Extract<RuleTrigger, { type: 'battery' }>, triggerIndex: number, threshold: BatteryThreshold, current: BatterySnapshot, repeated: boolean): Promise<void> {
    const runtimeVariables: Partial<VariableContext> = {
      'battery.percent': current.percent,
      'battery.minutes': current.minutesRemaining ?? 'unknown'
    }
    const variableContext = createVariableContext(rule, this.clock.now(), runtimeVariables)
    const alert = resolveActionVariables({ type: 'notify', title: threshold.alert.title ?? rule.name, text: threshold.alert.message }, this.deps.settings.getAll().userVariables, variableContext) as Extract<import('../../shared/types/domain').RuleAction, { type: 'notify' }>
    const options: NotificationOptions = {
      ...this.deps.settings.getAll().notifications,
      ...rule.notification_override,
      sound: threshold.alert.sound,
      urgency: threshold.alert.urgency,
      quietHours: threshold.alert.quietHours,
      buttons: ['snooze']
    }
    const message = `${repeated ? 'Battery reminder' : 'Battery trigger'}: ${alert.text}`
    this.deps.notifyAction(message, { title: alert.title, buttons: ['snooze'], ruleId: rule.id, notificationOptions: options })
    this.deps.activity.log({
      rule_id: rule.id, rule_name: rule.name, event: 'trigger', result: 'info',
      message: `${repeated ? 'Repeated' : 'Fired'} battery ${threshold.event} alert at ${current.percent}%${current.minutesRemaining === null ? '' : `, about ${current.minutesRemaining} minutes remaining`}`
    })
    if (!repeated) {
      const triggerMessage = `Battery ${threshold.event}: ${alert.text}`
      const matched = this.registry.triggers.matches(trigger, {
        type: 'battery', thresholdId: threshold.id, event: threshold.event,
        percent: current.percent, minutesRemaining: current.minutesRemaining, pluggedIn: current.pluggedIn
      })
      if (matched) await this.runForTrigger(rule, triggerIndex, triggerMessage, runtimeVariables)
    }
  }
}

function modeAsRule(mode: ModeRow): RuleRow {
  return {
    schema_version: mode.schema_version,
    id: mode.id,
    name: mode.name,
    enabled: true,
    status: 'ok',
    trigger: { type: 'appOpens', exeName: '' },
    additional_triggers: [],
    trigger_combination: 'any',
    conditions: [],
    actions: mode.actions,
    undo_when_closed: true,
    reverse_close_mode: 'graceful',
    close_even_if_not_started: false,
    on_close_actions: [],
    run_if_already_open: false,
    approval_mode: 'automatic',
    priority: 0,
    notification_override: null,
    source: 'template',
    source_ref: mode.source_template_id,
    folder_id: null,
    tags: [],
    icon: null,
    color: null,
    pinned: false,
    sort_order: 0,
    consecutive_failures: 0,
    enabled_at: null,
    active_since: null,
    last_fired_at: null,
    created_at: mode.created_at,
    updated_at: mode.updated_at,
    deleted_at: null
  }
}

function batteryKey(ruleId: string, triggerIndex: number, thresholdId: string): string { return `${ruleId}:${triggerIndex}:${thresholdId}` }

function initialBatteryState(threshold: BatteryThreshold, snapshot: BatterySnapshot): { armed: boolean; nextRepeatAt: number | null } {
  const hysteresis = threshold.hysteresis ?? 5
  const dischargingGateInactive = threshold.onlyDischarging === true && snapshot.pluggedIn &&
    (threshold.event === 'below' || threshold.event === 'above')
  const armed = dischargingGateInactive || (threshold.event === 'below'
    ? snapshot.percent >= (threshold.percent ?? 0) + hysteresis
    : threshold.event === 'above'
      ? snapshot.percent <= (threshold.percent ?? 0) - hysteresis
      : threshold.event === 'pluggedIn'
        ? !snapshot.pluggedIn
        : threshold.event === 'unplugged'
          ? snapshot.pluggedIn
          : snapshot.percent < 100)
  return { armed, nextRepeatAt: null }
}

function batteryCrossing(threshold: BatteryThreshold, previous: BatterySnapshot, current: BatterySnapshot): boolean {
  if (threshold.event === 'below') return (previous.percent >= (threshold.percent ?? 0) && current.percent < (threshold.percent ?? 0)) ||
    (threshold.onlyDischarging === true && previous.pluggedIn && !current.pluggedIn && current.percent < (threshold.percent ?? 0))
  if (threshold.event === 'above') return (previous.percent < (threshold.percent ?? 0) && current.percent >= (threshold.percent ?? 0)) ||
    (threshold.onlyDischarging === true && previous.pluggedIn && !current.pluggedIn && current.percent >= (threshold.percent ?? 0))
  if (threshold.event === 'pluggedIn') return !previous.pluggedIn && current.pluggedIn
  if (threshold.event === 'unplugged') return previous.pluggedIn && !current.pluggedIn
  return false
}

function scheduleInPast(rule: RuleRow, now: Date): boolean {
  const t = rule.trigger
  if (t.type !== 'time' || t.mode !== 'once') return false
  return new Date(t.at).getTime() < now.getTime()
}

function samePath(left: string | null, right: string): boolean {
  return !!left && path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
}

function isAppTrigger(trigger: RuleTrigger | undefined): trigger is AppTrigger {
  return trigger?.type === 'appOpens' || trigger?.type === 'appCloses'
}

function ruleTriggers(rule: RuleRow): RuleTrigger[] {
  return [rule.trigger, ...(rule.additional_triggers ?? [])]
}

function appStateKey(rule: RuleRow, triggerIndex = 0, trigger: AppTrigger = rule.trigger as AppTrigger): string {
  return `${rule.id}:${triggerIndex}:${JSON.stringify(trigger)}`
}
