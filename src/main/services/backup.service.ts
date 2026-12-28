import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'

/** SQLite-consistent rolling backups created immediately before risky writes. */
export class BackupService {
  private serial = Promise.resolve()

  constructor(private readonly database: Database.Database, private readonly directory: string, private readonly keep = 20) {
    mkdirSync(directory, { recursive: true })
  }

  create(reason: 'import' | 'bulk-change' | 'settings-import' | 'pack-import'): Promise<string> {
    const operation = this.serial.then(async () => {
      mkdirSync(this.directory, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const destination = path.join(this.directory, `relay-before-${reason}-${stamp}.sqlite`)
      await this.database.backup(destination)
      this.prune()
      return destination
    })
    this.serial = operation.then(() => undefined, () => undefined)
    return operation
  }

  private prune(): void {
    const backups = readdirSync(this.directory)
      .filter((name) => name.startsWith('relay-before-') && name.endsWith('.sqlite'))
      .map((name) => ({ name, modified: statSync(path.join(this.directory, name)).mtimeMs }))
      .sort((left, right) => right.modified - left.modified)
    for (const entry of backups.slice(this.keep)) unlinkSync(path.join(this.directory, entry.name))
  }
}
