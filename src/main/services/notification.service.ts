import { randomUUID } from 'node:crypto'
import type { NotificationButton, NotificationOptions, NotificationUrgency } from '../../shared/types/domain'

export interface AppNotification {
  id: string
  title: string
  message: string
  urgency: NotificationUrgency
  buttons: NotificationButton[]
  requiresResponse: boolean
  allowSuppressForApp?: boolean
  ruleId?: string
  appKey?: string
}

export interface NotificationChoice {
  choice: NotificationButton
  suppressForApp: boolean
}

export interface NotificationAdapters {
  showNative: (notification: AppNotification, options: NotificationOptions) => Promise<boolean>
  showInApp: (notification: AppNotification) => void
  playCustomSound: (path: string) => void
  log: (entry: { result: 'info' | 'skipped' | 'failed'; message: string; ruleId?: string }) => void
  now?: () => Date
}

interface PendingNotification {
  buttons: NotificationButton[]
  resolve?: (choice: NotificationChoice) => void
  onAction?: (choice: NotificationChoice) => void
  timer?: NodeJS.Timeout
}

const DEFAULT_OPTIONS: NotificationOptions = {
  sound: 'system',
  urgency: 'normal',
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  buttons: []
}

export class NotificationService {
  private readonly pending = new Map<string, PendingNotification>()

  constructor(private readonly adapters: NotificationAdapters) {}

  async notify(input: {
    title: string
    message: string
    options?: NotificationOptions | null
    buttons?: NotificationButton[]
    ruleId?: string
    onAction?: (choice: NotificationChoice) => void
  }): Promise<string | null> {
    const options = input.options ?? DEFAULT_OPTIONS
    const quiet = isQuietHours(options.quietHours, (this.adapters.now ?? (() => new Date()))())
    const id = randomUUID()
    const buttons = input.buttons ?? options.buttons
    const notification: AppNotification = {
      id,
      title: input.title,
      message: input.message,
      urgency: options.urgency,
      buttons,
      requiresResponse: false,
      ruleId: input.ruleId
    }
    if (quiet && options.urgency !== 'persistent') {
      this.adapters.log({ result: 'skipped', message: `Notification suppressed during quiet hours: ${input.title}`, ruleId: input.ruleId })
      return null
    }
    if (typeof options.sound === 'object' && !quiet) this.adapters.playCustomSound(options.sound.customPath)
    let shown = false
    if (!quiet) {
      try {
        shown = await this.adapters.showNative(notification, options)
      } catch {
        shown = false
      }
    }
    if (buttons.length) {
      this.pending.set(id, { buttons, onAction: input.onAction })
      this.adapters.showInApp(notification)
      if (!shown) this.adapters.log({ result: 'info', message: `Used the in-app notification fallback: ${input.title}`, ruleId: input.ruleId })
    } else if (!shown) {
      this.adapters.showInApp(notification)
      this.adapters.log({ result: 'info', message: `Used the in-app notification fallback: ${input.title}`, ruleId: input.ruleId })
    }
    if (shown) this.adapters.log({ result: 'info', message: `Notification shown: ${input.title}`, ruleId: input.ruleId })
    return id
  }

  ask(input: {
    title: string
    message: string
    options?: NotificationOptions | null
    ruleId: string
    appKey: string
    timeoutMs: number
  }): Promise<NotificationChoice> {
    const options = input.options ?? DEFAULT_OPTIONS
    const id = randomUUID()
    const buttons: NotificationButton[] = ['run', 'skip', 'snooze']
    const notification: AppNotification = {
      id,
      title: input.title,
      message: input.message,
      urgency: options.urgency,
      buttons,
      requiresResponse: true,
      allowSuppressForApp: input.appKey.startsWith('app:'),
      ruleId: input.ruleId,
      appKey: input.appKey
    }
    return new Promise((resolve) => {
      const pending: PendingNotification = { buttons, resolve }
      pending.timer = setTimeout(() => {
        this.finish(id, { choice: 'skip', suppressForApp: false })
        this.adapters.log({ result: 'skipped', message: `Ask-first timed out; skipped ${input.title}`, ruleId: input.ruleId })
      }, input.timeoutMs)
      this.pending.set(id, pending)
      const quiet = isQuietHours(options.quietHours, (this.adapters.now ?? (() => new Date()))())
      if (!quiet && typeof options.sound === 'object') this.adapters.playCustomSound(options.sound.customPath)
      if (!quiet) {
        let nativeAttempt: Promise<boolean>
        try { nativeAttempt = this.adapters.showNative(notification, options) } catch { nativeAttempt = Promise.resolve(false) }
        void nativeAttempt.then((shown) => {
          if (!shown) this.adapters.log({ result: 'info', message: `Used the in-app notification fallback: ${input.title}`, ruleId: input.ruleId })
        }, () => this.adapters.log({ result: 'info', message: `Used the in-app notification fallback: ${input.title}`, ruleId: input.ruleId }))
      } else {
        this.adapters.log({ result: 'info', message: `Ask-first prompt delivered in-app during quiet hours: ${input.title}`, ruleId: input.ruleId })
      }
      this.adapters.showInApp(notification)
      this.adapters.log({ result: 'info', message: `Waiting for approval: ${input.title}`, ruleId: input.ruleId })
    })
  }

  respond(id: string, action: NotificationButton, suppressForApp = false): boolean {
    const pending = this.pending.get(id)
    if (!pending || !pending.buttons.includes(action)) return false
    this.finish(id, { choice: action, suppressForApp })
    return true
  }

  dispose(): void {
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.resolve?.({ choice: 'skip', suppressForApp: false })
    }
    this.pending.clear()
  }

  private finish(id: string, choice: NotificationChoice): void {
    const pending = this.pending.get(id)
    if (!pending) return
    if (pending.timer) clearTimeout(pending.timer)
    this.pending.delete(id)
    pending.resolve?.(choice)
    pending.onAction?.(choice)
  }
}

export function isQuietHours(quietHours: NotificationOptions['quietHours'], now: Date): boolean {
  if (!quietHours.enabled) return false
  const start = parseTime(quietHours.start)
  const end = parseTime(quietHours.end)
  const current = now.getHours() * 60 + now.getMinutes()
  return start <= end ? current >= start && current < end : current >= start || current < end
}

function parseTime(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}
