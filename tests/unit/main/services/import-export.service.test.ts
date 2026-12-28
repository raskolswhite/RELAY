import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, MIGRATIONS, openDatabaseAt, resetTestState } from '../../../../src/main/services/database.service'
import { ImportExportService } from '../../../../src/main/services/import-export.service'
import { ImportedFileRepository, RuleRepository, SettingsRepository, UserTemplateRepository } from '../../../../src/main/services/repositories.service'

const temporaryDirectories: string[] = []

function makeTemporaryDirectory(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-a1-'))
  temporaryDirectories.push(dir)
  return dir
}

afterEach(() => {
  closeDatabase()
  resetTestState()
  for (const dir of temporaryDirectories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('Relay persisted schema versions', () => {
  it('migrates a legacy version 1 Relay rules file and keeps its source intact', async () => {
    const dir = makeTemporaryDirectory()
    const legacyFile = path.join(dir, 'legacy.relay.json')
    const originalText = JSON.stringify({
      format: 'relay-rules',
      version: 1,
      rules: [
        {
          name: 'Browser companion',
          enabled: true,
          trigger: { type: 'appOpens', exeName: 'browser.exe', exePath: null, displayName: 'Browser' },
          actions: [{ type: 'notify', text: 'Browser opened' }],
          undoWhenClosed: false,
          reverseCloseMode: 'graceful',
          closeEvenIfNotStarted: false,
          onCloseActions: [],
          runIfAlreadyOpen: false
        }
      ]
    })
    writeFileSync(legacyFile, originalText, 'utf8')

    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const importedFiles = new ImportedFileRepository(db)
    const settings = new SettingsRepository(db)
    const importer = new ImportExportService(rules, importedFiles, path.join(dir, 'imports'), settings)
    const imported = await importer.importFile(legacyFile)

    expect(imported.createdRuleIds).toHaveLength(1)
    const rule = rules.get(imported.createdRuleIds[0])
    expect(rule).toMatchObject({
      schema_version: 18,
      name: 'Browser companion',
      enabled: false,
      trigger: { type: 'appOpens', exeName: 'browser.exe' },
      actions: [{ type: 'notify', text: 'Browser opened' }]
    })
    expect(imported.row).toMatchObject({ schema_version: 18, kind: 'relay', source_version: 1 })
    expect(readFileSync(imported.row.stored_path, 'utf8')).toBe(originalText)
    expect(db.pragma('user_version', { simple: true })).toBe(21)
    expect(settings.getAll().autoUpdateEnabled).toBe(false)
  })

  it('adds row schema versions to an existing version 3 database without losing rules', () => {
    const dir = makeTemporaryDirectory()
    const databasePath = path.join(dir, 'relay-v3.sqlite')
    const oldDatabase = new Database(databasePath)
    for (const migration of MIGRATIONS.filter(({ version }) => version <= 3)) {
      oldDatabase.exec(migration.sql)
      oldDatabase.pragma(`user_version = ${migration.version}`)
    }
    oldDatabase.prepare(`
      INSERT INTO rules (id, name, enabled, trigger, actions, created_at, updated_at)
      VALUES ('legacy-rule', 'Keep me', 0, ?, ?, 10, 10)
    `).run(
      JSON.stringify({ type: 'appOpens', exeName: 'editor.exe' }),
      JSON.stringify([{ type: 'notify', text: 'Preserved' }])
    )
    oldDatabase.prepare(`
      INSERT INTO owned_processes (rule_id, exe_name, exe_path, started_at)
      VALUES ('legacy-rule', 'player.exe', 'C:\\Apps\\player.exe', 20)
    `).run()
    oldDatabase.close()

    const upgraded = openDatabaseAt(databasePath)
    const rule = new RuleRepository(upgraded).get('legacy-rule')

    expect(upgraded.pragma('user_version', { simple: true })).toBe(21)
    expect(rule).toMatchObject({
      schema_version: 18,
      id: 'legacy-rule',
      name: 'Keep me',
      trigger: { type: 'appOpens', exeName: 'editor.exe' },
      actions: [{ type: 'notify', text: 'Preserved' }]
    })
    expect(upgraded.prepare(`SELECT schema_version, action_index, boot_id, args FROM owned_processes WHERE rule_id = 'legacy-rule'`).get()).toMatchObject({
      schema_version: 18,
      action_index: -1,
      boot_id: '',
      args: '[]'
    })
  })

  it('imports a reviewed pack with shared resources even when it contains no rules', async () => {
    const dir = makeTemporaryDirectory()
    const packPath = path.join(dir, 'groups-only.relaypack')
    writeFileSync(packPath, JSON.stringify({
      format: 'relaypack', version: 1,
      contents: {
        rules: [], modes: [], templates: [],
        appGroups: [{ id: 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901', name: 'Editors', selectors: [{ mode: 'name', pattern: 'editor.exe' }] }],
        userVariables: []
      }
    }), 'utf8')
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const importedFiles = new ImportedFileRepository(db)
    const settings = new SettingsRepository(db)
    const modes = { list: () => [], preview: () => undefined, create: () => undefined } as never
    const templates = new UserTemplateRepository(db)
    const importer = new ImportExportService(rules, importedFiles, path.join(dir, 'imports'), settings, undefined, { templates, modes }, db)
    const review = importer.reviewFile(packPath)

    expect(review.rules).toEqual([])
    expect(review.packSummary?.groups).toBe(1)
    const imported = await importer.importSelected(packPath, [], review.sha256)

    expect(imported.createdRuleIds).toEqual([])
    expect(imported.row.kind).toBe('relaypack')
    expect(settings.getAll().appGroups).toMatchObject([{ name: 'Editors' }])
  })

  it('shows network permission in import review and keeps imported webhook rules disabled', async () => {
    const dir = makeTemporaryDirectory()
    const relayPath = path.join(dir, 'webhook.relay.json')
    writeFileSync(relayPath, JSON.stringify({
      format: 'relay-rules', version: 10, schemaVersion: 10, appGroups: [], rules: [{
        schemaVersion: 10, name: 'Imported webhook', enabled: true,
        trigger: { type: 'appOpens', exeName: 'editor.exe' }, actions: [{ type: 'fileWebAction', operation: 'webhook', sourcePath: 'https://hooks.example.test/relay', method: 'POST', text: '{"event":"rule"}' }],
        undoWhenClosed: false, reverseCloseMode: 'graceful', closeEvenIfNotStarted: false,
        onCloseActions: [], runIfAlreadyOpen: false
      }]
    }), 'utf8')
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const importedFiles = new ImportedFileRepository(db)
    const settings = new SettingsRepository(db)
    const importer = new ImportExportService(rules, importedFiles, path.join(dir, 'imports'), settings)
    const review = importer.reviewFile(relayPath)

    expect(review.rules[0]).toMatchObject({ enabledByDefault: false })
    expect(review.rules[0].permissions.join(' ')).toContain('Uses network')
    const result = await importer.importSelected(relayPath, [0], review.sha256)
    expect(rules.get(result.createdRuleIds[0])).toMatchObject({ enabled: false, actions: [{ operation: 'webhook' }] })
  })

  it('exports current versioned rule fields and imports the complete trigger and condition set', async () => {
    const dir = makeTemporaryDirectory()
    const db = openDatabaseAt(':memory:')
    const rules = new RuleRepository(db)
    const importedFiles = new ImportedFileRepository(db)
    const settings = new SettingsRepository(db)
    const appGroupId = 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901'
    settings.update({ appGroups: [{ id: appGroupId, name: 'Editors', selectors: [{ mode: 'name', pattern: 'editor*.exe' }] }] })
    const rule = rules.create({
      name: 'Safe app',
      enabled: false,
      trigger: { type: 'appOpens', exeName: 'group.exe', match: { mode: 'group', pattern: appGroupId } },
      additionalTriggers: [{ type: 'appCloses', exeName: 'player.exe' }],
      triggerCombination: 'all',
      conditions: [{ type: 'wifi', connected: true, name: 'Office' }],
      actions: [
        { type: 'closeApp', exeName: 'group.exe', appGroupId, mode: 'graceful', runAsAdmin: false },
        { type: 'notify', title: 'Welcome {rule.name}', text: 'Editor opened' }
      ],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      approvalMode: 'ask',
      priority: 7,
      tags: ['work', 'daily'],
      source: 'manual'
    })
    const exportPath = path.join(dir, 'current.relay.json')
    const service = new ImportExportService(rules, importedFiles, path.join(dir, 'imports'), settings)
    service.exportRules([rule], exportPath)
    expect(JSON.parse(readFileSync(exportPath, 'utf8'))).toMatchObject({ version: 10, schemaVersion: 10, appGroups: [{ id: appGroupId }], rules: [{ schemaVersion: 10, hotkey: '', tags: ['work', 'daily'] }] })
    const imported = await service.importFile(exportPath)

    expect(imported.createdRuleIds).toHaveLength(1)
    expect(rules.get(imported.createdRuleIds[0])).toMatchObject({
      approval_mode: 'ask',
      priority: 7,
      tags: ['work', 'daily'],
      additional_triggers: [{ type: 'appCloses', exeName: 'player.exe' }],
      trigger: { type: 'appOpens', exeName: 'group.exe', match: { mode: 'group', pattern: appGroupId } },
      trigger_combination: 'all',
      conditions: [{ type: 'wifi', connected: true, name: 'Office' }],
      actions: [
        { type: 'closeApp', exeName: 'group.exe', appGroupId, mode: 'graceful', runAsAdmin: false },
        { type: 'notify', title: 'Welcome {rule.name}', text: 'Editor opened' }
      ]
    })
    expect(settings.getAll().appGroups).toHaveLength(1)
  })
})
