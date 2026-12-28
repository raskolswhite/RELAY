import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { CURRENT_RECORD_SCHEMA_VERSION } from '../../shared/types/domain'
import { DEFAULT_ONBOARDING_STATE, isFirstRunFinished } from '../../shared/onboarding/tour-config'
import { ActionSchema } from '../../shared/ipc/schemas'
import type {
  ActivityEntry,
  ActivityResult,
  AppSettings,
  ImportedFileRow,
  OwnedProcess,
  RuleAction,
  RuleCondition,
  RuleRow,
  RuleHealthSummary,
  RuleHistoryEntry,
  RuleTrigger,
  RuleStatus,
  RuleApprovalMode,
  NotificationOptions,
  RuleTemplateDefinition,
  UndoSnapshot,
  CreateUserTemplateInput,
  UserTemplateRow,
  CreateModeInput,
  ModeRow
} from '../../shared/types/domain'

export interface CreateRuleData {
  name: string
  enabled: boolean
  trigger: RuleTrigger
  additionalTriggers?: RuleTrigger[]
  triggerCombination?: 'any' | 'all'
  conditions?: RuleCondition[]
  actions: RuleAction[]
  undoWhenClosed: boolean
  reverseCloseMode: 'graceful' | 'force'
  closeEvenIfNotStarted: boolean
  onCloseActions: RuleAction[]
  runIfAlreadyOpen: boolean
  source: 'manual' | 'template' | 'imported'
  sourceRef?: string | null
  approvalMode?: RuleApprovalMode
  priority?: number
  folderId?: string | null
  tags?: string[]
  icon?: string | null
  color?: string | null
  notificationOverride?: NotificationOptions | null
  hotkey?: string
}

const DEFAULTS: Omit<AppSettings, ''> = {
  launchAtLogin: true,
  autoUpdateEnabled: false,
  startMinimized: true,
  theme: 'system',
  language: 'en',
  checkInterval: 1000,
  closeDelay: 3,
  notifyOnFire: false,
  notifyOnFailure: true,
  notifyOnPause: true,
  logRetentionDays: 30,
  allRulesPaused: false,
  onboardingDone: false,
  onboarding: DEFAULT_ONBOARDING_STATE,
  userVariables: [],
  appGroups: [],
  notifications: { sound: 'system', urgency: 'normal', quietHours: { enabled: false, start: '22:00', end: '07:00' }, buttons: [] },
  undoRecordMaxAgeHours: 168,
  ruleFolders: [],
  globalPauseUntil: null,
  dashboardWidgets: ['modes', 'rules', 'nextRun', 'battery', 'activity', 'health'],
  appearance: { accent: '#5B88B2', textScale: 'normal', highContrast: false, reducedMotion: false, trayIconStyle: 'default' },
  shortcuts: { commandPalette: 'Control+K', stopEverything: 'Control+Alt+Escape' },
  safeMode: false,
  consecutiveCrashes: 0,
  uncleanShutdown: false,
  apiEnabled: false,
  apiToken: null,
  webhookEnabled: false
}

export class RuleRepository {
  constructor(private db: Database.Database) {}

