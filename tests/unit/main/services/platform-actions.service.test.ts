import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../../src/main/services/actions.service'
import { WindowsPlatformActions, windowsRefreshQueryScript, type ActionWindow, type PlatformActionHost } from '../../../../src/main/services/platform-actions.service'
import type { RuleAction } from '../../../../src/shared/types/domain'

const directories: string[] = []
const execFileAsync = promisify(execFile)

afterEach(async () => {
  for (const directory of directories.splice(0)) await fs.rm(directory, { recursive: true, force: true })
})

function makeWindow(): { window: ActionWindow; bounds: () => { x: number; y: number; width: number; height: number } } {
  let currentBounds = { x: 0, y: 0, width: 800, height: 600 }
  let minimized = false
  let maximized = false
  let alwaysOnTop = false
  const window: ActionWindow = {
    isMinimized: () => minimized,
    isMaximized: () => maximized,
    isAlwaysOnTop: () => alwaysOnTop,
    getBounds: () => ({ ...currentBounds }),
    minimize: () => { minimized = true; maximized = false },
    maximize: () => { maximized = true; minimized = false },
    restore: () => { minimized = false; maximized = false },
    setBounds: (value) => { currentBounds = { ...value } },
    setAlwaysOnTop: (value) => { alwaysOnTop = value }
  }
  return { window, bounds: () => ({ ...currentBounds }) }
}

function makeHost(overrides: Partial<PlatformActionHost> = {}): PlatformActionHost {
  const { window } = makeWindow()
  let clipboard = 'before'
  return {
    platform: process.platform,
    confirmFilePreview: vi.fn(async () => false),
    confirmKeyboardInput: vi.fn(async () => false),
    prompt: vi.fn(async () => ({ accepted: true, value: 'yes' })),
    openExternal: vi.fn(async () => undefined),
    openPath: vi.fn(async () => ''),
    trashItem: vi.fn(async () => undefined),
    readClipboard: () => clipboard,
    writeClipboard: (value) => { clipboard = value },
    startKeepAwake: () => 'keep-awake-token',
    releaseKeepAwake: vi.fn(),
    getMainWindow: () => window,
    ...overrides
  }
}

function context(overrides: Record<string, unknown> = {}): ActionContext {
  return {
    ruleId: 'rule', ruleName: 'Test', triggerApp: 'test.exe', priority: 0, actionIndex: 0,
    recordOwnership: true, isTest: false, watcher: { getAllProcesses: () => [], getProcesses: () => [] },
    appGroups: [], ownedRepo: {}, notify: () => undefined, log: () => undefined,
    waitForOpen: async () => false, waitForClosed: async () => false, resolveAction: (action: RuleAction) => action,
    bootId: 'boot', confirmForceClose: async () => false, elevatedOperation: async () => ({ ok: false, message: 'unavailable' }),
    ...overrides
  } as unknown as ActionContext
}

