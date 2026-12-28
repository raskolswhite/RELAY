import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { RuleRunner } from '../../../../src/main/services/runner.service'
import { Engine } from '../../../../src/main/services/engine.service'
import { ProcessWatcher } from '../../../../src/main/services/watcher.service'
import { detectCycle } from '../../../../src/main/utils/loop-guard'
import { openDatabaseAt, closeDatabase, resetTestState } from '../../../../src/main/services/database.service'
import { RuleRepository, OwnedProcessRepository, ActivityRepository, SettingsRepository } from '../../../../src/main/services/repositories.service'
import type { RuleAction, RuleRow } from '../../../../src/shared/types/domain'

/**
 * Runner/engine event emission (spec §6.7 failure handling, §6.8 loop protection).
 * Uses an in-memory SQLite database; no Electron imports, no watcher timers.
 */

/** Missing but well-formed executable -> runCommand fails before spawning anything. */
const FAILING_ACTION: RuleAction = { type: 'runCommand', exePath: 'C:\\missing\\relay-failure-probe.exe', args: [], windowMode: 'normal', runAsAdmin: false }
/** notify succeeds immediately and only invokes the injected callback. */
const SUCCEEDING_ACTION: RuleAction = { type: 'notify', text: 'hello' }

interface Emitted {
  fired: { ruleId: string; ruleName: string; message: string }[]
  failed: { ruleId: string; ruleName: string; message: string; fix: string | null }[]
  paused: { ruleId: string; ruleName: string; message: string }[]
  notified: string[]
}

function capture(): Emitted {
  return { fired: [], failed: [], paused: [], notified: [] }
}

