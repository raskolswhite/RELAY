import { describe, expect, it, vi } from 'vitest'
import { buildRulePreview } from '../../../../src/main/ipc/rules.ipc'
import { IPC } from '../../../../src/shared/ipc/contract'
import { IpcInputSchemas } from '../../../../src/shared/ipc/input-schemas'
import { automationRegistry } from '../../../../src/main/services/actions.service'
import { Engine } from '../../../../src/main/services/engine.service'

describe('rule preview and confirmed-run IPC contracts', () => {
  it('simulates trigger, action, and close steps without dispatching actions', () => {
    expect(Engine).toBeDefined()
    const execute = vi.spyOn(automationRegistry.actions, 'execute')

    const preview = buildRulePreview({
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'startApp', exePath: 'C:\\Apps\\Music.exe', windowMode: 'minimized', runAsAdmin: false }],
      onCloseActions: [{ type: 'notify', text: 'Editor closed' }]
    })

    expect(preview.triggerDescription).toBe('When editor.exe opens')
    expect(preview.steps).toEqual([
      {
        phase: 'On trigger',
        actionType: 'startApp',
        description: 'Would start C:\\Apps\\Music.exe',
        changesSystemState: true,
        reversible: true
      },
      {
        phase: 'When watched app closes',
        actionType: 'notify',
        description: 'Would show notification: Editor closed',
        changesSystemState: true,
        reversible: false
      }
    ])
    expect(preview.permissions).toEqual(['Starts 1 app: Music.exe', 'Shows 1 notification'])
    expect(execute).not.toHaveBeenCalled()
    execute.mockRestore()
  })

  it('resolves typed placeholders in a preview and rejects unknown or wrong-type values', () => {
    const preview = buildRulePreview({
      ruleName: 'Welcome',
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'startApp', exePath: '{AppPath}', args: '--pid {trigger.pid}', windowMode: 'normal', runAsAdmin: false }],
      onCloseActions: []
    }, [{ name: 'AppPath', type: 'path', value: 'C:\\Apps\\Player.exe' }])
    expect(preview.steps[0].description).toContain('C:\\Apps\\Player.exe')
    expect(preview.steps[0].description).toContain('<available at run time: trigger.pid>')

    expect(() => buildRulePreview({
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'notify', text: 'Hello {Missing}' }],
      onCloseActions: []
    })).toThrow(/unknown placeholder \{Missing\}/i)

    expect(() => buildRulePreview({
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'startApp', exePath: '{AppPath}', windowMode: 'normal', runAsAdmin: false }],
      onCloseActions: []
    }, [{ name: 'AppPath', type: 'text', value: 'C:\\Apps\\Player.exe' }])).toThrow(/must be a path variable/i)
  })

  it('previews a resolved script invocation as a structured argv list and identifies elevation', () => {
    const preview = buildRulePreview({
      ruleName: 'Sync files',
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'runCommand', exePath: 'C:\\Scripts\\sync.ps1', args: ['hello world', '{trigger.app}'], workingDirectory: 'C:\\Scripts', windowMode: 'hidden', runAsAdmin: true, execution: { timeoutMs: 30_000 } }],
      onCloseActions: []
    })
    expect(preview.steps[0].description).toContain('"argv":["-NoProfile","-ExecutionPolicy","Bypass","-File","C:\\\\Scripts\\\\sync.ps1","hello world","editor.exe"]')
    expect(preview.steps[0].description).toContain('requests administrator approval')
    expect(preview.permissions).toEqual(['Runs 1 program: sync.ps1', 'Requests administrator access: Runs sync.ps1'])
  })

  it('rejects placeholders that are unavailable for the selected trigger at save or preview time', () => {
    expect(() => buildRulePreview({
      trigger: { type: 'time', mode: 'daily', time: '09:00' },
      actions: [{ type: 'notify', text: 'PID {trigger.pid}' }],
      onCloseActions: []
    })).toThrow(/not available for this trigger/i)
  })

  it('validates event-specific built-ins across every configured trigger', () => {
    const filePathPreview = buildRulePreview({
      trigger: {
        type: 'fileEvent', folderPath: 'C:\\Inbox', events: ['created'], pattern: '*',
        recursive: false, stableForSeconds: 0, ignoreTemporary: true
      },
      actions: [{ type: 'notify', text: 'Imported {file.path}' }],
      onCloseActions: []
    })
    expect(filePathPreview.steps[0].description).toContain('<available at run time: file.path>')

    const wifiPreview = buildRulePreview({
      trigger: { type: 'systemEvent', event: 'wifiTrusted', trustedNetworkNames: ['Work Wi-Fi'] },
      actions: [{ type: 'notify', text: 'Connected to {wifi.name}' }],
      onCloseActions: []
    })
    expect(wifiPreview.steps[0].description).toContain('<available at run time: wifi.name>')

    expect(() => buildRulePreview({
      trigger: { type: 'fileEvent', folderPath: 'C:\\Inbox', events: ['created'], pattern: '*', recursive: false, stableForSeconds: 0, ignoreTemporary: true },
      additionalTriggers: [{ type: 'time', mode: 'daily', time: '09:00' }],
      actions: [{ type: 'notify', text: 'Imported {file.path}' }],
      onCloseActions: []
    })).toThrow(/file\.path.*not available for this trigger/i)

    const batteryTrigger = {
      type: 'battery' as const, thresholds: [{
        id: 'low', event: 'below' as const, percent: 20,
        alert: { message: 'Battery at {battery.percent}%', sound: 'none' as const, urgency: 'normal' as const, quietHours: { enabled: false, start: '22:00', end: '07:00' } }
      }]
    }
    expect(() => buildRulePreview({
      trigger: { type: 'time', mode: 'daily', time: '09:00' },
      additionalTriggers: [batteryTrigger],
      actions: [],
      onCloseActions: []
    })).not.toThrow()
    expect(() => buildRulePreview({
      trigger: batteryTrigger,
      actions: [],
      onCloseActions: []
    })).not.toThrow()
    expect(() => buildRulePreview({
      trigger: { ...batteryTrigger, thresholds: [{ ...batteryTrigger.thresholds[0], alert: { ...batteryTrigger.thresholds[0].alert, message: 'Unknown {missing.value}' } }] },
      actions: [],
      onCloseActions: []
    })).toThrow(/unknown placeholder \{missing\.value\}/i)
  })

  it('requires the literal confirmation flag on the real-run channel', () => {
    const schema = IpcInputSchemas[IPC.RULES_RUN]
    expect(schema.safeParse({ id: '00000000-0000-4000-8000-000000000001', confirmed: true }).success).toBe(true)
    expect(schema.safeParse({ id: '00000000-0000-4000-8000-000000000001', confirmed: false }).success).toBe(false)
    expect(schema.safeParse({ id: '00000000-0000-4000-8000-000000000001' }).success).toBe(false)
  })
})
