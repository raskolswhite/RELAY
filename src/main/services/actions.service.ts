import { spawn, ChildProcess } from 'node:child_process'
import type { CloseAppAction, NotifyAction, RunCommandAction, RuleAction, StartAppAction, WaitAction } from '../../shared/types/domain'
import type { ProcessWatcher } from './watcher.service'
import type { OwnedProcessRepository } from './repositories.service'

/** Action execution (spec §6.5). No Electron import except passed-in notifier. */

export interface ActionContext {
  ruleId: string
  isTest: boolean
  watcher: ProcessWatcher
  ownedRepo: OwnedProcessRepository
  notify: (text: string) => void
  /** Logs are wired by the runner. */
  log: (a: {
    event: 'action'
    action_type: RuleAction['type']
    result: 'success' | 'failed' | 'skipped'
    message: string
    suggested_fix?: string | null
  }) => void
  /** Returns true when the exe appears in the snapshot within `timeoutMs`. */
  waitForOpen: (exeName: string, timeoutMs: number) => Promise<boolean>
  /** Returns true when all instances of the exe are gone within `timeoutMs`. */
  waitForClosed: (exeName: string, timeoutMs: number) => Promise<boolean>
}

const VALID_EXE_CHARS = /^[A-Za-z0-9 .\-_()]+\.exe$/

export function isValidExeNameForTaskkill(name: string): boolean {
  return VALID_EXE_CHARS.test(name)
}

function psEncode(command: string): string {
  return Buffer.from(command, 'utf16le').toString('base64')
}

async function runPowerShell(encoded: string, timeoutMs: number): Promise<{ code: number }> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { shell: false, windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      resolve({ code: 0 })
    }, timeoutMs)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1 })
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: 1 })
    })
  })
}

function windowStyle(mode: 'normal' | 'minimized' | 'hidden'): string {
  if (mode === 'minimized') return '-WindowStyle Minimized'
  if (mode === 'hidden') return '-WindowStyle Hidden'
  return ''
}

export async function executeStartApp(action: StartAppAction, ctx: ActionContext): Promise<boolean> {
  const exeName = exeNameOf(action.exePath)
  // Already running: skip, no ownership record (spec §6.5).
  if (ctx.watcher.isRunning(exeName)) {
    ctx.log({ event: 'action', action_type: 'startApp', result: 'skipped', message: `${exeName} is already running; skipped start` })
    return true
  }
  const lower = exeName.toLowerCase()
  const args = action.args ? ` '${action.args.replace(/'/g, "''")}'` : ''
  const style = windowStyle(action.windowMode)
  const verb = action.runAsAdmin ? ' -Verb RunAs' : ''
  const encoded = psEncode(`Start-Process -FilePath '${action.exePath.replace(/'/g, "''")}'${args}${style}${verb}`)
  await runPowerShell(encoded, 15000)

  const appeared = await ctx.waitForOpen(lower, 10000)
  if (appeared) {
    if (!ctx.isTest) {
      ctx.ownedRepo.create({ rule_id: ctx.ruleId, exe_name: exeName, exe_path: action.exePath })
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
  const flag = action.mode === 'force' ? '/F ' : ''
  const kill = `taskkill ${flag}/IM ${name}`
  if (action.runAsAdmin) {
    await runPowerShell(psEncode(`Start-Process -FilePath 'taskkill.exe' -ArgumentList '${flag}/IM ${name}' -Verb RunAs -WindowStyle Hidden`), 15000)
  } else {
    await runPowerShell(psEncode(kill), 15000)
  }
  const timeout = action.mode === 'force' ? 5000 : 10000
  const gone = await ctx.waitForClosed(name.toLowerCase(), timeout)
  if (gone) {
    ctx.log({ event: 'action', action_type: 'closeApp', result: 'success', message: `Closed ${name}` })
    return true
  }
  const fix = action.mode === 'graceful' ? 'Choose force close' : 'Some instances may still be running'
  ctx.log({ event: 'action', action_type: 'closeApp', result: 'failed', message: `Could not close ${name} within ${timeout / 1000}s`, suggested_fix: fix })
  return false
}

export async function executeRunCommand(action: RunCommandAction, ctx: ActionContext): Promise<boolean> {
  const args = action.args ? splitArgs(action.args) : []
  const child: ChildProcess = spawn(action.exePath, args, {
    shell: false,
    stdio: 'ignore',
    detached: false,
    windowsHide: action.hideWindow
  })
  if (action.runAsAdmin && !action.hideWindow) {
    // UAC path: elevated run goes through PowerShell Start-Process (spec §7).
    await runPowerShell(psEncode(`Start-Process -FilePath '${action.exePath.replace(/'/g, "''")}'${action.args ? ` -ArgumentList '${action.args.replace(/'/g, "''")}'` : ''} -Verb RunAs`), 15000)
    ctx.log({ event: 'action', action_type: 'runCommand', result: 'success', message: `Launched elevated command ${exeNameOf(action.exePath)}` })
    return true
  }
  const result = await new Promise<{ exited: boolean; code: number | null }>((resolve) => {
    let exited = false
    const timer = setTimeout(() => {
      if (!exited) resolve({ exited: false, code: null }) // still running after 30 s: success, leave running
    }, 30000)
    child.on('exit', (code) => {
      exited = true
      clearTimeout(timer)
      resolve({ exited: true, code })
    })
    child.on('error', () => {
      exited = true
      clearTimeout(timer)
      resolve({ exited: true, code: 1 })
    })
    void child
  })
  if (!result.exited) {
    child.unref()
    ctx.log({ event: 'action', action_type: 'runCommand', result: 'success', message: `Command started (running in background): ${exeNameOf(action.exePath)}` })
    return true
  }
  if (result.code === 0) {
    ctx.log({ event: 'action', action_type: 'runCommand', result: 'success', message: `Command finished: ${exeNameOf(action.exePath)}` })
    return true
  }
  ctx.log({ event: 'action', action_type: 'runCommand', result: 'failed', message: `Command failed with exit code ${result.code}: ${exeNameOf(action.exePath)}` })
  return false
}

export async function executeWait(action: WaitAction): Promise<void> {
  await sleep(action.seconds * 1000)
}

export function executeNotify(action: NotifyAction, ctx: ActionContext): void {
  ctx.notify(action.text)
  ctx.log({ event: 'action', action_type: 'notify', result: 'success', message: `Notification sent: ${action.text}` })
}

export function exeNameOf(p: string): string {
  return p.replace(/^.*[\\/]/, '')
}

export function splitArgs(s: string): string[] {
  // Minimal argv splitter consistent with string-argv semantics.
  return s.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((a) => a.replace(/^["']|["']$/g, '')) ?? []
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
