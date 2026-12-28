import { describe, expect, it, vi } from 'vitest'
import { Engine } from '../../../../src/main/services/engine.service'
import { automationRegistry } from '../../../../src/main/services/actions.service'
import { AUTOMATION_CONTRACT_VERSION, AutomationRegistry, DefinitionRegistry } from '../../../../src/shared/registries'
import type { ActionDefinition, RegistryDefinition } from '../../../../src/shared/registries'

describe('automation registry contracts', () => {
  it('registers existing actions and reports validation failures with stable paths', () => {
    // Importing the engine installs the app-open, app-close, and schedule definitions.
    expect(Engine).toBeDefined()
    expect(automationRegistry.actions.list().map((definition) => definition.type)).toEqual([
      'startApp',
      'closeApp',
      'runCommand',
      'wait',
      'notify',
      'systemAction',
      'windowAction',
      'processAction',
      'fileWebAction',
      'promptAction',
      'flowAction',
      'pluginAction'
    ])
    expect(automationRegistry.triggers.list().map((definition) => definition.type)).toEqual(['appOpens', 'appCloses', 'time', 'battery', 'systemEvent', 'fileEvent', 'pluginEvent'])

    const invalidWait = automationRegistry.actions.validate('wait', { type: 'wait', seconds: 0 })
    expect(invalidWait.success).toBe(false)
    if (!invalidWait.success) {
      expect(invalidWait.issues[0]).toMatchObject({ path: 'seconds', code: 'too_small' })
      expect(invalidWait.issues[0].message).not.toBe('')
    }

    const wrongType = automationRegistry.actions.validate('notify', { type: 'wait', seconds: 2 })
    expect(wrongType).toEqual({
      success: false,
      issues: [{ path: 'type', code: 'invalid_type', message: 'Expected action type "notify"' }]
    })

    const validTrigger = automationRegistry.triggers.validate('appOpens', { type: 'appOpens', exeName: 'editor.exe' })
    expect(validTrigger.success).toBe(true)
    const invalidTrigger = automationRegistry.triggers.validate('appOpens', { type: 'appOpens', exeName: 'not-an-executable' })
    expect(invalidTrigger.success).toBe(false)
    if (!invalidTrigger.success) expect(invalidTrigger.issues[0].path).toBe('exeName')
  })

  it('simulates an action without invoking its effect', () => {
    const execute = vi.fn(() => ({ ok: true }))
    const registry = new AutomationRegistry<string>()
    const definition: ActionDefinition<'notify', string> = {
      version: AUTOMATION_CONTRACT_VERSION,
      type: 'notify',
      validate: () => ({ success: false, issues: [{ path: 'text', code: 'invalid_type', message: 'Expected text' }] }),
      describe: (action) => `Show notification: ${action.text}`,
      simulate: (action) => ({
        actionType: action.type,
        description: `Would show notification: ${action.text}`,
        changesSystemState: true,
        reversible: false
      }),
      execute,
      undo: () => ({ status: 'notSupported', message: 'A notification cannot be recalled' })
    }
    registry.actions.register(definition)
    const preview = registry.actions.simulate({ type: 'notify', text: 'Preview only' })

    expect(preview).toMatchObject({
      actionType: 'notify',
      description: 'Would show notification: Preview only',
      changesSystemState: true,
      reversible: false
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('routes app and schedule matching through registered trigger definitions', () => {
    const appOpen = { type: 'appOpens' as const, exeName: 'editor.exe' }
    expect(automationRegistry.triggers.matches(appOpen, {
      type: 'app',
      state: 'open',
      exeName: 'EDITOR.EXE'
    })).toBe(true)
    const pathMatch = { type: 'appOpens' as const, exeName: 'editor.exe', match: { mode: 'path' as const, pattern: 'C:\\Apps\\Editor\\*.exe' } }
    expect(automationRegistry.triggers.matches(pathMatch, {
      type: 'app', state: 'open', exeName: 'editor.exe', path: 'c:/apps/editor/editor.exe', commandLine: 'editor.exe --project'
    })).toBe(true)
    expect(automationRegistry.triggers.matches(pathMatch, {
      type: 'app', state: 'open', exeName: 'editor.exe', path: 'C:/Other/editor.exe'
    })).toBe(false)
    expect(automationRegistry.triggers.matches(appOpen, {
      type: 'app',
      state: 'close',
      exeName: 'editor.exe'
    })).toBe(false)

    const now = new Date(2030, 0, 1, 9, 30, 0)
    const daily = { type: 'time' as const, mode: 'daily' as const, time: '09:30' }
    expect(automationRegistry.triggers.matches(daily, { type: 'schedule', now, lastFiredAt: null })).toBe(true)
    expect(automationRegistry.triggers.matches(daily, { type: 'schedule', now, lastFiredAt: now.getTime() })).toBe(false)
  })

  it('rejects duplicate definitions with a stable error', () => {
    const definitions = new DefinitionRegistry<RegistryDefinition>('actions')
    const definition = { version: 1 as const, type: 'notify' }
    definitions.register(definition)

    expect(() => definitions.register(definition)).toThrow('Duplicate registry entry: actions.notify')
  })

  it('starts with an empty condition registry for future condition plug-ins', () => {
    expect(new AutomationRegistry().conditions.list()).toEqual([])
  })
})
