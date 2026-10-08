import type { RuleRow, RuleAction, CloseAppAction, StartAppAction } from '../../shared/types/domain'
import type { ProcessWatcher, SnapshotProcess } from './watcher.service'
import type { ActivityRepository, OwnedProcessRepository, RuleRepository } from './repositories.service'
import {
  executeCloseApp,
  executeNotify,
  executeRunCommand,
  executeStartApp,
  executeWait,
  type ActionContext
} from './actions.service'

export interface RunnerDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  watcher: ProcessWatcher
  notify: (text: string) => void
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

  constructor(private deps: RunnerDeps) {}

  stop(): void {
    this.running = false
  }

  isRunning(ruleId: string): boolean {
    return this.runningRules.has(ruleId)
  }

  recordFire(ruleId: string): void {
    const now = Date.now()
    const arr = (this.fireTimes.get(ruleId) ?? []).filter((t) => now - t < 60000)
    arr.push(now)
    this.fireTimes.set(ruleId, arr)
  }

  violatesRuntimeGuard(ruleId: string): boolean {
    return (this.fireTimes.get(ruleId) ?? []).length > 5
  }

  async run(rule: RuleRow, triggerMessage: string, isTest = false): Promise<boolean> {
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
    try {
      const ctx = this.makeContext(rule.id, isTest)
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
      let failed = false
      for (let i = 0; i < rule.actions.length; i++) {
        const action = rule.actions[i]
        if (failed) {
          this.deps.activity.log({
            rule_id: rule.id,
            rule_name: rule.name,
            event: 'action',
            action_type: action.type,
            result: 'skipped',
            message: `Skipped after an earlier action failed`,
            is_test: isTest
          })
          continue
        }
        const ok = await this.executeAction(action, ctx)
        if (!ok) failed = true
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
        } else {
          this.deps.rules.resetFailures(rule.id)
          this.deps.rules.update(rule.id, { status: 'ok', lastFiredAt: Date.now() })
          if (!isTest) this.deps.onRuleFired(rule.id, rule.name, triggerMessage)
        }
      }
      return !failed
    } finally {
      this.runningRules.delete(rule.id)
    }
  }

  private pauseRule(rule: RuleRow, message: string): void {
    this.deps.rules.update(rule.id, { status: 'paused', enabled: false })
    this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'failed', message })
    this.deps.onRulePaused(rule.id, rule.name, message)
  }

  private async executeAction(action: RuleAction, ctx: ActionContext): Promise<boolean> {
    switch (action.type) {
      case 'startApp':
        return executeStartApp(action, ctx)
      case 'closeApp':
        return executeCloseApp(action, ctx)
      case 'runCommand':
        return executeRunCommand(action, ctx)
      case 'wait':
        await executeWait(action)
        return true
      case 'notify':
        executeNotify(action, ctx)
        return true
    }
  }

  private makeContext(ruleId: string, isTest: boolean): ActionContext {
    return {
      ruleId,
      isTest,
      watcher: this.deps.watcher,
      ownedRepo: this.deps.owned,
      notify: (text) => this.deps.notify(text),
      log: (entry) => this.deps.activity.log({ ...entry, rule_id: ruleId, rule_name: ruleNameOf(this.deps.rules, ruleId), is_test: isTest }),
      waitForOpen: (exe, timeoutMs) => waitForCondition(() => this.deps.watcher.isRunning(exe), timeoutMs),
      waitForClosed: (exe, timeoutMs) => waitForCondition(() => !this.deps.watcher.isRunning(exe), timeoutMs)
    }
  }

  /**
   * Reverse behavior (spec §6.6): on trigger-app close, undo owned processes in
   * reverse start order, optionally close unstarted startApp targets, run
   * onCloseActions, then delete owned records.
   */
  async reverseForRule(rule: RuleRow): Promise<void> {
    if (rule.trigger.type !== 'appOpens' || !rule.undo_when_closed) return
    const owned = this.deps.owned.listForRule(rule.id)
    const ctx = this.makeContext(rule.id, false)
    const ordered = [...owned].reverse()
    for (const rec of ordered) {
      const closeAction: CloseAppAction = {
        type: 'closeApp',
        exeName: rec.exe_name,
        mode: rule.reverse_close_mode,
        runAsAdmin: false
      }
      await executeCloseApp(closeAction, ctx)
    }
    if (rule.close_even_if_not_started) {
      const ownedNames = new Set(owned.map((o) => o.exe_name.toLowerCase()))
      for (const a of rule.actions) {
        if (a.type === 'startApp') {
          const name = exeNameOf(a.exePath)
          if (!ownedNames.has(name.toLowerCase())) {
            await executeCloseApp({ type: 'closeApp', exeName: name, mode: rule.reverse_close_mode, runAsAdmin: (a as StartAppAction).runAsAdmin }, ctx)
          }
        }
      }
    }
    for (const action of rule.on_close_actions) {
      await this.executeAction(action, ctx)
    }
    this.deps.owned.deleteForRule(rule.id)
    this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'rule', result: 'info', message: `Reversed actions for ${rule.name} (app closed)` })
  }
}

function ruleNameOf(rules: RuleRepository, id: string): string {
  return rules.get(id)?.name ?? id
}

function exeNameOf(p: string): string {
  return p.replace(/^.*[\\/]/, '')
}

function waitForCondition(check: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now()
    const timer = setInterval(() => {
      if (check()) {
        clearInterval(timer)
        resolve(true)
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        resolve(false)
      }
    }, 250)
  })
}

export type { SnapshotProcess }
