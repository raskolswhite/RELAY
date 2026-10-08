import Database from 'better-sqlite3'
import path from 'node:path'
import { app } from 'electron'
import { DB_FILE } from '../../shared/constants/app'

let db: Database.Database | null = null

export const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        trigger TEXT NOT NULL,
        actions TEXT NOT NULL,
        undo_when_closed INTEGER NOT NULL DEFAULT 0,
        reverse_close_mode TEXT NOT NULL DEFAULT 'graceful',
        close_even_if_not_started INTEGER NOT NULL DEFAULT 0,
        on_close_actions TEXT NOT NULL DEFAULT '[]',
        run_if_already_open INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual',
        source_ref TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        enabled_at INTEGER,
        active_since INTEGER,
        last_fired_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS owned_processes (
        rule_id TEXT NOT NULL,
        exe_name TEXT NOT NULL,
        exe_path TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        PRIMARY KEY (rule_id, exe_path, started_at)
      );
      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        rule_id TEXT,
        rule_name TEXT,
        event TEXT NOT NULL,
        action_type TEXT,
        result TEXT NOT NULL,
        message TEXT NOT NULL,
        suggested_fix TEXT,
        is_test INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS imported_files (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        kind TEXT NOT NULL,
        imported_at INTEGER NOT NULL,
        summary TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rules_deleted ON rules (deleted_at);
      CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity_log (ts);
      CREATE INDEX IF NOT EXISTS idx_owned_rule ON owned_processes (rule_id);
    `
  }
]

export function getDatabase(): Database.Database {
  if (db) return db
  const dir = app.getPath('userData')
  const file = path.join(dir, DB_FILE)
  db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

function migrate(database: Database.Database): void {
  const current = database.pragma('user_version', { simple: true }) as number
  for (const migration of MIGRATIONS) {
    if (migration.version > current) {
      database.transaction(() => {
        database.exec(migration.sql)
        database.pragma(`user_version = ${migration.version}`)
      })()
    }
  }
}

/** Close and null the handle (used in tests and on quit). */
export function closeDatabase(): void {
  if (db) {
    db.close()
    db = null
  }
}

/** Test-only: open an arbitrary file (used by :memory: unit tests). */
export function openDatabaseAt(file: string): Database.Database {
  db = new Database(file)
  db.pragma('journal_mode = WAL')
  migrate(db)
  return db
}

export function resetTestState(): void {
  db = null
}
