import { describe, expect, it } from 'vitest'
import { automationRegistry } from '../../../../src/main/services/actions.service'
import { registerBuiltinTriggers } from '../../../../src/main/services/engine.service'
import { BUILDER_ACTION_EDITORS, BUILDER_CONDITION_EDITORS, BUILDER_TRIGGER_EDITORS } from '../../../../src/renderer/features/builder/editor-coverage'

describe('builder coverage', () => {
  it('has an editor entry for every registered trigger, condition, and action', () => {
    registerBuiltinTriggers()
    expect(Object.keys(BUILDER_ACTION_EDITORS).sort()).toEqual(automationRegistry.actions.list().map(({ type }) => type).sort())
    expect(Object.keys(BUILDER_TRIGGER_EDITORS).sort()).toEqual(automationRegistry.triggers.list().map(({ type }) => type).sort())
    expect(Object.keys(BUILDER_CONDITION_EDITORS).sort()).toEqual(automationRegistry.conditions.list().map(({ type }) => type).sort())
  })
})
