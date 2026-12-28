import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { delimiter } from 'node:path'

export const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024
export const DEFAULT_COMMAND_TIMEOUT_MS = 60_000

export interface ProgramInvocation {
  command: string
  args: string[]
  windowsVerbatimArguments?: boolean
}

export interface ProgramResult {
  exitCode: number | null
  output: string
  timedOut: boolean
  canceled: boolean
  error?: string
}

export interface ProgramRequest {
  programPath: string
  args: string[]
  workingDirectory?: string
  windowMode: 'normal' | 'minimized' | 'hidden'
  timeoutMs?: number | null
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
}

export function prepareProgramInvocation(
  programPath: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): ProgramInvocation {
  const absolutePath = path.resolve(programPath)
  const extension = path.extname(absolutePath).toLowerCase()
  if (!['.exe', '.bat', '.cmd', '.ps1', '.py', '.vbs'].includes(extension)) {
    throw new Error('Choose an .exe, .bat, .cmd, .ps1, .py, or .vbs file.')
  }

  if (extension === '.exe') return { command: absolutePath, args }
  if (extension === '.bat' || extension === '.cmd') {
    if (platform !== 'win32') throw new Error(`${extension} scripts can run only on Windows.`)
    const comspec = env['ComSpec'] || path.join(env['WINDIR'] || 'C:\\Windows', 'System32', 'cmd.exe')
    const command = [absolutePath, ...args].map(quoteBatchArgument).join(' ')
    // cmd.exe parses a command string even when shell:false. Quote the complete
    // /c payload and reject cmd's expansion/newline characters before launch.
    return { command: comspec, args: ['/d', '/s', '/c', `"${command}"`], windowsVerbatimArguments: true }
  }

  if (extension === '.ps1') {
    if (platform !== 'win32') throw new Error('.ps1 scripts can run only on Windows.')
    return {
      command: systemExecutable('powershell.exe', env),
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', absolutePath, ...args]
    }
  }

  if (extension === '.vbs') {
    if (platform !== 'win32') throw new Error('.vbs scripts can run only on Windows.')
    return {
      command: systemExecutable('cscript.exe', env),
      args: ['//NoLogo', absolutePath, ...args]
    }
  }

  const python = findExecutable('python.exe', env, platform) ?? findExecutable('python', env, platform)
  const pyLauncher = python ?? findExecutable('py.exe', env, platform) ?? findExecutable('py', env, platform)
  if (!pyLauncher) {
    throw new Error('Python was not found. Install Python and add it to PATH, then try again.')
  }
  const launcherName = path.basename(pyLauncher).toLowerCase()
  const isPythonLauncher = launcherName !== 'py.exe' && launcherName !== 'py'
  return {
    command: pyLauncher,
    args: [...(isPythonLauncher ? [] : ['-3']), absolutePath, ...args]
  }
}

