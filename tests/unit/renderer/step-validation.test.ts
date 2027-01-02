import { describe, expect, it } from 'vitest'
import { DEFAULT_STATE } from '../../../src/renderer/features/builder/rule-builder-types'
import {
  validateActionsStep,
  validateCanNavigateToStep,
  validateGuardsStep,
  validatePolishStep,
  validateTriggerStep
} from '../../../src/renderer/features/builder/step-validation'

describe('rule builder step validation', () => {
  it('blocks appOpens and appCloses triggers until a valid app is chosen', () => {
    expect(validateTriggerStep({ type: 'appOpens', exeName: '' }).valid).toBe(false)
    expect(validateTriggerStep({ type: 'appCloses', exeName: '   ' }).valid).toBe(false)
    expect(validateTriggerStep({ type: 'appOpens', exeName: 'notepad' }).valid).toBe(false)
    expect(validateTriggerStep({ type: 'appOpens', exeName: 'notepad.exe' }).valid).toBe(true)
    expect(validateTriggerStep({ type: 'appCloses', exeName: 'discord.exe' }).valid).toBe(true)
  })

  it('blocks fileEvent and pluginEvent triggers until required fields are filled', () => {
    expect(validateTriggerStep({
      type: 'fileEvent',
      folderPath: '',
      events: ['created'],
      pattern: '*',
      recursive: true,
      stableForSeconds: 0,
      ignoreTemporary: true
    }).valid).toBe(false)
    expect(validateTriggerStep({
      type: 'pluginEvent',
      pluginId: '',
      triggerId: ''
    }).valid).toBe(false)
  })

  it('blocks actions step when empty or when a startApp/closeApp step has no app', () => {
    expect(validateActionsStep([]).valid).toBe(false)
    expect(validateActionsStep([
      { type: 'startApp', exePath: '', args: '', windowMode: 'normal', runAsAdmin: false }
    ]).valid).toBe(false)
    expect(validateActionsStep([
      { type: 'closeApp', exeName: '', mode: 'graceful', runAsAdmin: false }
    ]).valid).toBe(false)
    expect(validateActionsStep([
      { type: 'closeApp', exeName: 'chrome.exe', mode: 'graceful', runAsAdmin: false }
    ]).valid).toBe(true)
  })

  it('prevents skipping ahead past incomplete required steps in the stepper rail', () => {
    const blocked = validateCanNavigateToStep('trigger', 'review', DEFAULT_STATE)
    expect(blocked.valid).toBe(false)
    expect(blocked.blockingStep).toBe('trigger')

    const withTrigger = {
      ...DEFAULT_STATE,
      trigger: { type: 'appOpens' as const, exeName: 'code.exe', exePath: 'C:\\Code.exe', displayName: 'VS Code' }
    }
    const blockedAtActions = validateCanNavigateToStep('trigger', 'review', withTrigger)
    expect(blockedAtActions.valid).toBe(false)
    expect(blockedAtActions.blockingStep).toBe('actions')

    // Going backwards is always allowed
    expect(validateCanNavigateToStep('actions', 'trigger', withTrigger).valid).toBe(true)
  })

  it('validates optional guards and on-close actions when entries exist', () => {
    expect(validateGuardsStep(DEFAULT_STATE).valid).toBe(true)
    expect(validateGuardsStep({
      ...DEFAULT_STATE,
      conditions: [{ type: 'modeActive', modeId: '' }]
    }).valid).toBe(false)
    expect(validatePolishStep({
      ...DEFAULT_STATE,
      onCloseActions: [{ type: 'startApp', exePath: '', args: '', windowMode: 'normal', runAsAdmin: false }]
    }).valid).toBe(false)
  })
})
