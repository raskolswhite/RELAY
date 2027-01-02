import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PlatformAction, PlatformActionCapabilities } from '../../shared/types/domain'
import type { ActionExecutionResult, ActionUndoResult } from '../../shared/registries'
import type { ActionContext } from './actions.service'
import { isProtectedTarget } from './safety.service'
import { parseWebhookEndpoint } from '../../shared/utils/webhook'

export interface PlatformActionAdapter {
  execute(action: PlatformAction, context: ActionContext): Promise<ActionExecutionResult>
  undo(action: PlatformAction, context: ActionContext, token?: unknown): Promise<ActionUndoResult>
  capabilities(): Promise<PlatformActionCapabilities>
}

export interface PlatformActionHost {
  platform: NodeJS.Platform
  runPowerShellScript?: (script: string, signal?: AbortSignal) => Promise<PowerShellResult>
  getDisplayBounds?: (index: number) => { x: number; y: number; width: number; height: number } | null
  getDisplays?: () => Array<{ index: number; label: string }>
  launchApp?: (executablePath: string, args: string[]) => Promise<{ pid: number }>
  confirmFilePreview(operation: string, paths: string[]): Promise<boolean>
  confirmKeyboardInput(): Promise<boolean>
  prompt(action: Extract<PlatformAction, { type: 'promptAction' }>): Promise<{ accepted: boolean; value?: string }>
  openExternal(url: string): Promise<void>
  openPath(target: string): Promise<string>
  trashItem(target: string): Promise<void>
  readClipboard(): string
  writeClipboard(value: string): void
  startKeepAwake(durationSeconds: number, onExpired?: () => void): string
  releaseKeepAwake(token: string): void
  getMainWindow(): ActionWindow | null
}

export interface ActionWindow {
  isMinimized(): boolean
  isMaximized(): boolean
  isAlwaysOnTop(): boolean
  getBounds(): { x: number; y: number; width: number; height: number }
  minimize(): void
  maximize(): void
  restore(): void
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void
  setAlwaysOnTop(enabled: boolean): void
}

interface PowerShellResult {
  code: number
  stdout: string
  stderr: string
}

interface WindowStateSnapshot {
  x: number
  y: number
  width: number
  height: number
  showCmd: number
  topmost: boolean
}

interface UndoToken {
  kind: string
  previous?: unknown
  applied?: unknown
  target?: string
  metadata?: Record<string, unknown>
}

const MAX_PREVIEW_PATHS = 100
const MAX_POWERSHELL_OUTPUT = 64 * 1024
const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** Main-process adapter. Every OS operation is selected by a fixed enum branch. */
export class WindowsPlatformActions implements PlatformActionAdapter {
  private readonly keepAwakeTokens = new Map<string, string[]>()
  private cachedCapabilities: { checkedAt: number; value: PlatformActionCapabilities } | null = null
  private pendingCapabilities: Promise<PlatformActionCapabilities> | null = null

  constructor(private readonly host: PlatformActionHost) {}

  private runPowerShellScript(script: string, signal?: AbortSignal): Promise<PowerShellResult> {
    return this.host.runPowerShellScript?.(script, signal) ?? runPowerShell(script, signal)
  }

  async capabilities(): Promise<PlatformActionCapabilities> {
    if (this.cachedCapabilities && Date.now() - this.cachedCapabilities.checkedAt < 300_000) return this.cachedCapabilities.value
    if (this.pendingCapabilities) return this.pendingCapabilities
    this.pendingCapabilities = this.detectCapabilities().then((value) => {
      this.cachedCapabilities = { checkedAt: Date.now(), value }
      return value
    }).finally(() => { this.pendingCapabilities = null })
    return this.pendingCapabilities
  }

  private async detectCapabilities(): Promise<PlatformActionCapabilities> {
    const windows = this.host.platform === 'win32'
    const powerPlans: NonNullable<PlatformActionCapabilities['powerPlans']> = []
    const displays = windows ? this.host.getDisplays?.() ?? [] : []
    let wifiAdapters: NonNullable<PlatformActionCapabilities['wifiAdapters']> = []
    let bluetoothRadios: NonNullable<PlatformActionCapabilities['bluetoothRadios']> = []
    let refreshDisplays: NonNullable<PlatformActionCapabilities['refreshDisplays']> = []
    const systemAction: PlatformActionCapabilities['systemAction'] = windows
      ? ['setTheme', 'setWallpaper', 'keepAwake', 'releaseKeepAwake', 'lock', 'sleep', 'hibernate', 'shutdown', 'restart', 'cancelShutdown']
      : []
    if (windows) {
      const [availablePowerPlans, brightness, audio, radios, displaysWithRefreshRates] = await Promise.all([this.queryPowerPlans(), this.queryBrightness(), this.queryAudio(), this.queryRadios(), this.queryRefreshDisplays()])
      powerPlans.push(...availablePowerPlans)
      wifiAdapters = radios.wifiAdapters
      bluetoothRadios = radios.bluetoothRadios
      refreshDisplays = displaysWithRefreshRates
      if (powerPlans.length > 0) systemAction.unshift('setPowerPlan')
      if (brightness) systemAction.push('setBrightness')
      if (audio.render) systemAction.push('setVolume', 'setOutputMuted')
      if (audio.capture) systemAction.push('setMicrophoneMuted')
      if (wifiAdapters.length > 0) systemAction.push('setWifi')
      if (bluetoothRadios.length > 0) systemAction.push('setBluetooth')
      if (refreshDisplays.some((display) => display.rates.length > 1)) systemAction.push('setRefreshRate')
    }
    const windowAction: PlatformActionCapabilities['windowAction'] = windows
      ? ['showDesktop', 'minimize', 'maximize', 'restore', 'move', 'resize', 'snap', 'alwaysOnTop']
      : []
    if (windows && (displays.length > 0 || this.host.getDisplayBounds?.(0))) windowAction.push('openOnMonitor')
    return {
      systemAction,
      windowAction,
      processAction: windows ? ['pause', 'resume', 'setPriority', 'setCpuAffinity', 'trimMemory', 'terminateTree', 'closeGracefully', 'forceClose'] : [],
      fileWebAction: ['openUrl', 'openPath', 'copy', 'move', 'recycle', 'backup', 'clearTemp', 'clipboard', 'appendLog', 'webhook'],
      promptAction: ['message', 'choice', ...(windows ? ['speak', 'sendKeys', 'typeText'] as const : [])],
      flowAction: ['ifElse', 'repeat', 'waitUntil', 'stop', 'runRule', 'enterMode', 'leaveMode'],
      ...(windows ? { powerPlans, displays, wifiAdapters, bluetoothRadios, refreshDisplays } : {})
    }
  }

