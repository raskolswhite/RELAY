import { AutomationRegistry } from '../../src/shared/registries'
import type { ActionContext } from '../../src/main/services/actions.service'
import { automationRegistry } from '../../src/main/services/actions.service'
import { registerBuiltinTriggers, Engine } from '../../src/main/services/engine.service'
import { ActivityRepository, AskSuppressionRepository, ModeRepository, OwnedProcessRepository, RuleRepository, SettingsRepository, UndoSnapshotRepository } from '../../src/main/services/repositories.service'
import { closeDatabase, openDatabaseAt, resetTestState } from '../../src/main/services/database.service'
import { ProcessWatcher } from '../../src/main/services/watcher.service'
import type { RuleAction, RuleRow } from '../../src/shared/types/domain'
import { createFakeProviders } from './fake-providers'
import type { FakeProviders } from './fake-providers'
import { NotificationService, type NotificationChoice, type AppNotification } from '../../src/main/services/notification.service'
import type { ElevationRequest } from '../../src/main/services/elevation-helper.service'
import type { OwnedProcess } from '../../src/shared/types/domain'
import { FakeFileEventSource, FakeSystemEventSource } from './fake-external-events'
import { FakePlatformActions } from './fake-platform-actions'

export class AutomationHarness {
  readonly database: ReturnType<typeof openDatabaseAt>
  readonly providers: FakeProviders
  readonly rules: RuleRepository
  readonly owned: OwnedProcessRepository
  readonly activity: ActivityRepository
  readonly settings: SettingsRepository
  readonly undoSnapshots: UndoSnapshotRepository
  readonly modes: ModeRepository
  readonly askSuppressions: AskSuppressionRepository
  readonly watcher: ProcessWatcher
  readonly systemEventSource = new FakeSystemEventSource()
  readonly fileEventSource = new FakeFileEventSource()
  readonly engine: Engine
  readonly notifications: string[] = []
  readonly platformActions = new FakePlatformActions()
  readonly failures: string[] = []
  readonly notificationService: NotificationService
  readonly notificationPayloads: AppNotification[] = []
  readonly elevationRequests: ElevationRequest[] = []
  askChoice: NotificationChoice = { choice: 'run', suppressForApp: false }
  readonly activeModeIds = new Set<string>()
  idleSeconds = 0
  recoveryChoice = false
  readonly recoveryRequests: OwnedProcess[] = []
  startActionDelayMs = 0
  startActionMaxConcurrent = 0
  private activeStartActions = 0

