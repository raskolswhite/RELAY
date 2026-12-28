import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { FileEventTrigger, SystemEventName, SystemEventTrigger } from '../../shared/types/domain'
import { wildcardMatch } from '../../shared/utils/app-matching'
import type { WifiProvider } from './conditions.service'

export interface SystemTriggerSubscription {
  ruleId: string
  triggerIndex: number
  trigger: SystemEventTrigger
}

export interface SystemTriggerOccurrence {
  event: SystemEventName
  networkName?: string
  deviceName?: string
  idleMinutes?: number
}

export interface SystemEventSource {
  start(listener: (event: SystemTriggerOccurrence) => void): void
  configure(subscriptions: SystemTriggerSubscription[]): void
  stop(): void
}

export interface FileTriggerSubscription {
  ruleId: string
  triggerIndex: number
  trigger: FileEventTrigger
}

export interface FileTriggerOccurrence {
  ruleId: string
  triggerIndex: number
  event: 'created' | 'changed' | 'deleted'
  path: string
}

export interface FileEventSource {
  start(listener: (event: FileTriggerOccurrence) => void, onError?: (folder: string, message: string) => void): void
  configure(subscriptions: FileTriggerSubscription[]): void
  stop(): void
}

interface DeviceSnapshot {
  usb: string[]
  monitors: string[]
  sessions: string[]
}

/** Polling event bridge for Windows APIs that Electron does not expose directly. */
export class WindowsSystemEventSource implements SystemEventSource {
  private listener: ((event: SystemTriggerOccurrence) => void) | null = null
  private subscriptions: SystemTriggerSubscription[] = []
  private pollTimer: NodeJS.Timeout | null = null
  private previousWifi: { connected: boolean; name: string | null } | null = null
  private previousIdle = 0
  private idleInitialized = false
  private previousDevices: DeviceSnapshot | null = null
  private polling = false
  private configurationRevision = 0

  constructor(
    private readonly wifi: WifiProvider,
    private readonly idleSeconds: () => number,
    private readonly readDevices: () => Promise<DeviceSnapshot | null> = readWindowsDeviceSnapshot,
    private readonly pollIntervalMs = 5000
  ) {}

  start(listener: (event: SystemTriggerOccurrence) => void): void {
    this.listener = listener
    this.ensurePolling()
  }

  configure(subscriptions: SystemTriggerSubscription[]): void {
    const wasPollable = this.hasPollableSubscriptions()
    this.subscriptions = subscriptions
    this.configurationRevision += 1
    if (!this.hasPollableSubscriptions()) {
      if (this.pollTimer) clearTimeout(this.pollTimer)
      this.pollTimer = null
      this.previousWifi = null
      this.previousDevices = null
      this.idleInitialized = false
      return
    }
    if (!wasPollable) {
      this.previousWifi = null
      this.previousDevices = null
      this.idleInitialized = false
    }
    this.ensurePolling()
  }

  stop(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
    this.listener = null
    this.polling = false
    this.previousWifi = null
    this.previousDevices = null
    this.previousIdle = 0
    this.idleInitialized = false
  }

  private ensurePolling(): void {
    if (!this.listener || !this.hasPollableSubscriptions() || this.polling || this.pollTimer) return
    this.pollTimer = setTimeout(() => void this.poll(), 0)
  }

