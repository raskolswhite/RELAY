import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  ActivityEntry,
  ActivityResult,
  AppSettings,
  ImportedFileRow,
  OwnedProcess,
  RuleAction,
  RuleRow,
  RuleTrigger,
  RuleStatus
} from '../../shared/types/domain'

export interface CreateRuleData {
  name: string
  enabled: boolean
  trigger: RuleTrigger
  actions: RuleAction[]
  undoWhenClosed: boolean
  reverseCloseMode: 'graceful' | 'force'
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleAction[]
  runIfAlreadyOpen: boolean
  source: 'manual' | 'template' | 'imported'
  sourceRef?: string | null
}

const DEFAULTS: Omit<AppSettings, ''> = {
  launchAtLogin: true,
  startMinimized: true,
  theme: 'system',
  checkInterval: 1000,
  closeDelay: 3,
  notifyOnFire: false,
  notifyOnFailure: true,
  notifyOnPause: true,
  logRetentionDays: 30,
  allRulesPaused: false,
  onboardingDone: false
}

export class RuleRepository {
  constructor(private db: Database.Database) {}

  create(data: CreateRuleData): RuleRow {
    const now = Date.now()
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO rules (id, name, enabled, status, trigger, actions, undo_when_closed, reverse_close_mode,
          close_even_if_not_started, on_close_actions, run_if_already_open, source, source_ref, consecutive_failures,
          enabled_at, created_at, updated_at)
         VALUES (@id, @name, @enabled, 'ok', @trigger, @actions, @undoWhenClosed, @reverseCloseMode,
          @closeEvenIfNotStarted, @onCloseActions, @runIfAlreadyOpen, @source, @sourceRef, 0,
          @enabledAt, @createdAt, @updatedAt)`
      )
      .run({
        id,
        name: data.name,
        enabled: data.enabled ? 1 : 0,
        trigger: JSON.stringify(data.trigger),
        actions: JSON.stringify(data.actions),
        undoWhenClosed: data.undoWhenClosed ? 1 : 0,
        reverseCloseMode: data.reverseCloseMode,
        closeEvenIfNotStarted: data.closeEvenIfNotStarted ? 1 : 0,
        onCloseActions: JSON.stringify(data.onCloseActions),
        runIfAlreadyOpen: data.runIfAlreadyOpen ? 1 : 0,
        source: data.source,
        sourceRef: data.sourceRef ?? null,
        enabledAt: data.enabled ? now : null,
        createdAt: now,
        updatedAt: now
      })
    return this.get(id)!
  }

  get(id: string): RuleRow | null {
    const row = this.db.prepare(`SELECT * FROM rules WHERE id = ? AND deleted_at IS NULL`).get(id) as RuleRow | undefined
    return row ? hydrate(row) : null
  }

  /** Include soft-deleted rows (needed for undo). */
  getAny(id: string): RuleRow | null {
    const row = this.db.prepare(`SELECT * FROM rules WHERE id = ?`).get(id) as RuleRow | undefined
    return row ? hydrate(row) : null
  }

  list(): RuleRow[] {
    const rows = this.db.prepare(`SELECT * FROM rules WHERE deleted_at IS NULL ORDER BY created_at ASC`).all() as RuleRow[]
    return rows.map(hydrate)
  }

  listAllIncludingDeleted(): RuleRow[] {
    const rows = this.db.prepare(`SELECT * FROM rules ORDER BY created_at ASC`).all() as RuleRow[]
    return rows.map(hydrate)
  }

  update(id: string, fields: Partial<CreateRuleData> & { enabled?: boolean; status?: RuleStatus; consecutiveFailures?: number; enabledAt?: number | null; activeSince?: number | null; lastFiredAt?: number | null }): void {
    const sets: string[] = []
    const params: Record<string, unknown> = { id, updatedAt: Date.now() }
    const map: Record<string, string> = {
      name: 'name',
      enabled: 'enabled',
      status: 'status',
      trigger: 'trigger',
      actions: 'actions',
      undoWhenClosed: 'undo_when_closed',
      reverseCloseMode: 'reverse_close_mode',
      closeEvenIfNotStarted: 'close_even_if_not_started',
      onCloseActions: 'on_close_actions',
      runIfAlreadyOpen: 'run_if_already_open',
      source: 'source',
      sourceRef: 'source_ref',
      consecutiveFailures: 'consecutive_failures',
      enabledAt: 'enabled_at',
      activeSince: 'active_since',
      lastFiredAt: 'last_fired_at'
    }
    for (const [key, col] of Object.entries(map)) {
      if (key in fields && fields[key as keyof typeof fields] !== undefined) {
        sets.push(`${col} = @${key}`)
        const v = fields[key as keyof typeof fields]
        params[key] = typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'object' ? JSON.stringify(v) : v
      }
    }
    if (sets.length === 0) return
    this.db.prepare(`UPDATE rules SET ${sets.join(', ')}, updated_at = @updatedAt WHERE id = @id`).run(params)
  }

  softDelete(id: string): number | null {
    const rule = this.getAny(id)
    if (!rule) return null
    const deletedAt = Date.now()
    this.db.prepare(`UPDATE rules SET deleted_at = ?, updated_at = ?, enabled = 0 WHERE id = ?`).run(deletedAt, deletedAt, id)
    return deletedAt
  }

  restore(id: string): void {
    this.db.prepare(`UPDATE rules SET deleted_at = NULL, updated_at = ? WHERE id = ?`).run(Date.now(), id)
  }

  /** Hard-delete rules soft-deleted before cutoff (spec §8: purge expired). */
  purgeExpired(cutoff: number): number {
    const info = this.db.prepare(`DELETE FROM rules WHERE deleted_at IS NOT NULL AND deleted_at < ?`).run(cutoff)
    this.db.prepare(`DELETE FROM owned_processes WHERE rule_id NOT IN (SELECT id FROM rules)`).run()
    return info.changes
  }

  incrementFailures(id: string): number {
    this.db.prepare(`UPDATE rules SET consecutive_failures = consecutive_failures + 1, updated_at = ? WHERE id = ?`).run(Date.now(), id)
    return (this.get(id)?.consecutive_failures as number) ?? 0
  }

  resetFailures(id: string): void {
    this.db.prepare(`UPDATE rules SET consecutive_failures = 0, updated_at = ? WHERE id = ?`).run(Date.now(), id)
  }

  countNonDeleted(): number {
    const r = this.db.prepare(`SELECT COUNT(*) AS n FROM rules WHERE deleted_at IS NULL`).get() as { n: number }
    return r.n
  }
}

export class OwnedProcessRepository {
  constructor(private db: Database.Database) {}

  create(record: Omit<OwnedProcess, 'started_at'> & { started_at?: number }): OwnedProcess {
    const rec: OwnedProcess = { started_at: Date.now(), ...record }
    this.db
      .prepare(`INSERT OR REPLACE INTO owned_processes (rule_id, exe_name, exe_path, started_at) VALUES (?, ?, ?, ?)`)
      .run(rec.rule_id, rec.exe_name, rec.exe_path, rec.started_at)
    return rec
  }

  listForRule(ruleId: string): OwnedProcess[] {
    return this.db
      .prepare(`SELECT rule_id, exe_name, exe_path, started_at FROM owned_processes WHERE rule_id = ? ORDER BY started_at ASC`)
      .all(ruleId) as OwnedProcess[]
  }

  listAll(): OwnedProcess[] {
    return this.db.prepare(`SELECT rule_id, exe_name, exe_path, started_at FROM owned_processes ORDER BY started_at ASC`).all() as OwnedProcess[]
  }

  deleteForRule(ruleId: string): void {
    this.db.prepare(`DELETE FROM owned_processes WHERE rule_id = ?`).run(ruleId)
  }

  delete(record: OwnedProcess): void {
    this.db.prepare(`DELETE FROM owned_processes WHERE rule_id = ? AND exe_path = ? AND started_at = ?`).run(record.rule_id, record.exe_path, record.started_at)
  }
}

export class ActivityRepository {
  constructor(private db: Database.Database) {}

  log(entry: {
    rule_id?: string | null
    rule_name?: string | null
    event: ActivityEntry['event']
    action_type?: string | null
    result: ActivityResult
    message: string
    suggested_fix?: string | null
    is_test?: boolean
  }): void {
    this.db
      .prepare(
        `INSERT INTO activity_log (ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(Date.now(), entry.rule_id ?? null, entry.rule_name ?? null, entry.event, entry.action_type ?? null, entry.result, entry.message, entry.suggested_fix ?? null, entry.is_test ? 1 : 0)
  }

  list(page: number, pageSize: number, filterRule?: string | null, filterResult?: string | null): { entries: ActivityEntry[]; total: number } {
    const where: string[] = []
    const params: unknown[] = []
    if (filterRule) {
      where.push('rule_id = ?')
      params.push(filterRule)
    }
    if (filterResult) {
      where.push('result = ?')
      params.push(filterResult)
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM activity_log ${whereSql}`).get(...params) as { n: number }).n
    const entries = this.db
      .prepare(`SELECT id, ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test FROM activity_log ${whereSql} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as unknown as ActivityEntry[]
    return { entries: entries.map((e) => ({ ...e, is_test: !!e.is_test })), total }
  }

  latest(n: number): ActivityEntry[] {
    return this.db
      .prepare(`SELECT id, ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test FROM activity_log ORDER BY ts DESC, id DESC LIMIT ?`)
      .all(n) as unknown as ActivityEntry[]
  }

  clear(): void {
    this.db.prepare(`DELETE FROM activity_log`).run()
  }

  purgeExpired(retentionDays: number): number {
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
    return this.db.prepare(`DELETE FROM activity_log WHERE ts < ?`).run(cutoff).changes
  }
}

export class ImportedFileRepository {
  constructor(private db: Database.Database) {}

  create(data: { file_name: string; stored_path: string; kind: ImportedFileRow['kind']; summary: ImportedFileRow['summary'] }): ImportedFileRow {
    const id = randomUUID()
    const importedAt = Date.now()
    this.db
      .prepare(`INSERT INTO imported_files (id, file_name, stored_path, kind, imported_at, summary) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, data.file_name, data.stored_path, data.kind, importedAt, JSON.stringify(data.summary))
    return this.get(id)!
  }

  get(id: string): ImportedFileRow | null {
    const row = this.db.prepare(`SELECT * FROM imported_files WHERE id = ?`).get(id) as ImportedFileRow | undefined
    return row ? { ...row, summary: JSON.parse(row.summary as unknown as string) } : null
  }

  list(): ImportedFileRow[] {
    const rows = this.db.prepare(`SELECT * FROM imported_files ORDER BY imported_at DESC`).all() as ImportedFileRow[]
    return rows.map((r) => ({ ...r, summary: typeof r.summary === 'string' ? JSON.parse(r.summary) : r.summary }))
  }
}

export class SettingsRepository {
  constructor(private db: Database.Database) {}

  getAll(): AppSettings {
    const rows = this.db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[]
    const parsed: Record<string, unknown> = {}
    for (const row of rows) {
      try {
        parsed[row.key] = JSON.parse(row.value)
      } catch {
        parsed[row.key] = row.value
      }
    }
    return { ...DEFAULTS, ...parsed } as AppSettings
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`)
    const tx = this.db.transaction((p: Partial<AppSettings>) => {
      for (const [k, v] of Object.entries(p)) {
        stmt.run(k, JSON.stringify(v))
      }
    })
    tx(patch)
    return this.getAll()
  }

  /** Persisted allRulesPaused flag without changing other settings (spec §11). */
  getAllRulesPaused(): boolean {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = 'allRulesPaused'`).get() as { value: string } | undefined
    if (!row) return false
    try {
      return JSON.parse(row.value) === true
    } catch {
      return false
    }
  }
}

export { DEFAULTS as SETTINGS_DEFAULTS }

function hydrate(row: RuleRow): RuleRow {
  return {
    ...row,
    trigger: JSON.parse(row.trigger as unknown as string),
    actions: JSON.parse(row.actions as unknown as string),
    on_close_actions: JSON.parse(row.on_close_actions as unknown as string),
    enabled: !!row.enabled,
    undo_when_closed: !!row.undo_when_closed,
    close_even_if_not_started: !!row.close_even_if_not_started,
    run_if_already_open: !!row.run_if_already_open
  }
}