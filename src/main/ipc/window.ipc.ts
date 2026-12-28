import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'

/**
 * Custom title bar controls for the frameless window (spec §10.5: no OS menu
 * bar; the renderer draws its own minimize/maximize/close chrome).
 */
export function registerWindowIpcHandlers(getWindow: () => Electron.BrowserWindow | null): void {
  const minimize = (): void => {
    getWindow()?.minimize()
  }

  const toggleMaximize = (): void => {
    const win = getWindow()
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  }

  const close = (): void => {
    // Close follows the tray rule from index.ts: the app keeps running.
    getWindow()?.close()
  }

  ipcMain.handle(IPC.WIN_MINIMIZE, minimize)
  ipcMain.handle(IPC.WIN_TOGGLE_MAXIMIZE, toggleMaximize)
  ipcMain.handle(IPC.WIN_CLOSE, close)
  ipcMain.handle(IPC.WIN_GET_STATE, () => {
    const win = getWindow()
    return {
      maximized: win?.isMaximized() ?? false
    }
  })

  // Keep the existing typed API operational while the renderer moves to relayWindow.
  ipcMain.handle(IPC.WINDOW_MINIMIZE, minimize)
  ipcMain.handle(IPC.WINDOW_MAXIMIZE_TOGGLE, toggleMaximize)
  ipcMain.handle(IPC.WINDOW_CLOSE, close)
}
