import { spawn } from 'node:child_process'
import { ActionSchema } from '../../shared/ipc/schemas'
import type { AppGroup, CloseAppAction, FlowAction, NotificationButton, NotifyAction, OwnedProcess, PlatformAction, PluginAction, PluginExecutionResult, RunCommandAction, RuleAction, StartAppAction, WaitAction } from '../../shared/types/domain'
import {
  AUTOMATION_CONTRACT_VERSION,
  AutomationRegistry,
  type ActionOf,
  type ActionDefinition,
  type ActionType,
  type ValidationResult,
  type ActionExecutionResult,
  type ActionUndoResult
} from '../../shared/registries'
import type { ProcessWatcher } from './watcher.service'
import type { OwnedProcessRepository } from './repositories.service'
import type { ElevationRequest, ElevationResult } from './elevation-helper.service'
import { isProtectedTarget } from './safety.service'
import { DEFAULT_COMMAND_TIMEOUT_MS, MAX_COMMAND_OUTPUT_BYTES, prepareProgramInvocation, runProgram } from './command-runner.service'
import { splitLegacyArgumentString } from '../../shared/utils/arguments'

const MAX_OUTPUT_KB = MAX_COMMAND_OUTPUT_BYTES / 1024

/** Action execution (spec §6.5). No Electron import except passed-in notifier. */

export interface ActionContext {
  ruleId: string
  ruleName: string
  triggerApp: string
  priority: number
  actionIndex: number
  recordOwnership: boolean
  isTest: boolean
  watcher: ProcessWatcher
  appGroups: AppGroup[]
  ownedRepo: OwnedProcessRepository
  notify: (text: string, options?: { title?: string; buttons?: NotificationButton[]; ruleId?: string }) => void
  /** Logs are wired by the runner. */
  log: (a: {
    event: 'action'
    action_type: RuleAction['type']
    result: 'success' | 'failed' | 'skipped' | 'info'
    message: string
    suggested_fix?: string | null
    output?: string | null
    exit_code?: number | null
  }) => void
  /** Returns true when the exe appears in the snapshot within `timeoutMs`. */
  waitForOpen: (exeName: string, timeoutMs: number) => Promise<boolean>
  /** Returns true when all instances of the exe are gone within `timeoutMs`. */
  waitForClosed: (exeName: string, timeoutMs: number) => Promise<boolean>
  resolveAction: (action: RuleAction) => RuleAction
  setRuntimeVariable?: (name: string, value: string | number) => void
  bootId: string
  confirmForceClose: (exeName: string) => Promise<boolean>
  elevatedOperation: (request: ElevationRequest, signal?: AbortSignal) => Promise<ElevationResult>
  signal?: AbortSignal
  networkActionsEnabled?: boolean
  platformActions?: PlatformActionActions
  executeActions?: (actions: RuleAction[]) => Promise<boolean>
  conditionsSatisfied?: (conditions: import('../../shared/types/domain').RuleCondition[], combination: 'any' | 'all') => Promise<boolean>
  runAnotherRule?: (ruleId: string) => Promise<boolean>
  changeMode?: (modeId: string, active: boolean) => Promise<boolean>
  executePluginAction?: (action: PluginAction, context: ActionContext) => Promise<PluginExecutionResult>
  stopRequested?: boolean
  actionDepth?: number
  nextNestedActionIndex?: number
}

export interface PlatformActionActions {
  execute(action: PlatformAction, context: ActionContext): Promise<ActionExecutionResult>
  undo(action: PlatformAction, context: ActionContext, token?: unknown): Promise<ActionUndoResult>
}

/** The one main-process registry used by the runner, engine, previews, and extensions. */
export const automationRegistry = new AutomationRegistry<ActionContext>()

const VALID_EXE_CHARS = /^[A-Za-z0-9 ._()\-[\]]+\.exe$/i

export function isValidExeNameForTaskkill(name: string): boolean {
  return VALID_EXE_CHARS.test(name)
}

function psEncode(command: string): string {
  return Buffer.from(command, 'utf16le').toString('base64')
}

