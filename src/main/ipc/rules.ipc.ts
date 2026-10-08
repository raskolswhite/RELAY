import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { RuleRow } from '../../shared/types/domain'
import type { RuleRepository } from '../services/repositories.service'
import type { Engine } from '../services/engine.service'
import { validate, ok, fail, send, UNDO_SECONDS } from './handlers.util'

interface RulesIpcDeps {
  rules: RuleRepository
  engine: Engine
  onRuleEnabled: (rule: RuleRow) => void
  onRuleCreated: (rule: RuleRow) => void
}

export function registerRulesIpcHandlers(deps: RulesIpcDeps): void {
  const { rules, engine } = deps

  ipcMain.handle(IPC.RULES_LIST, () => {
    try {
      return ok(rules.list())
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_GET, (_e, id: string) => {
    try {
      return ok(rules.get(validate<string>(IPC.RULES_GET, id)) ?? null)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_CREATE, (_e, input: unknown) => {
    try {
      const data = validate(IPC.RULES_CREATE, input)
      const rule = rules.create({ ...(data as object), source: 'manual', sourceRef: null } as never)
      deps.onRuleCreated(rule)
      return ok(rule)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_UPDATE, (_e, input: unknown) => {
    try {
      const { id, patch } = validate<{ id: string; patch: Record<string, unknown> }>(IPC.RULES_UPDATE, input)
      const existing = rules.get(id)
      if (!existing) throw new Error('Rule not found')
      rules.update(id, patch as never)
      const updated = rules.get(id)!
      const cycle = engine.checkLoopOnSave(updated, rules.list())
      if (cycle) {
        rules.update(id, {
          name: existing.name,
          trigger: existing.trigger,
          actions: existing.actions,
          undoWhenClosed: existing.undo_when_closed,
          reverseCloseMode: existing.reverse_close_mode,
          closeEvenIfNotStarted: existing.close_even_if_not_started,
          onCloseActions: existing.on_close_actions,
          runIfAlreadyOpen: existing.run_if_already_open,
          enabled: existing.enabled
        } as never)
        throw new Error(`Saving this rule would create a loop: ${cycle}`)
      }
      if (!updated.enabled) rules.update(id, { activeSince: null })
      return ok(rules.get(id))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      rules.softDelete(id)
      return ok({ undoDeadlineSec: UNDO_SECONDS, ruleName: rule.name })
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE_UNDO, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE_UNDO, input)
      rules.restore(id)
      const restored = rules.get(id)
      if (restored) send(IPC.EVENT_UNDO_DELETE, { ruleId: id, ruleName: restored.name })
      return ok(restored)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_SET_ENABLED, (_e, input: unknown) => {
    try {
      const { id, enabled } = validate<{ id: string; enabled: boolean }>(IPC.RULES_SET_ENABLED, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      if (enabled) {
        const cycle = engine.checkLoopOnSave({ ...rule, enabled: true }, rules.list())
        if (cycle) throw new Error(`This rule can't be enabled because it would create a loop: ${cycle}`)
      }
      rules.update(id, { enabled, status: 'ok', enabledAt: enabled ? Date.now() : null, activeSince: null })
      const updated = rules.get(id)!
      if (enabled) deps.onRuleEnabled(updated)
      return ok(updated)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_TEST, (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_TEST, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      void engine.getRunner().run(rule, `Test run of ${rule.name}`, true)
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })
}