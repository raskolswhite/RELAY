import psList from 'ps-list'

/** No Electron imports here (spec §5: engine is Electron-free). */

export interface SnapshotProcess {
  name: string
  path: string | null
  pid: number
}

export type WatcherListener = (kind: 'open' | 'close', exeName: string, proc: SnapshotProcess | null) => void

export class ProcessWatcher {
  private timer: NodeJS.Timeout | null = null
  private previous = new Map<string, SnapshotProcess[]>() // lowercase exe name -> instances
  private pendingCloses = new Map<string, { firstSeen: number; lastInstance: SnapshotProcess }>()
  private listeners = new Set<WatcherListener>()
  private checkInterval: number
  private closeDelayMs: number
  private running = false

  constructor(opts: { checkInterval: number; closeDelaySeconds: number }) {
    this.checkInterval = Math.min(Math.max(opts.checkInterval, 500), 10000)
    this.closeDelayMs = Math.min(Math.max(opts.closeDelaySeconds, 1), 30) * 1000
  }

  start(initialCheckInterval: number, initialCloseDelaySeconds: number): void {
    this.checkInterval = Math.min(Math.max(initialCheckInterval, 500), 10000)
    this.closeDelayMs = Math.min(Math.max(initialCloseDelaySeconds, 1), 30) * 1000
    if (this.running) return
    this.running = true
    this.timer = setInterval(() => void this.tick(), this.checkInterval)
    void this.tick()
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
      this.timer = setInterval(() => void this.tick(), this.checkInterval)
    }
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.listeners.clear()
    this.pendingCloses.clear()
    this.previous.clear()
  }

  on(listener: WatcherListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Take a snapshot and emit open/close events; exposed for tests. */
  async tick(now: number = Date.now()): Promise<void> {
    let snapshot: SnapshotProcess[]
    try {
      const procs = await psList()
      snapshot = procs.map((p) => ({ name: p.name, path: (p as { path?: string }).path ?? null, pid: p.pid }))
    } catch {
      return // transient enumeration failure: keep previous state
    }
    const current = groupByName(snapshot)

    // Open events: present now, absent before.
    for (const [name, instances] of current) {
      if (!this.previous.has(name)) {
        this.pendingCloses.delete(name)
        for (const l of [...this.listeners]) l('open', name, instances[0])
      }
    }

    // Close events with delay: absent now but present before -> schedule; still absent after closeDelay -> fire.
    for (const [name, prevInstances] of this.previous) {
      const stillThere = current.has(name)
      if (stillThere) {
        this.pendingCloses.delete(name)
        continue
      }
      const pending = this.pendingCloses.get(name)
      if (!pending) {
        this.pendingCloses.set(name, { firstSeen: now, lastInstance: prevInstances[0] })
      } else if (now - pending.firstSeen >= this.closeDelayMs) {
        this.pendingCloses.delete(name)
        for (const l of [...this.listeners]) l('close', name, pending.lastInstance)
      }
      // else: within delay window; reappearance inside the window above cancels it.
    }

    this.previous = current
  }

  isRunning(name: string): boolean {
    return this.previous.has(name.toLowerCase())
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

/** Snapshot diff by lowercase executable name (spec §6.1). */
export function diffByName(prev: Map<string, SnapshotProcess[]>, curr: Map<string, SnapshotProcess[]>): { opened: string[]; closed: string[] } {
  const opened: string[] = []
  const closed: string[] = []
  for (const name of curr.keys()) if (!prev.has(name)) opened.push(name)
  for (const name of prev.keys()) if (!curr.has(name)) closed.push(name)
  return { opened, closed }
}