async function runPowerShell(encoded: string, timeoutMs: number, signal?: AbortSignal): Promise<{ code: number }> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { shell: false, windowsHide: true })
    let settled = false
    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve({ code })
    }
    const abort = (): void => {
      child.kill()
      finish(1)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(1)
    }, timeoutMs)
    child.once('exit', (code) => finish(code ?? 1))
    child.once('error', () => finish(1))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function windowStyle(mode: 'normal' | 'minimized' | 'hidden'): string {
  if (mode === 'minimized') return '-WindowStyle Minimized'
  if (mode === 'hidden') return '-WindowStyle Hidden'
  return ''
}

async function refreshWatcherIfDormant(watcher: ProcessWatcher): Promise<void> {
  if (typeof watcher.isActive === 'function' && !watcher.isActive() && typeof watcher.refreshSnapshotWithoutEmitting === 'function') {
    try {
      await watcher.refreshSnapshotWithoutEmitting()
    } catch {
      // Keep the existing snapshot if enumeration transiently fails.
    }
  }
}

async function waitForProcessState(
  watcher: ProcessWatcher,
  exeName: string,
  expectedRunning: boolean,
  timeoutMs: number,
  now: () => number,
  signal?: AbortSignal
): Promise<boolean> {
  const lower = exeName.toLowerCase()
  const started = now()
  while (!signal?.aborted) {
    await refreshWatcherIfDormant(watcher)
    if (watcher.isRunning(lower) === expectedRunning) return true
    if (now() - started > timeoutMs) return false
    await sleep(750, signal)
  }
  return false
}

export async function executeStartApp(action: StartAppAction, ctx: ActionContext): Promise<boolean> {
  const exeName = exeNameOf(action.exePath)
  await refreshWatcherIfDormant(ctx.watcher)
  // Already running: skip, no ownership record (spec §6.5).
  if (ctx.watcher.isRunning(exeName)) {
    ctx.log({ event: 'action', action_type: 'startApp', result: 'skipped', message: `${exeName} is already running; skipped start` })
    return true
  }
  const lower = exeName.toLowerCase()
  if (action.runAsAdmin) {
    const elevated = await ctx.elevatedOperation({ operation: 'startApp', exePath: action.exePath, args: splitArgs(action.args ?? ''), windowMode: action.windowMode }, ctx.signal)
    if (!elevated.ok) {
      ctx.log({ event: 'action', action_type: 'startApp', result: 'failed', message: elevated.message, suggested_fix: 'Approve the Windows administrator prompt or turn off Run as administrator for this action' })
      return false
    }
  } else {
    const args = action.args ? ` -ArgumentList ${psQuote(action.args)}` : ''
    const style = windowStyle(action.windowMode)
    const encoded = psEncode(`Start-Process -FilePath ${psQuote(action.exePath)}${args}${style}`)
    const launched = await runPowerShell(encoded, 15000, ctx.signal)
    if (launched.code !== 0) {
      ctx.log({ event: 'action', action_type: 'startApp', result: 'failed', message: `Could not start ${exeName}`, suggested_fix: 'Check the executable path, arguments, and Windows permissions' })
      return false
    }
  }

  const appeared = await waitForProcessState(ctx.watcher, lower, true, 10000, Date.now, ctx.signal)
  if (appeared) {
    if (!ctx.isTest && ctx.recordOwnership) {
      ctx.ownedRepo.create({
        rule_id: ctx.ruleId,
        exe_name: exeName,
        exe_path: action.exePath,
        args: splitArgs(action.args ?? ''),
        window_mode: action.windowMode,
        boot_id: ctx.bootId,
        action_index: ctx.actionIndex
      })
    }
    ctx.log({ event: 'action', action_type: 'startApp', result: 'success', message: `Started ${exeName}` })
    return true
  }
  ctx.log({ event: 'action', action_type: 'startApp', result: 'failed', message: `${exeName} did not start`, suggested_fix: 'Check the path and arguments; the app may have failed to launch' })
  return false
}

