import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabaseAt, resetTestState } from '../../../../src/main/services/database.service'
import { BackupService } from '../../../../src/main/services/backup.service'
import { RuleRepository, SettingsRepository } from '../../../../src/main/services/repositories.service'

const temporaryDirectories: string[] = []

function makeTemporaryDirectory(): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'relay-phase-g-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  closeDatabase()
  resetTestState()
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('Phase G persisted controls', () => {
  it('records rule history and restores a previous version', () => {
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const rule = rules.create({
      name: 'Original name', enabled: false, trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'notify', text: 'original' }], undoWhenClosed: false,
      reverseCloseMode: 'graceful', closeEvenIfNotStarted: false, onCloseActions: [],
      runIfAlreadyOpen: false, source: 'manual'
    })

    rules.update(rule.id, { name: 'Edited name', tags: ['changed'] })
    const history = rules.history(rule.id)
    expect(history).toHaveLength(1)
    expect(history[0].snapshot).toMatchObject({ name: 'Original name' })
    expect(rules.restoreHistory(rule.id, history[0].id)).toMatchObject({ name: 'Original name', actions: [{ text: 'original' }] })
  })

  it('creates a readable SQLite backup before a risky change', async () => {
    const directory = makeTemporaryDirectory()
    const db = openDatabaseAt(':memory:')
    const settings = new SettingsRepository(db)
    settings.update({ language: 'es' })
    const backupPath = await new BackupService(db, directory).create('bulk-change')

    expect(existsSync(backupPath)).toBe(true)
    expect(statSync(backupPath).size).toBeGreaterThan(0)
  })

  it('keeps network permissions disabled in fresh settings', () => {
    const settings = new SettingsRepository(openDatabaseAt(':memory:')).getAll()
    expect(settings).toMatchObject({ apiEnabled: false, apiToken: null, webhookEnabled: false })
  })
})
