import type { RuleRow } from '../../shared/types/domain'
import { ProcessWatcher } from './watcher.service'
import { RuleRunner } from './runner.service'
import { isTimeDue } from '../utils/time-scheduler'
import { detectCycle } from '../utils/loop-guard'
import type { ActivityRepository, OwnedProcessRepository, RuleRepository, SettingsRepository } from './repositories.service'

export interface EngineDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  settings: SettingsRepository
  /** Explicit `notify` action from a rule (spec §6.5): always shown. */
  notifyAction: (text: string) => void
  /** A rule run completed successfully (spec §6.7). */
  onRuleFired: (ruleId: string, ruleName: string, message: string) => void
  /** A rule run failed; later actions were skipped (spec §6.7). */
  onRuleFailed: (ruleId: string, ruleName: string, message: string, suggestedFix: string | null) => void
  /** Rule paused by loop guard or repeated failures (spec §6.8). */
  onRulePaused: (ruleId: string, ruleName: string, message: string) => void
  onStateChange: (state: 'running' | 'allPaused') => void
}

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

  constructor(private deps: EngineDeps) {
    this.watcher = new ProcessWatcher({ checkInterval: 1000, closeDelaySeconds: 3 })
    this.runner = new RuleRunner({
      rules: deps.rules,
      owned: deps.owned,
      activity: deps.activity,
      watcher: this.watcher,
      notify: (text) => deps.notifyAction(text),
      onRulePaused: (ruleId, ruleName, message) => deps.onRulePaused(ruleId, ruleName, message),
      onRuleFired: (ruleId, ruleName, message) => deps.onRuleFired(ruleId, ruleName, message),
      onRuleFailed: (ruleId, ruleName, message, fix) => deps.onRuleFailed(ruleId, ruleName, message, fix)
    })
    this.watcher.on((kind: 'open' | 'close', exeName: string) => void this.onProcessEvent(kind, exeName))
  }

  /** Startup recovery (spec §6.2). */
  async start(): Promise<void> {
    const settings = this.deps.settings.getAll()
    this.watcher.start(settings.checkInterval, settings.closeDelay)
    await this.watcher.tick()

    if (settings.allRulesPaused) {
      this.running = false
      this.deps.onStateChange('allPaused')
    } else {
      this.running = true
      this.deps.onStateChange('running')
    }

    const rules = this.deps.rules.list()
    for (const rule of rules) {
      if (!rule.enabled) continue
      if (rule.trigger.type === 'appOpens') {
        const exeName = rule.trigger.exeName.toLowerCase()
        if (this.watcher.isRunning(exeName)) {
          if (rule.run_if_already_open) {
            void this.runner.run(rule, `Relay started while ${rule.trigger.exeName} was already open`)
          } else {
            this.deps.rules.update(rule.id, { activeSince: Date.now() })
          }
        }
      }
    }

    // Delete owned-process records whose executable is not running (spec §6.2).
    for (const rec of this.deps.owned.listAll()) {
      if (!this.watcher.isRunning(rec.exe_name.toLowerCase())) {
        this.deps.owned.deleteForRule(rec.rule_id)
      }
    }

    this.schedTimer = setInterval(() => this.evaluateSchedules(), 1000)
  }

  async stop(): Promise<void> {
    this.running = false
    this.runner.stop()
    if (this.schedTimer) {
      clearInterval(this.schedTimer)
      this.schedTimer = null
    }
    await this.watcher.stop()
  }

  setPaused(paused: boolean): void {
    this.running = !paused
    this.deps.onStateChange(paused ? 'allPaused' : 'running')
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

  async updateIntervals(): Promise<void> {
    const s = this.deps.settings.getAll()
    this.watcher.updateIntervals(s.checkInterval, s.closeDelay)
  }

  /** Re-apply startup-recovery logic when a rule is created enabled or re-enabled (spec §6.2). */
  async refreshStartupRecoveryForRule(rule: RuleRow): Promise<void> {
    if (!rule.enabled || rule.trigger.type !== 'appOpens') return
    const exeName = rule.trigger.exeName.toLowerCase()
    if (this.watcher.isRunning(exeName)) {
      if (rule.run_if_already_open) {
        void this.runner.run(rule, `${rule.trigger.exeName} was already open when the rule was enabled`)
      } else {
        this.deps.rules.update(rule.id, { activeSince: Date.now() })
      }
    }
  }

  /** Cycle check used by IPC save/enable (spec §6.8). */
  checkLoopOnSave(candidate: RuleRow, all: RuleRow[]): string | null {
    const cycle = detectCycle([...all.filter((r) => r.id !== candidate.id), candidate])
    return cycle ? cycle.description : null
  }

  private async onProcessEvent(kind: 'open' | 'close', exeName: string): Promise<void> {
    if (!this.running) return
    const rules = this.deps.rules.list().filter((r) => r.enabled && r.trigger.type !== 'time')
    const matching = rules.filter((r) => r.trigger.type !== 'time' && r.trigger.exeName.toLowerCase() === exeName)
    // Rules fired by the same event run sequentially in creation order (spec §6.3).
    for (const rule of matching) {
      if (!this.running) return
      if (kind === 'open' && rule.trigger.type === 'appOpens') {
        void (await this.runner.run(rule, `${exeName} opened`))
      } else if (kind === 'close' && rule.trigger.type === 'appCloses') {
        void (await this.runner.run(rule, `${exeName} closed`))
      }
    }
    // Reverse behavior: an appOpens rule's watched app closed.
    if (kind === 'close') {
      for (const rule of rules) {
        if (rule.trigger.type === 'appOpens' && rule.trigger.exeName.toLowerCase() === exeName && rule.undo_when_closed) {
          await this.runner.reverseForRule(rule)
        }
      }
    }
  }

  /** Time triggers: evaluate once per second; missed schedules are skipped (spec §6.4). */
  private evaluateSchedules(): void {
    if (!this.running) return
    const now = new Date()
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`
    if (minuteKey === this.lastMinuteKey) return

    const rules = this.deps.rules.list().filter((r) => r.enabled && r.trigger.type === 'time')
    const newMinute = this.lastMinuteKey !== null
    this.lastMinuteKey = minuteKey
    if (!newMinute) return // first tick after start: skip to avoid running schedules that fired while off

    for (const rule of rules) {
      const last = rule.last_fired_at
      if (rule.trigger.type === 'time' && isTimeDue(rule.trigger, now, last)) {
        // 'once' triggers fire exactly once per persisted lastFiredAt.
        void this.runner.run(rule, `Scheduled time reached (${describeSchedule(rule)})`)
      } else if (rule.trigger.type === 'time' && rule.trigger.mode === 'once' && scheduleInPast(rule, now) && rule.last_fired_at === null) {
        this.deps.rules.update(rule.id, { lastFiredAt: 0 })
        this.deps.activity.log({ rule_id: rule.id, rule_name: rule.name, event: 'trigger', result: 'skipped', message: `Missed schedule skipped: ${describeSchedule(rule)} was in the past` })
      }
    }
  }
}

function describeSchedule(rule: RuleRow): string {
  const t = rule.trigger
  if (t.type !== 'time') return ''
  if (t.mode === 'once') return `once at ${t.at}`
  if (t.mode === 'daily') return `daily at ${t.time}`
  return `weekly on ${t.weekdays.join(', ')} at ${t.time}`
}

function scheduleInPast(rule: RuleRow, now: Date): boolean {
  const t = rule.trigger
  if (t.type !== 'time' || t.mode !== 'once') return false
  return new Date(t.at).getTime() < now.getTime()
}