export async function executeCloseApp(action: CloseAppAction, ctx: ActionContext): Promise<boolean> {
  const name = action.exeName
  if (!isValidExeNameForTaskkill(name)) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: `Invalid executable name: ${name}` })
    return false
  }
  await refreshWatcherIfDormant(ctx.watcher)
  const processes = ctx.watcher.getProcesses(name)
  if (processes.some((process) => isProtectedTarget(name, process.path))) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: `${name} is protected by Relay's Safety Center and cannot be closed` })
    return false
  }
  if (processes.length === 0) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'skipped', message: `${name} is not running` })
    return true
  }

  // Try the app's normal close path first. Force termination can lose unsaved work.
  const gracefulScript = `$p = Get-Process -Name ${psQuote(name.replace(/\.exe$/i, ''))} -ErrorAction SilentlyContinue; foreach ($x in @($p)) { if ($x.MainWindowHandle -ne 0) { [void]$x.CloseMainWindow() } }`
  let graceful = await runPowerShell(psEncode(gracefulScript), 15000, ctx.signal)
  let gone = graceful.code === 0 && await waitForProcessState(ctx.watcher, name, false, 10000, Date.now, ctx.signal)
  if (!gone && action.runAsAdmin && action.mode === 'graceful') {
    const elevatedClose = await ctx.elevatedOperation({ operation: 'closeProcess', exeName: name, force: false }, ctx.signal)
    if (elevatedClose.ok) gone = await waitForProcessState(ctx.watcher, name, false, 10000, Date.now, ctx.signal)
    else graceful = { code: 1 }
  }
  if (gone) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'success', message: `Closed ${name}` })
    return true
  }
  if (action.mode !== 'force') {
    const detail = graceful.code !== 0
      ? 'The target may require administrator access.'
      : 'The app may have unsaved work or may be running as administrator.'
    ctx.log({
      event: 'action', action_type: 'closeApp', result: 'failed',
      message: `Could not close ${name} gracefully`,
      suggested_fix: `${detail} Choose Force close if you want Relay to request confirmation before terminating it.`
    })
    return false
  }
  if (!(await ctx.confirmForceClose(name))) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'skipped', message: `Force close canceled for ${name}; the process was left running` })
    return false
  }

  if (action.runAsAdmin) {
    const elevated = await ctx.elevatedOperation({ operation: 'closeProcess', exeName: name, force: true }, ctx.signal)
    gone = elevated.ok && await waitForProcessState(ctx.watcher, name, false, 5000, Date.now, ctx.signal)
    if (!gone) {
      ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: elevated.message, suggested_fix: 'Check the target process and administrator permissions' })
      return false
    }
  } else {
    const forceScript = `$p = Get-Process -Name ${psQuote(name.replace(/\.exe$/i, ''))} -ErrorAction SilentlyContinue; foreach ($x in @($p)) { Stop-Process -Id $x.Id -Force -ErrorAction Stop }`
    const forced = await runPowerShell(psEncode(forceScript), 15000, ctx.signal)
    gone = forced.code === 0 && await waitForProcessState(ctx.watcher, name, false, 5000, Date.now, ctx.signal)
    if (!gone) {
      ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: `Could not force close ${name}`, suggested_fix: 'The process may need administrator access' })
      return false
    }
  }
  ctx.log({ event: 'action', action_type: 'closeApp', result: 'success', message: `Closed ${name} after force-close confirmation` })
  return true
}

export async function executeRunCommand(action: RunCommandAction, ctx: ActionContext): Promise<boolean> {
  const args = action.args ?? []
  let invocation
  try {
    invocation = prepareProgramInvocation(action.exePath, args)
  } catch (error) {
    ctx.log({ event: 'action', action_type: 'runCommand', result: 'failed', message: error instanceof Error ? error.message : String(error) })
    return false
  }
  const timeoutMs = action.execution?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
  const environment = { RELAY_RULE: ctx.ruleName, RELAY_TRIGGER_APP: ctx.triggerApp }
  if (action.runAsAdmin) {
    const result = await ctx.elevatedOperation({
      operation: 'runCommand',
      exePath: invocation.command,
      args: invocation.args,
      workingDirectory: action.workingDirectory,
      windowMode: action.windowMode,
      environment,
      timeoutMs: Math.max(100, Math.min(timeoutMs, 60 * 60 * 1000))
    }, ctx.signal)
    const elevatedOutput = result.output
      ? `\nOutput (last ${MAX_OUTPUT_KB} KB):\n${result.output}`
      : '\nOutput: (empty)'
    ctx.log({
      event: 'action', action_type: 'runCommand', result: result.ok ? 'success' : 'failed',
      message: `Administrator run ${exeNameOf(action.exePath)} ${result.exitCode === undefined ? '' : `exited with code ${result.exitCode}; `}${result.message}${elevatedOutput}`,
      output: result.output,
      exit_code: result.exitCode ?? null
    })
    return result.ok
  }
  const result = await runProgram({
    programPath: action.exePath,
    args,
    workingDirectory: action.workingDirectory,
    windowMode: action.windowMode,
    timeoutMs,
    env: environment,
    signal: ctx.signal
  })
  const output = result.output ? `\nOutput (last ${MAX_OUTPUT_KB} KB):\n${result.output}` : '\nOutput: (empty)'
  const success = !result.error && !result.timedOut && !result.canceled && result.exitCode === 0
  const state = result.error
    ? result.error
    : result.timedOut
      ? `Timed out after ${timeoutMs} ms; the process tree was stopped`
      : result.canceled
        ? 'Canceled; the process tree was stopped'
        : `Exited with code ${result.exitCode}`
  ctx.log({
    event: 'action', action_type: 'runCommand', result: success ? 'success' : 'failed',
    message: `${exeNameOf(action.exePath)} ${state}${output}`,
    output: result.output,
    exit_code: result.exitCode
  })
  return success
}

