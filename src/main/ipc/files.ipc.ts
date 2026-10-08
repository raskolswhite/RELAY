import { ipcMain, dialog, BrowserWindow } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { ImportedFileRepository } from '../services/repositories.service'
import type { ImportExportService } from '../services/import-export.service'
import type { RuleRepository } from '../services/repositories.service'
import { validate, ok, fail, send } from './handlers.util'

interface FilesIpcDeps {
  files: ImportedFileRepository
  importer: ImportExportService
  rules: RuleRepository
}

export function registerFilesIpcHandlers(deps: FilesIpcDeps): void {
  const { files, importer, rules } = deps

  ipcMain.handle(IPC.FILES_LIST, () => {
    try {
      return ok(files.list())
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
      const { ExportFileSchema } = await import('../../shared/ipc/schemas')
      ExportFileSchema.parse(payload)
      importer.exportRules(rules.list(), result.filePath)
      return ok({ savedPath: result.filePath })
    } catch (e) {
      return fail(e)
    }
  })
}