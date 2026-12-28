import type { AppGroup, RuleCondition, BatterySnapshot } from '../../shared/types/domain'
import type { ConditionEvaluation, ConditionDefinition } from '../../shared/registries/contracts'
import type { ConditionRegistry } from '../../shared/registries/registry'
import { AUTOMATION_CONTRACT_VERSION } from '../../shared/registries/contracts'
import { ConditionSchema } from '../../shared/ipc/schemas'
import type { SnapshotProcess } from './watcher.service'
import { matchesAppSelector } from '../../shared/utils/app-matching'
import { spawn } from 'node:child_process'

export interface WifiSnapshot {
  connected: boolean
  name: string | null
  /** False means the provider could not query the network state; omit for older/test providers. */
  available?: boolean
}

export interface WifiProvider {
  read(): Promise<WifiSnapshot> | WifiSnapshot
}

/** Cached Windows network-profile query used only when a rule has Wi-Fi conditions. */
export class WindowsWifiProvider implements WifiProvider {
  private cached: WifiSnapshot = { connected: false, name: null, available: false }
  private cachedAt = 0
  private pending: Promise<WifiSnapshot> | null = null

  read(): Promise<WifiSnapshot> {
    if (process.platform !== 'win32') return Promise.resolve({ connected: false, name: null, available: false })
    if (Date.now() - this.cachedAt < 10_000) return Promise.resolve({ ...this.cached })
    if (this.pending) return this.pending.then((value) => ({ ...value }))
    this.pending = this.query().then((value) => {
      this.cached = value
      this.cachedAt = Date.now()
      return value
    }).finally(() => { this.pending = null })
    return this.pending.then((value) => ({ ...value }))
  }

  private query(): Promise<WifiSnapshot> {
    const script = "$p = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' -or $_.IPv6Connectivity -ne 'Disconnected' }); $w = $p | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Wireless|WLAN' } | Select-Object -First 1; [ordered]@{ connected = ($p.Count -gt 0); name = if ($w) { [string]$w.Name } else { $null } } | ConvertTo-Json -Compress"
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    return new Promise((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
      })
      let output = ''
      let settled = false
      const finish = (value: WifiSnapshot): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      const timer = setTimeout(() => { child.kill(); finish({ connected: false, name: null, available: false }) }, 4000)
      child.stdout.on('data', (chunk: Buffer) => { if (output.length < 4096) output += chunk.toString('utf8') })
      child.once('error', () => finish({ connected: false, name: null, available: false }))
      child.once('close', (code) => {
        if (code !== 0) return finish({ connected: false, name: null, available: false })
        try {
          const value = JSON.parse(output) as { connected?: unknown; name?: unknown }
          finish({ connected: value.connected === true, name: typeof value.name === 'string' ? value.name : null, available: true })
        } catch { finish({ connected: false, name: null, available: false }) }
      })
    })
  }
}

export const windowsWifiProvider: WifiProvider = new WindowsWifiProvider()

export interface ConditionSnapshot {
  now: Date
  battery: BatterySnapshot | null
  wifi: WifiSnapshot
  processes: SnapshotProcess[]
  appGroups?: AppGroup[]
  activeModeIds: string[]
  idleSeconds: number
}

export function registerBuiltinConditions(registry: ConditionRegistry): void {
  for (const type of ['acPower', 'batteryLevel', 'timeWindow', 'wifi', 'appRunning', 'modeActive', 'idle'] as const) {
    if (registry.has(type)) continue
    const definition: ConditionDefinition<RuleCondition, ConditionSnapshot> = {
      version: AUTOMATION_CONTRACT_VERSION,
      type,
      validate(input) {
        const parsed = ConditionSchema.safeParse(input)
        if (!parsed.success) return { success: false, issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message })) }
        if (parsed.data.type !== type) return { success: false, issues: [{ path: 'type', code: 'invalid_type', message: `Expected condition type "${type}"` }] }
        return { success: true, value: parsed.data, issues: [] }
      },
      describe(condition) { return describeCondition(condition) },
      evaluate(condition, snapshot) { return evaluateCondition(condition, snapshot) }
    }
    registry.register(definition)
  }
}

