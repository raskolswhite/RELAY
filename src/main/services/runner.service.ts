import type { RuleRow, RuleAction, CloseAppAction, StartAppAction } from '../../shared/types/domain'
import type { AutomationRegistry } from '../../shared/registries'
import type { ProcessWatcher, SnapshotProcess } from './watcher.service'
import type { ActivityRepository, AskSuppressionRepository, OwnedProcessRepository, RuleRepository, UndoSnapshotRepository } from './repositories.service'
import { randomUUID } from 'node:crypto'
import { currentBootId, processArguments } from './recovery.service'
import type { Clock } from './clock.service'
import { systemClock } from './clock.service'
import { automationRegistry, joinArgs, type ActionContext, type PlatformActionActions } from './actions.service'
import type { AppGroup, RuleCondition, UserVariable } from '../../shared/types/domain'
import { createVariableContext, resolveActionVariables, type VariableContext } from './variables.service'
import { ActionTargetLocks } from './action-locks.service'
import { actionTarget } from './conflicts.service'
import type { NotificationChoice } from './notification.service'
import type { ElevationRequest, ElevationResult } from './elevation-helper.service'
import { matchesAppSelector } from '../../shared/utils/app-matching'

export interface RunnerDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  watcher: ProcessWatcher
  notify: (text: string, options?: { title?: string; buttons?: import('../../shared/types/domain').NotificationButton[]; ruleId?: string }) => void
  registry?: AutomationRegistry<ActionContext>
  clock?: Clock
  userVariables?: () => UserVariable[]
  appGroups?: () => AppGroup[]
  askSuppressions?: AskSuppressionRepository
  undoSnapshots?: UndoSnapshotRepository
  bootId?: string
  maxUndoAgeHours?: () => number
  confirmRule?: (rule: RuleRow, appKey: string) => Promise<NotificationChoice>
  confirmForceClose?: (exeName: string) => Promise<boolean>
  elevatedOperation?: (request: ElevationRequest, signal?: AbortSignal) => Promise<ElevationResult>
  networkActionsEnabled?: () => boolean
  platformActions?: PlatformActionActions
  conditionsSatisfied?: (conditions: RuleCondition[], combination: 'any' | 'all') => Promise<boolean>
  changeMode?: (modeId: string, active: boolean) => Promise<boolean>
  executePluginAction?: (action: import('../../shared/types/domain').PluginAction, context: ActionContext) => Promise<import('../../shared/types/domain').PluginExecutionResult>
  onRulePaused: (ruleId: string, ruleName: string, message: string) => void
  onRuleFired: (ruleId: string, ruleName: string, message: string) => void
  onRuleFailed: (ruleId: string, ruleName: string, message: string, suggestedFix: string | null) => void
}

/** A run executes actions strictly in order; the first failure stops the run and logs the rest as skipped (spec §6.7). */
export class RuleRunner {
  private runningRules = new Set<string>()
  /** Runtime guard: fire timestamps per rule for the 5-in-60s check (spec §6.8). */
  private fireTimes = new Map<string, number[]>()
  private running = true
  private readonly registry: AutomationRegistry<ActionContext>
  private readonly clock: Clock
  private readonly targetLocks = new ActionTargetLocks()
  private readonly snoozedRuns = new Set<NodeJS.Timeout>()
  private readonly pendingSnoozes = new Map<string, { rule: RuleRow; triggerMessage: string }>()
  private readonly activeControllers = new Map<string, AbortController>()
  private readonly bootId: string

  constructor(private deps: RunnerDeps) {
    this.registry = deps.registry ?? automationRegistry
    this.clock = deps.clock ?? systemClock
    this.bootId = deps.bootId ?? currentBootId()
  }

  stop(): void {
    this.running = false
    this.abortActiveRuns()
    for (const timer of this.snoozedRuns) clearTimeout(timer)
    this.snoozedRuns.clear()
  }

  setPaused(paused: boolean, abortActive = false): void {
    this.running = !paused
    if (paused && abortActive) this.abortActiveRuns()
    if (!paused) {
      for (const [ruleId, pending] of this.pendingSnoozes) {
        this.pendingSnoozes.delete(ruleId)
        const latest = this.deps.rules.get(ruleId)
        if (latest?.enabled) void this.run(latest, `Snoozed run resumed: ${pending.triggerMessage}`)
      }
    }
  }