  private async poll(): Promise<void> {
    this.pollTimer = null
    if (!this.listener || !this.hasPollableSubscriptions() || this.polling) return
    this.polling = true
    const revision = this.configurationRevision
    try {
      const types = new Set(this.subscriptions.map(({ trigger }) => trigger.event))
      if (types.has('wifiConnected') || types.has('wifiDisconnected') || types.has('wifiTrusted') || types.has('wifiUntrusted')) {
        const current = await this.wifi.read()
        if (revision !== this.configurationRevision) return
        if (current.available !== false) {
          const previous = this.previousWifi
          if (previous) {
            if (current.connected !== previous.connected) {
              this.emit({ event: current.connected ? 'wifiConnected' : 'wifiDisconnected', networkName: current.name ?? undefined })
            }
            if (current.connected && current.name && (current.connected !== previous.connected || current.name !== previous.name)) {
              this.emit({ event: 'wifiTrusted', networkName: current.name })
              this.emit({ event: 'wifiUntrusted', networkName: current.name })
            }
          }
          this.previousWifi = current
        }
      }

      if (types.has('idle') || types.has('active')) this.pollIdle()
      if (types.has('usbConnected') || types.has('usbDisconnected') || types.has('monitorConnected') || types.has('monitorRemoved') || types.has('signIn') || types.has('signOut')) {
        const devices = await this.readDevices()
        if (revision !== this.configurationRevision) return
        const previous = this.previousDevices
        if (devices && previous) {
          this.emitSetChanges(previous.usb, devices.usb, 'usbConnected', 'usbDisconnected')
          this.emitSetChanges(previous.monitors, devices.monitors, 'monitorConnected', 'monitorRemoved')
          this.emitSetChanges(previous.sessions, devices.sessions, 'signIn', 'signOut', false)
        }
        if (devices) this.previousDevices = devices
      }
    } catch {
      // A temporarily unavailable Windows API must not stop schedule or app triggers.
    } finally {
      this.polling = false
      this.ensurePollingAfterDelay()
    }
  }

  private pollIdle(): void {
    const current = Math.max(0, this.idleSeconds())
    if (!this.idleInitialized) {
      this.previousIdle = current
      this.idleInitialized = true
      return
    }
    const previous = this.previousIdle
    if (previous > 0 && current < previous) this.emit({ event: 'active' })
    if (current > previous) {
      const crossed = this.subscriptions
        .filter(({ trigger }) => trigger.event === 'idle' && trigger.idleMinutes !== undefined)
        .map(({ trigger }) => trigger.idleMinutes!)
        .filter((minutes, index, values) => values.indexOf(minutes) === index)
        .filter((minutes) => previous < minutes * 60 && current >= minutes * 60)
        .sort((left, right) => left - right)
      for (const idleMinutes of crossed) this.emit({ event: 'idle', idleMinutes })
    }
    this.previousIdle = current
  }

  private emitSetChanges(previous: string[], current: string[], added: SystemEventName, removed: SystemEventName, includeDeviceName = true): void {
    const before = new Set(previous)
    const after = new Set(current)
    for (const item of after) if (!before.has(item)) this.emit({ event: added, deviceName: includeDeviceName ? item : undefined })
    for (const item of before) if (!after.has(item)) this.emit({ event: removed, deviceName: includeDeviceName ? item : undefined })
  }

  private emit(event: SystemTriggerOccurrence): void {
    if (this.subscriptions.some(({ trigger }) => trigger.event === event.event)) this.listener?.(event)
  }

  private ensurePollingAfterDelay(): void {
    if (!this.listener || !this.hasPollableSubscriptions() || this.pollTimer) return
    this.pollTimer = setTimeout(() => void this.poll(), this.pollIntervalMs)
  }

  private hasPollableSubscriptions(): boolean {
    return this.subscriptions.some(({ trigger }) => trigger.event.startsWith('wifi') || trigger.event === 'idle' || trigger.event === 'active' ||
      trigger.event.startsWith('usb') || trigger.event.startsWith('monitor') || trigger.event === 'signIn' || trigger.event === 'signOut')
  }
}

/** Watches configured folders and emits only events matching an enabled rule trigger. */
export class WindowsFileEventSource implements FileEventSource {
  private listener: ((event: FileTriggerOccurrence) => void) | null = null
  private onError: ((folder: string, message: string) => void) | undefined
  private subscriptions: FileTriggerSubscription[] = []
  private watchers: FSWatcher[] = []
  private signature = ''
  private generation = 0
  private readonly pending = new Map<string, NodeJS.Timeout>()
  private readonly lastEventAt = new Map<string, number>()

  start(listener: (event: FileTriggerOccurrence) => void, onError?: (folder: string, message: string) => void): void {
    this.listener = listener
    this.onError = onError
    this.rebuildWatchers()
  }

