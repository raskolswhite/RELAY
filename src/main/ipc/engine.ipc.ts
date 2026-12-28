import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { Engine } from '../services/engine.service'
import { windowsBatteryProvider } from '../services/battery.service'
import { ok, fail, validate } from './handlers.util'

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

  ipcMain.handle(IPC.BATTERY_READ, async () => {
    try {
      return ok(await engine.readBattery())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.BATTERY_DETAILS_READ, async () => {
    try {
      return ok(await windowsBatteryProvider.readDetails())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ENGINE_PAUSE_FOR, (_event, input: unknown) => {
    try {
      const { minutes } = validate<{ minutes: 0 | 15 | 60 | 480 | null }>(IPC.ENGINE_PAUSE_FOR, input)
      const pausedUntil = minutes === null ? (engine.setPaused(false), null) : minutes === 0 ? (engine.setPaused(true), null) : engine.pauseFor(minutes * 60_000)
      return ok({ pausedUntil })
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.ENGINE_PANIC, async (_event, input: unknown) => {
    try {
      validate(IPC.ENGINE_PANIC, input)
      return ok(await engine.panic())
    } catch (e) { return fail(e) }
  })
}
