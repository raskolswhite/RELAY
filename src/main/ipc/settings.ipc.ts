import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { SettingsRepository } from '../services/repositories.service'
import { validate, ok, fail } from './handlers.util'

interface SettingsIpcDeps {
  settings: SettingsRepository
}

export function registerSettingsIpcHandlers(deps: SettingsIpcDeps): void {
  const { settings } = deps

  ipcMain.handle(IPC.SETTINGS_GET, () => {
    try {
      return ok(settings.getAll())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.SETTINGS_UPDATE, (_e, input: unknown) => {
    try {
      const { patch } = validate<{ patch: Record<string, unknown> }>(IPC.SETTINGS_UPDATE, input)
      return ok(settings.update(patch as never))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ONBOARDING_DONE, () => {
    try {
      settings.update({ onboardingDone: true })
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })
}