  configure(subscriptions: FileTriggerSubscription[]): void {
    this.subscriptions = subscriptions
    this.rebuildWatchers()
  }

  stop(): void {
    this.generation += 1
    for (const watcher of this.watchers) watcher.close()
    this.watchers = []
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    this.lastEventAt.clear()
    this.listener = null
    this.onError = undefined
    this.signature = ''
  }

  private rebuildWatchers(): void {
    const groups = new Map<string, { folder: string; recursive: boolean }>()
    for (const { trigger } of this.subscriptions) {
      const folder = path.resolve(trigger.folderPath)
      const key = `${folder.toLowerCase()}|${trigger.recursive}`
      groups.set(key, { folder, recursive: trigger.recursive })
    }
    const signature = JSON.stringify([...groups.values()])
    if (signature === this.signature || !this.listener) return
    this.signature = signature
    this.generation += 1
    for (const watcher of this.watchers) watcher.close()
    this.watchers = []
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    const generation = this.generation
    for (const { folder, recursive } of groups.values()) {
      try {
        const watcher = watch(folder, { recursive }, (eventType, filename) => {
          if (!filename || generation !== this.generation) return
          const filePath = path.resolve(folder, filename.toString())
          void this.classifyAndQueue(filePath, eventType, generation)
        })
        watcher.on('error', (error) => {
          this.reportWatchError(folder, error)
          watcher.close()
        })
        this.watchers.push(watcher)
      } catch (error) {
        this.reportWatchError(folder, error)
      }
    }
  }

  private reportWatchError(folder: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    this.onError?.(folder, message)
  }

  private async classifyAndQueue(filePath: string, eventType: string, generation: number): Promise<void> {
    const current = this.subscriptions.filter(({ trigger }) => {
      const relative = relativePath(trigger.folderPath, filePath)
      return relative !== null && (trigger.recursive || !relative.includes('/'))
    })
    if (!current.length) return
    let event: FileTriggerOccurrence['event']
    try {
      const info = await fs.stat(filePath)
      if (!info.isFile()) return
      event = eventType === 'change' ? 'changed' : this.lastEventAt.has(filePath.toLowerCase()) ? 'changed' : 'created'
    } catch {
      event = 'deleted'
    }
    const now = Date.now()
    if (now - (this.lastEventAt.get(filePath.toLowerCase()) ?? 0) < 100) return
    this.lastEventAt.set(filePath.toLowerCase(), now)
    for (const subscription of current) {
      const { trigger } = subscription
      if (!trigger.events.includes(event) || !matchesFilePattern(trigger, filePath)) continue
      if (trigger.ignoreTemporary && isTemporaryFile(filePath)) continue
      const key = `${subscription.ruleId}:${subscription.triggerIndex}:${filePath.toLowerCase()}`
      const previous = this.pending.get(key)
      if (previous) clearTimeout(previous)
      const delay = 0
      const timer = setTimeout(() => {
        this.pending.delete(key)
        void this.emitWhenStable(subscription, event, filePath, generation)
      }, delay)
      this.pending.set(key, timer)
    }
  }

  private async emitWhenStable(subscription: FileTriggerSubscription, event: FileTriggerOccurrence['event'], filePath: string, generation: number): Promise<void> {
    if (generation !== this.generation || !this.listener) return
    if (event !== 'deleted') {
      if (!await waitForStableFile(filePath, subscription.trigger.stableForSeconds, () => generation === this.generation)) return
    } else {
      try { await fs.stat(filePath); return } catch { /* still deleted */ }
    }
    this.listener({ ruleId: subscription.ruleId, triggerIndex: subscription.triggerIndex, event, path: filePath })
  }
}

export function matchesSystemTrigger(trigger: SystemEventTrigger, event: SystemTriggerOccurrence): boolean {
  if (trigger.event !== event.event) return false
  if (trigger.networkName && trigger.networkName.toLocaleLowerCase() !== event.networkName?.toLocaleLowerCase()) return false
  if (trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted') {
    const trusted = trigger.trustedNetworkNames ?? []
    const isTrusted = !!event.networkName && trusted.some((name) => name.toLocaleLowerCase() === event.networkName!.toLocaleLowerCase())
    if (isTrusted !== (trigger.event === 'wifiTrusted')) return false
  }
  if (trigger.idleMinutes !== undefined && (event.idleMinutes ?? 0) < trigger.idleMinutes) return false
  if (trigger.devicePattern && !wildcardMatch(trigger.devicePattern, event.deviceName ?? '')) return false
  return true
}

