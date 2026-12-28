import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { CreateModeInput } from '../../shared/types/domain'
import type { ModesService } from '../services/modes.service'
import { fail, ok, validate } from './handlers.util'

export function registerModesIpcHandlers(modes: ModesService, refreshHotkeys: () => void): void {
  ipcMain.handle(IPC.MODES_LIST, (_event, input: unknown) => {
    try { validate(IPC.MODES_LIST, input); return ok(modes.list()) } catch (error) { return fail(error) }
  })
  ipcMain.handle(IPC.MODES_CREATE, (_event, input: unknown) => {
    try { const mode = modes.create(validate<CreateModeInput>(IPC.MODES_CREATE, input)); refreshHotkeys(); return ok(mode) } catch (error) { return fail(error) }
  })
  ipcMain.handle(IPC.MODES_PREVIEW, (_event, input: unknown) => {
    try { return ok(modes.preview(validate<CreateModeInput>(IPC.MODES_PREVIEW, input))) } catch (error) { return fail(error) }
  })
  ipcMain.handle(IPC.MODES_UPDATE, (_event, input: unknown) => {
    try {
      const data = validate<{ id: string; input: Pick<CreateModeInput, 'name' | 'description' | 'actions' | 'hotkey'> }>(IPC.MODES_UPDATE, input)
      const mode = modes.update(data.id, data.input)
      refreshHotkeys()
      return ok(mode)
    } catch (error) { return fail(error) }
  })
  ipcMain.handle(IPC.MODES_DELETE, (_event, input: unknown) => {
    try { const { id } = validate<{ id: string }>(IPC.MODES_DELETE, input); modes.delete(id); refreshHotkeys(); return ok(undefined) } catch (error) { return fail(error) }
  })
  ipcMain.handle(IPC.MODES_SET_ACTIVE, async (_event, input: unknown) => {
    try {
      const { id, active } = validate<{ id: string; active: boolean }>(IPC.MODES_SET_ACTIVE, input)
      if (!await modes.setActive(id, active)) throw new Error(`Relay could not ${active ? 'activate' : 'deactivate'} this mode.`)
      return ok({ active })
    } catch (error) { return fail(error) }
  })
}
