import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabaseAt, resetTestState } from '../../../../src/main/services/database.service'
import { ActivityRepository, ModeRepository } from '../../../../src/main/services/repositories.service'
import { ModesService } from '../../../../src/main/services/modes.service'
import type { ModeRow, RuleAction } from '../../../../src/shared/types/domain'

describe('durable modes and stacked state', () => {
  let repository: ModeRepository
  let activity: ActivityRepository
  let modes: ModesService
  let theme: string | undefined
  const undoTokens = new Map<string, { before: string | undefined; applied: string }>()

  beforeEach(() => {
    resetTestState()
    const database = openDatabaseAt(':memory:')
    repository = new ModeRepository(database)
    activity = new ActivityRepository(database)
    theme = undefined
    undoTokens.clear()
    modes = new ModesService(repository, activity, {
      apply: async (mode: ModeRow) => {
        const action = mode.actions[0] as Extract<RuleAction, { type: 'systemAction' }>
        const applied = String(action.value)
        undoTokens.set(mode.id, { before: theme, applied })
        theme = applied
        return true
      },
      undo: async (mode) => {
        const token = undoTokens.get(mode.id)
        if (token && theme === token.applied) theme = token.before
        undoTokens.delete(mode.id)
      }
    }, () => 'boot-test')
  })

  afterEach(() => closeDatabase())

  it('restores the preceding mode when a lower stack layer is removed', async () => {
    const dark = modes.create({ name: 'Dark', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }] })
    const light = modes.create({ name: 'Light', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'light' }] })
    expect(await modes.setActive(dark.id, true)).toBe(true)
    expect(await modes.setActive(light.id, true)).toBe(true)
    expect(theme).toBe('light')

    expect(await modes.setActive(dark.id, false)).toBe(true)
    expect(modes.activeIds()).toEqual([light.id])
    expect(theme).toBe('light')
    expect(await modes.setActive(light.id, false)).toBe(true)
    expect(theme).toBeUndefined()
  })

  it('rejects irreversible or non-setting actions and protects active definitions', async () => {
    expect(() => modes.create({ name: 'Unsafe', description: '', actions: [{ type: 'systemAction', operation: 'shutdown', countdownSeconds: 120 }] })).toThrow(/reversible/i)
    const mode = modes.create({ name: 'Safe', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }] })
    await modes.setActive(mode.id, true)
    expect(() => modes.update(mode.id, { name: 'Changed', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'light' }] })).toThrow(/active/i)
    expect(() => modes.delete(mode.id)).toThrow(/active/i)
  })

  it('records mode activation and deactivation in Activity', async () => {
    const mode = modes.create({ name: 'Focus', description: '', actions: [{ type: 'systemAction', operation: 'setTheme', value: 'dark' }] })
    await modes.setActive(mode.id, true)
    await modes.setActive(mode.id, false)
    const messages = activity.list(1, 20).entries.map((entry) => entry.message)
    expect(messages).toContain('Activated mode Focus.')
    expect(messages).toContain('Deactivated mode Focus; the remaining mode stack was restored in order.')
  })
})