export async function executeWait(action: WaitAction, signal?: AbortSignal): Promise<void> {
  await sleep(action.seconds * 1000, signal)
}

export function executeNotify(action: NotifyAction, ctx: ActionContext): void {
  ctx.notify(action.text, { title: action.title, buttons: action.buttons })
  ctx.log({ event: 'action', action_type: 'notify', result: 'success', message: `Notification sent: ${action.text}` })
}

export function exeNameOf(p: string): string {
  return p.replace(/^.*[\\/]/, '')
}

export function splitArgs(s: string): string[] {
  return splitLegacyArgumentString(s)
}

export function joinArgs(args: string[]): string {
  return args.map((arg) => {
    const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')
    return `"${escaped}"`
  }).join(' ')
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    if (signal?.aborted) finish()
    else signal?.addEventListener('abort', finish, { once: true })
  })
}

function validateAction<Type extends ActionType>(type: Type, input: unknown): ValidationResult<ActionOf<Type>> {
  const parsed = ActionSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        code: issue.code,
        message: issue.message
      }))
    }
  }
  if (parsed.data.type !== type) {
    return {
      success: false,
      issues: [{ path: 'type', code: 'invalid_type', message: `Expected action type "${type}"` }]
    }
  }
  return { success: true, value: parsed.data as ActionOf<Type>, issues: [] }
}

function simulation(action: RuleAction, description: string, changesSystemState: boolean, reversible: boolean) {
  return { actionType: action.type, description, changesSystemState, reversible }
}