  private abortActiveRuns(): void {
    for (const controller of this.activeControllers.values()) controller.abort(new Error('Stopped by Relay safety control'))
  }

  isRunning(ruleId: string): boolean {
    return this.runningRules.has(ruleId)
  }

  recordFire(ruleId: string): void {
    const now = this.clock.nowMs()
    const arr = (this.fireTimes.get(ruleId) ?? []).filter((t) => now - t < 60000)
    arr.push(now)
    this.fireTimes.set(ruleId, arr)
  }

  violatesRuntimeGuard(ruleId: string): boolean {
    return (this.fireTimes.get(ruleId) ?? []).length > 5
  }

  async run(rule: RuleRow, triggerMessage: string, isTest = false, runtimeVariables: Partial<VariableContext> = {}, skipApproval = false): Promise<boolean> {
    if (!this.running) return false
    if (this.runningRules.has(rule.id)) {
      this.deps.activity.log({
        rule_id: rule.id,
        rule_name: rule.name,
        event: 'rule',
        result: 'skipped',
        message: `Run skipped: ${rule.name} is already running`,
        is_test: isTest
      })
      return false
    }
    this.recordFire(rule.id)
    if (this.violatesRuntimeGuard(rule.id)) {
      this.pauseRule(rule, `${rule.name} ran more than 5 times in 60 seconds and was paused`)
      return false
    }
    this.runningRules.add(rule.id)
    const runStartedAt = this.clock.nowMs()
    const runController = new AbortController()
    this.activeControllers.set(rule.id, runController)
    try {
      const ctx = this.makeContext(rule, isTest, runtimeVariables, runController.signal)
      // Capture the first failed action's detail for the failure notification.
      let failure: { message: string; fix: string | null } | null = null
      const log = ctx.log
      ctx.log = (entry) => {
        if (entry.result === 'failed' && !failure) {
          failure = { message: entry.message, fix: entry.suggested_fix ?? null }
        }
        log(entry)
      }
      this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'trigger', result: 'info', message: triggerMessage, is_test: isTest })
      if (!isTest && !skipApproval && rule.approval_mode === 'ask') {
        const appKey = askAppKey(rule)
        if (!this.deps.askSuppressions?.isSuppressed(appKey, this.clock.nowMs())) {
          const choice = await this.deps.confirmRule?.(rule, appKey)
          if (choice?.suppressForApp) this.deps.askSuppressions?.suppress(appKey, this.clock.nowMs() + 30 * 24 * 60 * 60 * 1000)
          if (!choice || choice.choice === 'skip' || choice.choice === 'stop' || choice.choice === 'undo') {
            this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'skipped', message: `Ask-first skipped ${rule.name}` })
            return true
          }
          if (choice.choice === 'snooze') {
            this.snooze(rule, triggerMessage)
            this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'skipped', message: `Snoozed ${rule.name} for 5 minutes` })
            return true
          }
        }
      }
      let failed = false
      let skipRemaining = false
      for (let i = 0; i < rule.actions.length; i++) {
        const action = rule.actions[i]
        if (skipRemaining || ctx.stopRequested || ctx.signal?.aborted) {
          this.deps.activity.log({
            rule_id: rule.id,
            rule_name: rule.name,
            event: 'action',
            action_type: action.type,
            result: 'skipped',
            message: ctx.signal?.aborted ? 'Stopped after Relay paused or stopped the run' : `Skipped after the previous action failed`,
            is_test: isTest
          })
          continue
        }
        const ok = await this.executeAction(action, ctx, i)
        if (!ok) {
          failed = true
          skipRemaining = (action.execution?.failurePolicy ?? 'stop') !== 'continue'
        }
      }
      if (!isTest) {
        if (failed) {
          const failures = this.deps.rules.incrementFailures(rule.id)
          this.deps.rules.update(rule.id, { status: 'errored' })
          if (failures >= 3) {
            this.pauseRule(rule, `${rule.name} failed 3 times in a row and was paused`)
          } else {
            const detail = failure as { message: string; fix: string | null } | null
            this.deps.onRuleFailed(
              rule.id,
              rule.name,
              detail ? detail.message : `${rule.name} failed`,
              detail ? detail.fix : null
            )
          }
        } else if (!runController.signal.aborted) {
          this.deps.rules.resetFailures(rule.id)
          this.deps.rules.update(rule.id, { status: 'ok', lastFiredAt: this.clock.nowMs() })
          this.deps.onRuleFired(rule.id, rule.name, triggerMessage)
        }
        const result = runController.signal.aborted ? 'skipped' : failed ? 'failed' : 'success'
        this.deps.activity.log({
          rule_id: rule.id,
          rule_name: rule.name,
          event: 'rule',
          result,
          message: runController.signal.aborted ? `Run stopped by Relay safety control` : failed ? `${rule.name} completed with a failure` : `${rule.name} completed successfully`,
          duration_ms: Math.max(0, this.clock.nowMs() - runStartedAt)
        })
      }
      return !failed && !runController.signal.aborted
    } finally {
      this.runningRules.delete(rule.id)
      this.activeControllers.delete(rule.id)
    }
  }

  private pauseRule(rule: RuleRow, message: string): void {
    this.deps.rules.update(rule.id, { status: 'paused', enabled: false })
    this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'failed', message })
    this.deps.onRulePaused(rule.id, rule.name, message)
  }

  private snooze(rule: RuleRow, triggerMessage: string, minutes = 5): void {
    const timer = setTimeout(() => {
      this.snoozedRuns.delete(timer)
      const latest = this.deps.rules.get(rule.id)
      if (!latest?.enabled) return
      if (this.running) void this.run(latest, `Snoozed run resumed: ${triggerMessage}`)
      else this.pendingSnoozes.set(rule.id, { rule: latest, triggerMessage })
    }, minutes * 60 * 1000)
    this.snoozedRuns.add(timer)
  }

  snoozeRule(ruleId: string, triggerMessage = 'Snoozed from a notification', minutes = 5): boolean {
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return false
    const rule = this.deps.rules.get(ruleId)
    if (!rule?.enabled) return false
    this.snooze(rule, triggerMessage, minutes)
    return true
  }

  private async executeAction(action: RuleAction, ctx: ActionContext, actionIndex = -1, snapshotBefore = true): Promise<boolean> {
    if (action.type === 'closeApp' && action.appGroupId) {
      const group = ctx.appGroups.find((item) => item.id === action.appGroupId)
      if (!group) {
        ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: `App group ${action.appGroupId} no longer exists` })
        return false
      }
      const processNames = [...new Set(ctx.watcher.getAllProcesses().filter((process) => group.selectors.some((selector) => matchesAppSelector(selector, {
        name: process.name, path: process.path, windowTitle: process.windowTitle, commandLine: process.commandLine, appId: process.appId
      }, ctx.appGroups))).map((process) => process.name))]
      if (!processNames.length) {
        ctx.log({ event: 'action', action_type: 'closeApp', result: 'skipped', message: `No running apps matched the ${group.name} group` })
        return true
      }
      for (const exeName of processNames) {
        const closed = await this.executeAction({ ...action, exeName, appGroupId: undefined }, ctx, actionIndex, snapshotBefore)
        if (!closed) return false
      }
      return true
    }
    if (!this.registry.actions.has(action.type)) {
      ctx.log({
        event: 'action',
        action_type: action.type,
        result: 'failed',
        message: `No action handler registered for "${action.type}"`
      })
      return false
    }
    ctx.actionIndex = actionIndex
    let resolved: RuleAction
    try {
      resolved = ctx.resolveAction(action)
    } catch (error) {
      ctx.log({
        event: 'action',
        action_type: action.type,
        result: 'failed',
        message: error instanceof Error ? error.message : String(error),
        suggested_fix: 'Check the rule preview and make sure its trigger provides every runtime placeholder'
      })
      return false
    }
    const target = actionTarget(resolved)
    if (this.targetLocks.isBusy(target)) {
      ctx.log({ event: 'action', action_type: resolved.type, result: 'info', message: `Waiting for a conflicting action to finish on ${target?.replace(/^[^:]+:/, '') ?? 'the same target'}` })
    }
    return this.targetLocks.run(target, ctx.priority, async () => {
      const snapshot = snapshotBefore ? this.captureCloseSnapshot(resolved, actionIndex, ctx) : null
      const retryCount = action.execution?.retryCount ?? 0
      for (let attempt = 0; attempt <= retryCount; attempt++) {
        let result: import('../../shared/registries').ActionExecutionResult
        try {
          result = await this.executeWithTimeout(resolved, ctx, action.execution?.timeoutMs)
        } catch (error) {
          ctx.log({ event: 'action', action_type: action.type, result: 'failed', message: error instanceof Error ? error.message : String(error) })
          result = { ok: false }
        }
        if (result.ok) {
          if (snapshotBefore && !ctx.isTest && result.undoToken !== undefined && this.deps.undoSnapshots) {
            let reversible = false
            try { reversible = this.registry.actions.simulate(resolved).reversible } catch { /* no undo record without a valid simulation contract */ }
            if (reversible) this.captureActionUndoSnapshot(resolved, actionIndex, result.undoToken, ctx)
          }
          return true
        }
        if (attempt < retryCount) {
          ctx.log({ event: 'action', action_type: action.type, result: 'info', message: `Retrying action (${attempt + 1} of ${retryCount})` })
        }
      }
      if (snapshot) {
        const currentPids = new Set(ctx.watcher.getProcesses((resolved as CloseAppAction).exeName).map((process) => process.pid))
        const before = snapshot.state['processes'] as Array<{ pid: number }>
        const closed = before.filter((process) => !currentPids.has(process.pid))
        if (closed.length) this.deps.undoSnapshots?.updateState(snapshot.id, { ...snapshot.state, processes: closed })
        else this.deps.undoSnapshots?.delete(snapshot.id)
      }
      return false
    })
  }

  private captureCloseSnapshot(action: RuleAction, actionIndex: number, ctx: ActionContext) {
    if (ctx.isTest || action.type !== 'closeApp' || !this.deps.undoSnapshots) return null
    const processes = ctx.watcher.getProcesses(action.exeName)
    if (processes.length === 0) return null
    return this.deps.undoSnapshots.create({
      id: randomUUID(),
      rule_id: ctx.ruleId,
      action_index: actionIndex,
      action_type: action.type,
      captured_at: this.clock.nowMs(),
      boot_id: this.bootId,
      state: {
        processes: processes.map((process) => ({
          pid: process.pid,
          path: process.path,
          args: processArguments(process.commandLine, process.path),
          windowMode: 'normal',
          runAsAdmin: action.runAsAdmin
        }))
      }
    })
  }

  private captureActionUndoSnapshot(action: RuleAction, actionIndex: number, token: unknown, ctx: ActionContext): void {
    this.deps.undoSnapshots?.create({
      id: randomUUID(),
      rule_id: ctx.ruleId,
      action_index: actionIndex,
      action_type: action.type,
      captured_at: this.clock.nowMs(),
      boot_id: this.bootId,
      state: { kind: 'action', action, token }
    })
  }

  private async executeNestedActions(actions: RuleAction[], ctx: ActionContext): Promise<boolean> {
    if ((ctx.actionDepth ?? 0) >= 8) {
      ctx.log({ event: 'action', action_type: 'flowAction', result: 'failed', message: 'Nested flow depth exceeded the safe limit of 8.' })
      return false
    }
    const previousDepth = ctx.actionDepth ?? 0
    ctx.actionDepth = previousDepth + 1
    try {
      for (const action of actions) {
        if (ctx.signal?.aborted || ctx.stopRequested) return !ctx.signal?.aborted
        const actionIndex = ctx.nextNestedActionIndex ?? 0
        ctx.nextNestedActionIndex = actionIndex + 1
        const ok = await this.executeAction(action, ctx, actionIndex)
        if (!ok && (action.execution?.failurePolicy ?? 'stop') !== 'continue') return false
      }
      return true
    } finally {
      ctx.actionDepth = previousDepth
    }
  }

  private async executeWithTimeout(action: RuleAction, ctx: ActionContext, timeoutMs?: number | null): Promise<import('../../shared/registries').ActionExecutionResult> {
    // The command runner owns both its timeout and process-tree shutdown. A
    // second runner timer at the same deadline could return before child exit.
    if (!timeoutMs || action.type === 'runCommand') return this.registry.actions.execute(action as never, ctx)
    const controller = new AbortController()
    const onParentAbort = (): void => controller.abort(ctx.signal?.reason)
    if (ctx.signal?.aborted) onParentAbort()
    else ctx.signal?.addEventListener('abort', onParentAbort, { once: true })
    const timedContext = { ...ctx, signal: controller.signal }
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<import('../../shared/registries').ActionExecutionResult>((resolve) => {
      timer = setTimeout(() => {
        ctx.log({ event: 'action', action_type: action.type, result: 'failed', message: `Action timed out after ${timeoutMs} ms` })
        resolve({ ok: false })
        controller.abort()
      }, timeoutMs)
    })
    try {
      return await Promise.race([this.registry.actions.execute(action as never, timedContext), timeout])
    } finally {
      if (timer) clearTimeout(timer)
      ctx.signal?.removeEventListener('abort', onParentAbort)
    }
  }

  private makeContext(rule: RuleRow, isTest: boolean, runtimeVariables: Partial<VariableContext> = {}, signal?: AbortSignal): ActionContext {
    const ruleId = rule.id
    const variableContext = createVariableContext(rule, this.clock.now(), runtimeVariables)
    const context: ActionContext = {
      ruleId,
      ruleName: rule.name,
      triggerApp: String(variableContext['trigger.app']),
      priority: rule.priority ?? 0,
      actionIndex: -1,
      recordOwnership: true,
      bootId: this.bootId,
      isTest,
      signal,
      platformActions: this.deps.platformActions,
      nextNestedActionIndex: rule.actions.length,
      watcher: this.deps.watcher,
      appGroups: this.deps.appGroups?.() ?? [],
      ownedRepo: this.deps.owned,
      resolveAction: (action) => resolveActionVariables(action, this.deps.userVariables?.() ?? [], variableContext),
      setRuntimeVariable: (name, value) => { (variableContext as unknown as Record<string, string | number>)[name] = value },
      executeActions: (actions) => this.executeNestedActions(actions, context),
      conditionsSatisfied: (conditions, combination) => this.deps.conditionsSatisfied?.(conditions, combination) ?? Promise.resolve(false),
      runAnotherRule: async (otherRuleId) => {
        const otherRule = this.deps.rules.get(otherRuleId)
        if (!otherRule?.enabled || !this.running) return false
        return this.run(otherRule, `Started by flow in ${rule.name}`)
      },
      changeMode: (modeId, active) => this.deps.changeMode?.(modeId, active) ?? Promise.resolve(false),
      executePluginAction: this.deps.executePluginAction,
      confirmForceClose: (exeName) => this.deps.confirmForceClose?.(exeName) ?? Promise.resolve(false),
      elevatedOperation: (request, signal) => this.deps.elevatedOperation?.(request, signal) ?? Promise.resolve({ ok: false, message: 'Administrator helper is unavailable.' }),
      networkActionsEnabled: this.deps.networkActionsEnabled?.() ?? false,
      notify: (text, options) => this.deps.notify(text, { ...options, ruleId }),
      log: (entry) => this.deps.activity.log({ ...entry, rule_id: ruleId, rule_name: ruleNameOf(this.deps.rules, ruleId), is_test: isTest }),
      waitForOpen: (exe, timeoutMs) => waitForCondition(() => this.deps.watcher.isRunning(exe), timeoutMs, () => this.clock.nowMs()),
      waitForClosed: (exe, timeoutMs) => waitForCondition(() => !this.deps.watcher.isRunning(exe), timeoutMs, () => this.clock.nowMs())
    }
    return context
  }

  /** Restore saved state in reverse action order when the trigger app closes. */
  async reverseForRule(rule: RuleRow): Promise<void> {
    if (rule.trigger.type !== 'appOpens' || (!rule.undo_when_closed && rule.on_close_actions.length === 0)) return
    const ctx = this.makeContext(rule, false)
    const owned = this.deps.owned.listForRule(rule.id)
    const snapshots = this.deps.undoSnapshots?.listForRule(rule.id).filter((snapshot) =>
      snapshot.boot_id === this.bootId && this.clock.nowMs() - snapshot.captured_at <= (this.deps.maxUndoAgeHours?.() ?? 168) * 60 * 60 * 1000
    ) ?? []
    const actionSnapshots = snapshots.filter((snapshot) => snapshot.state['kind'] === 'action')
    const undoActionSnapshot = async (snapshot: (typeof actionSnapshots)[number]): Promise<void> => {
      const action = snapshot.state['action'] as RuleAction | undefined
      if (!action || !this.registry.actions.has(action.type)) return
      const result = await this.registry.actions.undo(action as never, ctx, snapshot.state['token'])
      ctx.log({ event: 'action', action_type: action.type, result: result.status === 'undone' || result.status === 'notNeeded' ? 'success' : result.status === 'failed' ? 'failed' : 'skipped', message: result.message, suggested_fix: result.suggestedFix })
      if (result.status === 'undone' || result.status === 'notNeeded') this.deps.undoSnapshots?.delete(snapshot.id)
    }
    const ownedIndex = (record: (typeof owned)[number]): number => record.action_index >= 0
      ? record.action_index
      : rule.actions.findIndex((action) => 'exePath' in action && typeof action.exePath === 'string' && action.exePath.toLowerCase() === record.exe_path.toLowerCase())

    if (rule.undo_when_closed) {
      for (const snapshot of actionSnapshots.filter((candidate) => candidate.action_index >= rule.actions.length).sort((a, b) => b.action_index - a.action_index || b.captured_at - a.captured_at)) {
        await undoActionSnapshot(snapshot)
      }
      for (let index = rule.actions.length - 1; index >= 0; index--) {
      const action = rule.actions[index]
      ctx.actionIndex = index

      if (action.type === 'startApp' || action.type === 'runCommand') {
        for (const record of owned.filter((candidate) => ownedIndex(candidate) === index).reverse()) {
          const current = this.deps.watcher.getProcesses(record.exe_name)
          if (current.length === 0) {
            this.deps.owned.delete(record)
            continue
          }
          if (!current.some((process) => process.path && process.path.toLowerCase() === record.exe_path.toLowerCase())) {
            ctx.log({ event: 'action', action_type: 'closeApp', result: 'skipped', message: `Kept ${record.exe_name} running because its current path differs from Relay's saved path` })
            continue
          }
          let undone = false
          if (action.type === 'startApp' && this.registry.actions.has('startApp')) {
            const result = await this.registry.actions.undo(action, ctx, { ownedProcess: record, closeMode: rule.reverse_close_mode })
            undone = result.status === 'undone'
          } else {
            undone = await this.executeAction({ type: 'closeApp', exeName: record.exe_name, mode: rule.reverse_close_mode, runAsAdmin: action.type === 'startApp' ? action.runAsAdmin : false }, ctx, index, false)
          }
          if (undone) this.deps.owned.delete(record)
        }
      } else if (action.type === 'closeApp') {
        const snapshot = snapshots.find((candidate) => candidate.action_index === index && candidate.action_type === 'closeApp')
        if (!snapshot) continue
        const captured = snapshot.state['processes'] as Array<{ pid: number; path: string | null; args?: string[]; windowMode?: 'normal' | 'minimized' | 'hidden'; runAsAdmin?: boolean }> | undefined
        let restored = true
        for (const process of [...(captured ?? [])].reverse()) {
          if (!process.path) {
            restored = false
            ctx.log({ event: 'action', action_type: 'startApp', result: 'failed', message: `Could not restore ${action.exeName}; Windows did not provide its executable path` })
            continue
          }
          const exeName = exeNameOf(process.path)
          if (this.deps.watcher.getProcesses(exeName).some((current) => current.path?.toLowerCase() === process.path!.toLowerCase())) continue
          const restoreContext = { ...ctx, recordOwnership: false }
          const startAction: StartAppAction = {
            type: 'startApp',
            exePath: process.path,
            args: joinArgs(process.args ?? []),
            windowMode: process.windowMode ?? 'normal',
            runAsAdmin: process.runAsAdmin ?? action.runAsAdmin
          }
          const started = await this.registry.actions.execute(startAction as never, restoreContext)
          restored = restored && started.ok
        }
        if (restored) this.deps.undoSnapshots?.delete(snapshot.id)
      }
      for (const snapshot of actionSnapshots.filter((candidate) => candidate.action_index === index).sort((a, b) => b.captured_at - a.captured_at)) {
        await undoActionSnapshot(snapshot)
      }
      }
    }
    if (rule.undo_when_closed && rule.close_even_if_not_started) {
      const ownedNames = new Set(owned.map((o) => o.exe_name.toLowerCase()))
      for (const a of rule.actions) {
        if (a.type === 'startApp') {
          const name = exeNameOf(a.exePath)
          if (!ownedNames.has(name.toLowerCase())) {
            await this.executeAction({ type: 'closeApp', exeName: name, mode: rule.reverse_close_mode, runAsAdmin: a.runAsAdmin }, ctx, -1, false)
          }
        }
      }
    }
    for (let i = 0; i < rule.on_close_actions.length; i++) {
      await this.executeAction(rule.on_close_actions[i], ctx, rule.actions.length + i, false)
    }
    this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'info', message: `Reversed actions for ${rule.name} (app closed)` })
  }

  /** Undo all persisted action snapshots for panic/Stop Everything, independent of trigger type. */
  async undoPendingForRule(ruleId: string): Promise<number> {
    const rule = this.deps.rules.getAny(ruleId)
    if (!rule || !this.deps.undoSnapshots) return 0
    const maxAge = (this.deps.maxUndoAgeHours?.() ?? 168) * 60 * 60 * 1000
    const snapshots = this.deps.undoSnapshots.listForRule(ruleId)
      .filter((snapshot) => snapshot.boot_id === this.bootId && this.clock.nowMs() - snapshot.captured_at <= maxAge)
      .sort((a, b) => b.action_index - a.action_index || b.captured_at - a.captured_at)
    const ctx = this.makeContext(rule, false)
    let restored = 0
    for (const snapshot of snapshots) {
      if (snapshot.state['kind'] === 'action') {
        const action = snapshot.state['action'] as RuleAction | undefined
        if (!action || !this.registry.actions.has(action.type)) continue
        const result = await this.registry.actions.undo(action as never, ctx, snapshot.state['token'])
        ctx.log({ event: 'action', action_type: action.type, result: result.status === 'undone' || result.status === 'notNeeded' ? 'success' : result.status === 'failed' ? 'failed' : 'skipped', message: result.message, suggested_fix: result.suggestedFix })
        if (result.status === 'undone' || result.status === 'notNeeded') {
          this.deps.undoSnapshots.delete(snapshot.id)
          restored += 1
        }
        continue
      }
      if (snapshot.action_type !== 'closeApp') continue
      const action = rule.actions[snapshot.action_index]
      const processes = snapshot.state['processes'] as Array<{ path: string | null; args?: string[]; windowMode?: 'normal' | 'minimized' | 'hidden'; runAsAdmin?: boolean }> | undefined
      if (action?.type !== 'closeApp' || !processes?.length) continue
      let complete = true
      for (const process of [...processes].reverse()) {
        if (!process.path) { complete = false; continue }
        const exeName = exeNameOf(process.path)
        if (this.deps.watcher.getProcesses(exeName).some((current) => current.path?.toLowerCase() === process.path!.toLowerCase())) continue
        const startAction: StartAppAction = { type: 'startApp', exePath: process.path, args: joinArgs(process.args ?? []), windowMode: process.windowMode ?? 'normal', runAsAdmin: process.runAsAdmin ?? action.runAsAdmin }
        const result = await this.registry.actions.execute(startAction as never, { ...ctx, recordOwnership: false })
        complete = complete && result.ok
      }
      ctx.log({ event: 'action', action_type: 'closeApp', result: complete ? 'success' : 'failed', message: complete ? `Restored the processes closed by ${rule.name}` : `Could not restore every process closed by ${rule.name}` })
      if (complete) {
        this.deps.undoSnapshots.delete(snapshot.id)
        restored += 1
      }
    }
    return restored
  }
}

function ruleNameOf(rules: RuleRepository, id: string): string {
  return rules.get(id)?.name ?? id
}

function exeNameOf(p: string): string {
  return p.replace(/^.*[\\/]/, '')
}

function waitForCondition(check: () => boolean, timeoutMs: number, now: () => number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = now()
    const timer = setInterval(() => {
      if (check()) {
        clearInterval(timer)
        resolve(true)
      } else if (now() - started > timeoutMs) {
        clearInterval(timer)
        resolve(false)
      }
    }, 250)
  })
}

export type { SnapshotProcess }

function askAppKey(rule: RuleRow): string {
  return 'exeName' in rule.trigger ? `app:${rule.trigger.exeName.toLowerCase()}` : `rule:${rule.id}`
}