  async execute(action: PlatformAction, context: ActionContext): Promise<ActionExecutionResult> {
    try {
      if (action.type === 'fileWebAction') return await this.executeFileAction(action, context)
      if (action.type === 'promptAction') return await this.executePromptAction(action, context)
      if (action.type === 'systemAction') return await this.executeSystemAction(action, context)
      if (action.type === 'processAction') return await this.executeProcessAction(action, context)
      if (action.type === 'windowAction') return await this.executeWindowAction(action, context)
      return { ok: false, message: 'This action family is not supported.' }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  async undo(action: PlatformAction, context: ActionContext, token?: unknown): Promise<ActionUndoResult> {
    if (!token || typeof token !== 'object') return { status: 'notSupported', message: 'No saved previous value is available.' }
    const undo = token as UndoToken
    try {
      if (action.type === 'systemAction') return await this.undoSystemAction(action, undo, context)
      if (action.type === 'windowAction') return await this.undoWindowAction(action, undo, context)
      if (action.type === 'processAction') return await this.undoProcessAction(action, undo, context)
      if (action.type === 'fileWebAction' && action.operation === 'move') return await this.undoMove(action, undo)
      if (action.type === 'fileWebAction' && action.operation === 'clipboard') return this.undoClipboard(action, undo)
      return { status: 'notSupported', message: 'This operation does not have a safe inverse.' }
    } catch (error) {
      return { status: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  }

  private async executeSystemAction(action: Extract<PlatformAction, { type: 'systemAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (action.runAsAdmin && !['setPowerPlan', 'setWifi', 'setBluetooth'].includes(action.operation)) return unsupported('Administrator elevation is not enabled for this system action in Relay’s fixed allow-list.')
    if (action.operation === 'setWifi' || action.operation === 'setBluetooth') return this.executeRadioAction(action, context)
    if (action.operation === 'setRefreshRate') return this.executeRefreshRateAction(action, context)
    if (action.operation === 'setPowerPlan') {
      const guid = requireGuid(action.value)
      const before = await this.queryPowerPlan(context.signal)
      if (!before) return { ok: false, message: 'Windows did not report the current power plan, so Relay cannot save a safe undo value.' }
      const result = action.runAsAdmin
        ? await context.elevatedOperation({ operation: 'setPowerPlan', guid }, context.signal)
        : await runFile('powercfg.exe', ['/setactive', guid], context.signal)
      const ok = 'ok' in result ? result.ok : result.code === 0
      if (!ok) return { ok: false, message: 'Windows could not change the power plan.', suggestedFix: action.runAsAdmin ? 'Approve the Windows administrator prompt or turn off administrator access.' : 'Try enabling administrator approval for this power plan.' }
      const after = await this.queryPowerPlan(context.signal)
      if (after && after !== guid) return { ok: false, message: 'Windows reported a different active power plan after the change.' }
      return {
        ok: true,
        message: after === guid ? `Changed the active power plan to ${guid}` : `Windows accepted the power-plan request for ${guid}, but Relay could not verify the active plan.`,
        ...(after ? {} : { suggestedFix: 'Check Windows Power Options before relying on this rule.' }),
        undoToken: { kind: 'powerPlan', previous: before, applied: guid } satisfies UndoToken
      }
    }
    if (action.operation === 'setTheme') {
      const value = action.value
      if (value !== 'light' && value !== 'dark' && value !== 'system') return { ok: false, message: 'Choose light, dark, or system for the theme.' }
      if (this.host.platform !== 'win32') return unsupported('Windows light and dark mode is available only on Windows.')
      const result = await this.runPowerShellScript(windowsThemeSetScript(value), context.signal)
      const payload = parseJsonLine(result.stdout) as { previous?: unknown; applied?: unknown } | null
      if (result.code !== 0 || !payload?.previous || !payload.applied) return { ok: false, message: 'Windows could not change the light or dark mode setting.' }
      return { ok: true, message: `Changed Windows appearance to ${value}`, undoToken: { kind: 'windowsTheme', previous: payload.previous, applied: payload.applied } satisfies UndoToken }
    }
    if (action.operation === 'setWallpaper') {
      if (this.host.platform !== 'win32') return unsupported('Wallpaper changes are available only on Windows.')
      const wallpaper = requireText(typeof action.value === 'string' ? action.value : undefined, 'Choose an image file for the wallpaper.')
      const file = path.resolve(wallpaper)
      const info = await fs.stat(file)
      if (!info.isFile()) return { ok: false, message: 'Choose an image file, not a folder.' }
      const result = await this.runPowerShellScript(windowsWallpaperSetScript(file), context.signal)
      const payload = parseJsonLine(result.stdout) as { previous?: unknown; applied?: unknown } | null
      if (result.code !== 0 || typeof payload?.previous !== 'string' || payload.applied !== file) return { ok: false, message: 'Windows could not apply this wallpaper.' }
      return { ok: true, message: `Changed the Windows wallpaper to ${file}`, undoToken: { kind: 'wallpaper', previous: payload.previous, applied: file } satisfies UndoToken }
    }
    if (action.operation === 'setBrightness') {
      if (this.host.platform !== 'win32') return unsupported('Display brightness control is available only on supported Windows displays.')
      const value = Number(action.value)
      if (!Number.isInteger(value) || value < 0 || value > 100) return { ok: false, message: 'Brightness must be a whole number from 0 to 100.' }
      const result = await this.runPowerShellScript(windowsBrightnessSetScript(value, action.target), context.signal)
      const payload = parseJsonLine(result.stdout) as { previous?: unknown; applied?: unknown } | null
      if (result.code !== 0 || !Array.isArray(payload?.previous) || !Array.isArray(payload.applied) || payload.applied.length === 0) return { ok: false, message: 'Windows did not report a controllable display brightness setting.' }
      return { ok: true, message: `Set display brightness to ${value}%`, undoToken: { kind: 'brightness', previous: payload.previous, applied: payload.applied } satisfies UndoToken }
    }
    if (action.operation === 'setVolume' || action.operation === 'setOutputMuted' || action.operation === 'setMicrophoneMuted') {
      if (this.host.platform !== 'win32') return unsupported('Windows Core Audio controls are available only on Windows.')
      const result = await this.runPowerShellScript(windowsAudioSetScript(action), context.signal)
      const payload = parseJsonLine(result.stdout) as { previous?: unknown; applied?: unknown } | null
      if (result.code !== 0 || payload?.previous === undefined || payload.applied === undefined) return { ok: false, message: 'Windows did not provide a usable Core Audio control for the selected endpoint.' }
      const kind = action.operation === 'setVolume' ? 'audioVolume' : 'audioMute'
      return { ok: true, message: action.operation === 'setVolume' ? `Set output volume to ${String(action.value)}%` : `Changed ${action.operation === 'setOutputMuted' ? 'output' : 'microphone'} mute state to ${String(action.value)}`, undoToken: { kind, previous: payload.previous, applied: payload.applied } satisfies UndoToken }
    }
    if (action.operation === 'keepAwake') {
      const duration = Number(action.durationSeconds)
      if (!Number.isInteger(duration) || duration < 1 || duration > 86400) return { ok: false, message: 'Keep awake needs a duration from 1 to 86,400 seconds.' }
      let token = ''
      token = this.host.startKeepAwake(duration, () => {
        this.keepAwakeTokens.set(context.ruleId, (this.keepAwakeTokens.get(context.ruleId) ?? []).filter((value) => value !== token))
      })
      this.keepAwakeTokens.set(context.ruleId, [...(this.keepAwakeTokens.get(context.ruleId) ?? []), token])
      return { ok: true, message: `Prevented sleep for ${duration} seconds`, undoToken: { kind: 'keepAwake', target: token } satisfies UndoToken }
    }
    if (action.operation === 'releaseKeepAwake') {
      const tokens = this.keepAwakeTokens.get(context.ruleId) ?? []
      for (const token of tokens) this.host.releaseKeepAwake(token)
      this.keepAwakeTokens.delete(context.ruleId)
      return tokens.length
        ? { ok: true, message: `Released ${tokens.length} Keep Awake request(s)` }
        : { ok: true, message: 'There are no Keep Awake requests from this rule to release.' }
    }
    if (action.operation === 'lock') {
      const result = await runFile('rundll32.exe', ['user32.dll,LockWorkStation'], context.signal)
      return result.code === 0 ? { ok: true, message: 'Locked the Windows session' } : { ok: false, message: 'Windows could not lock the session.' }
    }
    if (action.operation === 'shutdown' || action.operation === 'restart') {
      const seconds = Number(action.countdownSeconds ?? 60)
      if (!Number.isInteger(seconds) || seconds < 30 || seconds > 86400) return { ok: false, message: 'Shutdown and restart countdowns must be between 30 and 86,400 seconds.' }
      const args = action.operation === 'shutdown' ? ['/s', '/t', String(seconds)] : ['/r', '/t', String(seconds)]
      const result = await runFile('shutdown.exe', args, context.signal)
      return result.code === 0 ? { ok: true, message: `Windows scheduled ${action.operation} in ${seconds} seconds. Use Cancel shutdown to stop it.` } : { ok: false, message: `Windows could not schedule ${action.operation}.` }
    }
    if (action.operation === 'cancelShutdown') {
      const result = await runFile('shutdown.exe', ['/a'], context.signal)
      return result.code === 0 ? { ok: true, message: 'Canceled the pending Windows shutdown or restart' } : { ok: false, message: 'Windows has no pending shutdown to cancel.' }
    }
    if (action.operation === 'sleep' || action.operation === 'hibernate') {
      if (this.host.platform !== 'win32') return unsupported('Windows sleep and hibernate are available only on Windows.')
      const args = action.operation === 'hibernate' ? ['powrprof.dll,SetSuspendState', '1,1,0'] : ['powrprof.dll,SetSuspendState', '0,1,0']
      const result = await runFile('rundll32.exe', args, context.signal)
      return result.code === 0 ? { ok: true, message: `Requested Windows ${action.operation}` } : { ok: false, message: `Windows could not enter ${action.operation}.` }
    }
    return unsupported(`${humanize(action.operation)} is not exposed by a stable Windows capability on this PC.`)
  }

  private async undoSystemAction(action: Extract<PlatformAction, { type: 'systemAction' }>, token: UndoToken, context: ActionContext): Promise<ActionUndoResult> {
    if (token.kind === 'keepAwake' && token.target) {
      this.host.releaseKeepAwake(token.target)
      this.keepAwakeTokens.set(context.ruleId, (this.keepAwakeTokens.get(context.ruleId) ?? []).filter((value) => value !== token.target))
      return { status: 'undone', message: 'Released the Keep Awake request' }
    }
    if (token.kind === 'windowsTheme' && token.previous && token.applied) {
      const result = await this.runPowerShellScript(windowsThemeRestoreScript(token.previous, token.applied), context.signal)
      return result.code === 0 ? { status: 'undone', message: 'Restored the previous Windows appearance setting' } : { status: 'failed', message: 'Windows appearance changed after this rule or could not be restored; the later setting was kept.' }
    }
    if (token.kind === 'wallpaper' && typeof token.previous === 'string' && typeof token.applied === 'string') {
      const result = await this.runPowerShellScript(windowsWallpaperRestoreScript(token.previous, token.applied), context.signal)
      return result.code === 0 ? { status: 'undone', message: 'Restored the previous Windows wallpaper' } : { status: 'failed', message: 'The wallpaper changed after this rule or could not be restored; the later wallpaper was kept.' }
    }
    if (token.kind === 'brightness' && Array.isArray(token.previous) && Array.isArray(token.applied)) {
      const result = await this.runPowerShellScript(windowsBrightnessRestoreScript(token.previous, token.applied), context.signal)
      return result.code === 0 ? { status: 'undone', message: 'Restored the previous supported display brightness values' } : { status: 'failed', message: 'A display brightness changed after this rule or could not be restored; the later setting was kept.' }
    }
    if ((token.kind === 'audioVolume' || token.kind === 'audioMute') && token.previous !== undefined && token.applied !== undefined) {
      const result = await this.runPowerShellScript(windowsAudioRestoreScript(action.operation, token.previous, token.applied), context.signal)
      return result.code === 0 ? { status: 'undone', message: `Restored the previous ${token.kind === 'audioVolume' ? 'output volume' : 'audio mute'} setting` } : { status: 'failed', message: 'The audio setting changed after this rule or could not be restored; the later setting was kept.' }
    }
    if (token.kind === 'powerPlan') {
      const before = typeof token.previous === 'string' ? token.previous : null
      const applied = typeof token.applied === 'string' ? token.applied : null
      if (!before || !applied) return { status: 'notSupported', message: 'The previous power plan was unavailable.' }
      const current = await this.queryPowerPlan(context.signal)
      if (current !== applied) return { status: 'failed', message: 'The active power plan changed after this rule; the later choice was kept.' }
      const result = action.runAsAdmin
        ? await context.elevatedOperation({ operation: 'setPowerPlan', guid: before }, context.signal)
        : await runFile('powercfg.exe', ['/setactive', before], context.signal)
      const ok = 'ok' in result ? result.ok : result.code === 0
      return ok ? { status: 'undone', message: `Restored power plan ${before}` } : { status: 'failed', message: 'Windows could not restore the previous power plan.' }
    }
    if (token.kind === 'radio' && (action.operation === 'setWifi' || action.operation === 'setBluetooth') && token.target && typeof token.previous === 'boolean' && typeof token.applied === 'boolean') {
      const current = await this.queryRadioState(action.operation, token.target, context.signal)
      if (current === null) return { status: 'failed', message: 'Windows could not read the current radio state; no change was made.' }
      if (current !== token.applied) return { status: 'failed', message: 'The radio state changed after Relay applied it; the later choice was kept.' }
      const changed = await this.changeRadioState(action.operation, token.target, token.previous, action.runAsAdmin === true, context)
      if (!changed) return { status: 'failed', message: 'Windows could not restore the previous radio state.' }
      const restored = await this.queryRadioState(action.operation, token.target, context.signal)
      return restored === token.previous
        ? { status: 'undone', message: `Restored the previous ${action.operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'} state` }
        : { status: 'failed', message: 'Windows did not verify the previous radio state after restore.' }
    }
    if (token.kind === 'refreshRate' && action.operation === 'setRefreshRate' && token.target && Number.isInteger(token.previous) && Number.isInteger(token.applied)) {
      const result = await this.runPowerShellScript(windowsRefreshRateRestoreScript(token.target, Number(token.previous), Number(token.applied)), context.signal)
      return result.code === 0
        ? { status: 'undone', message: 'Restored the previous display refresh rate' }
        : { status: 'failed', message: 'The display refresh rate changed after Relay applied it or the previous rate could not be restored; the later setting was kept.' }
    }
    return { status: 'notSupported', message: `${humanize(action.operation)} has no saved state to restore.` }
  }

  private async executeRefreshRateAction(action: Extract<PlatformAction, { type: 'systemAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (this.host.platform !== 'win32') return unsupported('Display refresh-rate changes are available only on Windows displays that expose supported modes.')
    if (!Number.isInteger(action.value) || Number(action.value) < 2 || Number(action.value) > 1000) return { ok: false, message: 'Choose a whole-number display refresh rate from 2 to 1000 Hz.' }
    const target = requireText(action.target, 'Choose a detected display for the refresh-rate change.')
    const displays = await this.queryRefreshDisplays(context.signal)
    const display = displays.find((item) => item.id === target)
    if (!display || !display.rates.includes(Number(action.value))) return { ok: false, message: 'This display does not report the requested refresh rate for its current resolution. Choose one of the detected rates.' }
    const result = await this.runPowerShellScript(windowsRefreshRateSetScript(target, Number(action.value)), context.signal)
    const payload = parseJsonLine(result.stdout) as { previous?: unknown; applied?: unknown } | null
    if (result.code !== 0 || !Number.isInteger(payload?.previous) || payload?.applied !== Number(action.value)) return { ok: false, message: 'Windows could not apply and verify this display refresh rate.' }
    return {
      ok: true,
      message: `Changed ${display.name} refresh rate to ${Number(action.value)} Hz`,
      undoToken: { kind: 'refreshRate', target, previous: Number(payload.previous), applied: Number(payload.applied) } satisfies UndoToken
    }
  }

  private async executeRadioAction(action: Extract<PlatformAction, { type: 'systemAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (this.host.platform !== 'win32') return unsupported('Wi-Fi and Bluetooth controls are available only on Windows.')
    const operation: 'setWifi' | 'setBluetooth' = action.operation === 'setWifi' ? 'setWifi' : 'setBluetooth'
    if (typeof action.value !== 'boolean') return { ok: false, message: 'Choose whether the radio should be enabled or disabled.' }
    const target = requireText(action.target, `Choose a detected ${operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'}.`)
    const detected = await this.queryRadios(context.signal)
    const exists = operation === 'setWifi'
      ? detected.wifiAdapters.some((adapter) => adapter.id === target)
      : detected.bluetoothRadios.some((radio) => radio.id === target)
    if (!exists) return { ok: false, message: 'The selected radio was not detected on this PC. Refresh the builder and choose an available device.' }
    const previous = await this.queryRadioState(operation, target, context.signal)
    if (previous === null) return { ok: false, message: 'Windows could not read the selected radio state, so Relay made no change.' }
    if (previous === action.value) return { ok: true, message: `The selected ${operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'} is already ${action.value ? 'enabled' : 'disabled'}.` }
    const changed = await this.changeRadioState(operation, target, action.value, action.runAsAdmin === true, context)
    if (!changed) return { ok: false, message: `Windows could not ${action.value ? 'enable' : 'disable'} the selected radio.`, suggestedFix: 'If Windows requires elevation, enable administrator approval for this step.' }
    const applied = await this.queryRadioState(operation, target, context.signal)
    if (applied !== action.value) return { ok: false, message: 'Windows did not verify the requested radio state.' }
    return {
      ok: true,
      message: `Changed the selected ${operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'} to ${action.value ? 'enabled' : 'disabled'}`,
      undoToken: { kind: 'radio', target, previous, applied } satisfies UndoToken
    }
  }

  private async queryRadioState(operation: 'setWifi' | 'setBluetooth', target: string, signal?: AbortSignal): Promise<boolean | null> {
    const result = await this.runPowerShellScript(windowsRadioStateScript(operation, target), signal)
    const payload = parseJsonLine(result.stdout)
    return result.code === 0 && typeof payload?.['enabled'] === 'boolean' ? payload['enabled'] : null
  }

  private async changeRadioState(operation: 'setWifi' | 'setBluetooth', target: string, enabled: boolean, runAsAdmin: boolean, context: ActionContext): Promise<boolean> {
    if (runAsAdmin) {
      const request = operation === 'setWifi'
        ? { operation, adapterName: target, enabled } as const
        : { operation, instanceId: target, enabled } as const
      const result = await context.elevatedOperation(request, context.signal)
      return result.ok
    }
    const result = await this.runPowerShellScript(windowsRadioChangeScript(operation, target, enabled), context.signal)
    return result.code === 0
  }

  private async queryPowerPlan(signal?: AbortSignal): Promise<string | null> {
    if (this.host.platform !== 'win32') return null
    const script = "$text = (& powercfg.exe /getactivescheme 2>&1 | Out-String); if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; $match = [regex]::Match($text, '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'); if (-not $match.Success) { exit 1 }; [ordered]@{ guid = $match.Value } | ConvertTo-Json -Compress"
    const result = await this.runPowerShellScript(script, signal)
    const payload = parseJsonLine(result.stdout)
    return result.code === 0 && typeof payload?.['guid'] === 'string' ? payload['guid'] : null
  }

  private async queryPowerPlans(signal?: AbortSignal): Promise<Array<{ guid: string; name: string }>> {
    if (this.host.platform !== 'win32') return []
    const script = "$ErrorActionPreference = 'Stop'; $text = (& powercfg.exe /list 2>&1 | Out-String); if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; $plans = @(); foreach ($match in [regex]::Matches($text, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\\s+\\(([^)]+)\\)')) { $plans += [ordered]@{ guid = $match.Groups[1].Value; name = $match.Groups[2].Value.Trim() } }; [ordered]@{ plans = $plans } | ConvertTo-Json -Depth 4 -Compress"
    const result = await this.runPowerShellScript(script, signal)
    const payload = parseJsonLine(result.stdout)
    const plans = payload?.['plans']
    if (result.code !== 0 || !plans) return []
    const items = Array.isArray(plans) ? plans : [plans]
    return items.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const plan = item as { guid?: unknown; name?: unknown }
      return typeof plan.guid === 'string' && typeof plan.name === 'string' ? [{ guid: plan.guid, name: plan.name }] : []
    })
  }

  private async queryBrightness(signal?: AbortSignal): Promise<boolean> {
    if (this.host.platform !== 'win32') return false
    const result = await this.runPowerShellScript(windowsBrightnessQueryScript(), signal)
    const payload = parseJsonLine(result.stdout)
    const monitors = payload?.['monitors']
    return result.code === 0 && (Array.isArray(monitors) ? monitors.length > 0 : Boolean(monitors))
  }

  private async queryAudio(signal?: AbortSignal): Promise<{ render: boolean; capture: boolean }> {
    if (this.host.platform !== 'win32') return { render: false, capture: false }
    const result = await this.runPowerShellScript(windowsAudioQueryScript(), signal)
    const payload = parseJsonLine(result.stdout)
    return {
      render: result.code === 0 && payload?.['render'] === true,
      capture: result.code === 0 && payload?.['capture'] === true
    }
  }

  private async queryRadios(signal?: AbortSignal): Promise<{
    wifiAdapters: NonNullable<PlatformActionCapabilities['wifiAdapters']>
    bluetoothRadios: NonNullable<PlatformActionCapabilities['bluetoothRadios']>
  }> {
    if (this.host.platform !== 'win32') return { wifiAdapters: [], bluetoothRadios: [] }
    const result = await this.runPowerShellScript(windowsRadioQueryScript(), signal)
    const payload = parseJsonLine(result.stdout)
    if (result.code !== 0 || !payload) return { wifiAdapters: [], bluetoothRadios: [] }
    const wifiAdapters = asArray(payload['wifiAdapters']).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const adapter = item as { name?: unknown; label?: unknown }
      return typeof adapter.name === 'string' && typeof adapter.label === 'string' ? [{ id: adapter.name, name: adapter.label }] : []
    })
    const bluetoothRadios = asArray(payload['bluetoothRadios']).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const radio = item as { id?: unknown; name?: unknown }
      return typeof radio.id === 'string' && typeof radio.name === 'string' ? [{ id: radio.id, name: radio.name }] : []
    })
    return { wifiAdapters, bluetoothRadios }
  }

  private async queryRefreshDisplays(signal?: AbortSignal): Promise<NonNullable<PlatformActionCapabilities['refreshDisplays']>> {
    if (this.host.platform !== 'win32') return []
    const result = await this.runPowerShellScript(windowsRefreshQueryScript(), signal)
    const payload = parseJsonDocument(result.stdout)
    if (result.code !== 0 || !payload) return []
    return asArray(payload).flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const display = item as { id?: unknown; name?: unknown; currentHz?: unknown; rates?: unknown }
      const rates = asArray(display.rates).filter((rate): rate is number => Number.isInteger(rate) && Number(rate) > 1 && Number(rate) <= 1000)
      return typeof display.id === 'string' && typeof display.name === 'string' && Number.isInteger(display.currentHz) && Number(display.currentHz) > 1 && rates.includes(Number(display.currentHz))
        ? [{ id: display.id, name: display.name, currentHz: Number(display.currentHz), rates: [...new Set(rates)].sort((a, b) => a - b) }]
        : []
    })
  }

  private async executePromptAction(action: Extract<PlatformAction, { type: 'promptAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (action.operation === 'message' || action.operation === 'choice') {
      const result = await this.host.prompt(action)
      if (!result.accepted) return { ok: false, message: `${humanize(action.operation)} canceled.` }
      if (action.operation === 'choice' && action.resultVariable) context.setRuntimeVariable?.(action.resultVariable, result.value ?? '')
      return { ok: true, message: action.operation === 'choice' ? `Saved the selected choice to ${action.resultVariable || 'the prompt result'}` : 'Displayed the message' }
    }
    if (action.operation === 'speak') {
      if (this.host.platform !== 'win32') return unsupported('Speech synthesis is available only on Windows.')
      const script = `$speaker = New-Object -ComObject SAPI.SpVoice; [void]$speaker.Speak(${psQuote(action.text)}); [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
      const result = await this.runPowerShellScript(script, context.signal)
      return result.code === 0 ? { ok: true, message: 'Spoke the configured message' } : { ok: false, message: 'Windows speech synthesis could not speak this message.' }
    }
    if (!action.inputEnabled) return { ok: false, message: 'Keyboard input is disabled for this action. Enable it explicitly before saving.' }
    if (!(await this.host.confirmKeyboardInput())) return { ok: false, message: 'Keyboard input canceled; no keys were sent.' }
    if (this.host.platform !== 'win32') return unsupported('Keyboard input is available only on Windows.')
    const text = action.operation === 'typeText' ? escapeSendKeysLiteral(action.text) : action.text
    const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(${psQuote(text)}); [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
    const result = await this.runPowerShellScript(script, context.signal)
    return result.code === 0 ? { ok: true, message: action.operation === 'typeText' ? 'Typed the configured text into the focused window' : 'Sent the configured keystrokes to the focused window' } : { ok: false, message: 'Windows could not send keyboard input.' }
  }

  private async executeWindowAction(action: Extract<PlatformAction, { type: 'windowAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (this.host.platform !== 'win32') return unsupported('Window control is available only on Windows.')
    if (action.operation === 'showDesktop') {
      const result = await this.runPowerShellScript("$shell = New-Object -ComObject Shell.Application; $shell.MinimizeAll(); [ordered]@{ ok = $true } | ConvertTo-Json -Compress", context.signal)
      return result.code === 0 ? { ok: true, message: 'Minimized windows to show the desktop' } : { ok: false, message: 'Windows could not show the desktop.' }
    }
    if (action.operation === 'openOnMonitor') return this.openAppOnMonitor(action, context)
    if (action.targetPid || action.targetTitle) return this.executeOtherWindowAction(action, context)
    const window = this.host.getMainWindow()
    if (!window) return { ok: false, message: 'Relay does not have an open window to control.' }
    const previous = readWindowState(window)
    if (action.operation === 'minimize') window.minimize()
    else if (action.operation === 'maximize') window.maximize()
    else if (action.operation === 'restore') window.restore()
    else if (action.operation === 'alwaysOnTop') window.setAlwaysOnTop(action.enabled ?? false)
    else {
      const bounds = window.getBounds()
      if (action.operation === 'move') window.setBounds({ ...bounds, x: action.x ?? bounds.x, y: action.y ?? bounds.y })
      else if (action.operation === 'resize') window.setBounds({ ...bounds, width: action.width ?? bounds.width, height: action.height ?? bounds.height })
      else if (action.operation === 'snap') window.setBounds({ x: action.x ?? 0, y: action.y ?? 0, width: action.width ?? bounds.width, height: action.height ?? bounds.height })
      else return unsupported(`Window operation ${humanize(action.operation)} is not available.`)
    }
    return { ok: true, message: `${humanize(action.operation)} the Relay window`, undoToken: { kind: 'window', previous, applied: readWindowState(window) } satisfies UndoToken }
  }

  private async executeOtherWindowAction(action: Extract<PlatformAction, { type: 'windowAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    const resolved = await this.runPowerShellScript(otherWindowResolveScript(action.targetPid, action.targetTitle), context.signal)
    const target = parseJsonLine(resolved.stdout) as { pid?: number; path?: string; title?: string; state?: WindowStateSnapshot } | null
    if (resolved.code !== 0 || !target || !Number.isInteger(target.pid) || !target.path || !target.state) return { ok: false, message: 'Relay could not find one unambiguous window matching the selected process ID or exact title.' }
    const targetPid = target.pid as number
    const process = context.watcher.getAllProcesses().find((item) => item.pid === targetPid)
    if (!process?.path || process.path.toLowerCase() !== target.path.toLowerCase()) return { ok: false, message: 'The target process identity could not be verified against the process watcher.' }
    if (isProtectedTarget(process.name, process.path)) return { ok: false, message: `${process.name} is protected by Relay and its window cannot be changed.` }
    const applied = await this.runPowerShellScript(otherWindowApplyScript(action, targetPid, process.path, target.title ?? ''), context.signal)
    const payload = parseJsonLine(applied.stdout) as { previous?: WindowStateSnapshot; applied?: WindowStateSnapshot } | null
    if (applied.code !== 0 || !payload?.previous || !payload.applied) return { ok: false, message: 'Windows could not apply the requested change to this window.' }
    return {
      ok: true,
      message: `${humanize(action.operation)} ${target.title ? `“${target.title}”` : process.name}`,
      undoToken: { kind: 'externalWindow', target: String(targetPid), previous: payload.previous, applied: payload.applied, metadata: { path: process.path, title: target.title ?? '' } } satisfies UndoToken
    }
  }

  private async openAppOnMonitor(action: Extract<PlatformAction, { type: 'windowAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    const rawPath = requireText(action.exePath, 'Choose an application to open on the selected display.')
    const executablePath = path.resolve(rawPath)
    if (path.extname(executablePath).toLowerCase() !== '.exe') return { ok: false, message: 'Choose a Windows .exe application.' }
    if (isProtectedTarget(path.basename(executablePath), executablePath)) return { ok: false, message: 'Relay will not launch a protected Windows process.' }
    const file = await fs.stat(executablePath)
    if (!file.isFile()) return { ok: false, message: 'Choose an executable file, not a folder.' }
    const displayIndex = action.monitorIndex ?? 0
    const bounds = this.host.getDisplayBounds?.(displayIndex)
    if (!bounds) return { ok: false, message: 'The selected display is no longer available. Refresh the rule and choose a connected display.' }
    const alreadyRunning = context.watcher.getAllProcesses().find((process) => process.path?.toLowerCase() === executablePath.toLowerCase())
    if (alreadyRunning) return { ok: false, message: `${path.basename(executablePath)} is already running. Use a window action with its process ID or exact title instead.` }
    const launched = await (this.host.launchApp?.(executablePath, action.args ?? []) ?? launchApplication(executablePath, action.args ?? []))
    const result = await this.runPowerShellScript(openOnMonitorScript(launched.pid, executablePath, bounds), context.signal)
    const payload = parseJsonLine(result.stdout) as { title?: string } | null
    const found = result.code === 0 && typeof payload?.title === 'string'
    const message = found
      ? `Opened ${path.basename(executablePath)} on display ${displayIndex + 1}${payload.title ? ` (“${payload.title}”)` : ''}`
      : `Started ${path.basename(executablePath)}, but Windows could not confirm its window placement on display ${displayIndex + 1}.`
    return { ok: true, message, undoToken: { kind: 'launchedOnMonitor', target: String(launched.pid), metadata: { path: executablePath, title: payload?.title ?? '', displayIndex } } satisfies UndoToken }
  }

  private async undoWindowAction(_action: Extract<PlatformAction, { type: 'windowAction' }>, token: UndoToken, context: ActionContext): Promise<ActionUndoResult> {
    if (token.kind === 'launchedOnMonitor') {
      const pid = Number(token.target)
      const executablePath = typeof token.metadata?.['path'] === 'string' ? token.metadata['path'] : ''
      const process = context.watcher.getAllProcesses().find((item) => item.pid === pid)
      if (!process) return { status: 'notNeeded', message: 'The app opened by Relay is already closed.' }
      if (!executablePath || !process.path || process.path.toLowerCase() !== executablePath.toLowerCase() || isProtectedTarget(process.name, process.path)) {
        return { status: 'failed', message: 'The launched process identity no longer matches; Relay left it running.' }
      }
      const graceful = await this.runPowerShellScript(processCloseScript(pid, process.path, false), context.signal)
      if (graceful.code !== 0) return { status: 'failed', message: `Relay could not request a graceful close for ${process.name}.` }
      if (await context.waitForClosed(process.name, 5000)) return { status: 'undone', message: `Closed the app Relay opened: ${process.name}` }
      if (!(await context.confirmForceClose(process.name))) return { status: 'failed', message: `${process.name} stayed open; Relay kept it to protect unsaved work.` }
      const forced = await this.runPowerShellScript(processCloseScript(pid, process.path, true), context.signal)
      return forced.code === 0 ? { status: 'undone', message: `Force closed the app Relay opened: ${process.name}` } : { status: 'failed', message: `Could not close ${process.name}.` }
    }
    if (token.kind === 'externalWindow') {
      const pid = Number(token.target)
      const path = typeof token.metadata?.['path'] === 'string' ? token.metadata['path'] : ''
      const title = typeof token.metadata?.['title'] === 'string' ? token.metadata['title'] : ''
      const process = context.watcher.getAllProcesses().find((item) => item.pid === pid)
      if (!path || !process?.path || process.path.toLowerCase() !== path.toLowerCase() || isProtectedTarget(process.name, process.path)) {
        return { status: 'failed', message: 'The original target window is gone, protected, or belongs to a different process; no other window was changed.' }
      }
      const result = await this.runPowerShellScript(otherWindowRestoreScript(pid, path, title, token.previous, token.applied), context.signal)
      return result.code === 0 ? { status: 'undone', message: `Restored the previous state of ${title || process.name}` } : { status: 'failed', message: 'The target window changed after this rule or could not be restored; its later state was kept.' }
    }
    if (token.kind === 'window') {
      const window = this.host.getMainWindow()
      if (!window) return { status: 'failed', message: 'Relay’s window was closed; its saved state could not be restored.' }
      if (JSON.stringify(readWindowState(window)) !== JSON.stringify(token.applied)) return { status: 'failed', message: 'The Relay window changed after this rule; the later window state was kept.' }
      const previous = token.previous as ReturnType<typeof readWindowState>
      window.setBounds(previous.bounds)
      if (previous.maximized) window.maximize()
      else if (previous.minimized) window.minimize()
      else window.restore()
      window.setAlwaysOnTop(previous.alwaysOnTop)
      return { status: 'undone', message: 'Restored the previous Relay window state' }
    }
    return { status: 'notSupported', message: 'The saved window state is no longer available.' }
  }

  private async executeProcessAction(action: Extract<PlatformAction, { type: 'processAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (this.host.platform !== 'win32') return unsupported('Process control is available only on Windows.')
    const process = this.resolveProcessTarget(action, context)
    if (!process) return { ok: false, message: 'Select a running process by PID or a unique executable name.' }
    if (isProtectedTarget(process.name, process.path)) return { ok: false, message: `${process.name} is protected by Relay and cannot be changed.` }
    if (!process.path) return { ok: false, message: 'Windows did not provide the executable path needed to verify this process identity.' }
    if (action.runAsAdmin && !['closeGracefully', 'forceClose', 'terminateTree'].includes(action.operation)) {
      return unsupported('This process operation is not on Relay’s fixed administrator allow-list. Turn off administrator access or choose a supported process close action.')
    }

    if (action.operation === 'closeGracefully' || action.operation === 'forceClose' || action.operation === 'terminateTree') {
      const force = action.operation !== 'closeGracefully'
      if (force && !(await context.confirmForceClose(process.name))) return { ok: false, message: `Force close canceled for ${process.name}; the process was left running.` }
      const elevate = async (forced: boolean): Promise<ActionExecutionResult> => {
        const sameName = context.watcher.getProcesses(process.name)
        if (sameName.length !== 1 || sameName[0].pid !== process.pid) return { ok: false, message: 'Administrator close is limited to one uniquely matched process name.' }
        const elevated = await context.elevatedOperation({ operation: 'closeProcess', exeName: process.name, force: forced }, context.signal)
        return elevated.ok ? { ok: true, message: forced ? `Force closed ${process.name} with administrator approval` : `Sent a graceful close request to ${process.name} with administrator approval` } : { ok: false, message: elevated.message }
      }
      if (action.operation === 'closeGracefully') {
        const graceful = action.runAsAdmin
          ? await elevate(false)
          : await this.runPowerShellScript(processCloseScript(process.pid, process.path, false), context.signal).then((result) => result.code === 0
            ? { ok: true, message: '' }
            : { ok: false, message: `Windows could not send a graceful close to ${process.name}; it may require administrator access.` })
        if (!graceful.ok) return graceful
        const gone = await context.waitForClosed(process.name, Math.max(100, Math.min(action.timeoutMs ?? 5000, 60000)))
        if (gone) return { ok: true, message: `Closed ${process.name} gracefully` }
        if (!(await context.confirmForceClose(process.name))) return { ok: false, message: `${process.name} did not close in time; force close was canceled.` }
        if (action.runAsAdmin) return elevate(true)
        const forced = await this.runPowerShellScript(processCloseScript(process.pid, process.path, true), context.signal)
        return forced.code === 0 ? { ok: true, message: `Closed ${process.name} after force-close confirmation` } : { ok: false, message: `Could not force close ${process.name}.` }
      }
      if (action.runAsAdmin) return elevate(true)
      const closed = await this.runPowerShellScript(processCloseScript(process.pid, process.path, true), context.signal)
      if (closed.code !== 0) return { ok: false, message: `Windows could not close ${process.name}; it may require administrator access.` }
      return { ok: true, message: `Terminated ${process.name}${action.operation === 'terminateTree' ? ' and its child processes' : ''} after confirmation` }
    }

    const command = processMutationScript(action, process.pid, process.path)
    if (!command) return unsupported(`${humanize(action.operation)} is not supported for this process.`)
    const result = await this.runPowerShellScript(command, context.signal)
    if (result.code !== 0) return { ok: false, message: `Windows could not ${humanize(action.operation)} ${process.name}.` }
    const payload = parseJsonLine(result.stdout) as { previous?: unknown; threads?: Array<{ id: number; previousCount: number }> } | null
    if (action.operation === 'resume' && payload?.threads?.length === 0) return { ok: true, message: `${process.name} had no suspended threads; no thread state changed.` }
    const token: UndoToken = { kind: `process:${action.operation}`, target: String(process.pid), previous: payload?.previous, applied: processMutationTarget(action) }
    if (action.operation === 'pause' || action.operation === 'resume') token.previous = payload?.threads ?? []
    return { ok: true, message: `${humanize(action.operation)} for ${process.name}`, undoToken: token }
  }

  private async undoProcessAction(action: Extract<PlatformAction, { type: 'processAction' }>, token: UndoToken, context: ActionContext): Promise<ActionUndoResult> {
    const pid = Number(token.target)
    const current = context.watcher.getAllProcesses().find((process) => process.pid === pid)
    if (!current || !current.path || isProtectedTarget(current.name, current.path)) return { status: 'failed', message: 'The original process is gone or its identity no longer matches; saved state was not applied to another process.' }
    if (action.operation === 'setPriority' || action.operation === 'setCpuAffinity') {
      if (token.previous === undefined) return { status: 'notSupported', message: 'Windows did not provide the previous process setting.' }
      const script = processRestoreScript(action, pid, current.path, token.previous, token.applied)
      const result = await this.runPowerShellScript(script, context.signal)
      return result.code === 0 ? { status: 'undone', message: `Restored ${humanize(action.operation)} for ${current.name}` } : { status: 'failed', message: `Could not restore ${humanize(action.operation)} for ${current.name}.` }
    }
    if ((action.operation === 'pause' && token.kind === 'process:pause') || (action.operation === 'resume' && token.kind === 'process:resume')) {
      const threads = token.previous as Array<{ id: number; previousCount: number }> | undefined
      if (!Array.isArray(threads)) return { status: 'notSupported', message: 'The original per-thread state was not recorded; no inverse was applied.' }
      const result = await this.runPowerShellScript(processThreadUndoScript(pid, current.path, action.operation, threads), context.signal)
      return result.code === 0 ? { status: 'undone', message: `Restored ${current.name} thread state` } : { status: 'failed', message: `Could not restore ${current.name} thread state.` }
    }
    return { status: 'notSupported', message: `${humanize(action.operation)} has no safe inverse.` }
  }

  private resolveProcessTarget(action: Extract<PlatformAction, { type: 'processAction' }>, context: ActionContext) {
    const processes = context.watcher.getAllProcesses().filter((process) => action.pid ? process.pid === action.pid : action.exeName ? process.name.toLowerCase() === action.exeName.toLowerCase() : false)
    return processes.length === 1 ? processes[0] : null
  }

  private async executeFileAction(action: Extract<PlatformAction, { type: 'fileWebAction' }>, context: ActionContext): Promise<ActionExecutionResult> {
    if (action.operation === 'webhook') {
      if (!context.networkActionsEnabled) return { ok: false, message: 'Webhook blocked: enable “Allow webhook actions” in Settings to allow rule network access.' }
      const raw = requireText(action.sourcePath, 'Enter an HTTPS webhook URL.')
      const url = parseWebhookEndpoint(raw)
      if (!url) return { ok: false, message: 'Webhook URLs must use HTTPS. HTTP is allowed only for localhost testing; credentials and other URL schemes are blocked.' }
      const controller = new AbortController()
      let timedOut = false
      const abortFromParent = (): void => controller.abort(context.signal?.reason)
      if (context.signal?.aborted) abortFromParent()
      else context.signal?.addEventListener('abort', abortFromParent, { once: true })
      const timeout = setTimeout(() => { timedOut = true; controller.abort(new Error('Webhook timed out')) }, 10_000)
      try {
        const response = await fetch(url, {
          method: action.method ?? 'POST',
          headers: { 'Content-Type': 'text/plain; charset=utf-8', Accept: 'application/json, text/plain;q=0.9, */*;q=0.1' },
          body: action.text ?? '',
          redirect: 'error',
          signal: controller.signal
        })
        void response.body?.cancel().catch(() => undefined)
        if (!response.ok) return { ok: false, message: `Webhook returned HTTP ${response.status} from ${url.host}.` }
        return { ok: true, message: `Sent ${action.method ?? 'POST'} webhook to ${url.host} (HTTP ${response.status}).` }
      } catch (error) {
        const reason = timedOut ? 'timed out after 10 seconds' : context.signal?.aborted ? 'was canceled because Relay stopped the rule' : error instanceof Error ? error.message : String(error)
        return { ok: false, message: `Webhook to ${url.host} ${reason}.` }
      } finally {
        clearTimeout(timeout)
        context.signal?.removeEventListener('abort', abortFromParent)
      }
    }
    if (action.operation === 'openUrl') {
      const raw = action.sourcePath ?? ''
      let url: URL
      try { url = new URL(raw) } catch { return { ok: false, message: 'Enter a valid web URL.' } }
      if (!SAFE_URL_PROTOCOLS.has(url.protocol)) return { ok: false, message: 'Only http, https, and mailto URLs can be opened.' }
      await this.host.openExternal(url.toString())
      return { ok: true, message: `Opened ${url.toString()}` }
    }
    if (action.operation === 'openPath') {
      const target = requireText(action.sourcePath, 'Choose a file or folder to open.')
      const error = await this.host.openPath(path.resolve(target))
      return error ? { ok: false, message: `Could not open the selected path: ${error}` } : { ok: true, message: `Opened ${path.resolve(target)}` }
    }
    if (action.operation === 'clipboard') {
      const text = action.text ?? ''
      const previous = this.host.readClipboard()
      this.host.writeClipboard(text)
      return { ok: true, message: 'Copied text to the clipboard', undoToken: { kind: 'clipboard', previous, applied: text } satisfies UndoToken }
    }
    if (action.operation === 'appendLog') {
      const target = requireText(action.destinationPath ?? action.sourcePath, 'Choose a log file path.')
      await fs.mkdir(path.dirname(path.resolve(target)), { recursive: true })
      await fs.appendFile(path.resolve(target), `${action.text ?? ''}${os.EOL}`, 'utf8')
      return { ok: true, message: `Appended a line to ${path.resolve(target)}` }
    }

    if (action.operation === 'copy' || action.operation === 'move' || action.operation === 'recycle' || action.operation === 'backup' || action.operation === 'clearTemp') {
      const paths = await this.fileMatches(action)
      if (paths.length === 0) return { ok: true, message: 'No files matched; nothing changed.' }
      if (!(await this.host.confirmFilePreview(action.operation, paths))) return { ok: false, message: `${humanize(action.operation)} canceled after preview; no files changed.` }
      if (action.operation === 'recycle' || action.operation === 'clearTemp') {
        const recycled: string[] = []
        for (const file of paths) {
          try { await this.host.trashItem(file); recycled.push(file) }
          catch (error) { return { ok: false, message: `${recycled.length} item(s) were sent to the Recycle Bin before the operation stopped at ${file}: ${error instanceof Error ? error.message : String(error)}. No permanent deletion was performed.` } }
        }
        return { ok: true, message: `Sent ${recycled.length} item(s) to the Recycle Bin; no permanent deletion was performed.` }
      }
      const destination = requireText(action.destinationPath, 'Choose a destination folder.')
      const destinationRoot = path.resolve(destination)
      await fs.mkdir(destinationRoot, { recursive: true })
      const jobs = paths.map((source) => ({ source, destination: path.join(destinationRoot, path.basename(source)) }))
      for (const job of jobs) if (await exists(job.destination)) throw new Error(`Destination already exists: ${job.destination}`)
      const completed: Array<{ source: string; destination: string }> = []
      const attempted: string[] = []
      try {
        for (const job of jobs) {
          if (action.operation === 'backup' && this.host.platform === 'win32') {
            const info = await fs.stat(job.source)
            if (info.isDirectory()) await fs.mkdir(job.destination)
            else {
              const reservation = await fs.open(job.destination, 'wx')
              await reservation.close()
            }
            attempted.push(job.destination)
            const code = await runRobocopy(job.source, job.destination, context.signal)
            if (code < 0 || code > 7) throw new Error(`Robocopy reported failure code ${code} for ${job.source}`)
          } else if (action.operation === 'copy' || action.operation === 'backup') {
            attempted.push(job.destination)
            await fs.cp(job.source, job.destination, { errorOnExist: true, force: false, recursive: true })
          } else {
            await fs.rename(job.source, job.destination)
            attempted.push(job.destination)
          }
          completed.push(job)
        }
      } catch (error) {
        const warnings: string[] = []
        for (const target of attempted.reverse()) {
          const job = jobs.find((item) => item.destination === target)
          if (!job || !(await exists(target))) continue
          try {
            if (action.operation === 'move') {
              if (!(await exists(job.source))) await fs.rename(target, job.source)
              else warnings.push(`could not restore ${job.source} because it now exists`)
            } else {
              warnings.push(`partial copy remains at ${target}; review it before retrying`)
            }
          } catch { warnings.push(`could not safely reverse the partial output ${target}; review it in the Recycle Bin or destination folder`) }
        }
        const detail = warnings.length ? ` ${warnings.join('; ')}.` : ' Completed items were safely reversed where possible.'
        return { ok: false, message: `${error instanceof Error ? error.message : String(error)}.${detail}` }
      }
      const message = `${action.operation === 'backup' ? 'Backed up' : action.operation === 'move' ? 'Moved' : 'Copied'} ${completed.length} item(s)`
      if (action.operation === 'move') {
        const token: UndoToken = { kind: 'move', metadata: { completed: await Promise.all(completed.map(async (item) => ({ ...item, signature: await fileSignature(item.destination) }))) } }
        return { ok: true, message, undoToken: token }
      }
      return { ok: true, message }
    }
    return unsupported(`${humanize(action.operation)} is not available.`)
  }

  private async undoMove(_action: Extract<PlatformAction, { type: 'fileWebAction' }>, token: UndoToken): Promise<ActionUndoResult> {
    const completed = token.metadata?.['completed'] as Array<{ source: string; destination: string; signature: string }> | undefined
    if (!completed?.length) return { status: 'notSupported', message: 'Move details were not saved.' }
    for (const item of completed) {
      if (!(await exists(item.destination)) || (await fileSignature(item.destination)) !== item.signature) return { status: 'failed', message: `Kept later file changes at ${item.destination}; the move was not reversed.` }
      if (await exists(item.source)) return { status: 'failed', message: `Kept the existing file at ${item.source}; it was not overwritten.` }
    }
    const restored: Array<{ source: string; destination: string }> = []
    for (const item of [...completed].reverse()) {
      try {
        await fs.mkdir(path.dirname(item.source), { recursive: true })
        await fs.rename(item.destination, item.source)
        restored.push(item)
      } catch (error) {
        for (const done of restored.reverse()) {
          try { if (!(await exists(done.destination)) && await exists(done.source)) await fs.rename(done.source, done.destination) } catch { /* keep both available for manual recovery */ }
        }
        return { status: 'failed', message: `Move undo stopped at ${item.source}: ${error instanceof Error ? error.message : String(error)}. Previously restored items were moved back where possible.` }
      }
    }
    return { status: 'undone', message: `Restored ${completed.length} moved item(s)` }
  }

  private undoClipboard(_action: Extract<PlatformAction, { type: 'fileWebAction' }>, token: UndoToken): ActionUndoResult {
    if (typeof token.applied !== 'string' || typeof token.previous !== 'string') return { status: 'notSupported', message: 'The previous clipboard value was unavailable.' }
    if (this.host.readClipboard() !== token.applied) return { status: 'failed', message: 'The clipboard changed after this rule; the later clipboard value was kept.' }
    this.host.writeClipboard(token.previous)
    return { status: 'undone', message: 'Restored the previous clipboard text' }
  }

  private async fileMatches(action: Extract<PlatformAction, { type: 'fileWebAction' }>): Promise<string[]> {
    const tempRoot = path.resolve(os.tmpdir())
    const rawSource = action.operation === 'clearTemp' ? (action.sourcePath || tempRoot) : requireText(action.sourcePath, 'Choose a file or folder to match.')
    const source = path.resolve(rawSource)
    if (action.operation === 'clearTemp' && !isWithin(source, tempRoot)) throw new Error('Temp cleanup is restricted to the current user’s Windows temporary folder.')
    const stat = await fs.stat(source)
    const pattern = action.pattern || '*'
    const matches: string[] = []
    if (!stat.isDirectory()) {
      if (pattern === '*' || wildcardMatch(path.basename(source), pattern)) matches.push(source)
    } else {
      for (const entry of await fs.readdir(source, { withFileTypes: true })) {
        if (!wildcardMatch(entry.name, pattern)) continue
        const target = path.join(source, entry.name)
        if (action.operation === 'clearTemp' && !isWithin(target, tempRoot)) continue
        matches.push(target)
        if (matches.length > MAX_PREVIEW_PATHS) throw new Error(`The pattern matched more than ${MAX_PREVIEW_PATHS} items; narrow it before continuing.`)
      }
    }
    return matches.sort((a, b) => a.localeCompare(b))
  }
}

function windowsWindowSource(): string {
  return `using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
[StructLayout(LayoutKind.Sequential)] public struct RelayWinPoint { public int X; public int Y; }
[StructLayout(LayoutKind.Sequential)] public struct RelayWinRect { public int Left; public int Top; public int Right; public int Bottom; }
[StructLayout(LayoutKind.Sequential)] public struct RelayWindowPlacement { public int Length; public int Flags; public int ShowCommand; public RelayWinPoint MinPosition; public RelayWinPoint MaxPosition; public RelayWinRect NormalPosition; }
public class RelayWindowState { public int X { get; set; } public int Y { get; set; } public int Width { get; set; } public int Height { get; set; } public int ShowCommand { get; set; } public bool Topmost { get; set; } }
public static class RelayWindowControl {
  public delegate bool EnumWindowsCallback(IntPtr handle, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle, StringBuilder text, int maxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr handle);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out int processId);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr handle, ref RelayWindowPlacement placement);
  [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr handle, ref RelayWindowPlacement placement);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr64(IntPtr handle, int index);
  [DllImport("user32.dll", EntryPoint="GetWindowLongW")] static extern int GetWindowLong32(IntPtr handle, int index);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle, int command);
  [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
  static IntPtr ExtendedStyle(IntPtr handle) { return IntPtr.Size == 8 ? GetWindowLongPtr64(handle, -20) : new IntPtr(GetWindowLong32(handle, -20)); }
  public static IntPtr[] FindWindows(int processId, string title) { var found = new List<IntPtr>(); EnumWindows((handle, parameter) => { if (!IsWindowVisible(handle)) return true; int owner; GetWindowThreadProcessId(handle, out owner); if (processId > 0 && owner != processId) return true; var length = GetWindowTextLength(handle); if (length <= 0) return true; var text = new StringBuilder(length + 1); GetWindowText(handle, text, text.Capacity); if (!String.IsNullOrEmpty(title) && !String.Equals(title, text.ToString(), StringComparison.OrdinalIgnoreCase)) return true; found.Add(handle); return true; }, IntPtr.Zero); return found.ToArray(); }
  public static string GetTitle(IntPtr handle) { var text = new StringBuilder(GetWindowTextLength(handle) + 1); GetWindowText(handle, text, text.Capacity); return text.ToString(); }
  public static RelayWindowState ReadState(IntPtr handle) { var placement = new RelayWindowPlacement(); placement.Length = Marshal.SizeOf(typeof(RelayWindowPlacement)); if (!GetWindowPlacement(handle, ref placement)) throw new InvalidOperationException("Could not read window placement"); var rect = placement.NormalPosition; return new RelayWindowState { X = rect.Left, Y = rect.Top, Width = rect.Right - rect.Left, Height = rect.Bottom - rect.Top, ShowCommand = placement.ShowCommand, Topmost = (ExtendedStyle(handle).ToInt64() & 0x8L) != 0 }; }
  public static bool Apply(IntPtr handle, int operation, int x, int y, int width, int height, bool enabled) { if (operation == 1) return ShowWindowAsync(handle, 6); if (operation == 2) return ShowWindowAsync(handle, 3); if (operation == 3) return ShowWindowAsync(handle, 9); if (operation >= 4 && operation <= 6) { ShowWindowAsync(handle, 9); uint flags = 0x0010; if (operation == 4) flags |= 0x0001 | 0x0004; else if (operation == 5) flags |= 0x0002 | 0x0004; return SetWindowPos(handle, IntPtr.Zero, x, y, width, height, flags); } if (operation == 7) return SetWindowPos(handle, enabled ? new IntPtr(-1) : new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); return false; }
  public static bool Restore(IntPtr handle, RelayWindowState state) { var placement = new RelayWindowPlacement { Length = Marshal.SizeOf(typeof(RelayWindowPlacement)), ShowCommand = state.ShowCommand, NormalPosition = new RelayWinRect { Left = state.X, Top = state.Y, Right = state.X + state.Width, Bottom = state.Y + state.Height } }; if (!SetWindowPlacement(handle, ref placement)) return false; return SetWindowPos(handle, state.Topmost ? new IntPtr(-1) : new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }
}`
}

function windowsWindowTargetScript(processId: number | undefined, title: string | undefined): string {
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsWindowSource())}; $handles = @([RelayWindowControl]::FindWindows(${processId ?? 0}, ${psQuote(title ?? '')})); if ($handles.Count -ne 1) { exit 2 }; $handle = [IntPtr]$handles[0]; $targetProcessId = 0; [void][RelayWindowControl]::GetWindowThreadProcessId($handle, [ref]$targetProcessId); $process = Get-Process -Id $targetProcessId -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($process.Path)) { throw 'Target process path is unavailable' }; $state = [RelayWindowControl]::ReadState($handle); [ordered]@{ pid = $targetProcessId; path = [string]$process.Path; title = [RelayWindowControl]::GetTitle($handle); state = [ordered]@{ x = $state.X; y = $state.Y; width = $state.Width; height = $state.Height; showCmd = $state.ShowCommand; topmost = $state.Topmost } } | ConvertTo-Json -Depth 5 -Compress`
}

