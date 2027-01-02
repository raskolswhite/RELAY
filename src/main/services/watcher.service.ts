import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import psList from 'ps-list'
import { systemClock } from './clock.service'
import type { Clock } from './clock.service'

/** No Electron imports here (spec §5: engine is Electron-free). */

export interface SnapshotProcess {
  name: string
  path: string | null
  pid: number
  commandLine?: string | null
  windowTitle?: string | null
  appId?: string | null
}

export type WatcherListener = (kind: 'open' | 'close', exeName: string, proc: SnapshotProcess | null) => void
export type WatcherInstanceListener = (kind: 'open' | 'close', exeName: string, proc: SnapshotProcess, observedAt: number) => void
export type ProcessSnapshotProvider = () => Promise<SnapshotProcess[]>
export interface ProcessEventSource {
  start(onChange: () => void, onAvailabilityChange: (available: boolean) => void): void
  stop(): void
  isActive(): boolean
}

class WindowsProcessEventSource implements ProcessEventSource {
  private child: ReturnType<typeof spawn> | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private outputBuffer = ''
  private lastHeartbeatAt = 0
  private active = false
  private onChange: (() => void) | null = null
  private onAvailabilityChange: ((available: boolean) => void) | null = null

  start(onChange: () => void, onAvailabilityChange: (available: boolean) => void): void {
    if (this.child && this.child.exitCode === null) return
    this.onChange = onChange
    this.onAvailabilityChange = onAvailabilityChange
    this.outputBuffer = ''
    this.lastHeartbeatAt = Date.now()

    const script = `
      $ErrorActionPreference = 'Stop'
      $sources = @('RelayProcessStart', 'RelayProcessStop')
      Register-WmiEvent -Query 'SELECT * FROM Win32_ProcessStartTrace' -SourceIdentifier $sources[0] | Out-Null
      Register-WmiEvent -Query 'SELECT * FROM Win32_ProcessStopTrace' -SourceIdentifier $sources[1] | Out-Null
      [Console]::Out.WriteLine('{"event":"ready"}')
      [Console]::Out.Flush()
      while ($true) {
        $signal = Wait-Event -Timeout 20
        if ($null -eq $signal) {
          [Console]::Out.WriteLine('{"event":"heartbeat"}')
          [Console]::Out.Flush()
          continue
        }
        if ($sources -contains $signal.SourceIdentifier) {
          [Console]::Out.WriteLine('{"event":"change"}')
          [Console]::Out.Flush()
        }
        Remove-Event -EventIdentifier $signal.EventIdentifier -ErrorAction SilentlyContinue
      }
    `
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    this.child = child
    child.stdout.on('data', (chunk) => this.handleOutput(String(chunk)))
    child.once('error', () => this.handleChildExit(child))
    child.once('exit', () => this.handleChildExit(child))
    this.heartbeatTimer = setInterval(() => {
      if (this.active && Date.now() - this.lastHeartbeatAt > 45_000) this.setActive(false)
    }, 15_000)
    this.heartbeatTimer.unref?.()
  }

  stop(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    const child = this.child
    this.child = null
    child?.kill()
    this.setActive(false)
    this.onChange = null
    this.onAvailabilityChange = null
    this.outputBuffer = ''
  }

  isActive(): boolean {
    return this.active
  }

  private handleOutput(chunk: string): void {
    this.outputBuffer += chunk
    if (this.outputBuffer.length > 4096) {
      this.child?.kill()
      this.setActive(false)
      this.outputBuffer = ''
      return
    }
    let newline = this.outputBuffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.outputBuffer.slice(0, newline).trim()
      this.outputBuffer = this.outputBuffer.slice(newline + 1)
      this.handleLine(line)
      newline = this.outputBuffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    if (!line) return
    let event: unknown
    try {
      event = (JSON.parse(line) as { event?: unknown }).event
    } catch {
      return
    }
    if (event === 'ready' || event === 'heartbeat' || event === 'change') {
      this.lastHeartbeatAt = Date.now()
      this.setActive(true)
    }
    if (event === 'change') this.onChange?.()
  }

