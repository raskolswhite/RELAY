import { describe, expect, it } from 'vitest'
import { BUILT_IN_TEMPLATES, createBuiltInActivation } from '../../../src/shared/registries/builtin-templates'
import { evaluateTemplateRequirements } from '../../../src/main/services/template-requirements.service'
import { RuleSchema, ActionSchema } from '../../../src/shared/ipc/schemas'

describe('built-in templates and activation requirements', () => {
  it('ships all twenty unique templates and supports every typed slot', () => {
    expect(BUILT_IN_TEMPLATES).toHaveLength(20)
    expect(new Set(BUILT_IN_TEMPLATES.map((item) => item.id)).size).toBe(20)
    const types = new Set(BUILT_IN_TEMPLATES.flatMap((item) => item.slots.map((slot) => slot.type)))
    expect([...types].sort()).toEqual(['app', 'appGroup', 'number', 'path', 'time'])
  })

  it('builds schema-valid activations for all twenty templates from typed slot values', () => {
    for (const template of BUILT_IN_TEMPLATES) {
      const values = Object.fromEntries(template.slots.map((slot) => [
        slot.id,
        slot.type === 'app' ? 'C:\\Apps\\Example.exe'
          : slot.type === 'appGroup' ? 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901'
            : slot.type === 'number' ? slot.defaultValue ?? 20
              : slot.type === 'time' ? slot.defaultValue ?? '08:30'
                : 'C:\\Relay\\output.log'
      ]))
      const selected = template.choices.filter((choice) => choice.enabled).map((choice) => choice.id)
      const choices = selected.length ? selected : [template.choices[0].id]
      const activation = createBuiltInActivation(template.id, values, choices, 'ask')
      if (activation.target === 'rule') {
        const parsed = RuleSchema.safeParse(activation.rule)
        expect(parsed.success, template.id).toBe(true)
        for (const action of activation.rule.actions) expect(ActionSchema.safeParse(action).success, `${template.id} action`).toBe(true)
      } else {
        for (const action of activation.mode.actions) expect(ActionSchema.safeParse(action).success, `${template.id} mode action`).toBe(true)
      }
    }
  })

  it('applies toggled actions and defaults automation to Ask First', () => {
    const reminder = createBuiltInActivation('work-start', { time: '09:15' }, ['reminder'], 'ask')
    expect(reminder.target).toBe('rule')
    if (reminder.target === 'rule') expect(reminder.rule).toMatchObject({ enabled: true, approvalMode: 'ask', trigger: { mode: 'daily', time: '09:15' } })
    expect(() => createBuiltInActivation('work-start', {}, ['reminder'], 'ask')).toThrow(/time/i)
  })

  it('leaves shutdown disabled unless the user explicitly turns it on', () => {
    const template = BUILT_IN_TEMPLATES.find((item) => item.id === 'shutdown-after-heavy-task')!
    expect(template.defaultActions.find((choice) => choice.id === 'shutdown')?.enabled).toBe(false)
    expect(() => createBuiltInActivation(template.id, { app: 'C:\\Apps\\Task.exe' }, [], 'ask')).toThrow(/at least one action/i)
    const enabled = createBuiltInActivation(template.id, { app: 'C:\\Apps\\Task.exe' }, ['shutdown'], 'ask')
    expect(enabled.target === 'rule' && enabled.rule.approvalMode).toBe('ask')
  })

  it('explains unmet device requirements and allows them when available', () => {
    expect(evaluateTemplateRequirements(['battery', 'wifi'], { battery: false, wifi: true, administrator: true })).toEqual({
      available: false,
      reasons: { battery: 'A supported battery was not detected.' }
    })
    expect(evaluateTemplateRequirements(['battery', 'wifi'], { battery: true, wifi: true, administrator: false })).toEqual({ available: true, reasons: {} })
  })
})