function otherWindowResolveScript(processId: number | undefined, title: string | undefined): string {
  return windowsWindowTargetScript(processId, title)
}

function otherWindowApplyScript(action: Extract<PlatformAction, { type: 'windowAction' }>, processId: number, executablePath: string, title: string): string {
  const operation = { minimize: 1, maximize: 2, restore: 3, move: 4, resize: 5, snap: 6, alwaysOnTop: 7 }[action.operation as 'minimize' | 'maximize' | 'restore' | 'move' | 'resize' | 'snap' | 'alwaysOnTop']
  if (operation === undefined) throw new Error('This window operation is not supported for external targets.')
  const enabled = action.enabled === true ? '$true' : '$false'
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsWindowSource())}; $handles = @([RelayWindowControl]::FindWindows(${processId}, ${psQuote(title)})); if ($handles.Count -ne 1) { exit 2 }; $handle = [IntPtr]$handles[0]; $targetProcessId = 0; [void][RelayWindowControl]::GetWindowThreadProcessId($handle, [ref]$targetProcessId); $process = Get-Process -Id $targetProcessId -ErrorAction Stop; if ($targetProcessId -ne ${processId} -or $process.Path -ine ${psQuote(executablePath)}) { throw 'Window process identity changed' }; $previous = [RelayWindowControl]::ReadState($handle); if (-not [RelayWindowControl]::Apply($handle, ${operation}, ${action.x ?? 0}, ${action.y ?? 0}, ${action.width ?? 0}, ${action.height ?? 0}, ${enabled})) { throw 'Windows rejected the window operation' }; $applied = [RelayWindowControl]::ReadState($handle); [ordered]@{ previous = [ordered]@{ x = $previous.X; y = $previous.Y; width = $previous.Width; height = $previous.Height; showCmd = $previous.ShowCommand; topmost = $previous.Topmost }; applied = [ordered]@{ x = $applied.X; y = $applied.Y; width = $applied.Width; height = $applied.Height; showCmd = $applied.ShowCommand; topmost = $applied.Topmost } } | ConvertTo-Json -Depth 5 -Compress`
}

function otherWindowRestoreScript(processId: number, executablePath: string, title: string, previous: unknown, applied: unknown): string {
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsWindowSource())}; $handles = @([RelayWindowControl]::FindWindows(${processId}, ${psQuote(title)})); if ($handles.Count -ne 1) { exit 2 }; $handle = [IntPtr]$handles[0]; $targetProcessId = 0; [void][RelayWindowControl]::GetWindowThreadProcessId($handle, [ref]$targetProcessId); $process = Get-Process -Id $targetProcessId -ErrorAction Stop; if ($targetProcessId -ne ${processId} -or $process.Path -ine ${psQuote(executablePath)}) { throw 'Window process identity changed' }; $expected = ConvertFrom-Json ${psQuote(JSON.stringify(applied))}; $previous = ConvertFrom-Json ${psQuote(JSON.stringify(previous))}; $current = [RelayWindowControl]::ReadState($handle); if ($current.X -ne $expected.x -or $current.Y -ne $expected.y -or $current.Width -ne $expected.width -or $current.Height -ne $expected.height -or $current.ShowCommand -ne $expected.showCmd -or $current.Topmost -ne $expected.topmost) { throw 'Window changed after Relay applied it' }; $state = New-Object RelayWindowState; $state.X = $previous.x; $state.Y = $previous.y; $state.Width = $previous.width; $state.Height = $previous.height; $state.ShowCommand = $previous.showCmd; $state.Topmost = $previous.topmost; if (-not [RelayWindowControl]::Restore($handle, $state)) { throw 'Windows rejected the window restore' }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function openOnMonitorScript(processId: number, executablePath: string, bounds: { x: number; y: number; width: number; height: number }): string {
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsWindowSource())}; $process = Get-Process -Id ${processId} -ErrorAction Stop; if ($process.Path -ine ${psQuote(executablePath)}) { throw 'Launched process identity changed' }; $selected = $null; for ($attempt = 0; $attempt -lt 100 -and -not $selected; $attempt++) { $handles = @([RelayWindowControl]::FindWindows(${processId}, '')); if ($handles.Count -gt 0) { $selected = $handles | ForEach-Object { $handle = [IntPtr]$_; $state = [RelayWindowControl]::ReadState($handle); [pscustomobject]@{ Handle = $handle; State = $state; Area = $state.Width * $state.Height } } | Sort-Object Area -Descending | Select-Object -First 1 } else { Start-Sleep -Milliseconds 100 } }; if (-not $selected) { exit 2 }; $previous = $selected.State; $width = [Math]::Min($previous.Width, ${bounds.width}); $height = [Math]::Min($previous.Height, ${bounds.height}); if (-not [RelayWindowControl]::Apply($selected.Handle, 4, ${bounds.x}, ${bounds.y}, $width, $height, $false)) { throw 'Windows rejected display placement' }; if ($previous.ShowCommand -eq 3) { [void][RelayWindowControl]::Apply($selected.Handle, 2, 0, 0, 0, 0, $false) }; [ordered]@{ title = [RelayWindowControl]::GetTitle($selected.Handle) } | ConvertTo-Json -Compress`
}