export async function runProgram(request: ProgramRequest): Promise<ProgramResult> {
  let invocation: ProgramInvocation
  let workingDirectory: string
  try {
    if (!existsSync(request.programPath) || !statSync(request.programPath).isFile()) {
      throw new Error(`Program file not found: ${request.programPath}`)
    }
    workingDirectory = request.workingDirectory?.trim()
      ? path.resolve(request.workingDirectory)
      : path.dirname(path.resolve(request.programPath))
    if (!existsSync(workingDirectory) || !statSync(workingDirectory).isDirectory()) {
      throw new Error(`Working folder not found: ${workingDirectory}`)
    }
    invocation = prepareProgramInvocation(request.programPath, request.args, { ...process.env, ...request.env })
  } catch (error) {
    return { exitCode: null, output: '', timedOut: false, canceled: false, error: errorMessage(error) }
  }

  const timeoutMs = Math.max(100, Math.min(request.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS, 60 * 60 * 1000))
  const output = new TailBuffer(MAX_COMMAND_OUTPUT_BYTES)
  const child: ChildProcess = spawn(invocation.command, invocation.args, {
    shell: false,
    detached: process.platform !== 'win32',
    cwd: workingDirectory,
    env: {
      ...process.env,
      ...request.env
    },
    windowsHide: request.windowMode === 'hidden',
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let timedOut = false
  let canceled = false
  let settled = false
  let spawnError: string | undefined
  let timer: NodeJS.Timeout | undefined
  let terminateFallback: NodeJS.Timeout | undefined

  const terminate = (): void => {
    if (child.pid) void killProcessTree(child.pid, process.platform)
    // taskkill normally exits the full Windows tree immediately. Keep a direct
    // fallback so a missing/blocked taskkill can never leave the action stuck.
    if (!terminateFallback) terminateFallback = setTimeout(() => child.kill(), 500)
  }

  const result = await new Promise<ProgramResult>((resolve) => {
    const finish = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (terminateFallback) clearTimeout(terminateFallback)
      request.signal?.removeEventListener('abort', onAbort)
      const text = output.toString()
      resolve({ exitCode, output: text, timedOut, canceled, error: spawnError })
    }
    const onAbort = (): void => {
      canceled = true
      terminate()
    }

    child.stdout?.on('data', (chunk: Buffer | string) => output.append(chunk))
    child.stderr?.on('data', (chunk: Buffer | string) => output.append(chunk))
    child.once('spawn', () => {
      if (request.windowMode !== 'normal' && child.pid && process.platform === 'win32') setWindowVisibility(child.pid, request.windowMode)
    })
    child.once('error', (error) => {
      spawnError = (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? `Could not find the required interpreter or program: ${invocation.command}`
        : errorMessage(error)
      finish(null)
    })
    child.once('close', (code) => finish(code))

    timer = setTimeout(() => {
      if (settled) return
      timedOut = true
      terminate()
    }, timeoutMs)
    if (request.signal?.aborted) onAbort()
    else request.signal?.addEventListener('abort', onAbort, { once: true })
  })

  return result
}

function quoteBatchArgument(value: string): string {
  if (/[\r\n\0%"]/.test(value)) {
    throw new Error('Batch scripts cannot safely receive arguments containing percent signs, quotes, or line breaks. Use a PowerShell or Python script for those values.')
  }
  // Every token stays quoted, so cmd metacharacters such as &, | and > remain
  // data. Percent expansion is rejected above because cmd expands it in quotes.
  return `"${value}"`
}

function systemExecutable(name: string, env: NodeJS.ProcessEnv): string {
  if (name.toLowerCase() === 'powershell.exe') {
    return path.join(env['WINDIR'] || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', name)
  }
  return path.join(env['WINDIR'] || 'C:\\Windows', 'System32', name)
}

function findExecutable(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const pathValue = env['PATH'] ?? env['Path'] ?? ''
  const extensions = platform === 'win32'
    ? (env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';')
    : ['']
  const candidates = path.extname(name) ? [name] : extensions.map((extension) => `${name}${extension}`)
  for (const directory of pathValue.split(delimiter)) {
    if (!directory) continue
    for (const candidate of candidates) {
      const resolved = path.resolve(directory, candidate)
      if (existsSync(resolved)) return resolved
    }
  }
  return null
}

async function killProcessTree(pid: number, platform: NodeJS.Platform): Promise<void> {
  if (platform === 'win32') {
    const taskkill = path.join(process.env['WINDIR'] || 'C:\\Windows', 'System32', 'taskkill.exe')
    await new Promise<void>((resolve) => {
      const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
      killer.once('error', () => resolve())
      killer.once('close', () => resolve())
    })
    return
  }

  try { process.kill(-pid, 'SIGTERM') } catch { /* already exited */ }
  const timer = setTimeout(() => {
    try { process.kill(-pid, 'SIGKILL') } catch { /* already exited */ }
  }, 500)
  timer.unref()
}

function setWindowVisibility(pid: number, mode: 'minimized' | 'hidden'): void {
  if (!Number.isSafeInteger(pid) || pid < 1) return
  const command = `$sig = '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);'; Add-Type -MemberDefinition $sig -Name RelayWindow -Namespace Relay -ErrorAction SilentlyContinue; for ($i = 0; $i -lt 10; $i++) { $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { [Relay.RelayWindow]::ShowWindowAsync($p.MainWindowHandle, ${mode === 'minimized' ? 6 : 0}) | Out-Null; break }; Start-Sleep -Milliseconds 100 }`
  const encoded = Buffer.from(command, 'utf16le').toString('base64')
  const helper = spawn(systemExecutable('powershell.exe', process.env), ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
    shell: false, windowsHide: true, stdio: 'ignore'
  })
  helper.unref()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

class TailBuffer {
  private buffer: Uint8Array = new Uint8Array(0)

  constructor(private readonly maxBytes: number) {}

  append(value: Buffer | string): void {
    const next = Buffer.isBuffer(value) ? value : Buffer.from(value)
    if (next.length >= this.maxBytes) {
      this.buffer = next.subarray(next.length - this.maxBytes)
      return
    }
    const combined = Buffer.concat([Buffer.from(this.buffer), next])
    this.buffer = combined.length > this.maxBytes ? combined.subarray(combined.length - this.maxBytes) : combined
  }

  toString(): string {
    return Buffer.from(this.buffer).toString('utf8')
  }
}