function unsupportedUndo(type: ActionType, message: string) {
  return { status: 'notSupported' as const, message: `${type}: ${message}` }
}

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'startApp',
  validate: (input) => validateAction('startApp', input),
  describe: (action) => `Start ${exeNameOf(action.exePath)}`,
  simulate: (action) => simulation(action, `Would start ${action.exePath}${action.args ? ` with arguments ${action.args}` : ''}`, true, true),
  execute: async (action, context) => ({ ok: await executeStartApp(action, context) }),
  undo: async (_action, context, token) => {
    const undo = token as { ownedProcess?: Pick<OwnedProcess, 'exe_name' | 'exe_path'>; closeMode?: CloseAppAction['mode'] } | undefined
    if (!undo?.ownedProcess) {
      return unsupportedUndo('startApp', 'there is no Relay-owned process record to restore')
    }
    const closed = await executeCloseApp({
      type: 'closeApp',
      exeName: undo.ownedProcess.exe_name,
      mode: undo.closeMode ?? 'graceful',
      runAsAdmin: false
    }, context)
    return closed
      ? { status: 'undone', message: `Closed Relay-started ${undo.ownedProcess.exe_name}` }
      : { status: 'failed', message: `Could not close Relay-started ${undo.ownedProcess.exe_name}` }
  }
})

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'closeApp',
  validate: (input) => validateAction('closeApp', input),
  describe: (action) => `Close ${action.appGroupId ? `apps in group ${action.appGroupId}` : action.exeName} (${action.mode})`,
  simulate: (action) => simulation(action, `Would close ${action.appGroupId ? `matching apps in group ${action.appGroupId}` : action.exeName} (${action.mode})`, true, false),
  execute: async (action, context) => ({ ok: await executeCloseApp(action, context) }),
  undo: (action) => unsupportedUndo(action.type, 'closing an app has no saved launch state to restore')
})

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'runCommand',
  validate: (input) => validateAction('runCommand', input),
  describe: (action) => `Run ${exeNameOf(action.exePath)}`,
  simulate: (action) => {
    const invocation = prepareProgramInvocation(action.exePath, action.args)
    const timeoutMs = action.execution?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    const description = `Would execute ${JSON.stringify({ program: invocation.command, argv: invocation.args })}` +
      `${action.workingDirectory ? ` from ${action.workingDirectory}` : ''}; wait up to ${Math.round(timeoutMs / 1000)} seconds` +
      `${action.runAsAdmin ? '; requests administrator approval' : ''}`
    return simulation(action, description, true, false)
  },
  execute: async (action, context) => ({ ok: await executeRunCommand(action, context) }),
  undo: (action) => unsupportedUndo(action.type, 'a command may have external effects that Relay cannot safely reverse')
})

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'wait',
  validate: (input) => validateAction('wait', input),
  describe: (action) => `Wait ${action.seconds} seconds`,
  simulate: (action) => simulation(action, `Would wait ${action.seconds} seconds`, false, true),
  execute: async (action, context) => {
    await executeWait(action, context.signal)
    return { ok: true }
  },
  undo: () => ({ status: 'notNeeded', message: 'Waiting does not leave state to restore' })
})

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'notify',
  validate: (input) => validateAction('notify', input),
  describe: (action) => `Show notification: ${action.text}`,
  simulate: (action) => simulation(action, `Would show notification: ${action.text}`, true, false),
  execute: (action, context) => {
    executeNotify(action, context)
    return { ok: true }
  },
  undo: (action) => unsupportedUndo(action.type, 'a displayed notification cannot be recalled')
})

function registerPlatformAction<Type extends PlatformAction['type']>(type: Type, label: string): void {
  const definition: ActionDefinition<Type, ActionContext> = {
    version: AUTOMATION_CONTRACT_VERSION,
    type,
    validate: (input) => validateAction(type as ActionType, input) as ValidationResult<ActionOf<Type>>,
    describe: (action) => `${label}: ${humanize((action as PlatformAction).operation)}`,
    simulate: (action) => {
      const platformAction = action as PlatformAction
      return simulation(
        action as RuleAction,
        describePlatformAction(platformAction),
        !['speak', 'message', 'choice', 'ifElse', 'repeat', 'waitUntil', 'stop', 'runRule', 'enterMode', 'leaveMode'].includes(platformAction.operation),
        isReversiblePlatformAction(platformAction)
      )
    },
    execute: async (action, context) => {
      if (!context.platformActions) return { ok: false, message: `${label} is unavailable in this runtime` }
      const platformAction = action as PlatformAction
      const result = await context.platformActions.execute(platformAction, context)
      if (result.message) context.log({ event: 'action', action_type: (action as RuleAction).type, result: result.ok ? 'success' : 'failed', message: result.message, suggested_fix: result.suggestedFix })
      return result
    },
    undo: async (action, context, token) => {
      const platformAction = action as PlatformAction
      if (!isReversiblePlatformAction(platformAction)) return unsupportedUndo(platformAction.type, 'this operation has no safe inverse')
      if (!context.platformActions) return { status: 'failed', message: `${label} undo is unavailable in this runtime` }
      return context.platformActions.undo(platformAction, context, token)
    }
  }
  automationRegistry.actions.register(definition)
}

registerPlatformAction('systemAction', 'System setting')
registerPlatformAction('windowAction', 'Window and desktop')
registerPlatformAction('processAction', 'Process control')
registerPlatformAction('fileWebAction', 'File and web')
registerPlatformAction('promptAction', 'Prompt and input')

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'flowAction',
  validate: (input) => validateAction('flowAction', input),
  describe: (action) => `Flow control: ${humanize(action.operation)}`,
  simulate: (action) => simulation(action, describeFlowAction(action), false, false),
  execute: async (action, context) => {
    const result = await executeFlowAction(action, context)
    if (result.message) context.log({ event: 'action', action_type: action.type, result: result.ok ? 'success' : 'failed', message: result.message })
    return result
  },
  undo: (action) => unsupportedUndo(action.type, 'flow control does not leave state to restore')
})