function windowsRadioQueryScript(): string {
  return "$ErrorActionPreference = 'SilentlyContinue'; $wifi = @(); if (Get-Command Get-NetAdapter -ErrorAction SilentlyContinue) { try { $wifi = @(Get-NetAdapter -Physical | Where-Object { $_.NdisPhysicalMedium -eq 9 -or $_.InterfaceDescription -match 'Wi-?Fi|Wireless|802\\.11' } | ForEach-Object { [ordered]@{ name = [string]$_.Name; label = [string]$_.InterfaceDescription } }) } catch {} }; $bluetooth = @(); if (Get-Command Get-PnpDevice -ErrorAction SilentlyContinue) { try { $bluetooth = @(Get-PnpDevice -Class Bluetooth | Where-Object { $_.InstanceId -match '^(USB|PCI|ACPI)\\\\' -and $_.FriendlyName -notmatch 'Enumerator' } | ForEach-Object { [ordered]@{ id = [string]$_.InstanceId; name = [string]$_.FriendlyName } }) } catch {} }; [ordered]@{ wifiAdapters = $wifi; bluetoothRadios = $bluetooth } | ConvertTo-Json -Depth 5 -Compress"
}

function windowsRadioStateScript(operation: 'setWifi' | 'setBluetooth', target: string): string {
  if (operation === 'setWifi') return `$ErrorActionPreference = 'Stop'; $adapter = Get-NetAdapter -Name ${psQuote(target)} -ErrorAction Stop; $enabled = [string]$adapter.AdminStatus -eq 'Up'; [ordered]@{ enabled = $enabled } | ConvertTo-Json -Compress`
  return `$ErrorActionPreference = 'Stop'; $radio = Get-PnpDevice -InstanceId ${psQuote(target)} -ErrorAction Stop; $enabled = [string]$radio.Status -eq 'OK'; [ordered]@{ enabled = $enabled } | ConvertTo-Json -Compress`
}