export function matchesFilePattern(trigger: FileEventTrigger, filePath: string): boolean {
  const relative = relativePath(trigger.folderPath, filePath)
  if (relative === null || (!trigger.recursive && relative.includes('/'))) return false
  const pattern = trigger.pattern || '*'
  const name = path.basename(filePath)
  return wildcardMatch(pattern.replace(/\\/g, '/'), relative) || wildcardMatch(pattern, name)
}

function relativePath(folderPath: string, filePath: string): string | null {
  const root = path.resolve(folderPath).replace(/[\\/]+$/, '').toLowerCase()
  const file = path.resolve(filePath).toLowerCase()
  if (file === root) return ''
  if (!file.startsWith(`${root}${path.sep.toLowerCase()}`)) return null
  return path.relative(path.resolve(folderPath), filePath).replace(/\\/g, '/')
}

function isTemporaryFile(filePath: string): boolean {
  const name = path.basename(filePath)
  return name.startsWith('~$') || name.startsWith('~') || /\.(?:tmp|temp|part|crdownload|download)$/i.test(name)
}

async function readWindowsDeviceSnapshot(): Promise<DeviceSnapshot | null> {
  if (process.platform !== 'win32') return { usb: [], monitors: [], sessions: [] }
  const script = "$usb = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { $_.PNPDeviceID -like 'USB\\*' -and $_.Status -eq 'OK' } | ForEach-Object { [string]$_.Name } | Sort-Object -Unique); $mon = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { $_.PNPClass -eq 'Monitor' -and $_.Status -eq 'OK' } | ForEach-Object { [string]$_.Name } | Sort-Object -Unique); $sessions = @(Get-CimInstance Win32_LogonSession -ErrorAction SilentlyContinue | Where-Object { $_.LogonType -in @(2, 10, 11) } | ForEach-Object { [string]$_.LogonId } | Sort-Object -Unique); [ordered]@{ usb = $usb; monitors = $mon; sessions = $sessions } | ConvertTo-Json -Compress -Depth 3"
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    })
    let output = ''
    let settled = false
    const finish = (value: DeviceSnapshot | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => { child.kill(); finish(null) }, 7000)
    child.stdout.on('data', (chunk: Buffer) => { if (output.length < 64_000) output += chunk.toString('utf8') })
    child.once('error', () => finish(null))
    child.once('close', (code) => {
      if (code !== 0) return finish(null)
      try {
        const value = JSON.parse(output) as Partial<Record<keyof DeviceSnapshot, unknown>>
        const asStrings = (item: unknown): string[] => Array.isArray(item) ? item.filter((entry): entry is string => typeof entry === 'string') : typeof item === 'string' ? [item] : []
        finish({ usb: asStrings(value.usb), monitors: asStrings(value.monitors), sessions: asStrings(value.sessions) })
      } catch { finish(null) }
    })
  })
}

export async function waitForStableFile(filePath: string, stableSeconds: number, shouldContinue: () => boolean = () => true): Promise<boolean> {
  if (stableSeconds <= 0) {
    try { return (await fs.stat(filePath)).isFile() } catch { return false }
  }
  const stableMs = stableSeconds * 1000
  const timeoutAt = Date.now() + stableMs + 30_000
  let signature = ''
  let stableSince = Date.now()
  while (Date.now() < timeoutAt && shouldContinue()) {
    try {
      const info = await fs.stat(filePath)
      if (!info.isFile()) return false
      const current = `${info.size}:${info.mtimeMs}`
      if (current !== signature) {
        signature = current
        stableSince = Date.now()
      } else if (Date.now() - stableSince >= stableMs) {
        return true
      }
    } catch { return false }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return false
}