describe('WindowsPlatformActions safety and undo', () => {
  it.skipIf(process.platform !== 'win32')('compiles and runs the read-only Windows display mode query', async () => {
    const result = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', windowsRefreshQueryScript()], {
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 64 * 1024
    })
    const payload = JSON.parse(result.stdout.trim()) as unknown
    expect(Array.isArray(payload)).toBe(true)
    for (const display of payload as Array<{ id: string; currentHz: number; rates: number[] }>) {
      expect(display.id).toMatch(/^\\\\\.\\DISPLAY\d+$/)
      expect(Number.isInteger(display.currentHz)).toBe(true)
      expect(display.rates).toContain(display.currentHz)
    }
  })

  it('requires path preview confirmation before recycling files', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-platform-actions-'))
    directories.push(directory)
    const file = path.join(directory, 'temporary.txt')
    await fs.writeFile(file, 'keep')
    const host = makeHost({ confirmFilePreview: vi.fn(async () => false) })
    const adapter = new WindowsPlatformActions(host)

    const result = await adapter.execute({ type: 'fileWebAction', operation: 'recycle', sourcePath: file }, context())

    expect(result.ok).toBe(false)
    expect(host.confirmFilePreview).toHaveBeenCalledWith('recycle', [file])
    expect(host.trashItem).not.toHaveBeenCalled()
    await expect(fs.readFile(file, 'utf8')).resolves.toBe('keep')
  })

  it('previews a copy and rejects all destination conflicts before copying any matched file', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-platform-copy-'))
    directories.push(directory)
    const source = path.join(directory, 'source')
    const destination = path.join(directory, 'destination')
    await fs.mkdir(source)
    await fs.mkdir(destination)
    await fs.writeFile(path.join(source, 'a.txt'), 'new a')
    await fs.writeFile(path.join(source, 'b.txt'), 'new b')
    await fs.writeFile(path.join(destination, 'b.txt'), 'keep existing b')
    const host = makeHost({ confirmFilePreview: vi.fn(async () => true) })
    const adapter = new WindowsPlatformActions(host)

    const result = await adapter.execute({ type: 'fileWebAction', operation: 'copy', sourcePath: source, destinationPath: destination, pattern: '*.txt' }, context())

    expect(result.ok).toBe(false)
    expect(host.confirmFilePreview).toHaveBeenCalledWith('copy', [path.join(source, 'a.txt'), path.join(source, 'b.txt')])
    await expect(fs.readFile(path.join(destination, 'a.txt'), 'utf8')).rejects.toThrow()
    await expect(fs.readFile(path.join(destination, 'b.txt'), 'utf8')).resolves.toBe('keep existing b')
  })

  it('moves matched files and restores them only when their source paths remain available', async () => {
    const directory = await fs.mkdtemp(path.join(process.cwd(), '.relay-platform-move-'))
    directories.push(directory)
    const source = path.join(directory, 'source')
    const destination = path.join(directory, 'destination')
    await fs.mkdir(source)
    await fs.mkdir(destination)
    const file = path.join(source, 'note.txt')
    await fs.writeFile(file, 'move me')
    const host = makeHost({ confirmFilePreview: vi.fn(async () => true) })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'fileWebAction', operation: 'move', sourcePath: file, destinationPath: destination } as const

    const executed = await adapter.execute(action, context())
    expect(executed.ok, executed.message).toBe(true)
    await expect(fs.readFile(path.join(destination, 'note.txt'), 'utf8')).resolves.toBe('move me')

    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(undone.status).toBe('undone')
    await expect(fs.readFile(file, 'utf8')).resolves.toBe('move me')
  })

  it('rejects unsafe URL protocols before opening a link', async () => {
    const host = makeHost()
    const result = await new WindowsPlatformActions(host).execute({ type: 'fileWebAction', operation: 'openUrl', sourcePath: 'javascript:alert(1)' }, context())

    expect(result.ok).toBe(false)
    expect(host.openExternal).not.toHaveBeenCalled()
  })

  it('keeps webhook network access off by default and sends opted-in requests without following redirects', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const adapter = new WindowsPlatformActions(makeHost())
      const action = { type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://hooks.example.test/relay', text: 'triggered', method: 'PUT' } as const

      const blocked = await adapter.execute(action, context())
      expect(blocked.ok).toBe(false)
      expect(blocked.message).toContain('Allow webhook actions')
      expect(fetchMock).not.toHaveBeenCalled()

      const sent = await adapter.execute(action, context({ networkActionsEnabled: true }))
      expect(sent.ok).toBe(true)
      expect(fetchMock).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ method: 'PUT', body: 'triggered', redirect: 'error' }))

      const cleartextRemote = await adapter.execute({ ...action, sourcePath: 'http://hooks.example.test/relay' }, context({ networkActionsEnabled: true }))
      expect(cleartextRemote.ok).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally { vi.unstubAllGlobals() }
  })

  it('does not overwrite a clipboard value changed after the rule', async () => {
    const host = makeHost()
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'fileWebAction', operation: 'clipboard', text: 'rule value' } as const
    const executed = await adapter.execute(action, context())
    host.writeClipboard('manual later value')

    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(undone.status).toBe('failed')
    expect(host.readClipboard()).toBe('manual later value')
  })

  it('restores Relay window state only while the window still has the rule-applied state', async () => {
    const { window, bounds } = makeWindow()
    const host = makeHost({ platform: 'win32', getMainWindow: () => window })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'windowAction', operation: 'maximize' } as const
    const executed = await adapter.execute(action, context())
    window.setBounds({ x: 70, y: 40, width: 640, height: 480 })

    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(undone.status).toBe('failed')
    expect(bounds()).toEqual({ x: 70, y: 40, width: 640, height: 480 })
  })

  it('keeps keyboard input inert unless the action is explicitly enabled and confirmed', async () => {
    const host = makeHost({ confirmKeyboardInput: vi.fn(async () => false) })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'promptAction', operation: 'typeText', text: 'unsafe', inputEnabled: false } as const

    const result = await adapter.execute(action, context())

    expect(result.ok).toBe(false)
    expect(host.confirmKeyboardInput).not.toHaveBeenCalled()
  })

  it('asks again and uses the focused-window SendKeys path only for explicitly enabled input', async () => {
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      confirmKeyboardInput: vi.fn(async () => true),
      runPowerShellScript: vi.fn(async (script) => { scripts.push(script); return { code: 0, stdout: '', stderr: '' } })
    })

    const result = await new WindowsPlatformActions(host).execute({ type: 'promptAction', operation: 'sendKeys', text: '{ENTER}', inputEnabled: true }, context())

    expect(result.ok).toBe(true)
    expect(host.confirmKeyboardInput).toHaveBeenCalledOnce()
    expect(scripts[0]).toContain('SendWait')
    expect(scripts[0]).toContain('{ENTER}')
  })

  it('hides Windows-only controls on unsupported platforms', async () => {
    const capabilities = await new WindowsPlatformActions(makeHost({ platform: 'linux', getMainWindow: () => null })).capabilities()

    expect(capabilities.systemAction).toEqual([])
    expect(capabilities.windowAction).toEqual([])
    expect(capabilities.promptAction).toEqual(['message', 'choice'])
  })

  it('never escalates a graceful close as a force close before the timeout prompt', async () => {
    const process = { pid: 42, name: 'editor.exe', path: 'C:\\Apps\\editor.exe' }
    const scripts: string[] = []
    const elevated = vi.fn(async () => ({ ok: true, message: 'elevated' }))
    const confirmForceClose = vi.fn(async () => false)
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => { scripts.push(script); return { code: 0, stdout: '', stderr: '' } })
    })
    const actionContext = context({
      watcher: { getAllProcesses: () => [process], getProcesses: () => [process] },
      waitForClosed: async () => false,
      confirmForceClose,
      elevatedOperation: elevated
    })

    const result = await new WindowsPlatformActions(host).execute({ type: 'processAction', operation: 'closeGracefully', exeName: process.name, runAsAdmin: true }, actionContext)

    expect(result.ok).toBe(false)
    expect(scripts).toHaveLength(0)
    expect(confirmForceClose).toHaveBeenCalledOnce()
    expect(elevated).toHaveBeenCalledOnce()
    expect(elevated).toHaveBeenCalledWith({ operation: 'closeProcess', exeName: process.name, force: false }, undefined)
  })

  it.each([
    { operation: 'pause' as const, capturedCount: 0, inverse: 'ResumeThread', expectedCount: 1 },
    { operation: 'resume' as const, capturedCount: 3, inverse: 'SuspendThread', expectedCount: 2 }
  ])('undoes $operation using the captured per-thread suspend count', async ({ operation, capturedCount, inverse, expectedCount }) => {
    const process = { pid: 43, name: 'editor.exe', path: 'C:\\Apps\\editor.exe' }
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        return { code: 0, stdout: JSON.stringify({ threads: [{ id: 99, previousCount: capturedCount }] }), stderr: '' }
      })
    })
    const action = { type: 'processAction', operation, pid: process.pid } as const
    const actionContext = context({ watcher: { getAllProcesses: () => [process], getProcesses: () => [process] } })
    const adapter = new WindowsPlatformActions(host)

    const executed = await adapter.execute(action, actionContext)
    const undone = await adapter.undo(action, actionContext, executed.undoToken)

    expect(undone.status).toBe('undone')
    expect(scripts[1]).toContain(inverse)
    expect(scripts[1]).toContain(`expected = ${expectedCount}`)
  })

  it('blocks protected processes before running any process script', async () => {
    const runPowerShellScript = vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
    const host = makeHost({ platform: 'win32', runPowerShellScript })
    const process = { pid: 4, name: 'explorer.exe', path: 'C:\\Windows\\explorer.exe' }
    const actionContext = context({ watcher: { getAllProcesses: () => [process], getProcesses: () => [process] } })

    const result = await new WindowsPlatformActions(host).execute({ type: 'processAction', operation: 'forceClose', pid: process.pid }, actionContext)

    expect(result.ok).toBe(false)
    expect(runPowerShellScript).not.toHaveBeenCalled()
  })

  it('restores Core Audio volume only when the user has not changed it later', async () => {
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        return { code: 0, stdout: JSON.stringify({ previous: 64, applied: 25 }), stderr: '' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setVolume', value: 25 } as const

    const executed = await adapter.execute(action, context())
    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(executed.ok).toBe(true)
    expect(undone.status).toBe('undone')
    expect(scripts[0]).toContain('SetMasterVolumeLevelScalar')
    expect(scripts[1]).toContain('Audio volume changed after Relay applied it')
    expect(scripts[1]).toContain('$previous = 64')
  })

  it('exposes audio controls only for endpoints that Core Audio reports', async () => {
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        const payload = script.includes('/list') ? { plans: [{ guid: '12345678-1234-1234-1234-123456789012', name: 'Balanced' }] }
          : script.includes('RelayDisplayRates]::List()') ? [{ id: '\\.\\DISPLAY1', name: 'Test Display', currentHz: 60, rates: [60, 120] }]
          : script.includes('WmiMonitorBrightness') ? { monitors: [] }
            : { render: true, capture: false }
        return { code: 0, stdout: JSON.stringify(payload), stderr: '' }
      })
    })

    const capabilities = await new WindowsPlatformActions(host).capabilities()

    expect(capabilities.systemAction).toContain('setVolume')
    expect(capabilities.systemAction).toContain('setOutputMuted')
    expect(capabilities.systemAction).toContain('setPowerPlan')
    expect(capabilities.systemAction).toContain('setRefreshRate')
    expect(capabilities.refreshDisplays).toEqual([{ id: '\\.\\DISPLAY1', name: 'Test Display', currentHz: 60, rates: [60, 120] }])
    expect(capabilities.powerPlans).toEqual([{ guid: '12345678-1234-1234-1234-123456789012', name: 'Balanced' }])
    expect(capabilities.systemAction).not.toContain('setMicrophoneMuted')
    expect(capabilities.systemAction).not.toContain('setBrightness')
  })

  it('hides system operations when this Windows host reports no supported device or stable capability', async () => {
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        const payload = script.includes('/list') ? { plans: [] }
          : script.includes('WmiMonitorBrightness') ? { monitors: [] }
            : script.includes('RelayDisplayRates]::List()') ? []
              : script.includes('$wifi = @()') ? { wifiAdapters: [], bluetoothRadios: [] }
                : { render: false, capture: false }
        return { code: 0, stdout: JSON.stringify(payload), stderr: '' }
      })
    })

    const capabilities = await new WindowsPlatformActions(host).capabilities()

    for (const operation of ['setWifi', 'setBluetooth', 'setRefreshRate', 'setBrightness', 'setVolume', 'setOutputMuted', 'setMicrophoneMuted', 'setDefaultAudioOutput', 'setDefaultAudioInput', 'setDoNotDisturb']) {
      expect(capabilities.systemAction).not.toContain(operation)
    }
  })

  it('exposes detected radios and restores a Wi-Fi adapter only while its state is unchanged', async () => {
    let enabled = true
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        if (script.includes('$wifi = @()')) return { code: 0, stdout: JSON.stringify({ wifiAdapters: [{ name: 'Wi-Fi', label: 'Intel Wireless Adapter' }], bluetoothRadios: [{ id: 'USB\\VID_1234&PID_5678', name: 'Bluetooth Radio' }] }), stderr: '' }
        if (script.includes('Get-NetAdapter -Name')) return { code: 0, stdout: JSON.stringify({ enabled }), stderr: '' }
        if (script.includes('Disable-NetAdapter')) { enabled = false; return { code: 0, stdout: '{"ok":true}', stderr: '' } }
        if (script.includes('Enable-NetAdapter')) { enabled = true; return { code: 0, stdout: '{"ok":true}', stderr: '' } }
        return { code: 0, stdout: JSON.stringify({ plans: [], monitors: [], render: false, capture: false }), stderr: '' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setWifi', target: 'Wi-Fi', value: false } as const

    const capabilities = await adapter.capabilities()
    const executed = await adapter.execute(action, context())
    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(capabilities.systemAction).toContain('setWifi')
    expect(capabilities.systemAction).toContain('setBluetooth')
    expect(capabilities.wifiAdapters).toEqual([{ id: 'Wi-Fi', name: 'Intel Wireless Adapter' }])
    expect(capabilities.bluetoothRadios).toEqual([{ id: 'USB\\VID_1234&PID_5678', name: 'Bluetooth Radio' }])
    expect(executed.ok).toBe(true)
    expect(undone.status).toBe('undone')
    expect(enabled).toBe(true)
    expect(scripts.some((script) => script.includes('Disable-NetAdapter -Name \'Wi-Fi\''))).toBe(true)
  })

  it('does not undo a radio action over a later manual state change', async () => {
    let enabled = true
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        if (script.includes('$wifi = @()')) return { code: 0, stdout: JSON.stringify({ wifiAdapters: [{ name: 'Wi-Fi', label: 'Wireless Adapter' }], bluetoothRadios: [] }), stderr: '' }
        if (script.includes('Get-NetAdapter -Name')) return { code: 0, stdout: JSON.stringify({ enabled }), stderr: '' }
        if (script.includes('Disable-NetAdapter')) { enabled = false; return { code: 0, stdout: '{"ok":true}', stderr: '' } }
        if (script.includes('Enable-NetAdapter')) { enabled = true; return { code: 0, stdout: '{"ok":true}', stderr: '' } }
        return { code: 0, stdout: '{}', stderr: '' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setWifi', target: 'Wi-Fi', value: false } as const
    const executed = await adapter.execute(action, context())
    enabled = true // Simulate a later choice made in Windows Settings.

    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(undone.status).toBe('failed')
    expect(enabled).toBe(true)
  })

  it('routes elevated radio changes and their undo through the fixed helper operation', async () => {
    let enabled = true
    const elevatedOperation = vi.fn(async (request: { operation: string; adapterName?: string; enabled: boolean }) => {
      enabled = request.enabled
      return { ok: true, message: `Applied ${request.operation}` }
    })
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        if (script.includes('$wifi = @()')) return { code: 0, stdout: JSON.stringify({ wifiAdapters: [{ name: 'Wi-Fi', label: 'Wireless Adapter' }], bluetoothRadios: [] }), stderr: '' }
        if (script.includes('Get-NetAdapter -Name')) return { code: 0, stdout: JSON.stringify({ enabled }), stderr: '' }
        return { code: 1, stdout: '', stderr: 'The elevated action should not run in the unelevated process.' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setWifi', target: 'Wi-Fi', value: false, runAsAdmin: true } as const
    const actionContext = context({ elevatedOperation })

    const executed = await adapter.execute(action, actionContext)
    const undone = await adapter.undo(action, actionContext, executed.undoToken)

    expect(executed.ok).toBe(true)
    expect(undone.status).toBe('undone')
    expect(elevatedOperation).toHaveBeenNthCalledWith(1, { operation: 'setWifi', adapterName: 'Wi-Fi', enabled: false }, undefined)
    expect(elevatedOperation).toHaveBeenNthCalledWith(2, { operation: 'setWifi', adapterName: 'Wi-Fi', enabled: true }, undefined)
  })

  it('applies only a detected refresh rate and restores it if the rate is still unchanged', async () => {
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        if (script.includes('RelayDisplayRates]::List()')) return { code: 0, stdout: JSON.stringify([{ id: '\\.\\DISPLAY1', name: 'Test Display', currentHz: 60, rates: [60, 120] }]), stderr: '' }
        if (script.includes('$targetFrequency = 120')) return { code: 0, stdout: '{"previous":60,"applied":120}', stderr: '' }
        if (script.includes('The display refresh rate changed after Relay applied it')) return { code: 0, stdout: '{"ok":true}', stderr: '' }
        return { code: 1, stdout: '', stderr: 'Unexpected display script' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setRefreshRate', target: '\\.\\DISPLAY1', value: 120 } as const

    const executed = await adapter.execute(action, context())
    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(executed.ok).toBe(true)
    expect(undone.status).toBe('undone')
    expect(scripts.some((script) => script.includes('CDS_TEST') || script.includes('TestMode = 2'))).toBe(true)
    expect(scripts.at(-1)).toContain('$current -ne $applied')
  })

  it('keeps a later manual refresh-rate choice instead of restoring over it', async () => {
    let currentHz = 60
    let sawCompareBeforeRestore = false
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        if (script.includes('RelayDisplayRates]::List()')) return { code: 0, stdout: JSON.stringify([{ id: '\\.\\DISPLAY1', name: 'Test Display', currentHz: 60, rates: [60, 120, 144] }]), stderr: '' }
        if (script.includes('$targetFrequency = 120')) { currentHz = 120; return { code: 0, stdout: '{"previous":60,"applied":120}', stderr: '' } }
        sawCompareBeforeRestore = script.includes('$current -ne $applied')
        return currentHz === 120 ? { code: 0, stdout: '{"ok":true}', stderr: '' } : { code: 1, stdout: '', stderr: 'The display refresh rate changed after Relay applied it' }
      })
    })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'systemAction', operation: 'setRefreshRate', target: '\\.\\DISPLAY1', value: 120 } as const
    const executed = await adapter.execute(action, context())
    currentHz = 144 // Simulate the user selecting a later mode in Windows Settings.

    const undone = await adapter.undo(action, context(), executed.undoToken)

    expect(undone.status).toBe('failed')
    expect(currentHz).toBe(144)
    expect(sawCompareBeforeRestore).toBe(true)
  })

  it('targets one verified external window and restores its captured state', async () => {
    const previous = { x: 10, y: 20, width: 600, height: 400, showCmd: 1, topmost: false }
    const applied = { ...previous, showCmd: 3 }
    const scripts: string[] = []
    const host = makeHost({
      platform: 'win32',
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        if (scripts.length === 1) return { code: 0, stdout: JSON.stringify({ pid: 52, path: 'C:\\Apps\\editor.exe', title: 'Editor', state: previous }), stderr: '' }
        if (scripts.length === 2) return { code: 0, stdout: JSON.stringify({ previous, applied }), stderr: '' }
        return { code: 0, stdout: '{"ok":true}', stderr: '' }
      })
    })
    const process = { pid: 52, name: 'editor.exe', path: 'C:\\Apps\\editor.exe' }
    const actionContext = context({ watcher: { getAllProcesses: () => [process], getProcesses: () => [process] } })
    const adapter = new WindowsPlatformActions(host)
    const action = { type: 'windowAction', operation: 'maximize', targetPid: process.pid } as const

    const executed = await adapter.execute(action, actionContext)
    const undone = await adapter.undo(action, actionContext, executed.undoToken)

    expect(executed.ok).toBe(true)
    expect(undone.status).toBe('undone')
    expect(scripts[0]).toContain('FindWindows(52')
    expect(scripts[1]).toContain('Window process identity changed')
    expect(scripts[2]).toContain('Window changed after Relay applied it')
  })

  it('checks protected-process policy before applying an external window action', async () => {
    const runPowerShellScript = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify({ pid: 4, path: 'C:\\Windows\\explorer.exe', title: 'Desktop', state: { x: 0, y: 0, width: 1, height: 1, showCmd: 1, topmost: false } }),
      stderr: ''
    }))
    const host = makeHost({ platform: 'win32', runPowerShellScript })
    const process = { pid: 4, name: 'explorer.exe', path: 'C:\\Windows\\explorer.exe' }
    const actionContext = context({ watcher: { getAllProcesses: () => [process], getProcesses: () => [process] } })

    const result = await new WindowsPlatformActions(host).execute({ type: 'windowAction', operation: 'minimize', targetPid: process.pid }, actionContext)

    expect(result.ok).toBe(false)
    expect(runPowerShellScript).toHaveBeenCalledOnce()
  })

  it('opens a selected executable on a detected display and closes only that Relay-launched process on undo', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-platform-monitor-'))
    directories.push(directory)
    const executable = path.join(directory, 'viewer.exe')
    await fs.writeFile(executable, 'fake executable')
    const scripts: string[] = []
    const processes: Array<{ pid: number; name: string; path: string }> = []
    const host = makeHost({
      platform: 'win32',
      getDisplayBounds: vi.fn(() => ({ x: 1000, y: 0, width: 1400, height: 900 })),
      launchApp: vi.fn(async () => {
        const launched = { pid: 53, name: 'viewer.exe', path: executable }
        processes.push(launched)
        return { pid: launched.pid }
      }),
      runPowerShellScript: vi.fn(async (script) => {
        scripts.push(script)
        return scripts.length === 1 ? { code: 0, stdout: '{"title":"Viewer"}', stderr: '' } : { code: 0, stdout: '', stderr: '' }
      })
    })
    const actionContext = context({
      watcher: { getAllProcesses: () => processes, getProcesses: () => processes },
      waitForClosed: async () => true
    })
    const adapter = new WindowsPlatformActions(host)
    const action: Extract<RuleAction, { type: 'windowAction' }> = { type: 'windowAction', operation: 'openOnMonitor', exePath: executable, args: ['--open', 'C:\\Work Files'], monitorIndex: 1 }

    const executed = await adapter.execute(action, actionContext)
    const undone = await adapter.undo(action, actionContext, executed.undoToken)

    expect(executed.ok).toBe(true)
    expect(executed.message).toContain('display 2')
    expect(undone.status).toBe('undone')
    expect(host.launchApp).toHaveBeenCalledWith(executable, ['--open', 'C:\\Work Files'])
    expect(scripts[0]).toContain('Apply($selected.Handle, 4, 1000, 0, $width, $height')
    expect(scripts[1]).toContain('CloseMainWindow')
  })
})
