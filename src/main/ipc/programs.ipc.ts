import { dialog, ipcMain } from 'electron'
import path from 'node:path'
import { IPC } from '../../shared/ipc/contract'
import { fail, ok } from './handlers.util'

const ALLOWED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.py', '.vbs'])

export function registerProgramIpcHandlers(getWindow: () => Electron.BrowserWindow | null): void {
  ipcMain.handle(IPC.PROGRAM_PICK, async () => {
    try {
      const parent = getWindow()
      const options: Electron.OpenDialogOptions = {
        title: 'Choose a program or script',
        properties: ['openFile'],
        filters: [{ name: 'Programs and scripts', extensions: ['exe', 'bat', 'cmd', 'ps1', 'py', 'vbs'] }]
      }
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return ok(null)
      const selected = path.resolve(result.filePaths[0])
      if (!ALLOWED_EXTENSIONS.has(path.extname(selected).toLowerCase())) return fail(new Error('Choose an .exe, .bat, .cmd, .ps1, .py, or .vbs file.'))
      return ok(selected)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.FOLDER_PICK, async () => {
    try {
      const parent = getWindow()
      const options: Electron.OpenDialogOptions = {
        title: 'Choose a file or folder to watch',
        properties: ['openDirectory']
      }
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return ok(null)
      return ok(path.resolve(result.filePaths[0]))
    } catch (error) {
      return fail(error)
    }
  })
}
