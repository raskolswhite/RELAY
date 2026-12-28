import { ipcMain, dialog, BrowserWindow } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { ActivityRepository, ImportedFileRepository } from '../services/repositories.service'
import type { ImportExportService } from '../services/import-export.service'
import type { RuleRepository } from '../services/repositories.service'
import type { ImportResultPayload } from '../../shared/types/domain'
import { ExportFileSchema } from '../../shared/ipc/schemas'
import { validate, ok, fail, send } from './handlers.util'

interface FilesIpcDeps {
  files: ImportedFileRepository
  importer: ImportExportService
  rules: RuleRepository
  activity: ActivityRepository
  enableImportedRule: (id: string) => Promise<void>
}

export function registerFilesIpcHandlers(deps: FilesIpcDeps): void {
  const { files, importer, rules, activity } = deps

  ipcMain.handle(IPC.FILES_LIST, () => {
    try {
      return ok(files.list())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.IMPORT_FILE, async (_e, input: unknown) => {
    try {
      const { path, selectedIndexes, enableIndexes, sha256 } = validate<{ path: string; selectedIndexes: number[]; enableIndexes: number[]; sha256: string }>(IPC.IMPORT_FILE, input)
      if (enableIndexes.some((index) => !selectedIndexes.includes(index))) throw new Error('Only selected rules can be enabled during import.')
      const review = importer.reviewFile(path)
      const result = await importer.importSelected(path, selectedIndexes, sha256)
      const enabledRuleIds: string[] = []
      const enableErrors: string[] = []
      for (const [position, sourceIndex] of result.createdRuleIndexes.entries()) {
        if (!enableIndexes.includes(sourceIndex)) continue
        const id = result.createdRuleIds[position]
        try { await deps.enableImportedRule(id); enabledRuleIds.push(id) }
        catch (error) { enableErrors.push(`${rules.get(id)?.name ?? 'Imported rule'}: ${error instanceof Error ? error.message : String(error)}`) }
      }
      const payload: ImportResultPayload = {
        fileName: result.row.file_name,
        kind: result.row.kind,
        createdRuleIds: result.createdRuleIds,
        convertedCount: result.row.summary.converted.length,
        notConvertedCount: result.row.summary.notConverted.length,
        enabledRuleIds,
        enableErrors,
        ...(review.packSummary ? { packResources: { modes: review.packSummary.modes, templates: review.packSummary.templates, groups: review.packSummary.groups, variables: review.packSummary.variables } } : {})
      }
      const packResources = payload.packResources
        ? `; added ${payload.packResources.modes} mode(s), ${payload.packResources.templates} template(s), ${payload.packResources.groups} app group(s), and ${payload.packResources.variables} variable(s)`
        : ''
      activity.log({ event: 'system', result: enableErrors.length ? 'info' : 'success', message: `Imported ${payload.fileName}: ${payload.createdRuleIds.length} rule(s), ${payload.enabledRuleIds.length} enabled${packResources}${enableErrors.length ? `; ${enableErrors.length} requested rule(s) stayed disabled` : ''}.` })
      send(IPC.EVENT_IMPORT, payload)
      return ok(payload)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.FILES_REVIEW, (_e, input: unknown) => {
    try {
      const { path } = validate<{ path: string }>(IPC.FILES_REVIEW, input)
      return ok(importer.reviewFile(path))
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.FILES_EXPORT_PACK, async () => {
    try {
      const window = BrowserWindow.getAllWindows()[0]
      const result = window
        ? await dialog.showSaveDialog(window, { title: 'Export Relay pack', defaultPath: 'relay-pack.relaypack', filters: [{ name: 'Relay pack', extensions: ['relaypack'] }] })
        : await dialog.showSaveDialog({ defaultPath: 'relay-pack.relaypack', filters: [{ name: 'Relay pack', extensions: ['relaypack'] }] })
      if (result.canceled || !result.filePath) return ok({ savedPath: '' })
      importer.exportPack(result.filePath)
      return ok({ savedPath: result.filePath })
    } catch (e) { return fail(e) }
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
}
