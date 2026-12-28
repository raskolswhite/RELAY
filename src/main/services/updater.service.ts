export interface RelayUpdateInfo {
  version: string
}

export interface RelayUpdateEvents {
  'checking-for-update': () => void
  'update-available': (info: RelayUpdateInfo) => void
  'update-not-available': (info: RelayUpdateInfo) => void
  'update-downloaded': (info: RelayUpdateInfo) => void
  error: (error: Error) => void
}

export type RelayUpdateEvent = keyof RelayUpdateEvents

/** Narrow seam around electron-updater so opt-in behavior is deterministic in tests. */
export interface RelayUpdateClient {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on<Event extends RelayUpdateEvent>(event: Event, listener: RelayUpdateEvents[Event]): void
  removeListener<Event extends RelayUpdateEvent>(event: Event, listener: RelayUpdateEvents[Event]): void
  checkForUpdates(): Promise<unknown>
}

export interface UpdateNotice {
  title: string
  message: string
}

export interface UpdateLog {
  result: 'info' | 'failed'
  message: string
}

const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/** Starts signed NSIS update checks only when the user opted in and the package has a feed. */
export class UpdateService {
  private enabled = false
  private disposed = false
  private timer: NodeJS.Timeout | null = null
  private readonly detachListeners: Array<() => void> = []

  constructor(private readonly options: {
    client: RelayUpdateClient | null
    feedConfigured: boolean
    log: (entry: UpdateLog) => void
    notify?: (notice: UpdateNotice) => void
    checkIntervalMs?: number
  }) {
    if (options.client) options.client.autoInstallOnAppQuit = false
  }

  setEnabled(enabled: boolean): void {
    if (this.disposed || this.enabled === enabled) return
    this.enabled = enabled

    if (!enabled) {
      this.stopChecks()
      if (this.options.client) this.options.client.autoInstallOnAppQuit = false
      return
    }

    if (!this.options.feedConfigured || !this.options.client) {
      this.options.log({ result: 'info', message: 'Automatic updates are enabled, but this build has no configured update feed.' })
      return
    }

    const client = this.options.client
    client.autoDownload = true
    client.autoInstallOnAppQuit = true
    this.attachListeners(client)
    void this.check()
    this.timer = setInterval(() => void this.check(), this.options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS)
    this.timer.unref?.()
  }

  dispose(): void {
    if (this.disposed) return
    this.setEnabled(false)
    this.disposed = true
  }

  private attachListeners(client: RelayUpdateClient): void {
    const listen = <Event extends RelayUpdateEvent>(event: Event, listener: RelayUpdateEvents[Event]): void => {
      client.on(event, listener)
      this.detachListeners.push(() => client.removeListener(event, listener))
    }

    listen('update-available', ({ version }) => {
      if (!this.enabled) return
      this.options.log({ result: 'info', message: `Relay ${version} is available; downloading the signed update.` })
      this.options.notify?.({ title: 'Relay update available', message: `Relay ${version} is downloading in the background.` })
    })
    listen('update-downloaded', ({ version }) => {
      if (!this.enabled) return
      this.options.log({ result: 'info', message: `Relay ${version} update is ready and will install when Relay quits.` })
      this.options.notify?.({ title: 'Relay update ready', message: `Relay ${version} will install the next time you quit Relay.` })
    })
    listen('error', (error) => {
      if (!this.enabled) return
      this.options.log({ result: 'failed', message: `Automatic update check failed: ${error.message}` })
    })
  }

  private async check(): Promise<void> {
    if (!this.enabled || !this.options.client) return
    try {
      await this.options.client.checkForUpdates()
    } catch (error) {
      if (!this.enabled) return
      this.options.log({
        result: 'failed',
        message: `Automatic update check failed: ${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  private stopChecks(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const detach of this.detachListeners.splice(0)) detach()
  }
}
