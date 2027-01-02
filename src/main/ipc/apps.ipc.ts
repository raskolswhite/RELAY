import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import { queryWindowedProcesses, listInstalledAppsAsync, browseForExe, getFileIconDataUrl } from '../services/app-discovery.service'
import { validate, ok, fail } from './handlers.util'

export function registerAppsIpcHandlers(): void {
  ipcMain.handle(IPC.PROCESSES_RUNNING, async () => {
    try {
      return ok(await queryWindowedProcesses())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APPS_INSTALLED, async () => {
    try {
      return ok(await listInstalledAppsAsync())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APPS_BROWSE, async () => {
    try {
      return ok(await browseForExe())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APP_ICON, async (_e, input: unknown) => {
    try {
      const { path, size } = validate<{ path: string; size: number }>(IPC.APP_ICON, input)
      const s = (size === 16 || size === 32 || size === 48 || size === 256 ? size : 32) as 16 | 32 | 48 | 256
      return ok(await getFileIconDataUrl(path, s))
    } catch (e) {
      return fail(e)
    }
  })
}