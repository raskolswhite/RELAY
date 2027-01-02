import { afterEach, describe, expect, it } from 'vitest'
import { openDatabaseAt, closeDatabase, resetTestState } from '../../../../src/main/services/database.service'
import { RuleRepository, OwnedProcessRepository, ActivityRepository, SettingsRepository } from '../../../../src/main/services/repositories.service'
import { Engine } from '../../../../src/main/services/engine.service'
import { parseProcessMetadata, parseUwpAppIdMap, ProcessWatcher, type ProcessEventSource, type SnapshotProcess } from '../../../../src/main/services/watcher.service'
import type { Clock } from '../../../../src/main/services/clock.service'
import type { AppTrigger } from '../../../../src/shared/types/domain'

describe('watcher app matching', () => {
  afterEach(() => closeDatabase())

  it('parses cached Store app executable-to-AUMID associations', () => {
    const appIds = parseUwpAppIdMap('[{"path":"C:\\\\WindowsApps\\\\Game.exe","appId":"Publisher.Game_123!Main"}]')
    expect(appIds.get('c:\\windowsapps\\game.exe')).toBe('Publisher.Game_123!Main')
    expect(parseUwpAppIdMap('{invalid')).toEqual(new Map())
  })

  it('parses Windows process path and command-line metadata', () => {
    const metadata = parseProcessMetadata('[{"pid":123,"path":"C:\\\\Apps\\\\Demo.exe","cmd":"\\"C:\\\\Apps\\\\Demo.exe\\" --work"}]')
    expect(metadata.get(123)).toEqual({
      path: 'C:\\Apps\\Demo.exe',
      commandLine: '"C:\\Apps\\Demo.exe" --work'
    })
    expect(parseProcessMetadata('{"pid":456,"path":"C:\\\\Apps\\\\Solo.exe","cmd":null}').get(456)).toEqual({
      path: 'C:\\Apps\\Solo.exe',
      commandLine: null
    })
    expect(parseProcessMetadata('not-json')).toEqual(new Map())
  })

  it('fires on the first matching instance and the last matching close, even when the exe name has another path', async () => {
    resetTestState()
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const owned = new OwnedProcessRepository(db)
    const activity = new ActivityRepository(db)
    const settings = new SettingsRepository(db)
    settings.update({ checkInterval: 10_000, closeDelay: 1 })
    let snapshot: SnapshotProcess[] = []
    let now = 10_000
    const clock: Clock = { now: () => new Date(now), nowMs: () => now }
    const watcher = new ProcessWatcher({
      checkInterval: 10_000,
      closeDelaySeconds: 1,
      snapshotProvider: async () => snapshot,
      clock
    })
    const fired: string[] = []
    const triggerMatch = { mode: 'path' as const, pattern: 'C:\\Apps\\A\\app.exe' }
    for (const [type, text] of [['appOpens', 'opened'], ['appCloses', 'closed']] as const) {
      rules.create({
        name: text,
        enabled: true,
        trigger: { type, exeName: 'app.exe', exePath: 'C:\\Apps\\A\\app.exe', match: triggerMatch },
        actions: [{ type: 'notify', text }],
        undoWhenClosed: false,
        reverseCloseMode: 'graceful',
        closeEvenIfNotStarted: false,
        onCloseActions: [],
        runIfAlreadyOpen: false,
        source: 'manual'
      })
    }
    const engine = new Engine({
      rules,
      owned,
      activity,
      settings,
      watcher,
      clock,
      notifyAction: (text) => fired.push(text),
      onRuleFired: (_id, _name, message) => fired.push(message),
      onRuleFailed: () => undefined,
      onRulePaused: () => undefined,
      onStateChange: () => undefined
    })

    await engine.start()
    const appA = { name: 'app.exe', path: 'C:\\Apps\\A\\app.exe', pid: 1 }
    const appB = { name: 'app.exe', path: 'C:\\Apps\\B\\app.exe', pid: 2 }
    snapshot = [appA]
    now += 1
    await watcher.tick(now)
    await settleEngineEvents()
    snapshot = [appA, appB]
    now += 1
    await watcher.tick(now)
    await settleEngineEvents()
    expect(fired.filter((message) => message === 'opened')).toHaveLength(1)

    snapshot = [appB]
    now += 1
    await watcher.tick(now)
    now += 1000
    await watcher.tick(now)
    await settleEngineEvents()

    expect(fired.filter((message) => message === 'closed')).toHaveLength(1)
    expect(fired.filter((message) => message === 'opened')).toHaveLength(1)
    await engine.stop()
  })

  it('keeps recurring process monitoring dormant until an enabled app trigger needs it', async () => {
    resetTestState()
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const owned = new OwnedProcessRepository(db)
    const activity = new ActivityRepository(db)
    const settings = new SettingsRepository(db)
    let snapshot: SnapshotProcess[] = []
    let snapshotCalls = 0
    let eventStarts = 0
    let eventStops = 0
    let eventListener: (() => void) | null = null
    const eventSource: ProcessEventSource = {
      start: (onChange) => { eventStarts += 1; eventListener = onChange },
      stop: () => { eventStops += 1; eventListener = null },
      isActive: () => eventListener !== null
    }
    const watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: 3,
      snapshotProvider: async () => { snapshotCalls += 1; return snapshot },
      eventSource
    })
    const fired: string[] = []
    const engine = new Engine({
      rules, owned, activity, settings, watcher,
      notifyAction: (text) => fired.push(text),
      onRuleFired: (_id, _name, message) => fired.push(message),
      onRuleFailed: () => undefined,
      onRulePaused: () => undefined,
      onStateChange: () => undefined
    })

    await engine.start()
    expect(snapshotCalls).toBe(1)
    expect(eventStarts).toBe(0)

    snapshot = [{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 41 }]
    const rule = rules.create({
      name: 'App rule', enabled: true,
      trigger: { type: 'appOpens', exeName: 'app.exe' },
      actions: [{ type: 'notify', text: 'fired' }], undoWhenClosed: false,
      reverseCloseMode: 'graceful', closeEvenIfNotStarted: false, onCloseActions: [],
      runIfAlreadyOpen: false, source: 'manual'
    })
    await engine.refreshRuleSubscriptions()
    await engine.refreshStartupRecoveryForRule(rule)
    expect(eventStarts).toBe(1)
    await watcher.tick()
    await settleEngineEvents()
    expect(fired).toEqual([])

    rules.update(rule.id, { enabled: false })
    await engine.refreshRuleSubscriptions()
    expect(eventStops).toBe(1)
    await engine.stop()
  })

  it('ignores an app that closes before its minimum-open duration, then fires after the duration', async () => {
    const fixture = makeAppEngine({ type: 'appOpens', exeName: 'app.exe', minimumOpenSeconds: 5 })
    await fixture.engine.start()
    fixture.setSnapshot([{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 10 }])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()
    expect(fixture.fired).toHaveLength(0)

    fixture.advance(2000)
    fixture.setSnapshot([])
    await fixture.watcher.tick(fixture.now())
    fixture.flushSchedules()
    await settleEngineEvents()
    expect(fixture.fired).toHaveLength(0)
    expect(fixture.activity.list(1, 20).entries.some((entry) => entry.message.includes('closed before staying open for 5 seconds'))).toBe(true)

    fixture.advance(1000)
    await fixture.watcher.tick(fixture.now())
    fixture.setSnapshot([{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 11 }])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    fixture.advance(5000)
    fixture.flushSchedules()
    await settleEngineEvents()
    expect(fixture.fired.filter((message) => message === 'fired')).toHaveLength(1)
    await fixture.engine.stop()
  })

  it('blocks another automatic app run during cooldown and records the remaining delay', async () => {
    const fixture = makeAppEngine({ type: 'appOpens', exeName: 'app.exe', cooldownSeconds: 10 })
    await fixture.engine.start()
    fixture.setSnapshot([{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 20 }])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()
    expect(fixture.fired.filter((message) => message === 'fired')).toHaveLength(1)

    fixture.setSnapshot([])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    fixture.advance(1000)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()
    fixture.setSnapshot([{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 21 }])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()

    expect(fixture.fired.filter((message) => message === 'fired')).toHaveLength(1)
    expect(fixture.activity.list(1, 30).entries.some((entry) => entry.message.includes('Cooldown blocked this run'))).toBe(true)
    await fixture.engine.stop()
  })

  it('does not fire an app-close trigger for a launch shorter than its minimum-open duration', async () => {
    const fixture = makeAppEngine({ type: 'appCloses', exeName: 'app.exe', minimumOpenSeconds: 5 })
    await fixture.engine.start()
    fixture.setSnapshot([{ name: 'app.exe', path: 'C:\\Apps\\app.exe', pid: 30 }])
    fixture.advance(1)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()

    fixture.advance(2000)
    fixture.setSnapshot([])
    await fixture.watcher.tick(fixture.now())
    fixture.advance(1000)
    await fixture.watcher.tick(fixture.now())
    await settleEngineEvents()

    expect(fixture.fired.filter((message) => message === 'fired')).toHaveLength(0)
    expect(fixture.activity.list(1, 20).entries.some((entry) => entry.message.includes('open for less than 5 seconds'))).toBe(true)
    await fixture.engine.stop()
  })
})

