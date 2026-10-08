import { ipcMain, dialog, BrowserWindow } from 'electron'
import { IPC, IpcInputSchemas } from '../../shared/ipc'
import type { ActivityEntry, Counts, RuleRow } from '../../shared/types'
import type { RuleRepository, OwnedProcessRepository, ActivityRepository, ImportedFileRepository, SettingsRepository } from '../db/repositories'
import type { Engine } from '../engine/engine'
import type { ImportExportService } from '../import/importer'
import { queryWindowedProcesses, listInstalledApps, browseForExe, getFileIconDataUrl } from '../system/app-discovery'
import { ExportFileSchema } from '../../shared/schema'

const UNDO_SECONDS = 10

interface HandlerDeps {
  rules: RuleRepository
  owned: OwnedProcessRepository
  activity: ActivityRepository
  files: ImportedFileRepository
  settings: SettingsRepository
  engine: Engine
  importer: ImportExportService
  onRuleEnabled: (rule: RuleRow) => void
  onRuleCreated: (rule: RuleRow) => void
}

function validate<T>(channel: string, payload: unknown): T {
  const schema = IpcInputSchemas[channel]
  if (schema) {
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(`Invalid input for ${channel}`)
    }
    return parsed.data as T
  }
  return payload as T
}

function ok<T>(data: T) {
  return { ok: true, data }
}

function fail(error: unknown) {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

/** Push a streaming event to the renderer window when it exists (spec §8). */
function send(channel: string, payload: unknown): void {
  BrowserWindow.getAllWindows()[0]?.webContents.send(channel, payload)
}

export function registerIpcHandlers(deps: HandlerDeps): void {
  const { rules, activity, settings, engine, importer } = deps

  ipcMain.handle(IPC.RULES_LIST, () => {
    try {
      return ok(rules.list())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_GET, (_e, id: string) => {
    try {
      return ok(rules.get(validate<string>(IPC.RULES_GET, id)) ?? null)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_CREATE, (_e, input: unknown) => {
    try {
      const data = validate(IPC.RULES_CREATE, input)
      const rule = rules.create({ ...(data as object), source: 'manual', sourceRef: null } as never)
      deps.onRuleCreated(rule)
      return ok(rule)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_UPDATE, (_e, input: unknown) => {
    try {
      const { id, patch } = validate<{ id: string; patch: Record<string, unknown> }>(IPC.RULES_UPDATE, input)
      const existing = rules.get(id)
      if (!existing) throw new Error('Rule not found')
      rules.update(id, patch as never)
      const updated = rules.get(id)!
      // Loop check also applies on edit-save (spec §6.8).
      const cycle = engine.checkLoopOnSave(updated, rules.list())
      if (cycle) {
        rules.update(id, {
          name: existing.name,
          trigger: existing.trigger,
          actions: existing.actions,
          undoWhenClosed: existing.undo_when_closed,
          reverseCloseMode: existing.reverse_close_mode,
          closeEvenIfNotStarted: existing.close_even_if_not_started,
          onCloseActions: existing.on_close_actions,
          runIfAlreadyOpen: existing.run_if_already_open,
          enabled: existing.enabled
        } as never)
        throw new Error(`Saving this rule would create a loop: ${cycle}`)
      }
      if (!updated.enabled) rules.update(id, { activeSince: null })
      return ok(rules.get(id))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      rules.softDelete(id)
      return ok({ undoDeadlineSec: UNDO_SECONDS, ruleName: rule.name })
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE_UNDO, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE_UNDO, input)
      rules.restore(id)
      const restored = rules.get(id)
      if (restored) send(IPC.EVENT_UNDO_DELETE, { ruleId: id, ruleName: restored.name })
      return ok(restored)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_SET_ENABLED, (_e, input: unknown) => {
    try {
      const { id, enabled } = validate<{ id: string; enabled: boolean }>(IPC.RULES_SET_ENABLED, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      if (enabled) {
        const cycle = engine.checkLoopOnSave({ ...rule, enabled: true }, rules.list())
        if (cycle) throw new Error(`This rule can't be enabled because it would create a loop: ${cycle}`)
      }
      rules.update(id, { enabled, status: 'ok', enabledAt: enabled ? Date.now() : null, activeSince: null })
      const updated = rules.get(id)!
      if (enabled) deps.onRuleEnabled(updated)
      return ok(updated)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_TEST, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_TEST, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      void engine.getRunner().run(rule, `Test run of ${rule.name}`, true)
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ACTIVITY_LIST, (_e, input: { page: number; pageSize: number; filterRule?: string | null; filterResult?: string | null }) => {
    try {
      return ok(activity.list(input.page, input.pageSize, input.filterRule ?? null, input.filterResult ?? null))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ACTIVITY_CLEAR, () => {
    try {
      activity.clear()
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.FILES_LIST, () => {
    try {
      return ok(deps.files.list())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.COUNTS, () => {
    try {
      const all = rules.list()
      const counts: Counts = {
        total: all.length,
        on: all.filter((r) => r.enabled).length,
        off: all.filter((r) => !r.enabled).length,
        broken: all.filter((r) => r.status === 'errored' || r.consecutive_failures > 0).length
      }
      return ok(counts)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ENGINE_STATE, () => {
    try {
      return ok({ state: engine.isPaused() ? ('allPaused' as const) : ('running' as const) })
    } catch (e) {
      return fail(e)
    }
  })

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

  ipcMain.handle(IPC.IMPORT_FILE, async (_e, input: unknown) => {
    try {
      const { path } = validate<{ path: string }>(IPC.IMPORT_FILE, input)
      const result = await importer.importFile(path)
      send(IPC.EVENT_IMPORT, {
        fileName: result.row.file_name,
        kind: result.row.kind,
        createdRuleIds: result.createdRuleIds,
        convertedCount: result.row.summary.converted.length,
        notConvertedCount: result.row.summary.notConverted.length
      })
      return result
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.EXPORT_RULES, async () => {
    try {
      const win = BrowserWindow.getAllWindows()[0]
      const result = win
        ? await dialog.showSaveDialog(win, { title: 'Export rules', defaultPath: 'relay-rules.relay.json' })
        : await dialog.showSaveDialog({ defaultPath: 'relay-rules.relay.json' })
      if (result.canceled || !result.filePath) return ok({ savedPath: '' })
      const all = rules.list()
      const payload = {
        format: 'relay-rules' as const,
        version: 1 as const,
        rules: all.map((r) => ({
          name: r.name,
          enabled: false,
          trigger: r.trigger,
          actions: r.actions,
          undoWhenClosed: r.undo_when_closed,
          reverseCloseMode: r.reverse_close_mode,
          closeEvenIfNotStarted: r.close_even_if_not_started,
          onCloseActions: r.on_close_actions,
          runIfAlreadyOpen: r.run_if_already_open
        }))
      }
      ExportFileSchema.parse(payload)
      importer.exportRules(rules.list(), result.filePath)
      return ok({ savedPath: result.filePath })
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.PROCESSES_RUNNING, async () => {
    try {
      return await queryWindowedProcesses()
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APPS_INSTALLED, () => {
    try {
      return ok(listInstalledApps())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APPS_BROWSE, async () => {
    try {
      return await browseForExe()
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.APP_ICON, async (_e, input: unknown) => {
    try {
      const { path, size } = validate<{ path: string; size: number }>(IPC.APP_ICON, input)
      const s = (size === 16 || size === 32 || size === 48 || size === 256 ? size : 32) as 16 | 32 | 48 | 256
      return await getFileIconDataUrl(path, s)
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

export type { ActivityEntry }