  private setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    this.onAvailabilityChange?.(active)
  }

  private handleChildExit(child: ReturnType<typeof spawn>): void {
    if (this.child !== child) return
    this.child = null
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    this.setActive(false)
  }
}

/** Uses Windows process-start/stop trace events and falls back to snapshots elsewhere. */
export function createWindowsProcessEventSource(): ProcessEventSource | null {
  return process.platform === 'win32' ? new WindowsProcessEventSource() : null
}

export class ProcessWatcher {
  private timer: NodeJS.Timeout | null = null
  private eventRefreshTimer: NodeJS.Timeout | null = null
  private previous = new Map<string, SnapshotProcess[]>() // lowercase exe name -> instances
  private pendingCloses = new Map<string, { firstSeen: number; lastInstance: SnapshotProcess }>()
  private pendingNameCloses = new Map<string, { firstSeen: number; lastInstance: SnapshotProcess }>()
  private listeners = new Set<WatcherListener>()
  private instanceListeners = new Set<WatcherInstanceListener>()
  private checkInterval: number
  private closeDelayMs: number
  private running = false
  private readonly snapshotProvider: ProcessSnapshotProvider
  private readonly clock: Clock
  private readonly eventSource: ProcessEventSource | null

  constructor(opts: { checkInterval: number; closeDelaySeconds: number; snapshotProvider?: ProcessSnapshotProvider; eventSource?: ProcessEventSource | null; clock?: Clock }) {
    this.checkInterval = Math.min(Math.max(opts.checkInterval, 500), 10000)
    this.closeDelayMs = Math.min(Math.max(opts.closeDelaySeconds, 1), 30) * 1000
    this.snapshotProvider = opts.snapshotProvider ?? listProcesses
    this.eventSource = opts.eventSource ?? null
    this.clock = opts.clock ?? systemClock
  }

  start(initialCheckInterval: number, initialCloseDelaySeconds: number, options: { initialTick?: boolean } = {}): void {
    this.checkInterval = Math.min(Math.max(initialCheckInterval, 500), 10000)
    this.closeDelayMs = Math.min(Math.max(initialCloseDelaySeconds, 1), 30) * 1000
    if (this.running) return
    this.running = true
    if (options.initialTick !== false) void this.tick()
    this.eventSource?.start(() => this.queueEventRefresh(), () => this.restartTimer())
    this.restartTimer()
  }

  updateIntervals(checkInterval: number, closeDelaySeconds: number): void {
    const nextCheck = Math.min(Math.max(checkInterval, 500), 10000)
    const nextDelay = Math.min(Math.max(closeDelaySeconds, 1), 30) * 1000
    if (nextCheck !== this.checkInterval || nextDelay !== this.closeDelayMs) {
      this.checkInterval = nextCheck
      this.closeDelayMs = nextDelay
      this.restartTimer()
    }
  }

