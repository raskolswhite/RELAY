import { describe, expect, it, vi } from 'vitest'
import { isQuietHours, NotificationService, type AppNotification } from '../../../../src/main/services/notification.service'
import type { NotificationOptions } from '../../../../src/shared/types/domain'

const defaults: NotificationOptions = {
  sound: 'system',
  urgency: 'normal',
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  buttons: []
}

describe('notification engine', () => {
  it('falls back in-app when the native notification provider does not show an alert', async () => {
    const showInApp = vi.fn<(notification: AppNotification) => void>()
    const log = vi.fn()
    const service = new NotificationService({
      showNative: async () => false,
      showInApp,
      playCustomSound: () => undefined,
      log,
      now: () => new Date('2030-01-01T12:00:00')
    })

    await service.notify({ title: 'Done', message: 'Finished', options: defaults })

    expect(showInApp).toHaveBeenCalledWith(expect.objectContaining({ title: 'Done', message: 'Finished' }))
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('in-app notification fallback') }))
  })

  it('logs the in-app fallback for button alerts and ask-first prompts', async () => {
    const showInApp = vi.fn<(notification: AppNotification) => void>()
    const log = vi.fn()
    const service = new NotificationService({
      showNative: async () => false,
      showInApp,
      playCustomSound: () => undefined,
      log,
      now: () => new Date('2030-01-01T12:00:00')
    })

    await service.notify({ title: 'Action needed', message: 'Choose an action', buttons: ['run'] })
    const response = service.ask({ title: 'Run?', message: 'Approve?', options: defaults, ruleId: 'r', appKey: 'app:x.exe', timeoutMs: 1000 })
    await Promise.resolve()

    expect(log.mock.calls.filter(([entry]) => entry.message.includes('in-app notification fallback'))).toHaveLength(2)
    expect(showInApp.mock.calls.at(-1)?.[0].allowSuppressForApp).toBe(true)
    const prompt = showInApp.mock.calls.at(-1)?.[0]
    expect(prompt).toBeDefined()
    service.respond(prompt!.id, 'skip')
    await expect(response).resolves.toEqual({ choice: 'skip', suppressForApp: false })

    const nonAppResponse = service.ask({ title: 'Run schedule?', message: 'Approve?', options: defaults, ruleId: 'schedule-rule', appKey: 'rule:schedule-rule', timeoutMs: 1000 })
    const nonAppPrompt = showInApp.mock.calls.at(-1)?.[0]
    expect(nonAppPrompt?.allowSuppressForApp).toBe(false)
    service.respond(nonAppPrompt!.id, 'skip')
    await expect(nonAppResponse).resolves.toEqual({ choice: 'skip', suppressForApp: false })
  })

  it('suppresses normal notifications during quiet hours but still supports persistent urgency', async () => {
    const showNative = vi.fn(async () => true)
    const showInApp = vi.fn()
    const log = vi.fn()
    const service = new NotificationService({
      showNative,
      showInApp,
      playCustomSound: () => undefined,
      log,
      now: () => new Date('2030-01-02T01:00:00')
    })
    const quiet = { ...defaults, quietHours: { enabled: true, start: '22:00', end: '07:00' } }

    await service.notify({ title: 'Quiet', message: 'Suppressed', options: quiet })
    expect(showNative).not.toHaveBeenCalled()
    expect(showInApp).not.toHaveBeenCalled()

    await service.notify({ title: 'Urgent', message: 'Persistent', options: { ...quiet, urgency: 'persistent' } })
    expect(showNative).not.toHaveBeenCalled()
    expect(showInApp).toHaveBeenCalledWith(expect.objectContaining({ title: 'Urgent', urgency: 'persistent' }))
  })

  it('handles overnight quiet-hour ranges and validates the current local time', () => {
    const quietHours = { enabled: true, start: '22:00', end: '07:00' }
    expect(isQuietHours(quietHours, new Date('2030-01-01T23:00:00'))).toBe(true)
    expect(isQuietHours(quietHours, new Date('2030-01-02T06:59:00'))).toBe(true)
    expect(isQuietHours(quietHours, new Date('2030-01-02T08:00:00'))).toBe(false)
  })

  it('times out an ask-first prompt to Skip and clears it when the service disposes', async () => {
    vi.useFakeTimers()
    try {
      const showInApp = vi.fn()
      const log = vi.fn()
      const service = new NotificationService({
        showNative: async () => false,
        showInApp,
        playCustomSound: () => undefined,
        log,
        now: () => new Date('2030-01-01T12:00:00')
      })
      const response = service.ask({ title: 'Run?', message: 'Approve?', options: defaults, ruleId: 'r', appKey: 'app:x.exe', timeoutMs: 1000 })
      expect(showInApp).toHaveBeenCalledWith(expect.objectContaining({ requiresResponse: true, buttons: ['run', 'skip', 'snooze'] }))
      await vi.advanceTimersByTimeAsync(1000)
      await expect(response).resolves.toEqual({ choice: 'skip', suppressForApp: false })
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ result: 'skipped', message: expect.stringContaining('timed out') }))

      const pending = service.ask({ title: 'Run again?', message: 'Approve?', options: defaults, ruleId: 'r', appKey: 'app:x.exe', timeoutMs: 1000 })
      service.dispose()
      await expect(pending).resolves.toEqual({ choice: 'skip', suppressForApp: false })
    } finally {
      vi.useRealTimers()
    }
  })
})
