import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PluginService } from '../../../../src/main/services/plugins.service'
import { AutomationHarness } from '../../../harness/automation-harness'
import { Engine } from '../../../../src/main/services/engine.service'
import { buildRulePreview } from '../../../../src/main/ipc/rules.ipc'

describe('PluginService & third-party plug-in runtime', () => {
  const tempDirs: string[] = []
  const services: PluginService[] = []
  const harnesses: AutomationHarness[] = []

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    for (const service of services) {
      await service.stop()
    }
    services.length = 0
    for (const harness of harnesses) {
      await harness.stop()
    }
    harnesses.length = 0
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true })
    }
    tempDirs.length = 0
  })

  it('creates a working plug-in, runs its actions and commands, and persists storage', async () => {
    const pluginsDir = makeTempDir('relay-plugins-')
    const notifications: Array<{ title: string; message: string }> = []
    const emitted: Array<{ pluginId: string; triggerId: string; payload: Record<string, unknown> }> = []

    const service = new PluginService(pluginsDir, {
      log: () => undefined,
      notify: (_plugin, title, message) => { notifications.push({ title, message }) },
      emitTrigger: (pluginId, triggerId, payload) => { emitted.push({ pluginId, triggerId, payload }) },
      runRule: async () => true
    })
    services.push(service)
    await service.start()

    const created = await service.createPlugin({
      manifest: {
        id: 'greeter-plugin',
        name: 'Greeter Plug-in',
        version: '1.0.0',
        author: 'Test Author',
        description: 'Greets users and persists count.',
        permissions: ['notifications', 'storage', 'triggers'],
        actions: [{
          id: 'greet',
          name: 'Greet',
          params: [{ key: 'who', label: 'Who', type: 'text', defaultValue: 'World' }]
        }],
        triggers: [{ id: 'done', name: 'Greeted' }],
        commands: [{ id: 'ping', name: 'Ping' }]
      },
      code: `
        module.exports = {
          actions: {
            async greet(params, relay) {
              const count = ((await relay.storage.get('count')) || 0) + 1;
              await relay.storage.set('count', count);
              await relay.notify('Hello', 'Hi ' + params.who + ' #' + count);
              await relay.emitTrigger('done', { count });
              return { ok: true, message: 'Greeted ' + params.who + ' #' + count };
            }
          },
          commands: {
            async ping(relay) {
              const count = (await relay.storage.get('count')) || 0;
              return { ok: true, message: 'pong:' + count };
            }
          }
        };
      `,
      enableAfterCreate: true
    })

    expect(created.enabled).toBe(true)
    expect(created.status).toBe('active')
    expect(service.list()).toHaveLength(1)

    const actionRes = await service.executeAction('greeter-plugin', 'greet', { who: 'Relay' })
    expect(actionRes).toEqual({ ok: true, message: 'Greeted Relay #1', data: undefined })
    expect(notifications).toEqual([{ title: 'Hello', message: 'Hi Relay #1' }])
    expect(emitted).toEqual([{ pluginId: 'greeter-plugin', triggerId: 'done', payload: { count: 1 } }])

    const cmdRes = await service.runCommand('greeter-plugin', 'ping')
    expect(cmdRes).toEqual({ ok: true, message: 'pong:1', data: undefined })

    await service.setEnabled('greeter-plugin', false)
    const disabledRes = await service.executeAction('greeter-plugin', 'greet', { who: 'Relay' })
    expect(disabledRes.ok).toBe(false)
    expect(disabledRes.message).toMatch(/disabled/i)
  })

  it('enforces declared permissions inside the worker', async () => {
    const pluginsDir = makeTempDir('relay-plugins-perm-')
    const notifySpy = vi.fn()
    const service = new PluginService(pluginsDir, {
      log: () => undefined,
      notify: notifySpy,
      emitTrigger: () => undefined,
      runRule: async () => false
    })
    services.push(service)
    await service.start()

    await service.createPlugin({
      manifest: {
        id: 'restricted-plugin',
        name: 'Restricted Plug-in',
        version: '1.0.0',
        description: 'No permissions granted.',
        permissions: [],
        actions: [{ id: 'tryNotify', name: 'Try notify' }],
        triggers: [],
        commands: []
      },
      code: `
        module.exports = {
          actions: {
            async tryNotify(_params, relay) {
              await relay.notify('Blocked', 'Should fail');
              return { ok: true };
            }
          }
        };
      `,
      enableAfterCreate: true
    })

    const res = await service.executeAction('restricted-plugin', 'tryNotify')
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/permission/i)
    expect(notifySpy).not.toHaveBeenCalled()
  })

  it('reviews and installs a plug-in from a folder on disk and prevents path escape', async () => {
    const pluginsDir = makeTempDir('relay-plugins-install-')
    const sourceDir = makeTempDir('relay-plugin-src-')
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(path.join(sourceDir, 'relay-plugin.json'), JSON.stringify({
      id: 'disk-plugin',
      name: 'Disk Plug-in',
      version: '0.2.0',
      description: 'Loaded from disk folder.',
      permissions: ['notifications'],
      actions: [{ id: 'run', name: 'Run' }],
      triggers: [],
      commands: []
    }), 'utf8')
    writeFileSync(path.join(sourceDir, 'index.js'), `
      module.exports = {
        actions: {
          async run() { return { ok: true, message: 'from-disk' }; }
        }
      };
    `, 'utf8')

    const service = new PluginService(pluginsDir, {
      log: () => undefined,
      notify: () => undefined,
      emitTrigger: () => undefined,
      runRule: async () => false
    })
    services.push(service)
    await service.start()

    const review = service.reviewSource(sourceDir)
    expect(review.manifest.id).toBe('disk-plugin')
    expect(review.warnings.some((w) => w.includes('not maintained or managed'))).toBe(true)

    const installed = await service.installFromPath(sourceDir, true)
    expect(installed.enabled).toBe(true)
    const runRes = await service.executeAction('disk-plugin', 'run')
    expect(runRes.ok).toBe(true)
    expect(runRes.message).toBe('from-disk')

    writeFileSync(path.join(sourceDir, 'relay-plugin.json'), JSON.stringify({
      id: 'escape-plugin',
      name: 'Bad Path',
      version: '1.0.0',
      description: 'Invalid entry',
      entry: '../outside.js',
      permissions: [],
      actions: [],
      triggers: [],
      commands: []
    }), 'utf8')
    expect(() => service.reviewSource(sourceDir)).toThrow(/inside the plug-in folder/i)
  })

  it('connects plug-in triggers and actions end-to-end with Engine and rule previews', async () => {
    const pluginsDir = makeTempDir('relay-plugins-engine-')
    const harness = new AutomationHarness()
    harnesses.push(harness)

    let engineRef: Engine | null = null
    const service = new PluginService(pluginsDir, {
      log: () => undefined,
      notify: () => undefined,
      emitTrigger: (pluginId, triggerId, payload) => engineRef?.handlePluginTrigger(pluginId, triggerId, payload),
      runRule: async () => false
    })
    services.push(service)

    const engine = new Engine({
      rules: harness.rules,
      owned: harness.owned,
      activity: harness.activity,
      settings: harness.settings,
      watcher: harness.watcher,
      clock: harness.providers.clock,
      executePluginAction: (action, context) => service.executeAction(action.pluginId, action.actionId, action.params, {
        ruleId: context.ruleId,
        ruleName: context.ruleName,
        triggerApp: context.triggerApp
      }),
      notifyAction: (text) => harness.notifications.push(text),
      onRuleFired: () => undefined,
      onRuleFailed: () => undefined,
      onRulePaused: () => undefined,
      onStateChange: () => undefined
    })
    engineRef = engine

    await service.start()
    await service.createPlugin({
      manifest: {
        id: 'bridge-plugin',
        name: 'Bridge Plug-in',
        version: '1.0.0',
        description: 'Connects custom trigger to custom action.',
        permissions: ['triggers', 'storage'],
        actions: [{ id: 'record', name: 'Record value' }],
        triggers: [{ id: 'signal', name: 'Signal' }],
        commands: [{ id: 'fire', name: 'Fire signal' }]
      },
      code: `
        module.exports = {
          actions: {
            async record(params, relay) {
              await relay.storage.set('lastVal', params.val);
              return { ok: true, message: 'recorded:' + params.val };
            }
          },
          commands: {
            async fire(relay) {
              await relay.emitTrigger('signal', { source: 'cmd' });
              return { ok: true };
            }
          }
        };
      `,
      enableAfterCreate: true
    })

    const rule = harness.rules.create({
      name: 'Plug-in bridge rule',
      enabled: true,
      trigger: { type: 'pluginEvent', pluginId: 'bridge-plugin', triggerId: 'signal' },
      actions: [
        { type: 'pluginAction', pluginId: 'bridge-plugin', actionId: 'record', params: { val: 'connected' } },
        { type: 'notify', text: 'Rule finished' }
      ],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })
    expect(rule.enabled).toBe(true)

    const preview = buildRulePreview({
      trigger: rule.trigger,
      actions: rule.actions,
      onCloseActions: []
    })
    expect(preview.triggerDescription).toContain('bridge-plugin')
    expect(preview.steps[0].description).toContain('bridge-plugin.record')
    expect(preview.permissions).toContain('Runs third-party plug-in action: bridge-plugin.record')

    await engine.start()
    try {
      await service.runCommand('bridge-plugin', 'fire')
      // Give the async trigger -> runner chain a moment to settle
      await new Promise((resolve) => setTimeout(resolve, 250))
      expect(harness.notifications).toContain('Rule finished')
    } finally {
      await engine.stop()
    }
  })
})
