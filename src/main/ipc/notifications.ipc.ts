import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { NotificationButton } from '../../shared/types/domain'
import type { NotificationService } from '../services/notification.service'
import { validate, ok, fail } from './handlers.util'

export function registerNotificationIpcHandlers(notifications: NotificationService): void {
  ipcMain.handle(IPC.NOTIFICATION_RESPONSE, (_event, input: unknown) => {
    try {
      const response = validate<{ id: string; action: NotificationButton; suppressForApp?: boolean }>(IPC.NOTIFICATION_RESPONSE, input)
      return ok(notifications.respond(response.id, response.action, response.suppressForApp ?? false))
    } catch (error) {
      return fail(error)
    }
  })
}