function windowsRadioChangeScript(operation: 'setWifi' | 'setBluetooth', target: string, enabled: boolean): string {
  const command = operation === 'setWifi'
    ? `${enabled ? 'Enable' : 'Disable'}-NetAdapter -Name ${psQuote(target)} -Confirm:$false -ErrorAction Stop`
    : `${enabled ? 'Enable' : 'Disable'}-PnpDevice -InstanceId ${psQuote(target)} -Confirm:$false -ErrorAction Stop`
  return `$ErrorActionPreference = 'Stop'; ${command}; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function windowsRefreshSource(): string {
  return `using System; using System.Collections.Generic; using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct RelayDisplayMode { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName; public ushort SpecVersion, DriverVersion, Size, DriverExtra; public uint Fields; public short Orientation, PaperSize, PaperLength, PaperWidth, Scale, Copies, DefaultSource, PrintQuality; public short Color, Duplex, YResolution, TTOption, Collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName; public ushort LogPixels; public uint BitsPerPel, PelsWidth, PelsHeight, DisplayFlags, DisplayFrequency, ICMMethod, ICMIntent, MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight; }
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct RelayDisplayDevice { public uint Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString; public uint StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceId; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey; }
public sealed class RelayDisplayInfo { public string Id { get; set; } public string Name { get; set; } public int CurrentHz { get; set; } public int[] Rates { get; set; } }
public static class RelayDisplayRates { const uint AttachedToDesktop = 1; const uint TestMode = 2; const uint DisplayFrequencyField = 0x00400000; [DllImport("user32.dll", EntryPoint = "EnumDisplayDevicesW", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string device, uint index, ref RelayDisplayDevice display, uint flags); [DllImport("user32.dll", EntryPoint = "EnumDisplaySettingsW", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string device, int mode, ref RelayDisplayMode settings); [DllImport("user32.dll", EntryPoint = "ChangeDisplaySettingsExW", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettings(string device, ref RelayDisplayMode settings, IntPtr window, uint flags, IntPtr data); static RelayDisplayMode Read(string id, int modeIndex) { var mode = new RelayDisplayMode(); mode.Size = (ushort)Marshal.SizeOf(typeof(RelayDisplayMode)); mode.DriverExtra = 0; if (!EnumDisplaySettings(id, modeIndex, ref mode)) throw new InvalidOperationException("Windows could not read the selected display mode."); return mode; } static bool IsAttached(RelayDisplayDevice display) { return (display.StateFlags & AttachedToDesktop) != 0; } static List<int> SupportedRates(string id, RelayDisplayMode current) { var rates = new List<int>(); for (var index = 0; index < 4096; index++) { RelayDisplayMode candidate; try { candidate = Read(id, index); } catch { break; } var rate = (int)candidate.DisplayFrequency; if (candidate.PelsWidth == current.PelsWidth && candidate.PelsHeight == current.PelsHeight && candidate.BitsPerPel == current.BitsPerPel && rate > 1 && rate <= 1000 && !rates.Contains(rate)) rates.Add(rate); } rates.Sort(); return rates; } public static RelayDisplayInfo[] List() { var result = new List<RelayDisplayInfo>(); for (uint index = 0; index < 32; index++) { var device = new RelayDisplayDevice(); device.Size = (uint)Marshal.SizeOf(typeof(RelayDisplayDevice)); if (!EnumDisplayDevices(null, index, ref device, 0)) break; if (!IsAttached(device)) continue; try { var current = Read(device.DeviceName, -1); result.Add(new RelayDisplayInfo { Id = device.DeviceName, Name = String.IsNullOrWhiteSpace(device.DeviceString) ? device.DeviceName : device.DeviceString, CurrentHz = (int)current.DisplayFrequency, Rates = SupportedRates(device.DeviceName, current).ToArray() }); } catch { } } return result.ToArray(); } public static int CurrentFrequency(string id) { return (int)Read(id, -1).DisplayFrequency; } public static int SetFrequency(string id, int frequency) { var current = Read(id, -1); if (!SupportedRates(id, current).Contains(frequency)) return -2; current.DisplayFrequency = (uint)frequency; current.Fields = DisplayFrequencyField; var test = ChangeDisplaySettings(id, ref current, IntPtr.Zero, TestMode, IntPtr.Zero); if (test != 0) return test; return ChangeDisplaySettings(id, ref current, IntPtr.Zero, 0, IntPtr.Zero); } }`
}

export function windowsRefreshQueryScript(): string {
  return `$ErrorActionPreference = 'Stop'; try { Add-Type -TypeDefinition ${psQuote(windowsRefreshSource())}; $rows = @([RelayDisplayRates]::List() | ForEach-Object { [ordered]@{ id = $_.Id; name = $_.Name; currentHz = $_.CurrentHz; rates = @($_.Rates) } }); ConvertTo-Json -InputObject $rows -Depth 5 -Compress } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }; exit 0`
}

function windowsRefreshRateSetScript(target: string, rate: number): string {
  return `$ErrorActionPreference = 'Stop'; try { Add-Type -TypeDefinition ${psQuote(windowsRefreshSource())}; $display = ${psQuote(target)}; $previous = [RelayDisplayRates]::CurrentFrequency($display); $targetFrequency = ${rate}; $result = [RelayDisplayRates]::SetFrequency($display, $targetFrequency); if ($result -ne 0) { throw "Windows rejected the tested refresh rate with result $result" }; $applied = [RelayDisplayRates]::CurrentFrequency($display); if ($applied -ne $targetFrequency) { throw 'Windows did not verify the selected refresh rate' }; [ordered]@{ previous = $previous; applied = $applied } | ConvertTo-Json -Compress } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }; exit 0`
}

function windowsRefreshRateRestoreScript(target: string, previous: number, applied: number): string {
  return `$ErrorActionPreference = 'Stop'; try { Add-Type -TypeDefinition ${psQuote(windowsRefreshSource())}; $display = ${psQuote(target)}; $previous = ${previous}; $applied = ${applied}; $current = [RelayDisplayRates]::CurrentFrequency($display); if ($current -ne $applied) { throw 'The display refresh rate changed after Relay applied it' }; $result = [RelayDisplayRates]::SetFrequency($display, $previous); if ($result -ne 0 -or [RelayDisplayRates]::CurrentFrequency($display) -ne $previous) { throw 'Windows could not restore the previous refresh rate' }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }; exit 0`
}

function windowsAudioSource(): string {
  return `using System; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class RelayMMDeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface RelayIMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out RelayIMMDevice device); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface RelayIMMDevice { [PreserveSig] int Activate(ref Guid iid, int clsctx, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result); }
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface RelayIAudioEndpointVolume { [PreserveSig] int RegisterControlChangeNotify(IntPtr notify); [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify); [PreserveSig] int GetChannelCount(out uint count); [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context); [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context); [PreserveSig] int GetMasterVolumeLevel(out float level); [PreserveSig] int GetMasterVolumeLevelScalar(out float level); [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, ref Guid context); [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context); [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level); [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level); [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute); [PreserveSig] int GetVolumeStepInfo(out uint step, out uint stepCount); [PreserveSig] int VolumeStepUp(ref Guid context); [PreserveSig] int VolumeStepDown(ref Guid context); [PreserveSig] int QueryHardwareSupport(out uint mask); [PreserveSig] int GetVolumeRange(out float min, out float max, out float increment); }
public static class RelayCoreAudio { static RelayIAudioEndpointVolume Endpoint(int flow) { var enumerator = (RelayIMMDeviceEnumerator)new RelayMMDeviceEnumerator(); RelayIMMDevice device; Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(flow, 1, out device)); var iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A"); object value; Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out value)); return (RelayIAudioEndpointVolume)value; } public static float GetVolume(int flow) { var endpoint = Endpoint(flow); float value; Marshal.ThrowExceptionForHR(endpoint.GetMasterVolumeLevelScalar(out value)); return value; } public static void SetVolume(int flow, float value) { var endpoint = Endpoint(flow); var context = Guid.Empty; Marshal.ThrowExceptionForHR(endpoint.SetMasterVolumeLevelScalar(value, ref context)); } public static bool GetMute(int flow) { var endpoint = Endpoint(flow); bool value; Marshal.ThrowExceptionForHR(endpoint.GetMute(out value)); return value; } public static void SetMute(int flow, bool value) { var endpoint = Endpoint(flow); var context = Guid.Empty; Marshal.ThrowExceptionForHR(endpoint.SetMute(value, ref context)); } }`
}

function windowsAudioQueryScript(): string {
  return `Add-Type -TypeDefinition ${psQuote(windowsAudioSource())}; $render = $false; $capture = $false; try { [void][RelayCoreAudio]::GetVolume(0); [void][RelayCoreAudio]::GetMute(0); $render = $true } catch {}; try { [void][RelayCoreAudio]::GetVolume(1); [void][RelayCoreAudio]::GetMute(1); $capture = $true } catch {}; [ordered]@{ render = $render; capture = $capture } | ConvertTo-Json -Compress`
}

function windowsAudioSetScript(action: Extract<PlatformAction, { type: 'systemAction' }>): string {
  const flow = action.operation === 'setMicrophoneMuted' ? 1 : 0
  if (action.operation === 'setVolume') {
    const volume = Number(action.value)
    if (!Number.isInteger(volume) || volume < 0 || volume > 100) throw new Error('Output volume must be a whole number from 0 to 100.')
    return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsAudioSource())}; $previous = [int][Math]::Round([RelayCoreAudio]::GetVolume(0) * 100); $applied = ${volume}; [RelayCoreAudio]::SetVolume(0, [float]($applied / 100.0)); [ordered]@{ previous = $previous; applied = $applied } | ConvertTo-Json -Compress`
  }
  if (typeof action.value !== 'boolean') throw new Error('Choose on or off for the mute setting.')
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsAudioSource())}; $previous = [RelayCoreAudio]::GetMute(${flow}); $applied = $${action.value}; [RelayCoreAudio]::SetMute(${flow}, $applied); [ordered]@{ previous = $previous; applied = $applied } | ConvertTo-Json -Compress`
}

function windowsAudioRestoreScript(operation: Extract<PlatformAction, { type: 'systemAction' }>['operation'], previous: unknown, applied: unknown): string {
  const flow = operation === 'setMicrophoneMuted' ? 1 : 0
  const volume = operation === 'setVolume'
  const read = volume ? `[int][Math]::Round([RelayCoreAudio]::GetVolume(${flow}) * 100)` : `[RelayCoreAudio]::GetMute(${flow})`
  const write = volume ? `[RelayCoreAudio]::SetVolume(${flow}, [float]($previous / 100.0))` : `[RelayCoreAudio]::SetMute(${flow}, [bool]$previous)`
  const compare = volume ? 'if ([int]$current -ne [int]$applied) { throw \'Audio volume changed after Relay applied it\' }' : 'if ([bool]$current -ne [bool]$applied) { throw \'Audio mute changed after Relay applied it\' }'
  return `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition ${psQuote(windowsAudioSource())}; $previous = ${volume ? Number(previous) : `$${String(previous).toLowerCase()}`}; $applied = ${volume ? Number(applied) : `$${String(applied).toLowerCase()}`}; $current = ${read}; ${compare}; ${write}; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function windowsThemeStateFunction(): string {
  return `$registryPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'; function ReadRelayThemeState { $key = Get-Item -LiteralPath $registryPath -ErrorAction SilentlyContinue; $names = if ($key) { @($key.GetValueNames()) } else { @() }; $state = [ordered]@{}; foreach ($name in @('AppsUseLightTheme', 'SystemUsesLightTheme')) { if ($names -contains $name) { $state[$name] = [ordered]@{ present = $true; value = [int]$key.GetValue($name) } } else { $state[$name] = [ordered]@{ present = $false; value = $null } } }; return $state }`
}

function windowsThemeSetScript(theme: 'light' | 'dark' | 'system'): string {
  const assignment = theme === 'system'
    ? "if (Test-Path -LiteralPath $registryPath) { Remove-ItemProperty -LiteralPath $registryPath -Name 'AppsUseLightTheme' -ErrorAction SilentlyContinue; Remove-ItemProperty -LiteralPath $registryPath -Name 'SystemUsesLightTheme' -ErrorAction SilentlyContinue }"
    : `$light = ${theme === 'light' ? '1' : '0'}; New-Item -Path $registryPath -Force | Out-Null; New-ItemProperty -LiteralPath $registryPath -Name 'AppsUseLightTheme' -PropertyType DWord -Value $light -Force | Out-Null; New-ItemProperty -LiteralPath $registryPath -Name 'SystemUsesLightTheme' -PropertyType DWord -Value $light -Force | Out-Null`
  return `$ErrorActionPreference = 'Stop'; ${windowsThemeStateFunction()}; $previous = ReadRelayThemeState; ${assignment}; $applied = ReadRelayThemeState; [ordered]@{ previous = $previous; applied = $applied } | ConvertTo-Json -Depth 5 -Compress`
}

function windowsThemeRestoreScript(previous: unknown, applied: unknown): string {
  return `$ErrorActionPreference = 'Stop'; ${windowsThemeStateFunction()}; $expected = ConvertFrom-Json ${psQuote(JSON.stringify(applied))}; $previous = ConvertFrom-Json ${psQuote(JSON.stringify(previous))}; $current = ReadRelayThemeState; foreach ($name in @('AppsUseLightTheme', 'SystemUsesLightTheme')) { $want = $expected.$name; $now = $current[$name]; if ([bool]$want.present -ne [bool]$now.present -or ($want.present -and [int]$want.value -ne [int]$now.value)) { throw 'Appearance changed after Relay applied it' } }; New-Item -Path $registryPath -Force | Out-Null; foreach ($name in @('AppsUseLightTheme', 'SystemUsesLightTheme')) { $saved = $previous[$name]; if ($saved.present) { New-ItemProperty -LiteralPath $registryPath -Name $name -PropertyType DWord -Value ([int]$saved.value) -Force | Out-Null } else { Remove-ItemProperty -LiteralPath $registryPath -Name $name -ErrorAction SilentlyContinue } }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function windowsWallpaperSetScript(file: string): string {
  const source = 'using System; using System.Runtime.InteropServices; public static class RelayWallpaper { [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool SystemParametersInfo(uint action, uint param, string value, uint flags); }'
  return `$ErrorActionPreference = 'Stop'; $before = [string](Get-ItemPropertyValue -LiteralPath 'HKCU:\\Control Panel\\Desktop' -Name WallPaper -ErrorAction SilentlyContinue); $applied = ${psQuote(file)}; Add-Type -TypeDefinition ${psQuote(source)}; if (-not [RelayWallpaper]::SystemParametersInfo(20, 0, $applied, 3)) { throw 'SystemParametersInfo failed' }; [ordered]@{ previous = $before; applied = $applied } | ConvertTo-Json -Compress`
}

function windowsWallpaperRestoreScript(previous: string, applied: string): string {
  const source = 'using System; using System.Runtime.InteropServices; public static class RelayWallpaperUndo { [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool SystemParametersInfo(uint action, uint param, string value, uint flags); }'
  return `$ErrorActionPreference = 'Stop'; $current = [string](Get-ItemPropertyValue -LiteralPath 'HKCU:\\Control Panel\\Desktop' -Name WallPaper -ErrorAction SilentlyContinue); if ($current -cne ${psQuote(applied)}) { throw 'Wallpaper changed after Relay applied it' }; Add-Type -TypeDefinition ${psQuote(source)}; if (-not [RelayWallpaperUndo]::SystemParametersInfo(20, 0, ${psQuote(previous)}, 3)) { throw 'SystemParametersInfo failed' }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function windowsBrightnessQueryScript(): string {
  return `$ErrorActionPreference = 'Stop'; try { $methods = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods); $monitors = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Where-Object { $id = $_.InstanceName; $methods | Where-Object { $_.InstanceName -eq $id } } | ForEach-Object { [ordered]@{ instanceName = [string]$_.InstanceName; value = [int]$_.CurrentBrightness } }); [ordered]@{ monitors = $monitors } | ConvertTo-Json -Depth 4 -Compress } catch { exit 1 }`
}

function windowsBrightnessSetScript(value: number, target?: string): string {
  return `$ErrorActionPreference = 'Stop'; function SetRelayBrightness([string]$id, [int]$level) { $method = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Where-Object { $_.InstanceName -eq $id } | Select-Object -First 1; if (-not $method) { throw 'Brightness control is unavailable for a selected display' }; $result = Invoke-CimMethod -InputObject $method -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$level }; if ([int]$result.ReturnValue -ne 0) { throw 'Windows rejected the brightness change' } }; try { $rows = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness); $methods = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods); $rows = @($rows | Where-Object { $id = $_.InstanceName; $methods | Where-Object { $_.InstanceName -eq $id } }); $target = ${psQuote(target ?? '')}; if ($target) { $rows = @($rows | Where-Object { $_.InstanceName -ieq $target }) }; if ($rows.Count -eq 0) { throw 'No supported display brightness controller matched' }; $previous = @($rows | ForEach-Object { [ordered]@{ instanceName = [string]$_.InstanceName; value = [int]$_.CurrentBrightness } }); $applied = @(); try { foreach ($row in $rows) { SetRelayBrightness ([string]$row.InstanceName) ${value}; $applied += [ordered]@{ instanceName = [string]$row.InstanceName; value = ${value} } } } catch { foreach ($saved in $previous) { if ($applied | Where-Object { $_.instanceName -eq $saved.instanceName }) { try { SetRelayBrightness ([string]$saved.instanceName) ([int]$saved.value) } catch {} } }; throw }; [ordered]@{ previous = $previous; applied = $applied } | ConvertTo-Json -Depth 5 -Compress } catch { exit 1 }`
}

function windowsBrightnessRestoreScript(previous: unknown[], applied: unknown[]): string {
  return `$ErrorActionPreference = 'Stop'; function SetRelayBrightness([string]$id, [int]$level) { $method = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Where-Object { $_.InstanceName -eq $id } | Select-Object -First 1; if (-not $method) { throw 'Brightness control is unavailable for a selected display' }; $result = Invoke-CimMethod -InputObject $method -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$level }; if ([int]$result.ReturnValue -ne 0) { throw 'Windows rejected the brightness change' } }; try { $previous = @(ConvertFrom-Json ${psQuote(JSON.stringify(previous))}); $expected = @(ConvertFrom-Json ${psQuote(JSON.stringify(applied))}); $rows = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness); foreach ($item in $expected) { $current = $rows | Where-Object { $_.InstanceName -eq $item.instanceName } | Select-Object -First 1; if (-not $current -or [int]$current.CurrentBrightness -ne [int]$item.value) { throw 'Display brightness changed after Relay applied it' } }; $restored = @(); try { foreach ($item in $previous) { SetRelayBrightness ([string]$item.instanceName) ([int]$item.value); $restored += $item.instanceName } } catch { foreach ($item in $expected) { if ($restored -contains $item.instanceName) { try { SetRelayBrightness ([string]$item.instanceName) ([int]$item.value) } catch {} } }; throw }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress } catch { exit 1 }`
}

function processMutationScript(action: Extract<PlatformAction, { type: 'processAction' }>, pid: number, executablePath: string): string | null {
  const identity = `$p = Get-Process -Id ${pid} -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($p.Path) -or $p.Path -ine ${psQuote(executablePath)}) { throw 'Process identity changed' }`
  if (action.operation === 'setPriority') {
    const map = { idle: 'Idle', belowNormal: 'BelowNormal', normal: 'Normal', aboveNormal: 'AboveNormal', high: 'High' } as const
    const priority = action.priority ?? 'normal'
    return `${identity}; $before = [string]$p.PriorityClass; $p.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::${map[priority]}; [ordered]@{ previous = $before } | ConvertTo-Json -Compress`
  }
  if (action.operation === 'setCpuAffinity') {
    const cores = [...new Set(action.cpuCores ?? [])]
    if (cores.length === 0 || cores.some((core) => !Number.isInteger(core) || core < 0 || core > 63)) return null
    const mask = cores.reduce((value, core) => value | (1n << BigInt(core)), 0n)
    return `${identity}; $before = [long]$p.ProcessorAffinity; $p.ProcessorAffinity = [IntPtr]([long]${mask.toString()}); [ordered]@{ previous = [string]$before } | ConvertTo-Json -Compress`
  }
  if (action.operation === 'trimMemory') {
    const source = 'using System; using System.Runtime.InteropServices; public static class RelayMemory { [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr hProcess); }'
    return `${identity}; Add-Type -TypeDefinition ${psQuote(source)}; if (-not [RelayMemory]::EmptyWorkingSet($p.Handle)) { throw 'Could not trim the process working set' }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
  }
  if (action.operation === 'pause' || action.operation === 'resume') return processThreadScript(pid, executablePath, action.operation)
  return null
}

function processRestoreScript(action: Extract<PlatformAction, { type: 'processAction' }>, pid: number, executablePath: string, previous: unknown, applied: unknown): string {
  const identity = `$p = Get-Process -Id ${pid} -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($p.Path) -or $p.Path -ine ${psQuote(executablePath)}) { throw 'Process identity changed' }`
  if (action.operation === 'setPriority') return `${identity}; if ([string]$p.PriorityClass -ine ${psQuote(String(applied))}) { throw 'Priority changed after Relay applied it' }; $p.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::${String(previous)}`
  const priorMask = String(previous)
  return `${identity}; if ([string]([long]$p.ProcessorAffinity) -ne ${psQuote(String(applied))}) { throw 'CPU affinity changed after Relay applied it' }; $p.ProcessorAffinity = [IntPtr]([long]${priorMask})`
}

function processMutationTarget(action: Extract<PlatformAction, { type: 'processAction' }>): unknown {
  if (action.operation === 'setPriority') return action.priority ?? 'normal'
  if (action.operation === 'setCpuAffinity') return String([...new Set(action.cpuCores ?? [])].reduce((value, core) => value | (1n << BigInt(core)), 0n))
  return action.operation
}

function processThreadScript(pid: number, executablePath: string, operation: 'pause' | 'resume'): string {
  const source = `using System; using System.Runtime.InteropServices; public static class RelayThreadControl { [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenThread(uint a, bool i, uint id); [DllImport("kernel32.dll", SetLastError=true)] public static extern uint SuspendThread(IntPtr h); [DllImport("kernel32.dll", SetLastError=true)] public static extern uint ResumeThread(IntPtr h); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h); }`
  const call = operation === 'pause' ? 'SuspendThread' : 'ResumeThread'
  const includeNoopResume = operation === 'resume'
  return `$p = Get-Process -Id ${pid} -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($p.Path) -or $p.Path -ine ${psQuote(executablePath)}) { throw 'Process identity changed' }; Add-Type -TypeDefinition ${psQuote(source)}; $changed = @(); foreach ($t in $p.Threads) { $h = [RelayThreadControl]::OpenThread(0x0002, $false, [uint32]$t.Id); if ($h -ne [IntPtr]::Zero) { try { $before = [RelayThreadControl]::${call}($h); if ($before -ne [uint32]::MaxValue -and (${includeNoopResume ? '$before -gt 0' : '$true'})) { $changed += [ordered]@{ id = [int]$t.Id; previousCount = [long]$before } } } finally { [void][RelayThreadControl]::CloseHandle($h) } } }; if (${operation === 'pause' ? '$changed.Count -eq 0' : '$false'}) { throw 'No process threads could be changed' }; [ordered]@{ threads = @($changed) } | ConvertTo-Json -Compress`
}

function processThreadUndoScript(pid: number, executablePath: string, operation: 'pause' | 'resume', inputThreads: Array<{ id: number; previousCount: number }>): string {
  const source = `using System; using System.Runtime.InteropServices; public static class RelayThreadUndo { [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenThread(uint a, bool i, uint id); [DllImport("kernel32.dll", SetLastError=true)] public static extern uint SuspendThread(IntPtr h); [DllImport("kernel32.dll", SetLastError=true)] public static extern uint ResumeThread(IntPtr h); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h); }`
  const threads = inputThreads.filter((thread) => Number.isInteger(thread.id) && thread.id > 0 && Number.isInteger(thread.previousCount) && thread.previousCount >= 0 && thread.previousCount < 0xffffffff)
  const expected = threads.map(({ id, previousCount }) => `@{ id = ${id}; expected = ${operation === 'pause' ? previousCount + 1 : previousCount - 1} }`).join(', ')
  const call = operation === 'pause' ? 'ResumeThread' : 'SuspendThread'
  const compensation = operation === 'pause' ? 'SuspendThread' : 'ResumeThread'
  return `$p = Get-Process -Id ${pid} -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($p.Path) -or $p.Path -ine ${psQuote(executablePath)}) { throw 'Process identity changed' }; Add-Type -TypeDefinition ${psQuote(source)}; $expected = @(${expected}); $failed = @(); foreach ($item in $expected) { $h = [RelayThreadUndo]::OpenThread(0x0002, $false, [uint32]$item.id); if ($h -eq [IntPtr]::Zero) { $failed += $item.id; continue }; try { $before = [RelayThreadUndo]::${call}($h); if ($before -eq [uint32]::MaxValue) { $failed += $item.id; continue }; if ($before -ne [uint32]$item.expected) { [void][RelayThreadUndo]::${compensation}($h); $failed += $item.id } } finally { [void][RelayThreadUndo]::CloseHandle($h) } }; if ($failed.Count -gt 0) { throw ('Thread state changed outside Relay for thread(s): ' + ($failed -join ', ')) }; [ordered]@{ restored = $expected.Count } | ConvertTo-Json -Compress`
}

function processCloseScript(pid: number, executablePath: string, force: boolean): string {
  const identity = `$p = Get-Process -Id ${pid} -ErrorAction Stop; if ([string]::IsNullOrWhiteSpace($p.Path) -or $p.Path -ine ${psQuote(executablePath)}) { throw 'Process identity changed' }`
  if (!force) return `${identity}; if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
  return `${identity}; & taskkill.exe /PID ${pid} /T /F | Out-Null; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; [ordered]@{ ok = $true } | ConvertTo-Json -Compress`
}