  constructor(providers: FakeProviders = createFakeProviders()) {
    this.providers = providers
    resetTestState()
    this.database = openDatabaseAt(':memory:')
    this.rules = new RuleRepository(this.database)
    this.owned = new OwnedProcessRepository(this.database)
    this.activity = new ActivityRepository(this.database)
    this.settings = new SettingsRepository(this.database)
    this.undoSnapshots = new UndoSnapshotRepository(this.database)
    this.modes = new ModeRepository(this.database)
    this.askSuppressions = new AskSuppressionRepository(this.database)
    const settings = this.settings
    this.notificationService = new NotificationService({
      showNative: async () => false,
      showInApp: (notification) => this.notificationPayloads.push(notification),
      playCustomSound: () => undefined,
      log: (entry) => this.activity.log({ event: 'system', result: entry.result, message: entry.message, rule_id: entry.ruleId ?? null })
    })
    this.watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: settings.getAll().closeDelay,
      snapshotProvider: this.providers.processes.snapshot,
      clock: this.providers.clock
    })
    const registry = this.createRegistry()
    this.engine = new Engine({
      rules: this.rules,
      owned: this.owned,
      activity: this.activity,
      settings,
      undoSnapshots: this.undoSnapshots,
      modes: this.modes,
      askSuppressions: this.askSuppressions,
      watcher: this.watcher,
      clock: this.providers.clock,
      batteryProvider: this.providers.battery,
      wifiProvider: this.providers.wifi,
      systemEventSource: this.systemEventSource,
      fileEventSource: this.fileEventSource,
      activeModeIds: () => [...this.activeModeIds],
      idleSeconds: () => this.idleSeconds,
      registry,
      platformActions: this.platformActions,
      notifyAction: (text) => this.notifications.push(text),
      confirmRule: async (rule, appKey) => {
        const choice = this.notificationService.ask({
          title: `Run ${rule.name}?`,
          message: 'Choose Run, Skip, or Snooze.',
          options: settings.getAll().notifications,
          ruleId: rule.id,
          appKey,
          timeoutMs: 60_000
        })
        const prompt = this.notificationPayloads[this.notificationPayloads.length - 1]
        if (prompt) this.notificationService.respond(prompt.id, this.askChoice.choice, this.askChoice.suppressForApp)
        return choice
      },
      elevatedOperation: async (request) => {
        this.elevationRequests.push(request)
        return { ok: true, message: `Simulated elevated ${request.operation}` }
      },
      confirmRecovery: async (record) => {
        this.recoveryRequests.push(record)
        return this.recoveryChoice
      },
      onRuleFired: () => undefined,
      onRuleFailed: (_id, name, message) => this.failures.push(`${name}: ${message}`),
      onRulePaused: () => undefined,
      onStateChange: () => undefined
    })
  }

  async start(): Promise<void> {
    await this.engine.start()
  }

  async stop(): Promise<void> {
    await this.engine.stop()
    closeDatabase()
  }

  createRule(name: string, actions: RuleAction[], undoWhenClosed = false): RuleRow {
    return this.rules.create({
      name,
      enabled: false,
      trigger: { type: 'appOpens', exeName: 'fake-trigger.exe' },
      actions,
      undoWhenClosed,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })
  }

  async fireOpen(name = 'fake-trigger.exe'): Promise<void> {
    this.providers.processes.start(name, `C:\\fake\\${name}`)
    await this.watcher.tick(this.providers.clock.nowMs())
  }

  async fireClose(name = 'fake-trigger.exe'): Promise<void> {
    this.providers.processes.stop(name)
    await this.watcher.tick(this.providers.clock.nowMs())
    this.providers.clock.advance(3001)
    await this.watcher.tick(this.providers.clock.nowMs())
  }

  private createRegistry() {
    const registry = new AutomationRegistry<ActionContext>()
    registerBuiltinTriggers(registry)

    const notify = automationRegistry.actions.get('notify')!
    registry.actions.register({
      ...notify,
      execute: (action, context) => {
        context.notify(action.text)
        context.log({ event: 'action', action_type: 'notify', result: 'success', message: `Notification sent: ${action.text}` })
        return { ok: true }
      }
    })

    const wait = automationRegistry.actions.get('wait')!
    registry.actions.register(wait)

    // C1 integration coverage exercises the production argv and process-tree runner.
    registry.actions.register(automationRegistry.actions.get('runCommand')!)

    const close = automationRegistry.actions.get('closeApp')!
    registry.actions.register({
      ...close,
      execute: async (action, context) => {
        if (action.exeName.toLowerCase() === 'explorer.exe') return close.execute(action, context)
        if (this.providers.processes.isRunning(action.exeName)) {
          this.providers.processes.stop(action.exeName)
          await context.watcher.tick(this.providers.clock.nowMs())
          context.log({ event: 'action', action_type: 'closeApp', result: 'success', message: `Closed ${action.exeName} in the fake process provider` })
          return { ok: true }
        }
        const message = `Harness rejected close request for ${action.exeName}`
        context.log({ event: 'action', action_type: 'closeApp', result: 'failed', message })
        return { ok: false, message }
      }
    })

    const start = automationRegistry.actions.get('startApp')!
    registry.actions.register({
      ...start,
      execute: async (action, context) => {
        this.activeStartActions++
        this.startActionMaxConcurrent = Math.max(this.startActionMaxConcurrent, this.activeStartActions)
        if (this.startActionDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.startActionDelayMs))
        if (action.runAsAdmin) {
          const result = await context.elevatedOperation({ operation: 'startApp', exePath: action.exePath, args: [], windowMode: action.windowMode }, context.signal)
          if (!result.ok) {
            this.activeStartActions--
            return { ok: false, message: result.message }
          }
        }
        const exeName = action.exePath.replace(/^.*[\\/]/, '')
        this.providers.processes.start(exeName, action.exePath)
        if (context.recordOwnership) context.ownedRepo.create({
          rule_id: context.ruleId,
          exe_name: exeName,
          exe_path: action.exePath,
          boot_id: context.bootId,
          action_index: context.actionIndex
        })
        await context.watcher.tick(this.providers.clock.nowMs())
        context.log({ event: 'action', action_type: 'startApp', result: 'success', message: `Started ${exeName}` })
        this.activeStartActions--
        return { ok: true }
      },
      undo: async (_action, context, token) => {
        const undo = token as { ownedProcess?: { exe_name: string } } | undefined
        const exeName = undo?.ownedProcess?.exe_name
        if (!exeName) return { status: 'notSupported', message: 'The harness has no owned process record' }
        this.providers.processes.stop(exeName)
        await context.watcher.tick(this.providers.clock.nowMs())
        context.log({ event: 'action', action_type: 'closeApp', result: 'success', message: `Closed ${exeName}` })
        return { status: 'undone', message: `Closed ${exeName}` }
      }
    })

    for (const type of ['systemAction', 'windowAction', 'processAction', 'fileWebAction', 'promptAction', 'flowAction', 'pluginAction'] as const) {
      registry.actions.register(automationRegistry.actions.get(type)!)
    }

    return registry
  }
}

export async function waitForHarnessCondition(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for the automation harness')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