export function evaluateCondition(condition: RuleCondition, snapshot: ConditionSnapshot): ConditionEvaluation {
  switch (condition.type) {
    case 'acPower':
      if (!snapshot.battery) return { satisfied: false, reason: 'AC power state is unavailable because no battery status could be read' }
      return snapshot.battery.pluggedIn === condition.connected
        ? { satisfied: true }
        : { satisfied: false, reason: condition.connected ? 'The PC is not connected to AC power' : 'The PC is connected to AC power' }
    case 'batteryLevel':
      if (!snapshot.battery) return { satisfied: false, reason: 'Battery level is unavailable on this PC' }
      return compare(condition.operator === 'above' ? snapshot.battery.percent > condition.percent : snapshot.battery.percent < condition.percent)
        ?? { satisfied: false, reason: `Battery is ${snapshot.battery.percent}%, which is not ${condition.operator} ${condition.percent}%` }
    case 'timeWindow': {
      const start = parseMinutes(condition.start)
      const end = parseMinutes(condition.end)
      if (start === null || end === null) return { satisfied: false, reason: 'The time window is invalid' }
      const nowMinutes = snapshot.now.getHours() * 60 + snapshot.now.getMinutes()
      const crossesMidnight = start > end
      const inWindow = crossesMidnight ? nowMinutes >= start || nowMinutes < end : nowMinutes >= start && nowMinutes < end
      const day = crossesMidnight && nowMinutes < end ? (snapshot.now.getDay() + 6) % 7 : snapshot.now.getDay()
      const dayAllowed = !condition.weekdays?.length || condition.weekdays.includes(day)
      return inWindow && dayAllowed ? { satisfied: true } : { satisfied: false, reason: `Current local time is outside ${condition.start}–${condition.end}${condition.weekdays?.length ? ' on the selected weekdays' : ''}` }
    }
    case 'wifi': {
      if (snapshot.wifi.available === false) return { satisfied: false, reason: 'Network state is unavailable' }
      if (snapshot.wifi.connected !== condition.connected) return { satisfied: false, reason: condition.connected ? 'The PC is offline' : 'The PC is online' }
      if (condition.name && snapshot.wifi.name?.toLocaleLowerCase() !== condition.name.toLocaleLowerCase()) {
        return { satisfied: false, reason: `Connected Wi-Fi is ${snapshot.wifi.name ? `"${snapshot.wifi.name}"` : 'unnamed'}, not "${condition.name}"` }
      }
      return { satisfied: true }
    }
    case 'appRunning': {
      const found = snapshot.processes.some((process) => matchesAppSelector(condition.app, {
        name: process.name,
        path: process.path,
        windowTitle: process.windowTitle,
        commandLine: process.commandLine,
        appId: process.appId
      }, snapshot.appGroups))
      return found === condition.running ? { satisfied: true } : {
        satisfied: false,
        reason: condition.running ? `No running app matches ${condition.app.pattern}` : `An app matching ${condition.app.pattern} is still running`
      }
    }
    case 'modeActive':
      return snapshot.activeModeIds.includes(condition.modeId)
        ? { satisfied: true }
        : { satisfied: false, reason: `Mode "${condition.modeId}" is not active` }
    case 'idle': {
      const targetSeconds = condition.minutes * 60
      const satisfied = condition.operator === 'atLeast' ? snapshot.idleSeconds >= targetSeconds : snapshot.idleSeconds < targetSeconds
      return satisfied ? { satisfied: true } : {
        satisfied: false,
        reason: condition.operator === 'atLeast'
          ? `PC has been idle for ${Math.floor(snapshot.idleSeconds / 60)} minutes; ${condition.minutes} required`
          : `PC has been idle for ${Math.floor(snapshot.idleSeconds / 60)} minutes; less than ${condition.minutes} required`
      }
    }
  }
}

export function describeCondition(condition: RuleCondition): string {
  switch (condition.type) {
    case 'acPower': return condition.connected ? 'On AC power' : 'On battery power'
    case 'batteryLevel': return `Battery ${condition.operator} ${condition.percent}%`
    case 'timeWindow': return `Between ${condition.start} and ${condition.end}`
    case 'wifi': return condition.connected ? `Online${condition.name ? ` on ${condition.name}` : ''}` : 'Offline'
    case 'appRunning': return `${condition.app.pattern} is ${condition.running ? 'running' : 'not running'}`
    case 'modeActive': return `Mode ${condition.modeId} is active`
    case 'idle': return condition.operator === 'atLeast' ? `Idle for at least ${condition.minutes} minutes` : `Idle for less than ${condition.minutes} minutes`
  }
}

function parseMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour < 24 && minute < 60 ? hour * 60 + minute : null
}

function compare(allowed: boolean): ConditionEvaluation | null {
  return allowed ? { satisfied: true } : null
}