function requireGuid(value: unknown): string {
  const guid = typeof value === 'string' ? value : ''
  if (!/^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i.test(guid)) throw new Error('Choose a valid Windows power-plan GUID.')
  return guid.replace(/[{}]/g, '')
}

function requireText(value: string | undefined, message: string): string {
  const result = value?.trim()
  if (!result) throw new Error(message)
  return result
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function runPowerShell(script: string, signal?: AbortSignal): Promise<PowerShellResult> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePowerShell(script)], {
      shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve({ code, stdout, stderr })
    }
    const abort = (): void => { child.kill(); finish(1) }
    const timer = setTimeout(() => { child.kill(); finish(1) }, 15000)
    child.stdout.on('data', (chunk: Buffer) => { if (stdout.length < MAX_POWERSHELL_OUTPUT) stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 4096) stderr += chunk.toString('utf8') })
    child.once('error', () => finish(1))
    child.once('close', (code) => finish(code ?? 1))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function runFile(file: string, args: string[], signal?: AbortSignal): Promise<{ code: number }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { shell: false, windowsHide: true, stdio: 'ignore' })
    let settled = false
    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve({ code })
    }
    const abort = (): void => { child.kill(); finish(1) }
    const timer = setTimeout(() => { child.kill(); finish(1) }, 15000)
    child.once('error', () => finish(1))
    child.once('close', (code) => finish(code ?? 1))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function launchApplication(executablePath: string, args: string[]): Promise<{ pid: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, args, { shell: false, windowsHide: false, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      if (!child.pid) {
        reject(new Error('Windows did not provide the launched process ID.'))
        return
      }
      child.unref()
      resolve({ pid: child.pid })
    })
  })
}