function isReversiblePlatformAction(action: PlatformAction): boolean {
  if (action.type === 'systemAction') return ['setPowerPlan', 'setVolume', 'setOutputMuted', 'setMicrophoneMuted', 'setBrightness', 'setTheme', 'setWallpaper', 'setWifi', 'setBluetooth', 'setRefreshRate', 'keepAwake'].includes(action.operation)
  if (action.type === 'windowAction') return ['minimize', 'maximize', 'restore', 'move', 'resize', 'snap', 'alwaysOnTop', 'openOnMonitor'].includes(action.operation)
  if (action.type === 'processAction') return ['pause', 'resume', 'setPriority', 'setCpuAffinity'].includes(action.operation)
  if (action.type === 'fileWebAction') return ['move', 'clipboard'].includes(action.operation)
  return false
}

function humanize(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

function describePlatformAction(action: PlatformAction): string {
  const operation = humanize(action.operation)
  if (action.type === 'systemAction') {
    if (action.operation === 'setWifi' || action.operation === 'setBluetooth') return `Would set the selected ${action.operation === 'setWifi' ? 'Wi-Fi adapter' : 'Bluetooth radio'} to ${action.value === true ? 'enabled' : 'disabled'}`
    if (action.operation === 'setRefreshRate') return `Would set the selected display refresh rate to ${String(action.value ?? 'an unsupported value')} Hz`
    const value = action.operation === 'keepAwake' ? ` for ${action.durationSeconds ?? 0} seconds`
      : action.value !== undefined ? ` to ${String(action.value)}` : ''
    return `Would set ${operation}${value}`
  }
  if (action.type === 'windowAction') {
    if (action.operation === 'openOnMonitor') return `Would open ${action.exePath || 'the selected application'} on display ${(action.monitorIndex ?? 0) + 1}`
    if (action.operation === 'alwaysOnTop') return `Would ${action.enabled ? 'keep' : 'stop keeping'} the selected window on top`
    if (action.operation === 'move' || action.operation === 'snap') return `Would ${operation} the selected window to (${action.x ?? 0}, ${action.y ?? 0})`
    if (action.operation === 'resize') return `Would resize the selected window to ${action.width ?? 0} × ${action.height ?? 0}`
    return `Would ${operation} ${action.targetTitle || action.targetPid ? `window ${action.targetTitle ?? action.targetPid}` : 'the Relay window'}`
  }
  if (action.type === 'processAction') {
    const target = action.exeName ?? `PID ${action.pid ?? 'unknown'}`
    const detail = action.operation === 'setPriority' ? ` to ${action.priority ?? 'normal'}`
      : action.operation === 'setCpuAffinity' ? ` to CPU ${action.cpuCores?.join(', ') ?? ''}`
        : ''
    return `Would ${operation} ${target}${detail}${action.runAsAdmin ? ' with administrator approval' : ''}`
  }
  if (action.type === 'fileWebAction') {
    if (action.operation === 'webhook') return `Would send a ${action.method ?? 'POST'} webhook to ${action.sourcePath ?? 'the selected endpoint'} (uses network)`
    const target = action.sourcePath ? ` ${action.sourcePath}` : ''
    const destination = action.destinationPath ? ` to ${action.destinationPath}` : ''
    return `Would ${operation}${target}${destination}`
  }
  if (action.type === 'promptAction') return action.operation === 'choice' ? `Would ask: ${action.text}` : `Would ${operation}: ${action.text}`
  return `Would ${operation}`
}

function describeFlowAction(action: FlowAction): string {
  if (action.operation === 'ifElse') return `Would evaluate ${action.conditions?.length ?? 0} condition(s), then run the matching branch`
  if (action.operation === 'repeat') return `Would repeat ${action.thenActions?.length ?? 0} action(s) ${action.repeatCount ?? 0} times`
  if (action.operation === 'waitUntil') return `Would wait up to ${Math.round((action.timeoutMs ?? 0) / 1000)} seconds for the selected conditions`
  if (action.operation === 'runRule') return `Would run rule ${action.ruleId ?? ''}`
  if (action.operation === 'enterMode' || action.operation === 'leaveMode') return `Would ${humanize(action.operation)} ${action.modeId ?? ''}`
  return 'Would stop the remaining rule actions'
}

async function executeFlowAction(action: FlowAction, context: ActionContext): Promise<{ ok: boolean; message?: string }> {
  const evaluate = context.conditionsSatisfied
  const execute = context.executeActions
  if (action.operation === 'stop') {
    context.stopRequested = true
    return { ok: true, message: 'Stopped the remaining actions in this rule' }
  }
  if (action.operation === 'ifElse') {
    if (!evaluate || !execute) return { ok: false, message: 'Conditional actions are unavailable in this runtime' }
    const satisfied = await evaluate(action.conditions ?? [], action.combination ?? 'all')
    const branch = satisfied ? 'then' : 'else'
    const actions = satisfied ? action.thenActions ?? [] : action.elseActions ?? []
    const ok = await execute(actions)
    return { ok, message: `${ok ? 'Ran' : 'Failed while running'} the ${branch} branch (${actions.length} action(s))` }
  }
  if (action.operation === 'repeat') {
    if (!execute) return { ok: false, message: 'Repeat actions are unavailable in this runtime' }
    let completed = 0
    const total = action.repeatCount ?? 0
    for (let iteration = 0; iteration < total; iteration++) {
      if (context.signal?.aborted || context.stopRequested) break
      if (!await execute(action.thenActions ?? [])) return { ok: false, message: `Repeat stopped after iteration ${iteration + 1} failed` }
      completed++
    }
    return { ok: true, message: completed === total ? `Completed ${completed} repeat iteration(s)` : `Stopped after ${completed} of ${total} repeat iteration(s)` }
  }
  if (action.operation === 'waitUntil') {
    if (!evaluate) return { ok: false, message: 'Wait-until conditions are unavailable in this runtime' }
    const deadline = Date.now() + (action.timeoutMs ?? 0)
    while (Date.now() <= deadline && !context.signal?.aborted) {
      if (await evaluate(action.conditions ?? [], action.combination ?? 'all')) return { ok: true, message: 'Wait-until conditions became true' }
      await sleep(Math.min(action.intervalMs ?? 1000, Math.max(1, deadline - Date.now())), context.signal)
    }
    return { ok: false, message: context.signal?.aborted ? 'Wait-until was canceled' : 'The wait-until conditions did not become true before the timeout' }
  }
  if (action.operation === 'runRule') {
    const ruleId = action.ruleId?.trim() ?? ''
    if (!ruleId) return { ok: false, message: 'Choose a rule to run.' }
    const ok = await context.runAnotherRule?.(ruleId) ?? false
    return { ok, message: ok ? `Ran rule ${ruleId}` : `Could not run rule ${ruleId}` }
  }
  if (action.operation === 'enterMode' || action.operation === 'leaveMode') {
    const ok = await context.changeMode?.(action.modeId ?? '', action.operation === 'enterMode') ?? false
    return { ok, message: ok ? `${humanize(action.operation)} ${action.modeId}` : 'Modes are unavailable until a mode manager is configured' }
  }
  return { ok: false, message: 'Unknown flow-control operation' }
}

automationRegistry.actions.register({
  version: AUTOMATION_CONTRACT_VERSION,
  type: 'pluginAction',
  validate: (input) => validateAction('pluginAction', input),
  describe: (action) => `Plug-in action: ${action.pluginId}.${action.actionId}`,
  simulate: (action) => simulation(action, `Would run plug-in action ${action.pluginId}.${action.actionId} (third-party)`, true, false),
  execute: async (action, context) => {
    if (!context.executePluginAction) {
      context.log({ event: 'action', action_type: 'pluginAction', result: 'failed', message: 'Plug-in runtime is unavailable in this environment' })
      return { ok: false, message: 'Plug-in runtime is unavailable' }
    }
    const result = await context.executePluginAction(action, context)
    context.log({
      event: 'action',
      action_type: 'pluginAction',
      result: result.ok ? 'success' : 'failed',
      message: result.message ?? (result.ok ? `Ran plug-in action ${action.pluginId}.${action.actionId}` : `Plug-in action ${action.pluginId}.${action.actionId} failed`)
    })
    return { ok: result.ok, message: result.message }
  },
  undo: (action) => unsupportedUndo(action.type, 'third-party plug-in actions cannot be reversed automatically')
})
