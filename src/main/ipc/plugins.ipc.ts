import { dialog, ipcMain, shell } from 'electron'
import path from 'node:path'
import { IPC } from '../../shared/ipc/contract'
import type { CreatePluginInput } from '../../shared/types/domain'
import type { ActivityRepository } from '../services/repositories.service'
import type { PluginService } from '../services/plugins.service'
import { fail, ok, validate } from './handlers.util'

interface PluginsIpcDeps {
  plugins: PluginService
  activity: ActivityRepository
  getWindow: () => Electron.BrowserWindow | null
}

export function registerPluginsIpcHandlers(deps: PluginsIpcDeps): void {
  const { plugins, activity, getWindow } = deps

  ipcMain.handle(IPC.PLUGINS_LIST, () => {
    try {
      return ok(plugins.list())
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_BROWSE, async (_e, input: unknown) => {
    try {
      const { kind } = validate<{ kind: 'file' | 'folder' }>(IPC.PLUGINS_BROWSE, input)
      const parent = getWindow()
      const options: Electron.OpenDialogOptions = kind === 'folder'
        ? { title: 'Choose a Relay plug-in folder', properties: ['openDirectory'] }
        : {
          title: 'Choose a Relay plug-in file',
          properties: ['openFile'],
          filters: [
            { name: 'Relay Plug-ins', extensions: ['json', 'relayplugin', 'js', 'cjs', 'mjs'] },
            { name: 'All files', extensions: ['*'] }
          ]
        }
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return ok(null)
      return ok(path.resolve(result.filePaths[0]))
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_REVIEW, (_e, input: unknown) => {
    try {
      const { path: sourcePath } = validate<{ path: string }>(IPC.PLUGINS_REVIEW, input)
      return ok(plugins.reviewSource(sourcePath))
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_INSTALL_FILE, async (_e, input: unknown) => {
    try {
      const { path: sourcePath, enableAfterInstall } = validate<{ path: string; enableAfterInstall: boolean }>(IPC.PLUGINS_INSTALL_FILE, input)
      const installed = await plugins.installFromPath(sourcePath, enableAfterInstall)
      activity.log({
        event: 'system',
        result: 'success',
        message: `Installed third-party plug-in "${installed.manifest.name}" (${installed.manifest.id} v${installed.manifest.version})${installed.enabled ? ' and enabled it' : ''}.`
      })
      return ok(installed)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_CREATE, async (_e, input: unknown) => {
    try {
      const payload = validate<CreatePluginInput>(IPC.PLUGINS_CREATE, input)
      const created = await plugins.createPlugin(payload)
      activity.log({
        event: 'system',
        result: 'success',
        message: `Created custom plug-in "${created.manifest.name}" (${created.manifest.id}).`
      })
      return ok(created)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_SET_ENABLED, async (_e, input: unknown) => {
    try {
      const { id, enabled } = validate<{ id: string; enabled: boolean }>(IPC.PLUGINS_SET_ENABLED, input)
      const updated = await plugins.setEnabled(id, enabled)
      activity.log({
        event: 'system',
        result: 'info',
        message: `${enabled ? 'Enabled' : 'Disabled'} third-party plug-in "${updated.manifest.name}".`
      })
      return ok(updated)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_DELETE, async (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.PLUGINS_DELETE, input)
      const existing = plugins.get(id)
      await plugins.delete(id)
      activity.log({
        event: 'system',
        result: 'info',
        message: `Removed plug-in "${existing?.manifest.name ?? id}".`
      })
      return ok(undefined)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_RUN_COMMAND, async (_e, input: unknown) => {
    try {
      const { pluginId, commandId } = validate<{ pluginId: string; commandId: string }>(IPC.PLUGINS_RUN_COMMAND, input)
      const result = await plugins.runCommand(pluginId, commandId)
      activity.log({
        event: 'system',
        result: result.ok ? 'success' : 'failed',
        message: result.message ?? `Plug-in command ${pluginId}.${commandId} ${result.ok ? 'completed' : 'failed'}.`
      })
      return ok(result)
    } catch (error) {
      return fail(error)
    }
  })

  ipcMain.handle(IPC.PLUGINS_OPEN_DIR, async (_e, input: unknown) => {
    try {
      const parsed = validate<{ pluginId?: string } | undefined>(IPC.PLUGINS_OPEN_DIR, input)
      const dir = parsed?.pluginId ? plugins.getPluginDir(parsed.pluginId) : plugins.getPluginsDir()
      const err = await shell.openPath(dir)
      if (err) throw new Error(err)
      return ok({ path: dir })
    } catch (error) {
      return fail(error)
    }
  })
}
