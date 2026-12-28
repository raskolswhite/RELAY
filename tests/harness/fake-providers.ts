import type { Clock } from '../../src/main/services/clock.service'
import type { ProcessSnapshotProvider, SnapshotProcess } from '../../src/main/services/watcher.service'
import type { BatterySnapshot } from '../../src/shared/types/domain'

export type { BatterySnapshot } from '../../src/shared/types/domain'

export interface WifiSnapshot {
  connected: boolean
  name: string | null
}

export type FolderEvent = { type: 'created' | 'changed' | 'deleted'; path: string }

export class FakeClock implements Clock {
  private currentMs: number

  constructor(initial = new Date('2030-01-01T09:00:00.000Z')) {
    this.currentMs = initial.getTime()
  }

  now(): Date {
    return new Date(this.currentMs)
  }

  nowMs(): number {
    return this.currentMs
  }

  advance(milliseconds: number): Date {
    this.currentMs += milliseconds
    return this.now()
  }

  async sleep(milliseconds: number): Promise<void> {
    this.advance(milliseconds)
    await Promise.resolve()
  }
}

export class FakeProcessProvider {
  private readonly processes = new Map<string, SnapshotProcess>()
  private nextPid = 40_000

  readonly snapshot: ProcessSnapshotProvider = async () => [...this.processes.values()].map((process) => ({ ...process }))

  start(name: string, path: string | null = null): SnapshotProcess {
    const key = name.toLowerCase()
    const process: SnapshotProcess = { name, path, pid: this.nextPid++ }
    this.processes.set(key, process)
    return process
  }

  stop(name: string): void {
    this.processes.delete(name.toLowerCase())
  }

  isRunning(name: string): boolean {
    return this.processes.has(name.toLowerCase())
  }
}

export class FakeBatteryProvider {
  private value: BatterySnapshot | null = null

  read(): BatterySnapshot | null {
    return this.value ? { ...this.value } : null
  }

  set(value: BatterySnapshot | null): void {
    this.value = value ? { ...value } : null
  }
}

export class FakeWifiProvider {
  private value: WifiSnapshot = { connected: false, name: null }

  read(): WifiSnapshot {
    return { ...this.value }
  }

  set(value: WifiSnapshot): void {
    this.value = { ...value }
  }
}

export class FakeFolderProvider {
  private readonly listeners = new Set<(event: FolderEvent) => void>()

  watch(listener: (event: FolderEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(event: FolderEvent): void {
    for (const listener of [...this.listeners]) listener({ ...event })
  }
}

export function createFakeProviders() {
  return {
    clock: new FakeClock(),
    processes: new FakeProcessProvider(),
    battery: new FakeBatteryProvider(),
    wifi: new FakeWifiProvider(),
    folders: new FakeFolderProvider()
  }
}

export type FakeProviders = ReturnType<typeof createFakeProviders>
