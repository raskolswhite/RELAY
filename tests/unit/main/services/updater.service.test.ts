import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { UpdateService, type RelayUpdateClient, type RelayUpdateEvent, type RelayUpdateEvents } from '../../../../src/main/services/updater.service'

function createClient(): { client: RelayUpdateClient; events: EventEmitter; checkForUpdates: ReturnType<typeof vi.fn> } {
  const events = new EventEmitter()
  const checkForUpdates = vi.fn().mockResolvedValue({ isUpdateAvailable: false })
  const client = {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    on: (event: RelayUpdateEvent, listener: RelayUpdateEvents[RelayUpdateEvent]) => { events.on(event, listener as (...args: unknown[]) => void) },
    removeListener: (event: RelayUpdateEvent, listener: RelayUpdateEvents[RelayUpdateEvent]) => { events.removeListener(event, listener as (...args: unknown[]) => void) },
    checkForUpdates
  } as RelayUpdateClient
  return { client, events, checkForUpdates }
}

describe('UpdateService', () => {
  it('checks only after opt-in and reports available and downloaded updates', async () => {
    const { client, events, checkForUpdates } = createClient()
    const log = vi.fn()
    const notify = vi.fn()
    const service = new UpdateService({ client, feedConfigured: true, log, notify, checkIntervalMs: 60_000 })

    expect(client.autoInstallOnAppQuit).toBe(false)
    expect(checkForUpdates).not.toHaveBeenCalled()
    service.setEnabled(true)
    await Promise.resolve()

    expect(client.autoDownload).toBe(true)
    expect(client.autoInstallOnAppQuit).toBe(true)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    events.emit('update-available', { version: '1.0.1' })
    events.emit('update-downloaded', { version: '1.0.1' })
    expect(log).toHaveBeenCalledWith({ result: 'info', message: 'Relay 1.0.1 is available; downloading the signed update.' })
    expect(log).toHaveBeenCalledWith({ result: 'info', message: 'Relay 1.0.1 update is ready and will install when Relay quits.' })
    expect(notify).toHaveBeenCalledTimes(2)

    service.setEnabled(false)
    expect(client.autoInstallOnAppQuit).toBe(false)
    expect(events.listenerCount('update-available')).toBe(0)
    service.dispose()
  })

  it('leaves updates inactive when the package has no feed', () => {
    const { client, checkForUpdates } = createClient()
    const log = vi.fn()
    const service = new UpdateService({ client, feedConfigured: false, log })

    service.setEnabled(true)

    expect(checkForUpdates).not.toHaveBeenCalled()
    expect(client.autoInstallOnAppQuit).toBe(false)
    expect(log).toHaveBeenCalledWith({ result: 'info', message: 'Automatic updates are enabled, but this build has no configured update feed.' })
    service.dispose()
  })

  it('records update-check failures without throwing into startup', async () => {
    const { client, checkForUpdates } = createClient()
    checkForUpdates.mockRejectedValueOnce(new Error('feed unavailable'))
    const log = vi.fn()
    const service = new UpdateService({ client, feedConfigured: true, log })

    service.setEnabled(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(log).toHaveBeenCalledWith({ result: 'failed', message: 'Automatic update check failed: feed unavailable' })
    service.dispose()
  })
})