describe('engine runner events', () => {
  let rules: RuleRepository
  let owned: OwnedProcessRepository
  let activity: ActivityRepository
  let emitted: Emitted

  beforeEach(() => {
    resetTestState()
    const db = openDatabaseAt(':memory:')
    rules = new RuleRepository(db)
    owned = new OwnedProcessRepository(db)
    activity = new ActivityRepository(db)
    emitted = capture()
  })

  afterEach(() => {
    closeDatabase()
  })

  function makeRule(actions: RuleAction[], name = 'Rule'): RuleRow {
    return rules.create({
      name,
      enabled: true,
      trigger: { type: 'appOpens', exeName: 'watched.exe', exePath: null, displayName: null },
      actions,
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })
  }

  function makeRunner(): RuleRunner {
    return new RuleRunner({
      rules,
      owned,
      activity,
      watcher: new ProcessWatcher({ checkInterval: 1000, closeDelaySeconds: 3 }),
      notify: (text) => emitted.notified.push(text),
      onRulePaused: (ruleId, ruleName, message) => emitted.paused.push({ ruleId, ruleName, message }),
      onRuleFired: (ruleId, ruleName, message) => emitted.fired.push({ ruleId, ruleName, message }),
      onRuleFailed: (ruleId, ruleName, message, fix) => emitted.failed.push({ ruleId, ruleName, message, fix })
    })
  }

  it('emits onRuleFired with rule id, name and trigger message on a successful run', async () => {
    const rule = makeRule([SUCCEEDING_ACTION])
    const runner = makeRunner()

    const ok = await runner.run(rule, 'watched.exe opened')

    expect(ok).toBe(true)
    expect(emitted.fired).toEqual([{ ruleId: rule.id, ruleName: 'Rule', message: 'watched.exe opened' }])
    expect(emitted.failed).toHaveLength(0)
    expect(emitted.paused).toHaveLength(0)
    expect(emitted.notified).toEqual(['hello'])
    expect(rules.get(rule.id)?.status).toBe('ok')
    expect(rules.get(rule.id)?.consecutive_failures).toBe(0)
    expect(rules.get(rule.id)?.last_fired_at).not.toBeNull()
  })

  it('emits onRuleFailed with the failed action message and null suggested fix', async () => {
    const rule = makeRule([FAILING_ACTION])
    const runner = makeRunner()

    const ok = await runner.run(rule, 'watched.exe opened')

    expect(ok).toBe(false)
    expect(emitted.fired).toHaveLength(0)
    expect(emitted.failed).toHaveLength(1)
    expect(emitted.failed[0].ruleId).toBe(rule.id)
    expect(emitted.failed[0].ruleName).toBe('Rule')
    expect(emitted.failed[0].message).toContain('Program file not found')
    expect(emitted.failed[0].fix).toBeNull()
    expect(rules.get(rule.id)?.status).toBe('errored')
    expect(rules.get(rule.id)?.consecutive_failures).toBe(1)
  })

  it('skips later actions after a failure and reports only the first failure detail', async () => {
    const rule = makeRule([FAILING_ACTION, SUCCEEDING_ACTION])
    const runner = makeRunner()

    await runner.run(rule, 'trigger')

    expect(emitted.failed).toHaveLength(1)
    expect(emitted.notified).toHaveLength(0) // notify was skipped, not executed
    const skipped = activity.list(1, 50).entries.filter((e) => e.result === 'skipped')
    expect(skipped.length).toBe(1)
  })

  it('retries the selected action, then continues after its configured failure', async () => {
    const rule = makeRule([
      { ...FAILING_ACTION, execution: { retryCount: 1, failurePolicy: 'continue' } },
      SUCCEEDING_ACTION
    ])
    const runner = makeRunner()

    expect(await runner.run(rule, 'retry harness')).toBe(false)
    expect(emitted.notified).toEqual(['hello'])
    const entries = activity.list(1, 50).entries
    expect(entries.filter((entry) => entry.action_type === 'runCommand' && entry.result === 'failed')).toHaveLength(2)
    expect(entries.filter((entry) => entry.message.startsWith('Retrying action'))).toHaveLength(1)
  })

  it('times out an action and honors AbortSignal for a wait before continuing', async () => {
    const rule = makeRule([
      { type: 'wait', seconds: 5, execution: { timeoutMs: 100, failurePolicy: 'continue' } },
      SUCCEEDING_ACTION
    ])
    const runner = makeRunner()

    expect(await runner.run(rule, 'timeout harness')).toBe(false)
    expect(emitted.notified).toEqual(['hello'])
    expect(activity.list(1, 50).entries.some((entry) => entry.message.includes('timed out after 100 ms'))).toBe(true)
  })

  it('logs an actionable failure when a runtime-only placeholder is unavailable', async () => {
    const rule = makeRule([{ type: 'notify', text: 'PID {trigger.pid}' }])
    const runner = makeRunner()

    expect(await runner.run(rule, 'manual run')).toBe(false)
    expect(emitted.failed[0].message).toContain('Placeholder {trigger.pid} is not available for this run')
    expect(activity.list(1, 20).entries.some((entry) => entry.suggested_fix?.includes('rule preview'))).toBe(true)
  })

  it('emits no fired/failed events for test runs', async () => {
    const good = makeRule([SUCCEEDING_ACTION], 'Good')
    const bad = makeRule([FAILING_ACTION], 'Bad')
    const runner = makeRunner()

    expect(await runner.run(good, 'test', true)).toBe(true)
    expect(await runner.run(bad, 'test', true)).toBe(false)

    expect(emitted.fired).toHaveLength(0)
    expect(emitted.failed).toHaveLength(0)
    expect(rules.get(good.id)?.last_fired_at).toBeNull()
    expect(rules.get(bad.id)?.consecutive_failures).toBe(0)
  })

  it('pauses the rule via onRulePaused after 3 consecutive failures', async () => {
    const rule = makeRule([FAILING_ACTION])
    const runner = makeRunner()

    await runner.run(rule, 'trigger')
    await runner.run(rule, 'trigger')
    await runner.run(rule, 'trigger')

    // First two failures report via onRuleFailed; the third pauses instead.
    expect(emitted.failed).toHaveLength(2)
    expect(emitted.paused).toHaveLength(1)
    expect(emitted.paused[0].ruleId).toBe(rule.id)
    expect(emitted.paused[0].message).toContain('failed 3 times in a row')
    const after = rules.get(rule.id)
    expect(after?.status).toBe('paused')
    expect(after?.enabled).toBe(false)
  })

  it('pauses the rule when it fires more than 5 times in 60 seconds', async () => {
    const rule = makeRule([SUCCEEDING_ACTION])
    const runner = makeRunner()

    for (let i = 0; i < 6; i++) {
      await runner.run(rule, `fire ${i}`)
    }

    expect(emitted.fired).toHaveLength(5) // sixth fire is blocked by the guard
    expect(emitted.paused).toHaveLength(1)
    expect(emitted.paused[0].message).toContain('more than 5 times in 60 seconds')
    expect(rules.get(rule.id)?.status).toBe('paused')
  })
})

