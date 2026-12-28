import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProcessWatcher, type ProcessEventSource, type SnapshotProcess } from '../../../../src/main/services/watcher.service'

class FakeProcessEventSource implements ProcessEventSource {
  private onChange: (() => void) | null = null
  private onAvailabilityChange: ((available: boolean) => void) | null = null
  private active: boolean
  stopped = false

  constructor(active: boolean) {
    this.active = active
  }

  start(onChange: () => void, onAvailabilityChange: (available: boolean) => void): void {
    this.onChange = onChange
    this.onAvailabilityChange = onAvailabilityChange
    onAvailabilityChange(this.active)
  }

  stop(): void {
    this.stopped = true
    this.setActive(false)
    this.onChange = null
    this.onAvailabilityChange = null
  }

  isActive(): boolean {
    return this.active
  }

  emitChange(): void {
    this.onChange?.()
  }

  setActive(active: boolean): void {
    this.active = active
    this.onAvailabilityChange?.(active)
  }
}

const settlePromises = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('ProcessWatcher event notifications', () => {
  afterEach(() => vi.useRealTimers())

  it('refreshes promptly on process events and keeps a slower reconciliation poll', async () => {
    vi.useFakeTimers()
    const process: SnapshotProcess = { name: 'editor.exe', path: 'C:\\Apps\\editor.exe', pid: 44 }
    const provider = vi.fn<() => Promise<SnapshotProcess[]>>()
      .mockResolvedValueOnce([])
      .mockResolvedValue([process])
    const eventSource = new FakeProcessEventSource(true)
    const watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: 3,
      snapshotProvider: provider,
      eventSource
    })
    const opened = vi.fn()
    watcher.onInstance(opened)

    watcher.start(1000, 3)
    await settlePromises()
    expect(provider).toHaveBeenCalledTimes(1)

    eventSource.emitChange()
    await vi.advanceTimersByTimeAsync(125)
    expect(provider).toHaveBeenCalledTimes(2)
    expect(opened).toHaveBeenCalledWith('open', 'editor.exe', process, expect.any(Number))

    await vi.advanceTimersByTimeAsync(4874)
    expect(provider).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(provider).toHaveBeenCalledTimes(3)

    await watcher.stop()
    expect(eventSource.stopped).toBe(true)
  })

  it('returns to the configured polling interval when the event source is unavailable', async () => {
    vi.useFakeTimers()
    const provider = vi.fn(async () => [] as SnapshotProcess[])
    const eventSource = new FakeProcessEventSource(true)
    const watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: 3,
      snapshotProvider: provider,
      eventSource
    })

    watcher.start(1000, 3)
    await settlePromises()
    expect(provider).toHaveBeenCalledTimes(1)

    eventSource.setActive(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(provider).toHaveBeenCalledTimes(2)

    await watcher.stop()
  })

  it('refreshes process state for uninstall restoration without emitting trigger events', async () => {
    const process: SnapshotProcess = { name: 'editor.exe', path: 'C:\\Apps\\editor.exe', pid: 72 }
    const watcher = new ProcessWatcher({
      checkInterval: 1000,
      closeDelaySeconds: 3,
      snapshotProvider: async () => [process]
    })
    const opened = vi.fn()
    watcher.onInstance(opened)

    await watcher.refreshSnapshotWithoutEmitting()

    expect(watcher.getProcesses('editor.exe')).toEqual([process])
    expect(opened).not.toHaveBeenCalled()
  })
})
