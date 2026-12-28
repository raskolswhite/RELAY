import { describe, expect, it } from 'vitest'
import { resolveActionVariables, validateActionVariables, type VariableContext } from '../../../../src/main/services/variables.service'
import type { RuleAction } from '../../../../src/shared/types/domain'

describe('action placeholder parsing', () => {
  it('preserves GUID braces in a Windows program path and still rejects unknown named placeholders', () => {
    const path = 'C:\\Users\\sandbox.{081670d4-c2c7-492b-9111-9aefb8194658}\\script.ps1'
    const action: RuleAction = { type: 'runCommand', exePath: path, args: [], windowMode: 'normal', runAsAdmin: false }
    const context: VariableContext = { 'trigger.app': 'editor.exe', 'trigger.time': 'now', 'rule.name': 'Rule' }

    expect(validateActionVariables([action], [])).toEqual([])
    expect(resolveActionVariables(action, [], context)).toMatchObject({ exePath: path })
    expect(validateActionVariables([{ ...action, exePath: 'C:\\Apps\\{missing.path}\\script.ps1' }], [])).toEqual([
      'Action 1 exePath: unknown placeholder {missing.path}'
    ])
  })

  it('keeps recognized SendKeys key names literal while resolving configured variables', () => {
    const action: RuleAction = { type: 'promptAction', operation: 'sendKeys', text: '{ENTER}{TAB}{F5}', inputEnabled: true }
    const context: VariableContext = { 'trigger.app': 'editor.exe', 'trigger.time': 'now', 'rule.name': 'Rule' }

    expect(validateActionVariables([action], [])).toEqual([])
    expect(resolveActionVariables(action, [], context)).toMatchObject({ text: '{ENTER}{TAB}{F5}' })
    expect(validateActionVariables([{ ...action, text: '{MISSING}' }], [])).toEqual([
      'Action 1 text: unknown placeholder {MISSING}'
    ])
  })
})