  create(data: CreateRuleData): RuleRow {
    const now = Date.now()
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO rules (schema_version, id, name, enabled, status, trigger, additional_triggers, trigger_combination, conditions, actions, undo_when_closed, reverse_close_mode,
          close_even_if_not_started, on_close_actions, run_if_already_open, source, source_ref, pinned, sort_order, consecutive_failures,
          approval_mode, priority, notification_override, hotkey, folder_id, tags_json, icon, color,
          enabled_at, created_at, updated_at)
         VALUES (@schemaVersion, @id, @name, @enabled, 'ok', @trigger, @additionalTriggers, @triggerCombination, @conditions, @actions, @undoWhenClosed, @reverseCloseMode,
          @closeEvenIfNotStarted, @onCloseActions, @runIfAlreadyOpen, @source, @sourceRef, 0, @sortOrder, 0,
          @approvalMode, @priority, @notificationOverride, @hotkey, @folderId, @tags, @icon, @color,
          @enabledAt, @createdAt, @updatedAt)`
      )
      .run({
        schemaVersion: CURRENT_RECORD_SCHEMA_VERSION,
        id,
        name: data.name,
        sortOrder: nextSortOrder(this.db),
        enabled: data.enabled ? 1 : 0,
        trigger: JSON.stringify(data.trigger),
        additionalTriggers: JSON.stringify(data.additionalTriggers ?? []),
        triggerCombination: data.triggerCombination ?? 'any',
        conditions: JSON.stringify(data.conditions ?? []),
        actions: JSON.stringify(data.actions),
        undoWhenClosed: data.undoWhenClosed ? 1 : 0,
        reverseCloseMode: data.reverseCloseMode,
        closeEvenIfNotStarted: data.closeEvenIfNotStarted ? 1 : 0,
        onCloseActions: JSON.stringify(data.onCloseActions),
        runIfAlreadyOpen: data.runIfAlreadyOpen ? 1 : 0,
        source: data.source,
        sourceRef: data.sourceRef ?? null,
        approvalMode: data.approvalMode ?? 'automatic',
        priority: data.priority ?? 0,
        notificationOverride: data.notificationOverride ? JSON.stringify(data.notificationOverride) : null,
        hotkey: data.hotkey ?? '',
        folderId: data.folderId ?? null,
        tags: JSON.stringify(data.tags ?? []),
        icon: data.icon ?? null,
        color: data.color ?? null,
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
    const rows = this.db.prepare(`SELECT * FROM rules WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC`).all() as RuleRow[]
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
      additionalTriggers: 'additional_triggers',
      triggerCombination: 'trigger_combination',
      conditions: 'conditions',
      actions: 'actions',
      undoWhenClosed: 'undo_when_closed',
      reverseCloseMode: 'reverse_close_mode',
      closeEvenIfNotStarted: 'close_even_if_not_started',
      onCloseActions: 'on_close_actions',
      runIfAlreadyOpen: 'run_if_already_open',
      source: 'source',
      sourceRef: 'source_ref',
      pinned: 'pinned',
      sortOrder: 'sort_order',
      consecutiveFailures: 'consecutive_failures',
      enabledAt: 'enabled_at',
      activeSince: 'active_since',
      lastFiredAt: 'last_fired_at',
      approvalMode: 'approval_mode',
      priority: 'priority',
      notificationOverride: 'notification_override',
      hotkey: 'hotkey',
      folderId: 'folder_id',
      tags: 'tags_json',
      icon: 'icon',
      color: 'color'
    }
    for (const [key, col] of Object.entries(map)) {
      if (key in fields && fields[key as keyof typeof fields] !== undefined) {
        sets.push(`${col} = @${key}`)
        const v = fields[key as keyof typeof fields]
        params[key] = typeof v === 'boolean' ? (v ? 1 : 0) : (key === 'notificationOverride' && v !== null) || (typeof v === 'object' && v !== null) || key === 'tags' ? JSON.stringify(v) : v
      }
    }
    if (sets.length === 0) return
    const historyFields = ['name', 'trigger', 'additionalTriggers', 'triggerCombination', 'conditions', 'actions', 'undoWhenClosed', 'reverseCloseMode', 'closeEvenIfNotStarted', 'onCloseActions', 'runIfAlreadyOpen', 'approvalMode', 'priority', 'notificationOverride', 'hotkey', 'folderId', 'tags', 'icon', 'color']
    if (historyFields.some((key) => key in fields)) {
      const current = this.get(id)
      if (current) this.saveHistorySnapshot(id, current)
    }
    this.db.prepare(`UPDATE rules SET ${sets.join(', ')}, updated_at = @updatedAt WHERE id = @id`).run(params)
  }

  history(id: string): RuleHistoryEntry[] {
    return this.db.prepare(`SELECT id, rule_id, saved_at, snapshot_json FROM rule_history WHERE rule_id = ? ORDER BY saved_at DESC LIMIT 50`)
      .all(id).map((raw) => {
        const row = raw as { id: string; rule_id: string; saved_at: number; snapshot_json: string }
        return { id: row.id, rule_id: row.rule_id, saved_at: row.saved_at, snapshot: JSON.parse(row.snapshot_json) as Record<string, unknown> }
      })
  }

  restoreHistory(ruleId: string, historyId: string): RuleRow | null {
    const row = this.db.prepare(`SELECT snapshot_json FROM rule_history WHERE id = ? AND rule_id = ?`).get(historyId, ruleId) as { snapshot_json: string } | undefined
    if (!row) return null
    const snapshot = JSON.parse(row.snapshot_json) as Partial<CreateRuleData>
    this.update(ruleId, snapshot)
    return this.get(ruleId)
  }

  private saveHistorySnapshot(ruleId: string, rule: RuleRow): void {
    const snapshot = {
      name: rule.name,
      trigger: rule.trigger,
      additionalTriggers: rule.additional_triggers,
      triggerCombination: rule.trigger_combination,
      conditions: rule.conditions,
      actions: rule.actions,
      undoWhenClosed: rule.undo_when_closed,
      reverseCloseMode: rule.reverse_close_mode,
      closeEvenIfNotStarted: rule.close_even_if_not_started,
      onCloseActions: rule.on_close_actions,
      runIfAlreadyOpen: rule.run_if_already_open,
      approvalMode: rule.approval_mode,
      priority: rule.priority,
      notificationOverride: rule.notification_override,
      hotkey: rule.hotkey,
      folderId: rule.folder_id,
      tags: rule.tags,
      icon: rule.icon,
      color: rule.color
    }
    this.db.prepare(`INSERT INTO rule_history (id, rule_id, saved_at, snapshot_json, schema_version) VALUES (?, ?, ?, ?, ?)`)
      .run(randomUUID(), ruleId, Date.now(), JSON.stringify(snapshot), CURRENT_RECORD_SCHEMA_VERSION)
    this.db.prepare(`DELETE FROM rule_history WHERE rule_id = ? AND id NOT IN (SELECT id FROM rule_history WHERE rule_id = ? ORDER BY saved_at DESC LIMIT 50)`).run(ruleId, ruleId)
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

  /** Pin or unpin a rule so it can be promoted in the rules list. */
  setPinned(id: string, pinned: boolean): void {
    this.db.prepare(`UPDATE rules SET pinned = ?, updated_at = ? WHERE id = ?`).run(pinned ? 1 : 0, Date.now(), id)
  }

  /** Persist the visual order of the rules list in one transaction. */
  reorder(orderedIds: string[]): void {
    const stmt = this.db.prepare(`UPDATE rules SET sort_order = ?, updated_at = ? WHERE id = ?`)
    const now = Date.now()
    this.db.transaction(() => {
      orderedIds.forEach((id, index) => stmt.run(index + 1, now, id))
    })()
  }
}

/** Next sort_order: append new rules after the highest existing position. */
function nextSortOrder(db: Database.Database): number {
  const r = db.prepare(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM rules WHERE deleted_at IS NULL`).get() as { n: number }
  return r.n
}