describe('engine wiring', () => {
  let rules: RuleRepository
  let owned: OwnedProcessRepository
  let activity: ActivityRepository
  let settings: SettingsRepository

  beforeEach(() => {
    resetTestState()
    const db = openDatabaseAt(':memory:')
    rules = new RuleRepository(db)
    owned = new OwnedProcessRepository(db)
    activity = new ActivityRepository(db)
    settings = new SettingsRepository(db)
  })

  afterEach(() => {
    closeDatabase()
  })

  it('forwards runner fired/failed/paused callbacks to EngineDeps', async () => {
    const fired: string[] = []
    const failed: string[] = []
    const paused: string[] = []
    const engine = new Engine({
      rules,
      owned,
      activity,
      settings,
      notifyAction: () => undefined,
      onRuleFired: (_ruleId, ruleName, message) => fired.push(`${ruleName}: ${message}`),
      onRuleFailed: (_ruleId, ruleName, message) => failed.push(`${ruleName}: ${message}`),
      onRulePaused: (_ruleId, ruleName, message) => paused.push(`${ruleName}: ${message}`),
      onStateChange: () => undefined
    })

    const good = rules.create({
      name: 'Good',
      enabled: true,
      trigger: { type: 'appOpens', exeName: 'watched.exe', exePath: null, displayName: null },
      actions: [{ type: 'notify', text: 'ping' }],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })
    const bad = rules.create({
      name: 'Bad',
      enabled: true,
      trigger: { type: 'appOpens', exeName: 'watched.exe', exePath: null, displayName: null },
      actions: [FAILING_ACTION],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })

    await engine.getRunner().run(good, 'watched.exe opened')
    await engine.getRunner().run(bad, 'watched.exe opened')

    expect(fired).toEqual(['Good: watched.exe opened'])
    expect(failed).toHaveLength(1)
    expect(failed[0]).toContain('Program file not found')
    expect(paused).toHaveLength(0)
  })
})

describe('loop guard (spec §6.8)', () => {
  function rule(name: string, actions: RuleAction[], watches: string, type: 'appOpens' | 'appCloses'): RuleRow {
    return {
      schema_version: 6,
      id: name,
      name,
      enabled: true,
      status: 'ok',
      trigger: { type, exeName: watches, exePath: null, displayName: null },
      actions,
      undo_when_closed: false,
      reverse_close_mode: 'graceful',
      close_even_if_not_started: false,
      on_close_actions: [],
      run_if_already_open: false,
      approval_mode: 'automatic',
      priority: 0,
      notification_override: null,
      source: 'manual',
      source_ref: null,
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
      created_at: 0,
      updated_at: 0,
      deleted_at: null
    }
  }

  it('detects a mutual start cycle', () => {
    // A starts b.exe (which B watches opening); B starts a.exe (which A watches opening).
    const a = rule('A', [{ type: 'startApp', exePath: 'C:\\b.exe', windowMode: 'normal', runAsAdmin: false }], 'a.exe', 'appOpens')
    const b = rule('B', [{ type: 'startApp', exePath: 'C:\\a.exe', windowMode: 'normal', runAsAdmin: false }], 'b.exe', 'appOpens')

    const cycle = detectCycle([a, b])

    expect(cycle).not.toBeNull()
    expect(cycle?.hasCycle).toBe(true)
    expect(cycle?.description).toContain('A')
    expect(cycle?.description).toContain('B')
  })

  it('accepts rules that cannot cycle', () => {
    const a = rule('A', [{ type: 'startApp', exePath: 'C:\\b.exe', windowMode: 'normal', runAsAdmin: false }], 'a.exe', 'appOpens')
    const b = rule('B', [{ type: 'startApp', exePath: 'C:\\c.exe', windowMode: 'normal', runAsAdmin: false }], 'b.exe', 'appOpens')

    expect(detectCycle([a, b])).toBeNull()
  })

  it('ignores runCommand edges (spec §6.8)', () => {
    const a = rule('A', [{ type: 'runCommand', exePath: 'C:\\b.exe', args: [], windowMode: 'normal', runAsAdmin: false }], 'a.exe', 'appOpens')
    const b = rule('B', [{ type: 'startApp', exePath: 'C:\\a.exe', windowMode: 'normal', runAsAdmin: false }], 'b.exe', 'appOpens')

    expect(detectCycle([a, b])).toBeNull()
  })
})
