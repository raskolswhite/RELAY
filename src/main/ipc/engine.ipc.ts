import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { Engine } from '../services/engine.service'
import { ok, fail } from './handlers.util'

interface EngineIpcDeps {
  engine: Engine
}

export function registerEngineIpcHandlers(deps: EngineIpcDeps): void {
  const { engine } = deps

  ipcMain.handle(IPC.ENGINE_STATE, () => {
    try {
      return ok({ state: engine.isPaused() ? ('allPaused' as const) : ('running' as const) })
    } catch (e) {
      return fail(e)
    }
  })
}