export class OwnedProcessRepository {
  constructor(private db: Database.Database) {}

  create(record: Omit<OwnedProcess, 'schema_version' | 'started_at' | 'args' | 'window_mode' | 'boot_id' | 'action_index'> & Partial<Pick<OwnedProcess, 'started_at' | 'args' | 'window_mode' | 'boot_id' | 'action_index'>>): OwnedProcess {
    const rec: OwnedProcess = {
      schema_version: CURRENT_RECORD_SCHEMA_VERSION,
      started_at: Date.now(),
      args: [],
      window_mode: 'normal',
      boot_id: '',
      action_index: -1,
      ...record
    }
    this.db
      .prepare(`INSERT OR REPLACE INTO owned_processes (rule_id, exe_name, exe_path, started_at, schema_version, args, window_mode, boot_id, action_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(rec.rule_id, rec.exe_name, rec.exe_path, rec.started_at, rec.schema_version, JSON.stringify(rec.args), rec.window_mode, rec.boot_id, rec.action_index)
    return rec
  }

  listForRule(ruleId: string): OwnedProcess[] {
    const rows = this.db
      .prepare(`SELECT rule_id, exe_name, exe_path, started_at, schema_version, args, window_mode, boot_id, action_index FROM owned_processes WHERE rule_id = ? ORDER BY action_index ASC, started_at ASC`)
      .all(ruleId) as OwnedProcess[]
    return rows.map(hydrateOwnedProcess)
  }

  listAll(): OwnedProcess[] {
    return (this.db.prepare(`SELECT rule_id, exe_name, exe_path, started_at, schema_version, args, window_mode, boot_id, action_index FROM owned_processes ORDER BY action_index ASC, started_at ASC`).all() as OwnedProcess[]).map(hydrateOwnedProcess)
  }

  deleteForRule(ruleId: string): void {
    this.db.prepare(`DELETE FROM owned_processes WHERE rule_id = ?`).run(ruleId)
  }

  delete(record: OwnedProcess): void {
    this.db.prepare(`DELETE FROM owned_processes WHERE rule_id = ? AND exe_path = ? AND started_at = ?`).run(record.rule_id, record.exe_path, record.started_at)
  }
}

export class UndoSnapshotRepository {
  constructor(private db: Database.Database) {}

  create(snapshot: Omit<UndoSnapshot, 'schema_version'>): UndoSnapshot {
    const value: UndoSnapshot = { schema_version: CURRENT_RECORD_SCHEMA_VERSION, ...snapshot }
    this.db.prepare(`INSERT INTO undo_snapshots (id, schema_version, rule_id, action_index, action_type, captured_at, boot_id, state_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(value.id, value.schema_version, value.rule_id, value.action_index, value.action_type, value.captured_at, value.boot_id, JSON.stringify(value.state))
    return value
  }

  listForRule(ruleId: string): UndoSnapshot[] {
    return (this.db.prepare(`SELECT * FROM undo_snapshots WHERE rule_id = ? ORDER BY captured_at, action_index`).all(ruleId) as Array<UndoSnapshot & { state_json: string }>).map(hydrateUndoSnapshot)
  }

  listAll(): UndoSnapshot[] {
    return (this.db.prepare(`SELECT * FROM undo_snapshots ORDER BY captured_at, action_index`).all() as Array<UndoSnapshot & { state_json: string }>).map(hydrateUndoSnapshot)
  }

  delete(id: string): void {
    this.db.prepare(`DELETE FROM undo_snapshots WHERE id = ?`).run(id)
  }

  updateState(id: string, state: Record<string, unknown>): void {
    this.db.prepare(`UPDATE undo_snapshots SET state_json = ? WHERE id = ?`).run(JSON.stringify(state), id)
  }

  deleteForRule(ruleId: string): void {
    this.db.prepare(`DELETE FROM undo_snapshots WHERE rule_id = ?`).run(ruleId)
  }
}

export class AskSuppressionRepository {
  constructor(private db: Database.Database) {}

  isSuppressed(appKey: string, now = Date.now()): boolean {
    this.db.prepare(`DELETE FROM ask_suppressions WHERE expires_at <= ?`).run(now)
    return !!this.db.prepare(`SELECT 1 FROM ask_suppressions WHERE app_key = ? AND expires_at > ?`).get(appKey, now)
  }

  suppress(appKey: string, expiresAt: number): void {
    this.db.prepare(`INSERT OR REPLACE INTO ask_suppressions (app_key, expires_at, schema_version) VALUES (?, ?, ?)`)
      .run(appKey, expiresAt, CURRENT_RECORD_SCHEMA_VERSION)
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
    duration_ms?: number | null
    output?: string | null
    exit_code?: number | null
  }): void {
    this.db
      .prepare(
        `INSERT INTO activity_log (ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test, schema_version, duration_ms, output, exit_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(Date.now(), entry.rule_id ?? null, entry.rule_name ?? null, entry.event, entry.action_type ?? null, entry.result, entry.message, entry.suggested_fix ?? null, entry.is_test ? 1 : 0, CURRENT_RECORD_SCHEMA_VERSION, entry.duration_ms ?? null, entry.output ?? null, entry.exit_code ?? null)
  }

  list(page: number, pageSize: number, filterRule?: string | null, filterResult?: string | null, startTs?: number | null, endTs?: number | null): { entries: ActivityEntry[]; total: number } {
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
    if (startTs !== undefined && startTs !== null) { where.push('ts >= ?'); params.push(startTs) }
    if (endTs !== undefined && endTs !== null) { where.push('ts <= ?'); params.push(endTs) }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM activity_log ${whereSql}`).get(...params) as { n: number }).n
    const entries = this.db
      .prepare(`SELECT id, ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test, schema_version, duration_ms, output, exit_code FROM activity_log ${whereSql} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as unknown as ActivityEntry[]
    return { entries: entries.map((e) => ({ ...e, is_test: !!e.is_test })), total }
  }

  latest(n: number): ActivityEntry[] {
    return this.db
      .prepare(`SELECT id, ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test, schema_version, duration_ms, output, exit_code FROM activity_log ORDER BY ts DESC, id DESC LIMIT ?`)
      .all(n) as unknown as ActivityEntry[]
  }

  exportFiltered(filterRule?: string | null, filterResult?: string | null, startTs?: number | null, endTs?: number | null): ActivityEntry[] {
    const where: string[] = []
    const params: unknown[] = []
    if (filterRule) { where.push('rule_id = ?'); params.push(filterRule) }
    if (filterResult) { where.push('result = ?'); params.push(filterResult) }
    if (startTs !== undefined && startTs !== null) { where.push('ts >= ?'); params.push(startTs) }
    if (endTs !== undefined && endTs !== null) { where.push('ts <= ?'); params.push(endTs) }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    return this.db.prepare(`SELECT id, ts, rule_id, rule_name, event, action_type, result, message, suggested_fix, is_test, schema_version, duration_ms, output, exit_code FROM activity_log ${whereSql} ORDER BY ts DESC, id DESC`)
      .all(...params).map((entry) => ({ ...(entry as ActivityEntry), is_test: !!(entry as ActivityEntry).is_test }))
  }

  ruleHealth(): RuleHealthSummary[] {
    const rows = this.db.prepare(`
      SELECT rule_id, COUNT(*) AS run_count,
        SUM(CASE WHEN result = 'success' THEN 1 ELSE 0 END) AS successes,
        AVG(duration_ms) AS average_duration_ms,
        MAX(ts) AS last_run_at
      FROM activity_log
      WHERE event = 'rule' AND rule_id IS NOT NULL AND result IN ('success', 'failed')
      GROUP BY rule_id
    `).all() as Array<{ rule_id: string; run_count: number; successes: number; average_duration_ms: number | null; last_run_at: number | null }>
    return rows.map((row) => {
      const last = this.db.prepare(`SELECT result FROM activity_log WHERE event = 'rule' AND rule_id = ? AND result IN ('success', 'failed') ORDER BY ts DESC, id DESC LIMIT 1`).get(row.rule_id) as { result: 'success' | 'failed' } | undefined
      return { rule_id: row.rule_id, run_count: row.run_count, success_rate: row.run_count ? row.successes / row.run_count : 0, average_duration_ms: row.average_duration_ms, last_result: last?.result ?? null, last_run_at: row.last_run_at }
    })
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

  create(data: { file_name: string; stored_path: string; kind: ImportedFileRow['kind']; summary: ImportedFileRow['summary']; source_version?: number | null }): ImportedFileRow {
    const id = randomUUID()
    const importedAt = Date.now()
    this.db
      .prepare(`INSERT INTO imported_files (id, file_name, stored_path, kind, imported_at, summary, schema_version, source_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, data.file_name, data.stored_path, data.kind, importedAt, JSON.stringify(data.summary), CURRENT_RECORD_SCHEMA_VERSION, data.source_version ?? null)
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

export class UserTemplateRepository {
  constructor(private db: Database.Database) {}

  create(data: CreateUserTemplateInput): UserTemplateRow {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(`INSERT INTO user_templates (id, name, description, definition_json, created_at, updated_at, schema_version) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, data.name, data.description, JSON.stringify(data.definition), now, now, CURRENT_RECORD_SCHEMA_VERSION)
    return this.get(id)!
  }

  get(id: string): UserTemplateRow | null {
    const row = this.db.prepare(`SELECT * FROM user_templates WHERE id = ?`).get(id) as
      | (Omit<UserTemplateRow, 'definition'> & { definition_json: string })
      | undefined
    if (!row) return null
    const { definition_json, ...template } = row
    return { ...template, definition: hydrateTemplateDefinition(JSON.parse(definition_json)) }
  }

  list(): UserTemplateRow[] {
    const rows = this.db
      .prepare(`SELECT * FROM user_templates ORDER BY created_at DESC, name COLLATE NOCASE ASC`)
      .all() as (Omit<UserTemplateRow, 'definition'> & { definition_json: string })[]
    return rows.map(({ definition_json, ...template }) => ({ ...template, definition: hydrateTemplateDefinition(JSON.parse(definition_json)) }))
  }

  delete(id: string): boolean {
    return this.db.prepare(`DELETE FROM user_templates WHERE id = ?`).run(id).changes > 0
  }
}

export class ModeRepository {
  constructor(private db: Database.Database) {}

  create(data: CreateModeInput): ModeRow {
    const now = Date.now()
    const id = randomUUID()
    this.db.prepare(`INSERT INTO modes (id, schema_version, name, description, actions_json, source_template_id, hotkey, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, CURRENT_RECORD_SCHEMA_VERSION, data.name.trim(), data.description.trim(), JSON.stringify(data.actions), data.sourceTemplateId ?? null, data.hotkey?.trim() ?? '', now, now)
    return this.get(id)!
  }

  get(id: string): ModeRow | null {
    const row = this.db.prepare(`SELECT * FROM modes WHERE id = ?`).get(id) as (Omit<ModeRow, 'actions'> & { actions_json: string }) | undefined
    return row ? hydrateMode(row) : null
  }

  list(): ModeRow[] {
    const rows = this.db.prepare(`SELECT * FROM modes ORDER BY name COLLATE NOCASE ASC`).all() as (Omit<ModeRow, 'actions'> & { actions_json: string })[]
    return rows.map(hydrateMode)
  }

  listActive(): ModeRow[] {
    const rows = this.db.prepare(`SELECT * FROM modes WHERE active_order IS NOT NULL ORDER BY active_order ASC`).all() as (Omit<ModeRow, 'actions'> & { actions_json: string })[]
    return rows.map(hydrateMode)
  }

  update(id: string, data: Pick<CreateModeInput, 'name' | 'description' | 'actions' | 'hotkey'>): ModeRow | null {
    const mode = this.get(id)
    if (!mode || mode.active_order !== null) return null
    this.db.prepare(`UPDATE modes SET name = ?, description = ?, actions_json = ?, hotkey = ?, updated_at = ?, schema_version = ? WHERE id = ?`)
      .run(data.name.trim(), data.description.trim(), JSON.stringify(data.actions), data.hotkey?.trim() ?? '', Date.now(), CURRENT_RECORD_SCHEMA_VERSION, id)
    return this.get(id)
  }

  delete(id: string): boolean {
    return this.db.prepare(`DELETE FROM modes WHERE id = ? AND active_order IS NULL`).run(id).changes > 0
  }

  setActiveStack(ids: string[], bootId: string): void {
    const transaction = this.db.transaction((ordered: string[]) => {
      this.db.prepare(`UPDATE modes SET active_order = NULL, active_boot_id = NULL WHERE active_order IS NOT NULL`).run()
      const update = this.db.prepare(`UPDATE modes SET active_order = ?, active_boot_id = ?, updated_at = ? WHERE id = ?`)
      ordered.forEach((id, index) => {
        if (update.run(index, bootId, Date.now(), id).changes !== 1) throw new Error('A mode disappeared while updating the active stack')
      })
    })
    transaction(ids)
  }

  clearActiveStack(): void {
    this.db.prepare(`UPDATE modes SET active_order = NULL, active_boot_id = NULL WHERE active_order IS NOT NULL`).run()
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
    const settings = { ...DEFAULTS, ...parsed } as AppSettings
    if (!parsed.onboarding && parsed.onboardingDone === true) {
      settings.onboarding = { ...DEFAULT_ONBOARDING_STATE, status: 'completed', lastMode: 'first' }
    } else if (parsed.onboarding && typeof parsed.onboarding === 'object') {
      settings.onboarding = { ...DEFAULT_ONBOARDING_STATE, ...(parsed.onboarding as Partial<AppSettings['onboarding']>) }
    }
    // Replace the previous Relay default while preserving any custom accent.
    if (settings.appearance.accent.toUpperCase() === '#CF5C36') {
      settings.appearance = { ...settings.appearance, accent: '#5B88B2' }
      this.db.prepare(`INSERT OR REPLACE INTO settings (key, value, schema_version) VALUES (?, ?, ?)`)
        .run('appearance', JSON.stringify(settings.appearance), CURRENT_RECORD_SCHEMA_VERSION)
    }
    return settings
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const normalizedPatch: Partial<AppSettings> = { ...patch }
    if (normalizedPatch.onboarding && normalizedPatch.onboardingDone === undefined) {
      normalizedPatch.onboardingDone = isFirstRunFinished(normalizedPatch.onboarding)
    }
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO settings (key, value, schema_version) VALUES (?, ?, ?)`)
    const tx = this.db.transaction((p: Partial<AppSettings>) => {
      for (const [k, v] of Object.entries(p)) {
        stmt.run(k, JSON.stringify(v), CURRENT_RECORD_SCHEMA_VERSION)
      }
    })
    tx(normalizedPatch)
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
  const { tags_json: rawTags, ...base } = row as RuleRow & { tags_json?: string }
  const rawNotificationOverride = (row as RuleRow & { notification_override?: unknown }).notification_override
  const actions = JSON.parse(row.actions as unknown as string) as unknown[]
  const onCloseActions = JSON.parse(row.on_close_actions as unknown as string) as unknown[]
  return {
    ...base,
    trigger: JSON.parse(row.trigger as unknown as string),
    additional_triggers: typeof row.additional_triggers === 'string' ? JSON.parse(row.additional_triggers) as RuleTrigger[] : row.additional_triggers ?? [],
    trigger_combination: row.trigger_combination ?? 'any',
    conditions: typeof row.conditions === 'string' ? JSON.parse(row.conditions) as RuleCondition[] : row.conditions ?? [],
    actions: actions.map((action) => ActionSchema.parse(action)),
    on_close_actions: onCloseActions.map((action) => ActionSchema.parse(action)),
    enabled: !!row.enabled,
    pinned: !!row.pinned,
    undo_when_closed: !!row.undo_when_closed,
    close_even_if_not_started: !!row.close_even_if_not_started,
    run_if_already_open: !!row.run_if_already_open,
    approval_mode: row.approval_mode ?? 'automatic',
    priority: row.priority ?? 0,
    notification_override: typeof rawNotificationOverride === 'string'
      ? JSON.parse(rawNotificationOverride) as NotificationOptions
      : (row.notification_override ?? null),
    hotkey: row.hotkey ?? '',
    folder_id: row.folder_id ?? null,
    tags: typeof rawTags === 'string' ? JSON.parse(rawTags) as string[] : row.tags ?? [],
    icon: row.icon ?? null,
    color: row.color ?? null
  }
}

function hydrateTemplateDefinition(input: unknown): RuleTemplateDefinition {
  const value = input as RuleTemplateDefinition
  return {
    ...value,
    additionalTriggers: value.additionalTriggers ?? [],
    triggerCombination: value.triggerCombination ?? 'any',
    conditions: value.conditions ?? [],
    actions: value.actions.map((action) => ActionSchema.parse(action)),
    onCloseActions: value.onCloseActions.map((action) => ActionSchema.parse(action))
  }
}

function hydrateMode(row: Omit<ModeRow, 'actions'> & { actions_json: string }): ModeRow {
  return { ...row, actions: (JSON.parse(row.actions_json) as unknown[]).map((action) => ActionSchema.parse(action)) }
}

function hydrateOwnedProcess(row: OwnedProcess & { args: string | string[] }): OwnedProcess {
  return { ...row, args: typeof row.args === 'string' ? JSON.parse(row.args) as string[] : row.args }
}

function hydrateUndoSnapshot(row: UndoSnapshot & { state_json: string }): UndoSnapshot {
  const { state_json, ...snapshot } = row
  return { ...snapshot, state: JSON.parse(state_json) as Record<string, unknown> }
}
