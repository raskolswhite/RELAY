import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildFakeApp } from '../harness/fake-app'
import { AutomationHarness, waitForHarnessCondition } from '../harness/automation-harness'
import { ProcessWatcher } from '../../src/main/services/watcher.service'
import { createFakeProviders } from '../harness/fake-providers'
import { RuleHotkeyService } from '../../src/main/services/hotkeys.service'
import { automationRegistry } from '../../src/main/services/actions.service'
import { BUILT_IN_TEMPLATES, createBuiltInActivation } from '../../src/shared/registries/builtin-templates'
import { ImportedFileRepository } from '../../src/main/services/repositories.service'
import { ImportExportService } from '../../src/main/services/import-export.service'
import { activityEntriesToCsv } from '../../src/main/ipc/activity.ipc'
import { matchesCommandQuery } from '../../src/renderer/lib/command-search'

let harness: AutomationHarness | undefined
const temporaryDirectories: string[] = []

afterEach(async () => {
  await harness?.stop()
  harness = undefined
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

describe('master-guide automation harness', () => {
  it('G4-G8 reviews imports and packs, exports filtered Activity safely, and searches command palette entries', async () => {
    harness = new AutomationHarness()
    const directory = mkdtempSync(join(tmpdir(), 'relay-g-a4-'))
    temporaryDirectories.push(directory)
    const relayPath = join(directory, 'reviewed.relay.json')
    const packPath = join(directory, 'reviewed.relaypack')
    writeFileSync(relayPath, JSON.stringify({
      format: 'relay-rules', version: 10, schemaVersion: 10, appGroups: [], rules: [{
        schemaVersion: 10, name: 'Imported disabled', enabled: true,
        trigger: { type: 'appOpens', exeName: 'editor.exe' },
        actions: [{ type: 'notify', text: 'Imported rules stay off' }],
        undoWhenClosed: false, reverseCloseMode: 'graceful', closeEvenIfNotStarted: false,
        onCloseActions: [], runIfAlreadyOpen: false
      }]
    }), 'utf8')
    writeFileSync(packPath, JSON.stringify({
      format: 'relaypack', version: 1,
      contents: {
        rules: [], modes: [], templates: [],
        appGroups: [{ id: 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901', name: 'Editors', selectors: [{ mode: 'name', pattern: 'editor.exe' }] }],
        userVariables: []
      }
    }), 'utf8')
    const importer = new ImportExportService(harness.rules, new ImportedFileRepository(harness.database), join(directory, 'imports'), harness.settings)
    const review = importer.reviewFile(relayPath)
    expect(review.rules[0].enabledByDefault).toBe(false)
    const imported = await importer.importSelected(relayPath, [0], review.sha256)
    expect(harness.rules.get(imported.createdRuleIds[0])).toMatchObject({ enabled: false, name: 'Imported disabled' })

    const packReview = importer.reviewFile(packPath)
    expect(packReview.kind).toBe('relaypack')
    expect(packReview.packSummary).toMatchObject({ groups: 1, modes: 0, templates: 0, variables: 0 })

    harness.activity.log({ event: 'system', result: 'info', message: '=formula-safe Activity export' })
    const csv = activityEntriesToCsv(harness.activity.exportFiltered())
    expect(csv).toContain("'=formula-safe Activity export")
    expect(matchesCommandQuery('Open settings', 'Navigation', 'settings')).toBe(true)
    expect(matchesCommandQuery('Run · Daily rule', 'Enabled rule', 'disabled')).toBe(false)
  }, 15_000)

  it('G1-G3 and G10 persist organization and dashboard choices, pause and restore safely, and keep network features off', async () => {
    harness = new AutomationHarness()
    const folderId = 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901'
    harness.settings.update({ ruleFolders: [{ id: folderId, name: 'Daily' }], dashboardWidgets: ['rules', 'health'] })
    expect(harness.settings.getAll()).toMatchObject({
      ruleFolders: [{ id: folderId, name: 'Daily' }],
      dashboardWidgets: ['rules', 'health'],
      apiEnabled: false,
      apiToken: null,
      webhookEnabled: false
    })

    const organized = harness.createRule('Organized rule', [{ type: 'notify', text: 'organized' }])
    const reordered = harness.createRule('Second rule', [{ type: 'notify', text: 'second' }])
    harness.rules.update(organized.id, { folderId, tags: ['work', 'daily'], priority: 4 })
    harness.rules.setPinned(organized.id, true)
    harness.rules.reorder([reordered.id, organized.id])
    expect(harness.rules.get(organized.id)).toMatchObject({ folder_id: folderId, tags: ['work', 'daily'], priority: 4, pinned: true })
    expect(harness.rules.list().map((rule) => rule.id)).toEqual([reordered.id, organized.id])

    const reversible = harness.createRule('Panic restore', [{
      type: 'systemAction', operation: 'setTheme', value: 'dark'
    }], true)
    await harness.start()
    expect(harness.engine.pauseFor(60_000)).toBe(harness.settings.getAll().globalPauseUntil)
    expect(harness.settings.getAll().allRulesPaused).toBe(true)
    harness.engine.setPaused(false)
    harness.rules.update(reversible.id, { enabled: true })
    expect(await harness.engine.getRunner().run(reversible, 'G2 panic test')).toBe(true)
    expect(harness.platformActions.value('system:setTheme')).toBe('dark')

    const run = harness.engine.getRunner()
    expect(run.snoozeRule(reversible.id, 'G2 snooze test', 1)).toBe(true)
    expect(run.snoozeRule('missing-rule', 'G2 missing rule', 1)).toBe(false)
    const panic = await harness.engine.panic()
    expect(panic.restored).toBeGreaterThan(0)
    expect(harness.platformActions.value('system:setTheme', 'system')).toBe('system')
    expect(harness.settings.getAll().allRulesPaused).toBe(true)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('Stop Everything completed'))).toBe(true)
  }, 15_000)

  it('H3 restores pending state before uninstall without starting trigger sources', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Uninstall restore', [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }])
    harness.rules.update(rule.id, { enabled: true })
    await harness.start()

    await harness.engine.getRunner().run(harness.rules.get(rule.id)!, 'H3 uninstall restore')
    expect(harness.platformActions.value('system:setTheme')).toBe('dark')
    expect(harness.undoSnapshots.listForRule(rule.id)).toHaveLength(1)

    const result = await harness.engine.prepareUninstallRestore()

    expect(result).toEqual({ restored: 1, remaining: 0 })
    expect(harness.platformActions.value('system:setTheme', 'system')).toBe('system')
    expect(harness.settings.getAll().allRulesPaused).toBe(true)
    expect(harness.undoSnapshots.listForRule(rule.id)).toHaveLength(0)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('Uninstall restore completed'))).toBe(true)
  }, 10_000)

  it('F1-F4 previews and activates stacked modes, rebases the remaining mode, and keeps template defaults safe', async () => {
    harness = new AutomationHarness()
    await harness.start()
    const modes = harness.engine.getModesService()!
    const first = modes.create({ name: 'Base mode', description: 'Dark theme', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }] })
    const second = modes.create({ name: 'Overlay mode', description: 'Light theme', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'light' }] })
    const preview = modes.preview({ name: 'Preview only', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }] })
    expect(preview.steps[0].reversible).toBe(true)
    expect(harness.platformActions.effects).toHaveLength(0)

    expect(await harness.engine.setModeActive(first.id, true)).toBe(true)
    expect(harness.platformActions.value('system:setTheme')).toBe('dark')
    expect(await harness.engine.setModeActive(second.id, true)).toBe(true)
    expect(harness.platformActions.value('system:setTheme')).toBe('light')
    expect(await harness.engine.setModeActive(first.id, false)).toBe(true)
    expect(harness.engine.getActiveModeIds()).toEqual([second.id])
    expect(harness.platformActions.value('system:setTheme')).toBe('light')
    expect(await harness.engine.setModeActive(second.id, false)).toBe(true)
    expect(harness.platformActions.value('system:setTheme', 'system')).toBe('system')

    const start = createBuiltInActivation('work-start', { time: '08:30' }, ['reminder'], 'ask')
    expect(start.target).toBe('rule')
    if (start.target !== 'rule') throw new Error('Expected a rule template')
    expect(start.rule).toMatchObject({ enabled: true, approvalMode: 'ask', sourceRef: 'work-start' })
    const template = harness.rules.create(start.rule)
    expect(harness.rules.get(template.id)?.enabled).toBe(true)
    harness.rules.update(template.id, { enabled: false })
    expect(harness.rules.get(template.id)?.enabled).toBe(false)

    expect(BUILT_IN_TEMPLATES).toHaveLength(20)
    expect(BUILT_IN_TEMPLATES.find((item) => item.id === 'shutdown-after-heavy-task')?.defaultActions[0].enabled).toBe(false)
    expect(harness.activity.list(1, 100).entries.some((entry) => entry.message.includes('Activated mode Base mode'))).toBe(true)
    expect(harness.activity.list(1, 100).entries.some((entry) => entry.message.includes('Deactivated mode Base mode'))).toBe(true)
  }, 15_000)

  it('D4 catches up one recent schedule at startup and after resume', async () => {
    harness = new AutomationHarness()
    const startup = harness.createRule('Startup catch-up', [{ type: 'notify', text: 'startup catch-up' }])
    harness.rules.update(startup.id, {
      enabled: true,
      trigger: { type: 'time', mode: 'daily', time: '08:55', timeZone: 'UTC', catchUp: { enabled: true, maxAgeMinutes: 10 } }
    })
    const stale = harness.createRule('Stale schedule', [{ type: 'notify', text: 'stale schedule ran' }])
    harness.rules.update(stale.id, {
      enabled: true,
      trigger: { type: 'time', mode: 'daily', time: '08:30', timeZone: 'UTC', catchUp: { enabled: true, maxAgeMinutes: 10 } }
    })

    await harness.start()
    expect(harness.notifications).toEqual(['startup catch-up'])
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === stale.id && entry.message.includes('Catch-up run'))).toBe(false)

    const resumed = harness.createRule('Resume catch-up', [{ type: 'notify', text: 'resume catch-up' }])
    harness.rules.update(resumed.id, {
      enabled: true,
      trigger: { type: 'time', mode: 'daily', time: '09:05', timeZone: 'UTC', catchUp: { enabled: true, maxAgeMinutes: 10 } }
    })
    harness.providers.clock.advance(5 * 60_000)
    await harness.engine.recheckSchedules()
    expect(harness.notifications).toEqual(['startup catch-up', 'resume catch-up'])
  }, 10_000)

  it('D2 waits for every trigger in an all-group and logs a failed fire-time condition', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Combined triggers with Wi-Fi gate', [{ type: 'notify', text: 'both triggers passed' }])
    harness.rules.update(rule.id, {
      enabled: true,
      additionalTriggers: [{ type: 'appOpens', exeName: 'second.exe' }],
      triggerCombination: 'all',
      conditions: [{ type: 'wifi', connected: true, name: 'Relay Harness Wi-Fi' }]
    })
    await harness.start()

    await harness.fireOpen()
    expect(harness.notifications).toHaveLength(0)
    await harness.fireOpen('second.exe')
    await waitForHarnessCondition(() => harness!.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.message.includes('Condition blocked this run')))
    expect(harness.notifications).toHaveLength(0)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.message.includes('Condition blocked this run') && entry.message.includes('Relay Harness Wi-Fi'))).toBe(true)

    harness.providers.wifi.set({ connected: true, name: 'Relay Harness Wi-Fi' })
    await harness.fireClose('fake-trigger.exe')
    await harness.fireClose('second.exe')
    await harness.fireOpen()
    await harness.fireOpen('second.exe')
    await waitForHarnessCondition(() => harness!.notifications.length === 1)
    expect(harness.notifications).toEqual(['both triggers passed'])
    expect(harness.rules.get(rule.id)?.last_fired_at).not.toBeNull()
  }, 15_000)

  it('D1 matches app triggers and run conditions through a saved app group', async () => {
    harness = new AutomationHarness()
    const gameGroupId = 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901'
    harness.settings.update({ appGroups: [{
      id: gameGroupId, name: 'Games', selectors: [{ mode: 'name', pattern: 'game*.exe' }]
    }] })
    const rule = harness.createRule('Game group entry', [
      { type: 'closeApp', exeName: 'group.exe', appGroupId: gameGroupId, mode: 'graceful', runAsAdmin: false },
      { type: 'notify', text: 'game group matched' }
    ])
    harness.rules.update(rule.id, {
      enabled: true,
      trigger: { type: 'appOpens', exeName: 'group.exe', displayName: 'Games', match: { mode: 'group', pattern: gameGroupId } },
      conditions: [{ type: 'appRunning', running: true, app: { mode: 'group', pattern: gameGroupId } }]
    })
    await harness.start()

    await harness.fireOpen('game-night.exe')
    await waitForHarnessCondition(() => harness!.notifications.length === 1)

    expect(harness.notifications).toEqual(['game group matched'])
    expect(harness.providers.processes.isRunning('game-night.exe')).toBe(false)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.result === 'info' && entry.message.includes('game-night.exe opened'))).toBe(true)
  })

  it('D5 fires a trusted Wi-Fi system trigger through the injectable event source', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Trusted network entry', [{ type: 'notify', text: 'Connected to {wifi.name}' }])
    harness.rules.update(rule.id, {
      enabled: true,
      trigger: { type: 'systemEvent', event: 'wifiTrusted', trustedNetworkNames: ['Relay Harness Wi-Fi'] }
    })
    await harness.start()

    harness.systemEventSource.emit({ event: 'wifiTrusted', networkName: 'Relay Harness Wi-Fi' })
    await waitForHarnessCondition(() => harness!.notifications.length === 1)

    expect(harness.notifications).toEqual(['Connected to Relay Harness Wi-Fi'])
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.message.includes('System event: wifiTrusted'))).toBe(true)
  })

  it('D6 fires a stable file event with the file.path variable through the injectable folder source', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Report file arrived', [{ type: 'notify', text: 'Imported {file.path}' }])
    harness.rules.update(rule.id, {
      enabled: true,
      trigger: {
        type: 'fileEvent', folderPath: 'C:\\relay\\watch', events: ['created'], pattern: '*.json',
        recursive: true, stableForSeconds: 0, ignoreTemporary: true
      }
    })
    await harness.start()

    harness.fileEventSource.emit(rule.id, 0, 'created', 'C:\\relay\\watch\\daily.json')
    await waitForHarnessCondition(() => harness!.notifications.length === 1)

    expect(harness.notifications).toEqual(['Imported C:\\relay\\watch\\daily.json'])
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.message.includes('File created: C:\\relay\\watch\\daily.json'))).toBe(true)
  })

  it('D7 fires an enabled rule from its registered global hotkey and records the manual entry point', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Hotkey run', [{ type: 'notify', text: 'hotkey fired' }])
    harness.rules.update(rule.id, { enabled: true, hotkey: 'Ctrl+Alt+R' })
    await harness.start()
    const callbacks = new Map<string, () => void>()
    const hotkeys = new RuleHotkeyService({
      register: (accelerator, callback) => { callbacks.set(accelerator, callback); return true },
      unregister: (accelerator) => { callbacks.delete(accelerator) }
    }, harness.activity, (current, accelerator) => {
      void harness!.engine.getRunner().run(current, `Manual run from global hotkey ${accelerator}`)
    })
    hotkeys.sync(harness.rules.list())

    callbacks.get('Control+Alt+R')?.()
    await waitForHarnessCondition(() => harness!.notifications.length === 1)

    expect(harness.notifications).toEqual(['hotkey fired'])
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === rule.id && entry.message === 'Manual run from global hotkey Control+Alt+R')).toBe(true)
    hotkeys.dispose()
  })

  it('E1-E6 previews without effects, runs representative action families through A4, logs them, and reverses saved state', async () => {
    harness = new AutomationHarness()
    harness.providers.wifi.set({ connected: true, name: 'Relay test network' })
    const theme: import('../../src/shared/types/domain').SystemAction = { type: 'systemAction', operation: 'setTheme', value: 'dark' }
    const wifiRadio: import('../../src/shared/types/domain').SystemAction = { type: 'systemAction', operation: 'setWifi', target: 'Relay Test Wi-Fi', value: false }
    const refreshRate: import('../../src/shared/types/domain').SystemAction = { type: 'systemAction', operation: 'setRefreshRate', target: 'DISPLAY1', value: 120 }
    const preview = automationRegistry.actions.simulate(theme)
    expect(preview.description).toContain('dark')
    expect(automationRegistry.actions.simulate(wifiRadio).description).toContain('disabled')
    expect(automationRegistry.actions.simulate(refreshRate).description).toContain('120 Hz')
    expect(harness.platformActions.effects).toHaveLength(0)

    const rule = harness.createRule('Action pack integration', [
      theme,
      wifiRadio,
      refreshRate,
      { type: 'windowAction', operation: 'maximize' },
      { type: 'processAction', operation: 'setPriority', exeName: 'relay-test.exe', priority: 'high' },
      { type: 'fileWebAction', operation: 'clipboard', text: 'temporary clipboard value' },
      { type: 'promptAction', operation: 'choice', title: 'Continue?', text: 'Choose a response.', choices: ['yes', 'no'], resultVariable: 'answer' },
      { type: 'promptAction', operation: 'sendKeys', text: '{ENTER}', inputEnabled: true },
      {
        type: 'flowAction', operation: 'ifElse', combination: 'any',
        conditions: [{ type: 'wifi', connected: true, name: 'Relay test network' }, { type: 'acPower', connected: true }],
        thenActions: [{ type: 'notify', text: 'Flow selected {answer}' }],
        elseActions: [{ type: 'notify', text: 'Flow chose else' }]
      }
    ], true)
    harness.rules.update(rule.id, { enabled: true })
    await harness.start()

    await harness.fireOpen()
    try {
      await waitForHarnessCondition(() => harness!.platformActions.effects.length === 8)
    } catch (error) {
      const recent = harness.activity.list(1, 100).entries.filter((entry) => entry.rule_id === rule.id)
      throw new Error(`${error instanceof Error ? error.message : String(error)}; effects=${JSON.stringify(harness.platformActions.effects)}; failures=${JSON.stringify(harness.failures)}; activity=${JSON.stringify(recent.map(({ event, result, message }) => ({ event, result, message })))}`)
    }

    expect(harness.platformActions.value('system:setTheme')).toBe('dark')
    expect(harness.platformActions.value('system:setWifi:Relay Test Wi-Fi')).toBe('false')
    expect(harness.platformActions.value('system:setRefreshRate:DISPLAY1')).toBe('120')
    expect(harness.platformActions.value('clipboard')).toBe('temporary clipboard value')
    expect(harness.notifications).toContain('Flow selected yes')
    const actionEntries = harness.activity.list(1, 100).entries.filter((entry) => entry.rule_id === rule.id && entry.event === 'action')
    expect(actionEntries.filter((entry) => entry.result === 'success').length).toBeGreaterThanOrEqual(7)
    expect(actionEntries.some((entry) => entry.action_type === 'processAction' && entry.message.includes('Fake processAction'))).toBe(true)
    expect(actionEntries.some((entry) => entry.action_type === 'fileWebAction' && entry.message.includes('Fake fileWebAction'))).toBe(true)
    expect(actionEntries.some((entry) => entry.action_type === 'promptAction' && entry.message.includes('Fake promptAction'))).toBe(true)
    expect(actionEntries.some((entry) => entry.action_type === 'flowAction' && entry.result === 'success')).toBe(true)

    await harness.fireClose()
    await waitForHarnessCondition(() => harness!.undoSnapshots.listForRule(rule.id).length === 0)
    expect(harness.platformActions.value('system:setTheme', 'system')).toBe('system')
    expect(harness.platformActions.value('system:setWifi:Relay Test Wi-Fi', 'unchanged')).toBe('unchanged')
    expect(harness.platformActions.value('system:setRefreshRate:DISPLAY1', 'unchanged')).toBe('unchanged')
    expect(harness.platformActions.value('clipboard')).toBe('')
    expect(harness.activity.list(1, 100).entries.some((entry) => entry.rule_id === rule.id && entry.message.startsWith('Restored fake state'))).toBe(true)
  }, 15_000)

  it('E6 repeats nested actions, waits for conditions, runs another rule, tracks session modes, and stops the parent rule', async () => {
    harness = new AutomationHarness()
    harness.providers.wifi.set({ connected: true, name: 'Relay flow network' })
    const child = harness.createRule('Flow child rule', [{ type: 'notify', text: 'child rule ran' }])
    harness.rules.update(child.id, { enabled: true })
    const parent = harness.createRule('Flow control coverage', [
      { type: 'flowAction', operation: 'repeat', repeatCount: 2, thenActions: [{ type: 'notify', text: 'repeat body' }] },
      { type: 'flowAction', operation: 'waitUntil', conditions: [{ type: 'wifi', connected: true, name: 'Relay flow network' }], timeoutMs: 500, intervalMs: 100 },
      { type: 'flowAction', operation: 'enterMode', modeId: 'focus' },
      { type: 'flowAction', operation: 'ifElse', conditions: [{ type: 'modeActive', modeId: 'focus' }], thenActions: [{ type: 'notify', text: 'session mode active' }] },
      { type: 'flowAction', operation: 'runRule', ruleId: child.id },
      { type: 'flowAction', operation: 'leaveMode', modeId: 'focus' },
      { type: 'flowAction', operation: 'stop' },
      { type: 'notify', text: 'must not run after stop' }
    ])
    await harness.start()

    const result = await harness.engine.getRunner().run(parent, 'E6 fake-provider run')

    expect(result).toBe(true)
    expect(harness.notifications).toEqual(['repeat body', 'repeat body', 'session mode active', 'child rule ran'])
    expect(harness.engine.getActiveModeIds()).not.toContain('focus')
    const entries = harness.activity.list(1, 100).entries.filter((entry) => entry.rule_id === parent.id && entry.event === 'action')
    expect(entries.filter((entry) => entry.action_type === 'flowAction' && entry.result === 'success').length).toBe(7)
    expect(entries.some((entry) => entry.result === 'skipped' && entry.message.includes('after the previous action'))).toBe(true)
  }, 10_000)

  it('B1 retries failures, honors continue-on-failure, and records timeout outcomes', async () => {
    harness = new AutomationHarness()
    const continued = harness.createRule('Retry and continue', [
      { type: 'closeApp', exeName: 'missing.exe', mode: 'graceful', runAsAdmin: false, execution: { retryCount: 2, failurePolicy: 'continue' } },
      { type: 'notify', text: 'later action ran' }
    ])

    const result = await harness.engine.getRunner().run(continued, 'B1 harness run')

    expect(result).toBe(false)
    expect(harness.notifications).toEqual(['later action ran'])
    expect(harness.activity.list(1, 50).entries.filter((entry) => entry.rule_id === continued.id && entry.event === 'action' && entry.result === 'failed')).toHaveLength(3)
    expect(harness.activity.list(1, 50).entries.filter((entry) => entry.rule_id === continued.id && entry.message.startsWith('Retrying action'))).toHaveLength(2)

    const skipRest = harness.createRule('Skip remaining after failure', [
      { type: 'closeApp', exeName: 'missing.exe', mode: 'graceful', runAsAdmin: false, execution: { failurePolicy: 'skipRest' } },
      { type: 'notify', text: 'must be skipped' }
    ])
    expect(await harness.engine.getRunner().run(skipRest, 'skip-rest run')).toBe(false)
    expect(harness.notifications).not.toContain('must be skipped')
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === skipRest.id && entry.action_type === 'notify' && entry.result === 'skipped')).toBe(true)

    const timed = harness.createRule('Timed wait', [
      { type: 'wait', seconds: 5, execution: { timeoutMs: 100, failurePolicy: 'continue' } },
      { type: 'notify', text: 'ran after timeout' }
    ])
    await harness.engine.getRunner().run(timed, 'timeout run')
    expect(harness.notifications.at(-1)).toBe('ran after timeout')
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.rule_id === timed.id && entry.message.includes('timed out after 100 ms'))).toBe(true)
  }, 10_000)

  it('B2 resolves user and trigger variables before the action reaches the registry', async () => {
    harness = new AutomationHarness()
    harness.settings.update({ userVariables: [{ name: 'Greeting', type: 'text', value: 'Welcome' }] })
    const rule = harness.createRule('Variable greeting', [{ type: 'notify', text: '{Greeting} {trigger.app}' }])

    await harness.engine.getRunner().run(rule, 'variable run')

    expect(harness.notifications).toEqual(['Welcome fake-trigger.exe'])
  })

  it('B2 resolves the matching additional trigger app and the active mode name', async () => {
    harness = new AutomationHarness()
    const fromAdditionalTrigger = harness.createRule('Additional app variable', [{ type: 'notify', text: '{trigger.app}' }])
    harness.rules.update(fromAdditionalTrigger.id, {
      enabled: true,
      additionalTriggers: [{ type: 'appOpens', exeName: 'editor.exe' }]
    })
    await harness.start()
    harness.providers.processes.start('editor.exe', 'C:\\fake\\editor.exe')
    await harness.watcher.tick(harness.providers.clock.nowMs())
    await waitForHarnessCondition(() => harness!.notifications.length === 1)
    expect(harness.notifications).toEqual(['editor.exe'])

    const mode = harness.engine.getModesService()!.create({
      name: 'Focus Mode', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }]
    })
    expect(await harness.engine.getModesService()!.setActive(mode.id, true)).toBe(true)
    const modeAwareRule = harness.createRule('Current mode variable', [{ type: 'notify', text: 'Mode: {mode.name}' }])
    harness.rules.update(modeAwareRule.id, { enabled: true, trigger: { type: 'systemEvent', event: 'resume' } })

    await harness.engine.handleSystemEvent({ event: 'resume' })
    expect(harness.notifications.at(-1)).toBe('Mode: Focus Mode')
  })

  it('B3 falls back in-app and dispatches notification buttons', async () => {
    harness = new AutomationHarness()
    let selected = ''
    const id = await harness.notificationService.notify({
      title: 'Rule finished',
      message: 'An action completed.',
      onAction: (choice) => { selected = choice.choice }
    })
    expect(id).not.toBeNull()
    expect(harness.notificationPayloads.at(-1)).toMatchObject({ title: 'Rule finished', message: 'An action completed.' })
    expect(harness.activity.list(1, 20).entries.some((entry) => entry.message.includes('in-app notification fallback'))).toBe(true)

    const buttonId = await harness.notificationService.notify({
      title: 'Action needed',
      message: 'Choose an action.',
      options: { ...harness.settings.getAll().notifications, buttons: ['snooze'] },
      onAction: (choice) => { selected = choice.choice }
    })
    expect(buttonId).not.toBeNull()
    expect(harness.notificationService.respond(buttonId!, 'snooze')).toBe(true)
    expect(selected).toBe('snooze')
  })

  it('B4 asks before an action and persists the 30-day per-app suppression choice', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Ask first', [{ type: 'notify', text: 'approved' }])
    harness.rules.update(rule.id, { approvalMode: 'ask' })
    harness.askChoice = { choice: 'run', suppressForApp: true }

    expect(await harness.engine.getRunner().run(harness.rules.get(rule.id)!, 'approval needed')).toBe(true)
    expect(harness.notifications).toEqual(['approved'])
    const promptCount = harness.notificationPayloads.length
    expect(harness.notificationPayloads.at(-1)).toMatchObject({ requiresResponse: true, buttons: ['run', 'skip', 'snooze'] })

    await harness.engine.getRunner().run(harness.rules.get(rule.id)!, 'approval suppressed')
    expect(harness.notificationPayloads).toHaveLength(promptCount)
    expect(harness.notifications).toEqual(['approved', 'approved'])
  })

  it('B5 restores a closed app from the saved path and arguments when its trigger ends', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Close and restore document', [{
      type: 'closeApp', exeName: 'document.exe', mode: 'graceful', runAsAdmin: false
    }], true)
    harness.rules.update(rule.id, { enabled: true })
    await harness.start()
    harness.providers.processes.start('document.exe', 'C:\\fake\\document.exe')
    await harness.watcher.tick(harness.providers.clock.nowMs())

    await harness.fireOpen()
    await waitForHarnessCondition(() => !harness!.providers.processes.isRunning('document.exe') && harness!.undoSnapshots.listForRule(rule.id).length === 1)
    expect(harness.undoSnapshots.listForRule(rule.id)[0].state['processes']).toMatchObject([{ path: 'C:\\fake\\document.exe', args: [] }])

    await harness.fireClose()
    await waitForHarnessCondition(() => harness!.providers.processes.isRunning('document.exe') && harness!.undoSnapshots.listForRule(rule.id).length === 0)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('Reversed actions for Close and restore document'))).toBe(true)
  }, 10_000)

  it('B6 keeps exact running processes, drops stale records, and asks once on a path mismatch', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Recover process', [{ type: 'notify', text: 'ready' }], true)
    const bootId = (await import('../../src/main/services/recovery.service')).currentBootId()
    const stamp = harness.providers.clock.nowMs()
    harness.owned.create({ rule_id: rule.id, exe_name: 'active.exe', exe_path: 'C:\\saved\\active.exe', boot_id: bootId, started_at: stamp })
    harness.owned.create({ rule_id: rule.id, exe_name: 'uncertain.exe', exe_path: 'C:\\saved\\uncertain.exe', boot_id: bootId, started_at: stamp + 1 })
    harness.owned.create({ rule_id: rule.id, exe_name: 'missing.exe', exe_path: 'C:\\saved\\missing.exe', boot_id: bootId, started_at: stamp + 2 })
    harness.providers.processes.start('active.exe', 'C:\\saved\\active.exe')
    harness.providers.processes.start('uncertain.exe', 'C:\\other\\uncertain.exe')
    harness.recoveryChoice = true

    await harness.start()

    expect(harness.recoveryRequests.map((record) => record.exe_name)).toEqual(['uncertain.exe'])
    expect(harness.owned.listForRule(rule.id).map((record) => record.exe_name)).toEqual(['active.exe', 'uncertain.exe'])
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('Dropped stale process tracking for missing.exe'))).toBe(true)
  }, 10_000)

  it('B7 sends administrator actions through the isolated helper contract', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Elevated start', [{
      type: 'startApp', exePath: 'C:\\fake\\admin.exe', windowMode: 'hidden', runAsAdmin: true
    }])

    expect(await harness.engine.getRunner().run(rule, 'elevation run')).toBe(true)
    expect(harness.elevationRequests).toMatchObject([{ operation: 'startApp', exePath: 'C:\\fake\\admin.exe', windowMode: 'hidden' }])
    expect(harness.providers.processes.isRunning('admin.exe')).toBe(true)
  })

  it('B8 serializes conflicting target actions and gives each run one lock at a time', async () => {
    harness = new AutomationHarness()
    harness.startActionDelayMs = 20
    const action = { type: 'startApp' as const, exePath: 'C:\\fake\\shared.exe', windowMode: 'normal' as const, runAsAdmin: false }
    const first = harness.createRule('First target owner', [action])
    const second = harness.createRule('Second target owner', [action])

    await Promise.all([
      harness.engine.getRunner().run(first, 'first'),
      harness.engine.getRunner().run(second, 'second')
    ])

    expect(harness.startActionMaxConcurrent).toBe(1)
  })

  it('B9 blocks protected process targets and writes a safety log entry', async () => {
    harness = new AutomationHarness()
    const rule = harness.createRule('Protected close', [{ type: 'closeApp', exeName: 'explorer.exe', mode: 'graceful', runAsAdmin: true }])
    harness.providers.processes.start('explorer.exe', 'C:\\Windows\\explorer.exe')
    await harness.watcher.tick(harness.providers.clock.nowMs())

    expect(await harness.engine.getRunner().run(rule, 'protected target')).toBe(false)
    expect(harness.elevationRequests).toHaveLength(0)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('protected by Relay'))).toBe(true)
  })

  it.runIf(process.platform === 'win32')('C1 runs scripts through a triggered rule and records exit, output, and timeout outcomes', async () => {
    harness = new AutomationHarness()
    const directory = mkdtempSync(join(tmpdir(), 'relay-script-harness-'))
    temporaryDirectories.push(directory)
    const successPath = join(directory, 'success.ps1')
    const failPath = join(directory, 'fail.ps1')
    const hangPath = join(directory, 'hang.ps1')
    writeFileSync(successPath, 'Write-Output ($args -join "|")\n', 'utf8')
    writeFileSync(failPath, "Write-Output 'intentional failure'\nexit 1\n", 'utf8')
    writeFileSync(hangPath, 'Start-Sleep -Seconds 30\n', 'utf8')

    const succeeded = harness.createRule('Script success', [{ type: 'runCommand', exePath: successPath, args: ['hello', 'two words'], windowMode: 'normal', runAsAdmin: false }])
    const failed = harness.createRule('Script exit code', [{ type: 'runCommand', exePath: failPath, args: [], windowMode: 'normal', runAsAdmin: false }])
    const timed = harness.createRule('Script timeout', [{ type: 'runCommand', exePath: hangPath, args: [], windowMode: 'normal', runAsAdmin: false, execution: { timeoutMs: 1000, failurePolicy: 'continue' } }])
    for (const rule of [succeeded, failed, timed]) harness.rules.update(rule.id, { enabled: true })

    await harness.start()
    await harness.fireOpen()
    await waitForHarnessCondition(() => [succeeded, failed, timed].every((rule) =>
      harness!.activity.list(1, 100).entries.some((entry) => entry.rule_id === rule.id && entry.action_type === 'runCommand')
    ), 10_000)

    const entries = harness.activity.list(1, 100).entries
    const successEntry = entries.find((entry) => entry.rule_id === succeeded.id && entry.action_type === 'runCommand')
    expect(successEntry, JSON.stringify(successEntry, null, 2)).toMatchObject({ result: 'success' })
    expect(successEntry?.message).toContain('hello|two words')
    expect(entries.find((entry) => entry.rule_id === failed.id && entry.action_type === 'runCommand')).toMatchObject({ result: 'failed' })
    expect(entries.find((entry) => entry.rule_id === failed.id && entry.action_type === 'runCommand')?.message).toContain('Exited with code 1')
    expect(entries.some((entry) => entry.rule_id === timed.id && entry.result === 'failed' && entry.message.toLowerCase().includes('timed out'))).toBe(true)
  }, 20_000)

  it('C3 fires a battery alert once, resolves battery placeholders, and rearms after recovery', async () => {
    harness = new AutomationHarness()
    harness.providers.battery.set({ percent: 25, minutesRemaining: 90, pluggedIn: false, charging: false, minutesToFullCharge: null })
    const rule = harness.rules.create({
      name: 'Battery threshold',
      enabled: true,
      trigger: {
        type: 'battery',
        thresholds: [{
          id: 'low', event: 'below', percent: 20, onlyDischarging: true, hysteresis: 5,
          alert: { title: 'Low battery', message: 'At {battery.percent}% ({battery.minutes} min)', sound: 'none', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' } }
        }]
      },
      actions: [{ type: 'notify', text: 'Action saw {battery.percent}%' }],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })

    await harness.start()
    await harness.engine.pollBatteryNow()
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    expect(harness.notifications).toEqual(['Battery trigger: At 19% (36 min)', 'Action saw 19%'])

    harness.providers.battery.set({ percent: 18, minutesRemaining: 34, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    expect(harness.notifications).toHaveLength(2)
    harness.providers.battery.set({ percent: 25, minutesRemaining: 70, pluggedIn: true, charging: true, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: true, charging: true, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()
    expect(harness.notifications).toHaveLength(2)
    harness.providers.battery.set({ percent: 19, minutesRemaining: 36, pluggedIn: false, charging: false, minutesToFullCharge: null })
    await harness.engine.pollBatteryNow()

    expect(harness.notifications).toHaveLength(4)
    expect(harness.activity.list(1, 50).entries.filter((entry) => entry.rule_id === rule.id && entry.message.startsWith('Fired battery below alert'))).toHaveLength(2)
  })

  it('cancels a delayed close when the process reappears, then emits close after the delay', async () => {
    const providers = createFakeProviders()
    const watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: 1,
      snapshotProvider: providers.processes.snapshot,
      clock: providers.clock
    })
    const events: string[] = []
    watcher.on((kind, name) => events.push(`${kind}:${name}`))

    providers.processes.start('flapping.exe')
    await watcher.tick()
    providers.processes.stop('flapping.exe')
    await watcher.tick()
    providers.processes.start('flapping.exe')
    providers.clock.advance(500)
    await watcher.tick()
    expect(events).toEqual(['open:flapping.exe', 'open:flapping.exe'])

    providers.processes.stop('flapping.exe')
    await watcher.tick()
    providers.clock.advance(1001)
    await watcher.tick()
    expect(events).toEqual(['open:flapping.exe', 'open:flapping.exe', 'close:flapping.exe'])
    await watcher.stop()
  })

  it('creates, enables, fires, fails, and reverses rules against injectable providers', async () => {
    harness = new AutomationHarness()
    const succeeded = harness.createRule('Notify on open', [{ type: 'notify', text: 'Fake app opened' }])
    const failed = harness.createRule('Fail on open', [{
      type: 'closeApp',
      exeName: 'not-used.exe',
      mode: 'graceful',
      runAsAdmin: false
    }])
    const reversed = harness.createRule('Start and reverse', [{
      type: 'startApp',
      exePath: 'C:\\fake\\target.exe',
      windowMode: 'normal',
      runAsAdmin: false
    }], true)

    expect(harness.rules.get(succeeded.id)?.enabled).toBe(false)
    await harness.start()
    for (const rule of [succeeded, failed, reversed]) harness.rules.update(rule.id, { enabled: true })
    expect(harness.rules.list().filter((rule) => rule.enabled)).toHaveLength(3)

    await harness.fireOpen()
    await waitForHarnessCondition(() =>
      harness!.rules.get(succeeded.id)?.status === 'ok' &&
      harness!.rules.get(failed.id)?.status === 'errored' &&
      harness!.owned.listForRule(reversed.id).length === 1
    )

    expect(harness.notifications).toEqual(['Fake app opened'])
    expect(harness.failures).toHaveLength(1)
    expect(harness.providers.processes.isRunning('target.exe')).toBe(true)
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.result === 'failed' && entry.rule_id === failed.id)).toBe(true)

    await harness.fireClose()
    await waitForHarnessCondition(() =>
      !harness!.providers.processes.isRunning('target.exe') &&
      harness!.owned.listForRule(reversed.id).length === 0
    )
    expect(harness.activity.list(1, 50).entries.some((entry) => entry.message.includes('Reversed actions for Start and reverse'))).toBe(true)

    // Later trigger packs can inject these same deterministic providers.
    harness.providers.battery.set({ percent: 42, minutesRemaining: 60, pluggedIn: false, charging: false, minutesToFullCharge: null })
    harness.providers.wifi.set({ connected: true, name: 'Relay Test Wi-Fi' })
    const folderEvents: string[] = []
    const unwatch = harness.providers.folders.watch((event) => folderEvents.push(`${event.type}:${event.path}`))
    harness.providers.folders.emit({ type: 'created', path: 'C:\\fake\\report.txt' })
    unwatch()
    expect(harness.providers.battery.read()?.percent).toBe(42)
    expect(harness.providers.wifi.read().name).toBe('Relay Test Wi-Fi')
    expect(folderEvents).toEqual(['created:C:\\fake\\report.txt'])
    expect(harness.providers.clock.advance(1000).getTime()).toBeGreaterThan(0)
  }, 30_000)

  it.skipIf(process.platform !== 'win32')('builds a configurable sleeping .exe fake app', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'relay-fake-app-'))
    const executableName = `RelayFake-${Math.random().toString(16).slice(2, 10)}`
    let child: ReturnType<typeof spawn> | undefined
    let childExited: Promise<void> | undefined
    try {
      const executablePath = await buildFakeApp(directory, executableName)
      const startedPath = join(directory, 'started.txt')
      const finishedPath = join(directory, 'finished.txt')
      child = spawn(executablePath, [startedPath, finishedPath, '10000'], { windowsHide: true })
      childExited = new Promise<void>((resolve) => {
        child!.once('exit', () => resolve())
        child!.once('error', () => resolve())
      })
      await waitForHarnessCondition(() => existsSync(startedPath), 10_000)
      expect(readFileSync(startedPath, 'utf8')).toBe(executableName)
      expect(existsSync(finishedPath)).toBe(false)
      expect(child.exitCode).toBe(null)
    } finally {
      if (child && child.exitCode === null) child.kill()
      await childExited
      rmSync(directory, { recursive: true, force: true })
    }
  }, 30_000)
})
