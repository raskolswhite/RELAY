import { readFileSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { ExportFileSchema } from '../../shared/ipc/schemas'
import type { ImportedFileRow, ImportSummary, RuleRow } from '../../shared/types/domain'
import { parseTaskSchedulerXml } from '../utils/task-scheduler'
import type { RuleRepository, ImportedFileRepository } from './repositories.service'

/** File import/export (spec §9). */

export class ImportExportService {
  constructor(
    private rules: RuleRepository,
    private files: ImportedFileRepository,
    private importsDir: string
  ) {
    mkdirSync(importsDir, { recursive: true })
  }

  async importFile(filePath: string): Promise<{ row: ImportedFileRow; createdRuleIds: string[] }> {
    if (!existsSync(filePath)) throw new Error('File not found')
    const fileName = path.basename(filePath)
    const ext = path.extname(fileName).toLowerCase()

    if (ext === '.xml') {
      return this.importTaskSchedulerXml(filePath)
    }
    if (fileName.toLowerCase().endsWith('.relay.json')) {
      return this.importRelayFile(filePath)
    }
    throw new Error('Unsupported file type. Only .xml (Task Scheduler export) and .relay.json (Relay export) files can be imported.')
  }

  private importTaskSchedulerXml(filePath: string): { row: ImportedFileRow; createdRuleIds: string[] } {
    const raw = readFileSync(filePath)
    const text = decodeUtf16OrUtf8(raw)
    const { tasks, summary } = parseTaskSchedulerXml(text)
    if (tasks.length === 0) {
      throw new Error('No convertible tasks found in this file.')
    }
    const storedPath = this.store(filePath, 'task-scheduler-xml')
    const createdRuleIds: string[] = []
    for (const task of tasks) {
      const rule = this.rules.create({
        name: uniqueName(this.rules, task.name),
        enabled: false,
        trigger: task.trigger!,
        actions: task.actions,
        undoWhenClosed: false,
        reverseCloseMode: 'graceful',
        closeEvenIfNotStarted: false,
        onCloseActions: [],
        runIfAlreadyOpen: false,
        source: 'imported',
        sourceRef: path.basename(filePath)
      })
      createdRuleIds.push(rule.id)
    }
    const fullSummary: ImportSummary = { ...summary, createdRuleIds }
    const row = this.files.create({
      file_name: path.basename(filePath),
      stored_path: storedPath,
      kind: 'task-scheduler-xml',
      summary: fullSummary
    })
    return { row, createdRuleIds }
  }

  private importRelayFile(filePath: string): { row: ImportedFileRow; createdRuleIds: string[] } {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const validated = ExportFileSchema.safeParse(parsed)
    if (!validated.success) {
      throw new Error('This file is not a valid Relay export (validation failed).')
    }
    const storedPath = this.store(filePath, 'relay')
    const createdRuleIds: string[] = []
    for (const r of validated.data.rules) {
      const rule = this.rules.create({
        name: uniqueName(this.rules, r.name),
        enabled: false,
        trigger: r.trigger,
        actions: r.actions as RuleRow['actions'],
        undoWhenClosed: r.undoWhenClosed,
        reverseCloseMode: r.reverseCloseMode,
        closeEvenIfNotStarted: r.closeEvenIfNotStarted,
        onCloseActions: r.onCloseActions as RuleRow['on_close_actions'],
        runIfAlreadyOpen: r.runIfAlreadyOpen,
        source: 'imported',
        sourceRef: path.basename(filePath)
      })
      createdRuleIds.push(rule.id)
    }
    const summary: ImportSummary = {
      converted: validated.data.rules.map((r) => ({ element: r.name, detail: `${r.actions.length} action(s)`, reason: 'Imported as a disabled rule' })),
      notConverted: [],
      createdRuleIds
    }
    const row = this.files.create({
      file_name: path.basename(filePath),
      stored_path: storedPath,
      kind: 'relay',
      summary
    })
    return { row, createdRuleIds }
  }

  private store(filePath: string, kind: ImportedFileRow['kind']): string {
    const sub = path.join(this.importsDir, kind)
    mkdirSync(sub, { recursive: true })
    const dest = path.join(sub, `${Date.now()}-${path.basename(filePath)}`)
    copyFileSync(filePath, dest)
    return dest
  }

  exportRules(rules: RuleRow[], destPath: string): void {
    const payload = {
      format: 'relay-rules',
      version: 1,
      rules: rules.map((r) => ({
        id: r.id,
        name: r.name,
        enabled: false, // imported rules are always disabled (spec §9)
        trigger: r.trigger,
        actions: r.actions,
        undoWhenClosed: r.undo_when_closed,
        reverseCloseMode: r.reverse_close_mode,
        closeEvenIfNotStarted: r.close_even_if_not_started,
        onCloseActions: r.on_close_actions,
        runIfAlreadyOpen: r.run_if_already_open
      }))
    }
    writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf8')
  }
}

/** Decode Task Scheduler XML saved as UTF-16 (BOM) or UTF-8 (spec §9). */
export function decodeUtf16OrUtf8(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString('utf16le', 2)
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Big-endian UTF-16: swap byte pairs.
    const swapped = Buffer.from(buf)
    swapped.swap16()
    return swapped.toString('utf16le', 2)
  }
  return buf.toString('utf8')
}

function uniqueName(rules: RuleRepository, name: string): string {
  const existing = new Set(rules.list().map((r) => r.name.toLowerCase()))
  if (!existing.has(name.toLowerCase())) return name
  return `${name}  (imported) `
}
