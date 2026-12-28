import { ipcMain, dialog, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { IPC } from '../../shared/ipc/contract'
import type { ActivityRepository } from '../services/repositories.service'
import type { ActivityEntry, Counts } from '../../shared/types/domain'
import { validate, ok, fail } from './handlers.util'

interface ActivityIpcDeps {
  activity: ActivityRepository
  rules: { list: () => RuleRow[] }
}

type RuleRow = {
  id: string
  enabled: boolean
  status: string
  consecutive_failures: number
}

export function registerActivityIpcHandlers(deps: ActivityIpcDeps): void {
  const { activity, rules } = deps

  ipcMain.handle(IPC.ACTIVITY_LIST, (_e, raw: unknown) => {
    try {
      const input = validate<{ page: number; pageSize: number; filterRule?: string | null; filterResult?: string | null; startDate?: string | null; endDate?: string | null }>(IPC.ACTIVITY_LIST, raw)
      const range = dateRange(input.startDate, input.endDate)
      return ok(activity.list(input.page, input.pageSize, input.filterRule ?? null, input.filterResult ?? null, range.start, range.end))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.ACTIVITY_HEALTH, () => {
    try { return ok(activity.ruleHealth()) } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.ACTIVITY_EXPORT_CSV, async (_e, raw: unknown) => {
    try {
      const input = validate<{ filterRule?: string | null; filterResult?: string | null; startDate?: string | null; endDate?: string | null }>(IPC.ACTIVITY_EXPORT_CSV, raw)
      const range = dateRange(input.startDate, input.endDate)
      const window = BrowserWindow.getAllWindows()[0]
      const result = window
        ? await dialog.showSaveDialog(window, { title: 'Export activity as CSV', defaultPath: 'relay-activity.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
        : await dialog.showSaveDialog({ defaultPath: 'relay-activity.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
      if (result.canceled || !result.filePath) return ok({ savedPath: '' })
      const entries = activity.exportFiltered(input.filterRule ?? null, input.filterResult ?? null, range.start, range.end)
      writeFileSync(result.filePath, activityEntriesToCsv(entries), 'utf8')
      return ok({ savedPath: result.filePath })
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.ACTIVITY_CLEAR, () => {
    try {
      activity.clear()
      return ok(undefined)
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
}

function dateRange(startDate?: string | null, endDate?: string | null): { start: number | null; end: number | null } {
  const parse = (value: string, end: boolean): number => {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year, month - 1, day)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) throw new Error('Choose a valid activity date')
    if (end) return new Date(year, month - 1, day + 1).getTime() - 1
    return date.getTime()
  }
  const start = startDate ? parse(startDate, false) : null
  const end = endDate ? parse(endDate, true) : null
  if (start !== null && end !== null && start > end) throw new Error('Start date must be on or before end date')
  return { start, end }
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  // Keep spreadsheet programs from treating imported log text as a formula.
  if (/^[\t\r ]*[=+@]/.test(text) || /^[\t\r ]*-/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function activityEntriesToCsv(entries: ActivityEntry[]): string {
  const columns: Array<[string, (entry: ActivityEntry) => unknown]> = [
    ['Timestamp', (entry) => new Date(entry.ts).toISOString()],
    ['Rule', (entry) => entry.rule_name],
    ['Rule ID', (entry) => entry.rule_id],
    ['Event', (entry) => entry.event],
    ['Action', (entry) => entry.action_type],
    ['Result', (entry) => entry.result],
    ['Message', (entry) => entry.message],
    ['Output', (entry) => entry.output],
    ['Exit code', (entry) => entry.exit_code],
    ['Suggested fix', (entry) => entry.suggested_fix],
    ['Duration ms', (entry) => entry.duration_ms],
    ['Test run', (entry) => entry.is_test]
  ]
  return `${columns.map(([label]) => csvCell(label)).join(',')}\r\n${entries.map((entry) => columns.map(([, get]) => csvCell(get(entry))).join(',')).join('\r\n')}${entries.length ? '\r\n' : ''}`
}
