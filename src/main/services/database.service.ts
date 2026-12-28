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
  },
  {
    version: 2,
    sql: `
      ALTER TABLE rules ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE rules ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
    `
  },
  {
    version: 3,
    sql: `
      CREATE TABLE IF NOT EXISTS user_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        definition_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_templates_created ON user_templates (created_at DESC);
    `
  },
  {
    version: 4,
    sql: `
      -- A row schema version lets future data migrations be applied per record,
      -- while the database user_version continues to track table migrations.
      ALTER TABLE rules ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE owned_processes ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE activity_log ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE imported_files ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE imported_files ADD COLUMN source_version INTEGER;
      ALTER TABLE settings ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE user_templates ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
    `
  },
  {
    version: 5,
    sql: `
      ALTER TABLE rules ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE rules ADD COLUMN approval_mode TEXT NOT NULL DEFAULT 'automatic';
      ALTER TABLE rules ADD COLUMN notification_override TEXT;
      ALTER TABLE owned_processes ADD COLUMN args TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE owned_processes ADD COLUMN window_mode TEXT NOT NULL DEFAULT 'normal';
      ALTER TABLE owned_processes ADD COLUMN boot_id TEXT NOT NULL DEFAULT '';
      CREATE TABLE undo_snapshots (
        id TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL DEFAULT 3,
        rule_id TEXT NOT NULL,
        action_index INTEGER NOT NULL,
        action_type TEXT NOT NULL,
        captured_at INTEGER NOT NULL,
        boot_id TEXT NOT NULL,
        state_json TEXT NOT NULL
      );
      CREATE INDEX idx_undo_snapshots_rule ON undo_snapshots (rule_id, captured_at);
      CREATE TABLE ask_suppressions (
        app_key TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 3
      );
      UPDATE rules SET schema_version = 2;
      UPDATE owned_processes SET schema_version = 2;
      UPDATE activity_log SET schema_version = 2;
      UPDATE imported_files SET schema_version = 2;
      UPDATE settings SET schema_version = 2;
      UPDATE user_templates SET schema_version = 2;
    `
  },
  {
    version: 6,
    sql: `
      ALTER TABLE owned_processes ADD COLUMN action_index INTEGER NOT NULL DEFAULT -1;
      UPDATE rules SET schema_version = 3;
      UPDATE owned_processes SET schema_version = 3;
      UPDATE activity_log SET schema_version = 3;
      UPDATE imported_files SET schema_version = 3;
      UPDATE settings SET schema_version = 3;
      UPDATE user_templates SET schema_version = 3;
      UPDATE undo_snapshots SET schema_version = 3;
      UPDATE ask_suppressions SET schema_version = 3;
    `
  },
  {
    version: 7,
    sql: `
      -- C1 adds typed argv, working directory, and window mode to program actions.
      -- Hydration also normalizes legacy JSON lazily so the original command text
      -- remains recoverable from backups and archived exports.
      UPDATE rules SET schema_version = 4;
      UPDATE owned_processes SET schema_version = 4;
      UPDATE activity_log SET schema_version = 4;
      UPDATE imported_files SET schema_version = 4;
      UPDATE settings SET schema_version = 4;
      UPDATE user_templates SET schema_version = 4;
      UPDATE undo_snapshots SET schema_version = 4;
      UPDATE ask_suppressions SET schema_version = 4;
    `
  },
  {
    version: 8,
    sql: `
      -- D1/D3 add optional app selectors, minimum-open duration, and cooldown
      -- fields inside the persisted trigger JSON. Existing records retain their
      -- behavior because the new trigger properties are optional.
      UPDATE rules SET schema_version = 5;
      UPDATE owned_processes SET schema_version = 5;
      UPDATE activity_log SET schema_version = 5;
      UPDATE imported_files SET schema_version = 5;
      UPDATE settings SET schema_version = 5;
      UPDATE user_templates SET schema_version = 5;
      UPDATE undo_snapshots SET schema_version = 5;
      UPDATE ask_suppressions SET schema_version = 5;
    `
  },
  {
    version: 9,
    sql: `
      -- D2 stores additional trigger definitions and their fire-time conditions.
      ALTER TABLE rules ADD COLUMN additional_triggers TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE rules ADD COLUMN trigger_combination TEXT NOT NULL DEFAULT 'any';
      ALTER TABLE rules ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]';
      UPDATE rules SET schema_version = 6;
      UPDATE owned_processes SET schema_version = 6;
      UPDATE activity_log SET schema_version = 6;
      UPDATE imported_files SET schema_version = 6;
      UPDATE settings SET schema_version = 6;
      UPDATE user_templates SET schema_version = 6;
      UPDATE undo_snapshots SET schema_version = 6;
      UPDATE ask_suppressions SET schema_version = 6;
    `
  },
  {
    version: 10,
    sql: `
      -- D5/D6 add optional system and file trigger variants inside existing rule JSON.
      -- No columns change; rows are tagged with the current persisted contract version.
      UPDATE rules SET schema_version = 7;
      UPDATE owned_processes SET schema_version = 7;
      UPDATE activity_log SET schema_version = 7;
      UPDATE imported_files SET schema_version = 7;
      UPDATE settings SET schema_version = 7;
      UPDATE user_templates SET schema_version = 7;
      UPDATE undo_snapshots SET schema_version = 7;
      UPDATE ask_suppressions SET schema_version = 7;
    `
  },
  {
    version: 11,
    sql: `
      -- D7 stores each rule's optional global hotkey beside the rule record.
      ALTER TABLE rules ADD COLUMN hotkey TEXT NOT NULL DEFAULT '';
      UPDATE rules SET schema_version = 8;
      UPDATE owned_processes SET schema_version = 8;
      UPDATE activity_log SET schema_version = 8;
      UPDATE imported_files SET schema_version = 8;
      UPDATE settings SET schema_version = 8;
      UPDATE user_templates SET schema_version = 8;
      UPDATE undo_snapshots SET schema_version = 8;
      UPDATE ask_suppressions SET schema_version = 8;
    `
  },
  {
    version: 12,
    sql: `
      -- D1 adds app-group definitions to settings; older settings use an empty group list.
      UPDATE rules SET schema_version = 9;
      UPDATE owned_processes SET schema_version = 9;
      UPDATE activity_log SET schema_version = 9;
      UPDATE imported_files SET schema_version = 9;
      UPDATE settings SET schema_version = 9;
      UPDATE user_templates SET schema_version = 9;
      UPDATE undo_snapshots SET schema_version = 9;
      UPDATE ask_suppressions SET schema_version = 9;
    `
  },
  {
    version: 13,
    sql: `
      -- E1-E6 add registered action shapes inside rule JSON; older records remain valid.
      UPDATE rules SET schema_version = 10;
      UPDATE owned_processes SET schema_version = 10;
      UPDATE activity_log SET schema_version = 10;
      UPDATE imported_files SET schema_version = 10;
      UPDATE settings SET schema_version = 10;
      UPDATE user_templates SET schema_version = 10;
      UPDATE undo_snapshots SET schema_version = 10;
      UPDATE ask_suppressions SET schema_version = 10;
    `
  },
  {
    version: 14,
    sql: `
      CREATE TABLE modes (
        id TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL DEFAULT 11,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        actions_json TEXT NOT NULL,
        source_template_id TEXT,
        hotkey TEXT NOT NULL DEFAULT '',
        active_order INTEGER,
        active_boot_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_modes_name ON modes (name COLLATE NOCASE);
      CREATE INDEX idx_modes_active_order ON modes (active_order);
      UPDATE rules SET schema_version = 11;
      UPDATE owned_processes SET schema_version = 11;
      UPDATE activity_log SET schema_version = 11;
      UPDATE imported_files SET schema_version = 11;
      UPDATE settings SET schema_version = 11;
      UPDATE user_templates SET schema_version = 11;
      UPDATE undo_snapshots SET schema_version = 11;
      UPDATE ask_suppressions SET schema_version = 11;
    `
  },
  {
    version: 15,
    sql: `
      -- G1/G9 add optional organization and visual metadata to rules.
      ALTER TABLE rules ADD COLUMN folder_id TEXT;
      ALTER TABLE rules ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE rules ADD COLUMN icon TEXT;
      ALTER TABLE rules ADD COLUMN color TEXT;
      CREATE INDEX idx_rules_folder ON rules (folder_id, sort_order);
      UPDATE rules SET schema_version = 12;
      UPDATE owned_processes SET schema_version = 12;
      UPDATE activity_log SET schema_version = 12;
      UPDATE imported_files SET schema_version = 12;
      UPDATE settings SET schema_version = 12;
      UPDATE user_templates SET schema_version = 12;
      UPDATE undo_snapshots SET schema_version = 12;
      UPDATE ask_suppressions SET schema_version = 12;
      UPDATE modes SET schema_version = 12;
    `
  },
  {
    version: 16,
    sql: `
      -- G3/G4 store measured rule-run time for health metrics and activity export.
      ALTER TABLE activity_log ADD COLUMN duration_ms INTEGER;
      UPDATE activity_log SET schema_version = 13;
      UPDATE rules SET schema_version = 13;
      UPDATE owned_processes SET schema_version = 13;
      UPDATE imported_files SET schema_version = 13;
      UPDATE settings SET schema_version = 13;
      UPDATE user_templates SET schema_version = 13;
      UPDATE undo_snapshots SET schema_version = 13;
      UPDATE ask_suppressions SET schema_version = 13;
      UPDATE modes SET schema_version = 13;
    `
  },
  {
    version: 17,
    sql: `
      -- G4 keeps command output and process exit codes as structured activity evidence.
      ALTER TABLE activity_log ADD COLUMN output TEXT;
      ALTER TABLE activity_log ADD COLUMN exit_code INTEGER;
      UPDATE activity_log SET schema_version = 14;
      UPDATE rules SET schema_version = 14;
      UPDATE owned_processes SET schema_version = 14;
      UPDATE imported_files SET schema_version = 14;
      UPDATE settings SET schema_version = 14;
      UPDATE user_templates SET schema_version = 14;
      UPDATE undo_snapshots SET schema_version = 14;
      UPDATE ask_suppressions SET schema_version = 14;
      UPDATE modes SET schema_version = 14;
    `
  },
  {
    version: 18,
    sql: `
      CREATE TABLE rule_history (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        saved_at INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        schema_version INTEGER NOT NULL
      );
      CREATE INDEX idx_rule_history_saved ON rule_history (rule_id, saved_at DESC);
      UPDATE activity_log SET schema_version = 15;
      UPDATE rules SET schema_version = 15;
      UPDATE owned_processes SET schema_version = 15;
      UPDATE imported_files SET schema_version = 15;
      UPDATE settings SET schema_version = 15;
      UPDATE user_templates SET schema_version = 15;
      UPDATE undo_snapshots SET schema_version = 15;
      UPDATE ask_suppressions SET schema_version = 15;
      UPDATE modes SET schema_version = 15;
    `
  },
  {
    version: 19,
    sql: `
      -- G10 adds a persisted random token for the opt-in loopback API.
      UPDATE activity_log SET schema_version = 16;
      UPDATE rules SET schema_version = 16;
      UPDATE owned_processes SET schema_version = 16;
      UPDATE imported_files SET schema_version = 16;
      UPDATE settings SET schema_version = 16;
      UPDATE user_templates SET schema_version = 16;
      UPDATE undo_snapshots SET schema_version = 16;
      UPDATE ask_suppressions SET schema_version = 16;
      UPDATE modes SET schema_version = 16;
    `
  },
  {
    version: 20,
    sql: `
      -- G10 stores the opt-in webhook setting and its request method in versioned settings/rules.
      UPDATE activity_log SET schema_version = 17;
      UPDATE rules SET schema_version = 17;
      UPDATE owned_processes SET schema_version = 17;
      UPDATE imported_files SET schema_version = 17;
      UPDATE settings SET schema_version = 17;
      UPDATE user_templates SET schema_version = 17;
      UPDATE undo_snapshots SET schema_version = 17;
      UPDATE ask_suppressions SET schema_version = 17;
      UPDATE modes SET schema_version = 17;
    `
  },
  {
    version: 21,
    sql: `
      -- H3 adds a user-controlled update opt-in. Existing installs remain opted out.
      INSERT OR IGNORE INTO settings (key, value, schema_version) VALUES ('autoUpdateEnabled', 'false', 18);
      UPDATE activity_log SET schema_version = 18;
      UPDATE rules SET schema_version = 18;
      UPDATE owned_processes SET schema_version = 18;
      UPDATE imported_files SET schema_version = 18;
      UPDATE settings SET schema_version = 18;
      UPDATE user_templates SET schema_version = 18;
      UPDATE undo_snapshots SET schema_version = 18;
      UPDATE ask_suppressions SET schema_version = 18;
      UPDATE modes SET schema_version = 18;
      UPDATE rule_history SET schema_version = 18;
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
