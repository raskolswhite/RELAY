import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { PlatformActionCapabilities } from '../../shared/types/domain'
import { fail, ok, validate } from './handlers.util'

export function registerActionIpcHandlers(getCapabilities: () => Promise<PlatformActionCapabilities>): void {
  ipcMain.handle(IPC.ACTIONS_CAPABILITIES, async (_event, input: unknown) => {
    try {
      validate(IPC.ACTIONS_CAPABILITIES, input)
      return ok(await getCapabilities())
    } catch (error) {
      return fail(error)
    }
  })
}
