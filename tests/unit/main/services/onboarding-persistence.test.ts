import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../../../../src/main/services/database.service'
import { RuleRepository, SettingsRepository } from '../../../../src/main/services/repositories.service'
import { CURRENT_TOUR_VERSION } from '../../../../src/shared/onboarding/tour-config'

function createMemoryDb(): Database.Database {
  const db = new Database(':memory:')
  for (const migration of MIGRATIONS) {
    db.exec(migration.sql)
  }
  return db
}

describe('onboarding persistence in SettingsRepository', () => {
  const dbs: Database.Database[] = []

  afterEach(() => {
    while (dbs.length > 0) dbs.pop()?.close()
  })

  it('persists full onboarding state and keeps user rules intact when resetting tips', () => {
    const db = createMemoryDb()
    dbs.push(db)
    const settingsRepo = new SettingsRepository(db)
    const rulesRepo = new RuleRepository(db)

    const rule = rulesRepo.create({
      name: 'Keep me safe',
      enabled: true,
      trigger: { type: 'appOpens', exeName: 'notepad.exe', exePath: null, displayName: null },
      actions: [{ type: 'notify', text: 'Opened' }],
      undoWhenClosed: false,
      reverseCloseMode: 'graceful',
      closeEvenIfNotStarted: false,
      onCloseActions: [],
      runIfAlreadyOpen: false,
      source: 'manual'
    })

    const initial = settingsRepo.getAll()
    expect(initial.onboarding).toEqual({
      version: CURRENT_TOUR_VERSION,
      status: 'not_started',
      stepIndex: 0,
      seenHints: [],
      lastMode: null,
      completedAt: null,
      showTips: true
    })

    const saved = settingsRepo.update({
      onboarding: {
        version: CURRENT_TOUR_VERSION,
        status: 'completed',
        stepIndex: 0,
        seenHints: ['hint-dashboard-customize', 'hint-rules-bulk'],
        lastMode: 'first',
        completedAt: 1700000000000,
        showTips: true
      }
    })
    expect(saved.onboardingDone).toBe(true)
    expect(saved.onboarding.seenHints).toEqual(['hint-dashboard-customize', 'hint-rules-bulk'])

    // Resetting tips clears seenHints without touching saved rules
    const afterReset = settingsRepo.update({
      onboarding: { ...saved.onboarding, seenHints: [] }
    })
    expect(afterReset.onboarding.seenHints).toEqual([])
    expect(afterReset.onboarding.status).toBe('completed')
    expect(rulesRepo.get(rule.id)?.name).toBe('Keep me safe')
  })

  it('migrates legacy onboardingDone=true records to completed onboarding state', () => {
    const db = createMemoryDb()
    dbs.push(db)
    db.prepare(`INSERT OR REPLACE INTO settings (key, value, schema_version) VALUES ('onboardingDone', 'true', 1)`).run()

    const settingsRepo = new SettingsRepository(db)
    const settings = settingsRepo.getAll()
    expect(settings.onboardingDone).toBe(true)
    expect(settings.onboarding.status).toBe('completed')
    expect(settings.onboarding.version).toBe(CURRENT_TOUR_VERSION)
  })
})