  private restartTimer(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.running) {
      const interval = this.eventSource?.isActive() ? Math.max(this.checkInterval, 5000) : this.checkInterval
      this.timer = setInterval(() => void this.tick(), interval)
    }
  }

  private queueEventRefresh(): void {
    if (!this.running || this.eventRefreshTimer) return
    this.eventRefreshTimer = setTimeout(() => {
      this.eventRefreshTimer = null
      void this.tick()
    }, 125)
  }

  async stop(options: { preserveListeners?: boolean } = {}): Promise<void> {
    this.running = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.eventRefreshTimer) {
      clearTimeout(this.eventRefreshTimer)
      this.eventRefreshTimer = null
    }
    this.eventSource?.stop()
    if (!options.preserveListeners) {
      this.listeners.clear()
      this.instanceListeners.clear()
    }
    this.pendingCloses.clear()
    this.pendingNameCloses.clear()
    this.previous.clear()
  }

  on(listener: WatcherListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Per-process events for selector-aware consumers such as the rule engine. */
  onInstance(listener: WatcherInstanceListener): () => void {
    this.instanceListeners.add(listener)
    return () => this.instanceListeners.delete(listener)
  }

  /** Take a snapshot and emit open/close events; exposed for tests. */
  async tick(now: number = this.clock.nowMs()): Promise<void> {
    let snapshot: SnapshotProcess[]
    try {
      snapshot = await this.snapshotProvider()
    } catch {
      return // transient enumeration failure: keep previous state
    }
    const current = groupByName(snapshot)
    const previousById = flattenByIdentity(this.previous)
    const currentById = flattenByIdentity(current)
    const events: Array<{ kind: 'open' | 'close'; process: SnapshotProcess; observedAt: number }> = []
    const closedIds = new Set<string>()
    const nameEvents: Array<{ kind: 'open' | 'close'; name: string; process: SnapshotProcess }> = []

    for (const [name, instances] of current) {
      if (!this.previous.has(name)) {
        this.pendingNameCloses.delete(name)
        nameEvents.push({ kind: 'open', name, process: instances[0] })
      }
    }

    for (const [name, pending] of this.pendingNameCloses) {
      if (current.has(name)) {
        this.pendingNameCloses.delete(name)
      } else if (now - pending.firstSeen >= this.closeDelayMs) {
        this.pendingNameCloses.delete(name)
        nameEvents.push({ kind: 'close', name, process: pending.lastInstance })
      }
    }

    // Emit instance changes. The engine folds these into first-matching-open and
    // last-matching-close transitions for each rule's own selector.
    for (const [id, process] of currentById) {
      if (!previousById.has(id)) {
        this.pendingCloses.delete(id)
        events.push({ kind: 'open', process, observedAt: now })
      }
    }

    // Resolve delayed closes per process. A restarted instance cancels its own
    // pending close without masking other instances of the same executable.
    for (const [id, pending] of this.pendingCloses) {
      if (currentById.has(id)) {
        this.pendingCloses.delete(id)
      } else if (now - pending.firstSeen >= this.closeDelayMs) {
        this.pendingCloses.delete(id)
        closedIds.add(id)
        events.push({ kind: 'close', process: pending.lastInstance, observedAt: pending.firstSeen })
      }
    }

    for (const [id, process] of previousById) {
      if (!currentById.has(id) && !this.pendingCloses.has(id) && !closedIds.has(id)) {
        this.pendingCloses.set(id, { firstSeen: now, lastInstance: process })
      }
    }

    for (const [name, instances] of this.previous) {
      if (!current.has(name) && !this.pendingNameCloses.has(name)) {
        this.pendingNameCloses.set(name, { firstSeen: now, lastInstance: instances[0] })
      }
    }

    this.previous = current
    for (const event of nameEvents) {
      for (const listener of [...this.listeners]) listener(event.kind, event.name, event.process)
    }
    for (const event of events) {
      for (const listener of [...this.instanceListeners]) listener(event.kind, event.process.name.toLowerCase(), event.process, event.observedAt)
    }
  }

  /** Refresh the process view without triggering rules (used on startup, watcher sync, and before uninstall restoration). */
  async refreshSnapshotWithoutEmitting(): Promise<void> {
    let snapshot: SnapshotProcess[]
    try {
      snapshot = await this.snapshotProvider()
    } catch (error) {
      throw new Error(`Could not inspect running processes: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.previous = groupByName(snapshot)
    this.pendingCloses.clear()
    this.pendingNameCloses.clear()
  }

  isActive(): boolean {
    return this.running
  }

  isRunning(name: string): boolean {
    return this.previous.has(name.toLowerCase())
  }

  getProcesses(name: string): SnapshotProcess[] {
    return [...(this.previous.get(name.toLowerCase()) ?? [])]
  }

  getAllProcesses(): SnapshotProcess[] {
    return [...this.previous.values()].flatMap((processes) => [...processes])
  }

  getPendingCloseObservedAt(pid: number): number | null {
    const pending = [...this.pendingCloses.values()].find((entry) => entry.lastInstance.pid === pid)
    return pending?.firstSeen ?? null
  }
}

const execFileAsync = promisify(execFile)
const FASTLIST_MAX_BUFFER = 1000 * 1000 * 10

function getPackagedWindowsFastlistPath(): string | null {
  if (process.platform !== 'win32') return null
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (!resourcesPath || !existsSync(path.join(resourcesPath, 'app.asar'))) return null
  let binary: string
  switch (process.arch) {
    case 'x64':
    case 'arm64':
      // ps-list only ships x64/x86 fastlist binaries; x64 runs under Windows 11 ARM64 emulation.
      binary = 'fastlist-0.3.0-x64.exe'
      break
    case 'ia32':
      binary = 'fastlist-0.3.0-x86.exe'
      break
    default:
      throw new Error(`Unsupported architecture: ${process.arch}`)
  }
  const unpackedPath = path.join(resourcesPath, 'app.asar.unpacked', 'node_modules', 'ps-list', 'vendor', binary)
  return existsSync(unpackedPath) ? unpackedPath : null
}

async function listWindowsProcessesFromUnpacked(binaryPath: string): Promise<Array<{ pid: number; ppid: number; name: string }>> {
  const { stdout } = await execFileAsync(binaryPath, {
    maxBuffer: FASTLIST_MAX_BUFFER,
    windowsHide: true
  })
  return stdout
    .trim()
    .split('\r\n')
    .map((line) => line.split('\t'))
    .map(([pid, ppid, name]) => ({
      pid: Number.parseInt(pid, 10),
      ppid: Number.parseInt(ppid, 10),
      name
    }))
}

async function listProcesses(): Promise<SnapshotProcess[]> {
  const packagedFastlistPath = getPackagedWindowsFastlistPath()
  const processes = packagedFastlistPath
    ? await listWindowsProcessesFromUnpacked(packagedFastlistPath)
    : await psList()
  const metadata = await enrichProcessMetadata(processes)
  const titles = cachedWindowTitles()
  const appIds = cachedUwpAppIds()
  return processes.map((process) => {
    const raw = process as { path?: string; cmd?: string }
    const cached = metadata.get(process.pid)
    const exePath = raw.path ?? cached?.path ?? null
    const commandLine = raw.cmd ?? cached?.commandLine ?? null
    return {
      name: process.name,
      path: exePath,
      pid: process.pid,
      commandLine,
      windowTitle: titles.get(process.pid) ?? null,
      appId: exePath ? appIds.get(exePath.toLowerCase()) ?? null : null
    }
  })
}

interface CachedProcessMeta {
  name: string
  path: string | null
  commandLine: string | null
}

const processMetaCache = new Map<number, CachedProcessMeta>()
let metaRefreshInFlight: Promise<void> | null = null
let metaRefreshCooldownUntil = 0

/**
 * ps-list@8 on Windows only returns { pid, ppid, name } via fastlist.exe.
 * Resolve ExecutablePath and CommandLine only for newly observed PIDs so
 * path/commandLine/appId matching and undo checks work with minimal idle CPU.
 */
async function enrichProcessMetadata(processes: Array<{ pid: number; name: string }>): Promise<Map<number, CachedProcessMeta>> {
  if (process.platform !== 'win32') return processMetaCache

  const alive = new Set<number>()
  const missingPids: number[] = []
  for (const proc of processes) {
    alive.add(proc.pid)
    const existing = processMetaCache.get(proc.pid)
    if (!existing || existing.name.toLowerCase() !== proc.name.toLowerCase()) {
      missingPids.push(proc.pid)
    }
  }
  for (const pid of processMetaCache.keys()) {
    if (!alive.has(pid)) processMetaCache.delete(pid)
  }

  if (missingPids.length === 0) return processMetaCache
  if (metaRefreshInFlight || Date.now() < metaRefreshCooldownUntil) return processMetaCache

  const refresh = (async () => {
    const filterClause = missingPids.length <= 25
      ? ` -Filter "${missingPids.map((pid) => `ProcessId = ${pid}`).join(' OR ')}"`
      : ''
    const script = `Get-CimInstance Win32_Process${filterClause} -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; path = $_.ExecutablePath; cmd = $_.CommandLine } } | ConvertTo-Json -Compress`
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const parsed = await new Promise<{ ok: boolean; data: Map<number, { path: string | null; commandLine: string | null }> }>((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      })
      let output = ''
      let settled = false
      const finish = (success: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ ok: success, data: success ? parseProcessMetadata(output) : new Map() })
      }
      const timer = setTimeout(() => {
        child.kill()
        finish(false)
      }, 4000)
      child.stdout.on('data', (chunk) => {
        output += String(chunk)
        if (output.length > 4_000_000) {
          child.kill()
          finish(false)
        }
      })
      child.once('error', () => finish(false))
      child.once('exit', (code) => finish(code === 0))
    })

    if (!parsed.ok) {
      metaRefreshCooldownUntil = Date.now() + 10_000
      return
    }

    for (const proc of processes) {
      if (!missingPids.includes(proc.pid)) continue
      const meta = parsed.data.get(proc.pid)
      processMetaCache.set(proc.pid, {
        name: proc.name,
        path: meta?.path ?? null,
        commandLine: meta?.commandLine ?? null
      })
    }
  })()

  metaRefreshInFlight = refresh
  try {
    await refresh
  } finally {
    metaRefreshInFlight = null
  }
  return processMetaCache
}

export function parseProcessMetadata(output: string): Map<number, { path: string | null; commandLine: string | null }> {
  try {
    const parsed = JSON.parse(output || '[]') as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    const result = new Map<number, { path: string | null; commandLine: string | null }>()
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const candidate = row as { pid?: unknown; path?: unknown; cmd?: unknown }
      if (!Number.isInteger(candidate.pid)) continue
      result.set(candidate.pid as number, {
        path: typeof candidate.path === 'string' && candidate.path.length > 0 ? candidate.path : null,
        commandLine: typeof candidate.cmd === 'string' && candidate.cmd.length > 0 ? candidate.cmd : null
      })
    }
    return result
  } catch {
    return new Map()
  }
}

let windowTitleCache = new Map<number, string>()
let windowTitleCacheAt = 0
let windowTitleRefreshInFlight = false
let uwpAppIdByPath = new Map<string, string>()
let uwpAppIdCacheAt = 0
let uwpAppIdRefreshInFlight = false

/** Cache packaged-app executable paths to AUMIDs without blocking process snapshots. */
function cachedUwpAppIds(): Map<string, string> {
  if (process.platform !== 'win32' || uwpAppIdRefreshInFlight || Date.now() - uwpAppIdCacheAt < 30_000) return uwpAppIdByPath
  uwpAppIdRefreshInFlight = true
  const script = `
    $rows = @()
    foreach ($package in Get-AppxPackage -ErrorAction SilentlyContinue) {
      $manifestPath = Join-Path $package.InstallLocation 'AppxManifest.xml'
      if (-not (Test-Path -LiteralPath $manifestPath)) { continue }
      try {
        [xml]$manifest = Get-Content -LiteralPath $manifestPath -Raw -ErrorAction Stop
        foreach ($application in @($manifest.Package.Applications.Application)) {
          if (-not $application.Executable -or -not $application.Id) { continue }
          $exePath = [IO.Path]::GetFullPath((Join-Path $package.InstallLocation ([string]$application.Executable)))
          $rows += [pscustomobject]@{ path = $exePath; appId = ([string]$package.PackageFamilyName + '!' + [string]$application.Id) }
        }
      } catch { }
    }
    $rows | ConvertTo-Json -Compress
  `
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
    shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
  })
  let output = ''
  let settled = false
  const finish = (success: boolean): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    uwpAppIdRefreshInFlight = false
    uwpAppIdCacheAt = Date.now()
    if (success) uwpAppIdByPath = parseUwpAppIdMap(output)
  }
  const timer = setTimeout(() => { child.kill(); finish(false) }, 10_000)
  child.stdout.on('data', (chunk) => {
    output += String(chunk)
    if (output.length > 2_000_000) { child.kill(); finish(false) }
  })
  child.once('error', () => finish(false))
  child.once('close', (code) => finish(code === 0))
  return uwpAppIdByPath
}

export function cachedUwpAppIdForPath(executablePath: string): string | null {
  return cachedUwpAppIds().get(executablePath.toLowerCase()) ?? null
}

export function parseUwpAppIdMap(output: string): Map<string, string> {
  try {
    const parsed = JSON.parse(output || '[]') as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return new Map(rows.filter((row): row is { path: string; appId: string } =>
      !!row && typeof row === 'object' && typeof (row as { path?: unknown }).path === 'string' && typeof (row as { appId?: unknown }).appId === 'string'
    ).map(({ path, appId }) => [path.toLowerCase(), appId]))
  } catch {
    return new Map()
  }
}

/** Refresh window titles in the background; process snapshots never wait for PowerShell. */
function cachedWindowTitles(): Map<number, string> {
  if (process.platform !== 'win32' || windowTitleRefreshInFlight || Date.now() - windowTitleCacheAt < 5000) return windowTitleCache
  windowTitleRefreshInFlight = true
  const script = 'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { [pscustomobject]@{ pid = $_.Id; title = $_.MainWindowTitle } } | ConvertTo-Json -Compress'
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  })
  let output = ''
  let settled = false
  const finish = (success: boolean): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    windowTitleRefreshInFlight = false
    windowTitleCacheAt = Date.now()
    if (success) windowTitleCache = parseWindowTitles(output)
  }
  const timer = setTimeout(() => {
    child.kill()
    finish(false)
  }, 2500)
  child.stdout.on('data', (chunk) => {
    output += String(chunk)
    if (output.length > 2_000_000) {
      child.kill()
      finish(false)
    }
  })
  child.once('exit', (code) => finish(code === 0))
  child.once('error', () => finish(false))
  return windowTitleCache
}

function parseWindowTitles(output: string): Map<number, string> {
  try {
    const parsed = JSON.parse(output || '[]') as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return new Map(rows.filter((row): row is { pid: number; title: string } =>
      !!row && typeof row === 'object' && Number.isInteger((row as { pid?: unknown }).pid) && typeof (row as { title?: unknown }).title === 'string'
    ).map((row) => [row.pid, row.title]))
  } catch {
    return new Map()
  }
}

export function groupByName(snapshot: SnapshotProcess[]): Map<string, SnapshotProcess[]> {
  const map = new Map<string, SnapshotProcess[]>()
  for (const proc of snapshot) {
    if (!proc.name) continue
    const key = proc.name.toLowerCase()
    const arr = map.get(key)
    if (arr) arr.push(proc)
    else map.set(key, [proc])
  }
  return map
}

function flattenByIdentity(processes: Map<string, SnapshotProcess[]>): Map<string, SnapshotProcess> {
  const flattened = new Map<string, SnapshotProcess>()
  for (const instances of processes.values()) {
    for (const process of instances) flattened.set(processIdentity(process), process)
  }
  return flattened
}

function processIdentity(process: SnapshotProcess): string {
  return `${process.pid}\0${(process.path ?? process.name).toLowerCase()}`
}

/** Snapshot diff by lowercase executable name (spec §6.1). */
export function diffByName(prev: Map<string, SnapshotProcess[]>, curr: Map<string, SnapshotProcess[]>): { opened: string[]; closed: string[] } {
  const opened: string[] = []
  const closed: string[] = []
  for (const name of curr.keys()) if (!prev.has(name)) opened.push(name)
  for (const name of prev.keys()) if (!curr.has(name)) closed.push(name)
  return { opened, closed }
}