async function runRobocopy(source: string, destination: string, signal?: AbortSignal): Promise<number> {
  const info = await fs.stat(source)
  const args = info.isDirectory()
    ? [source, destination, '/E']
    : [path.dirname(source), path.dirname(destination), path.basename(source)]
  args.push('/COPY:DAT', '/DCOPY:DAT', '/R:1', '/W:1', '/XJ', '/NP', '/NFL', '/NDL', '/NJH', '/NJS')
  return new Promise((resolve) => {
    const child = spawn('robocopy.exe', args, { shell: false, windowsHide: true, stdio: 'ignore' })
    let settled = false
    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve(code)
    }
    const abort = (): void => { child.kill(); finish(-1) }
    const timer = setTimeout(() => { child.kill(); finish(-1) }, 60_000)
    child.once('error', () => finish(-1))
    child.once('close', (code) => finish(code ?? -1))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function parseJsonLine(output: string): Record<string, unknown> | null {
  const parsed = parseJsonDocument(output)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
}

function parseJsonDocument(output: string): unknown {
  const line = output.trim().split(/\r?\n/).at(-1)
  if (!line) return null
  try { return JSON.parse(line) as unknown } catch { return null }
}

function asArray(value: unknown): unknown[] {
  if (value === null || value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function readWindowState(window: ActionWindow) {
  return {
    minimized: window.isMinimized(),
    maximized: window.isMaximized(),
    alwaysOnTop: window.isAlwaysOnTop(),
    bounds: window.getBounds()
  }
}

async function fileSignature(target: string): Promise<string> {
  const stat = await fs.stat(target)
  return `${stat.isDirectory() ? 'd' : 'f'}:${stat.size}:${stat.mtimeMs}`
}

async function exists(target: string): Promise<boolean> {
  try { await fs.access(target); return true } catch { return false }
}

function isWithin(candidate: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function wildcardMatch(value: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i').test(value)
}

function humanize(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

function escapeSendKeysLiteral(value: string): string {
  return value.replace(/[+^%~(){}[\]]/g, (character) => `{${character}}`)
}

function unsupported(message: string): ActionExecutionResult {
  return { ok: false, message, suggestedFix: 'Choose a capability supported by this Windows installation.' }
}