function makeAppEngine(trigger: AppTrigger) {
  resetTestState()
  const db = openDatabaseAt(':memory:')
  const rules = new RuleRepository(db)
  const owned = new OwnedProcessRepository(db)
  const activity = new ActivityRepository(db)
  const settings = new SettingsRepository(db)
  settings.update({ checkInterval: 10_000, closeDelay: 1 })
  let snapshot: SnapshotProcess[] = []
  let now = 10_000
  const clock: Clock = { now: () => new Date(now), nowMs: () => now }
  const watcher = new ProcessWatcher({ checkInterval: 10_000, closeDelaySeconds: 1, snapshotProvider: async () => snapshot, clock })
  const fired: string[] = []
  rules.create({
    name: 'App rule', enabled: true, trigger,
    actions: [{ type: 'notify', text: 'fired' }], undoWhenClosed: false,
    reverseCloseMode: 'graceful', closeEvenIfNotStarted: false, onCloseActions: [],
    runIfAlreadyOpen: false, source: 'manual'
  })
  const engine = new Engine({
    rules, owned, activity, settings, watcher, clock,
    notifyAction: (text) => fired.push(text),
    onRuleFired: (_id, _name, message) => fired.push(message),
    onRuleFailed: () => undefined, onRulePaused: () => undefined, onStateChange: () => undefined
  })
  return {
    activity, watcher, engine, fired,
    now: () => now,
    advance: (milliseconds: number) => { now += milliseconds },
    setSnapshot: (next: SnapshotProcess[]) => { snapshot = next },
    flushSchedules: () => (engine as unknown as { evaluateSchedules: () => void }).evaluateSchedules()
  }
}

function settleEngineEvents(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20))
}
