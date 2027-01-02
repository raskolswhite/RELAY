import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc/contract'
import type { RulePreview, RulePreviewInput } from '../../shared/ipc/contract'
import { CURRENT_RECORD_SCHEMA_VERSION, type AppGroup, type RuleAction, type RuleCondition, type RuleRow, type RuleTrigger, type UserVariable } from '../../shared/types/domain'
import { automationRegistry } from '../services/actions.service'
import type { RuleRepository, SettingsRepository } from '../services/repositories.service'
import type { Engine } from '../services/engine.service'
import { validate, ok, fail, send, UNDO_SECONDS } from './handlers.util'
import { availableBuiltinsForTriggers, validateActionVariables, resolveActionVariables, createVariableContext } from '../services/variables.service'
import { findRuleConflicts, type RuleConflict } from '../services/conflicts.service'
import { detectCycle } from '../utils/loop-guard'
import { summarizePermissions } from '../services/safety.service'
import { describeCondition, registerBuiltinConditions } from '../services/conditions.service'
import type { RuleShortcutTarget } from '../services/rule-shortcuts.service'

registerBuiltinConditions(automationRegistry.conditions)

interface RulesIpcDeps {
  rules: RuleRepository
  settings: SettingsRepository
  engine: Engine
  onRuleEnabled: (rule: RuleRow) => void | Promise<void>
  onRuleCreated: (rule: RuleRow) => void | Promise<void>
  confirmConflicts: (conflicts: RuleConflict[]) => Promise<boolean>
  refreshHotkeys: () => void
  createShortcut: (rule: RuleRow, target: RuleShortcutTarget) => Promise<string>
  beforeBulkChange?: () => Promise<unknown>
}

export function registerRulesIpcHandlers(deps: RulesIpcDeps): void {
  const { rules, settings, engine } = deps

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

  ipcMain.handle(IPC.RULES_HISTORY, (_e, id: string) => {
    try { return ok(rules.history(validate<string>(IPC.RULES_HISTORY, id))) } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.RULES_HISTORY_RESTORE, async (_e, input: unknown) => {
    try {
      const { id, historyId } = validate<{ id: string; historyId: string }>(IPC.RULES_HISTORY_RESTORE, input)
      const restored = rules.restoreHistory(id, historyId)
      if (restored) { await engine.refreshRuleSubscriptions(); deps.refreshHotkeys() }
      return ok(restored)
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.RULES_CREATE, async (_e, input: unknown) => {
    try {
      const data = validate<Record<string, unknown>>(IPC.RULES_CREATE, input)
      const { source = 'manual', sourceRef = null, ...ruleData } = data
      validateFolderReference(ruleData.folderId as string | null | undefined, settings.getAll().ruleFolders)
      validateAppGroupReferences(
        [ruleData.trigger as RuleTrigger, ...(ruleData.additionalTriggers as RuleTrigger[] ?? [])],
        ruleData.conditions as RuleCondition[] ?? [],
        settings.getAll().appGroups,
        [...ruleData.actions as RuleAction[], ...ruleData.onCloseActions as RuleAction[]]
      )
      validateRulePlaceholders(
        [...ruleData.actions as RuleAction[], ...ruleData.onCloseActions as RuleAction[]],
        settings.getAll().userVariables,
        [ruleData.trigger as RuleTrigger, ...(ruleData.additionalTriggers as RuleTrigger[] ?? [])]
      )
      const conflicts = findRuleConflicts({ actions: [...ruleData.actions as RuleAction[], ...ruleData.onCloseActions as RuleAction[]] }, rules.list())
      if (conflicts.length && !await deps.confirmConflicts(conflicts)) throw new Error('Saving the rule was canceled after reviewing its conflicts.')
      const cycle = detectCycle([...rules.list(), makeCandidateRule(ruleData)])
      if (cycle) throw new Error(`Saving this rule would create a loop: ${cycle.description}`)
      const rule = rules.create({ ...ruleData, source, sourceRef } as never)
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      await deps.onRuleCreated(rule)
      return ok(rule)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_UPDATE, async (_e, input: unknown) => {
    try {
      const { id, patch } = validate<{ id: string; patch: Record<string, unknown> }>(IPC.RULES_UPDATE, input)
      const existing = rules.get(id)
      if (!existing) throw new Error('Rule not found')
      if ('folderId' in patch) validateFolderReference(patch.folderId as string | null | undefined, settings.getAll().ruleFolders)
      const candidateActions = (patch.actions as RuleAction[] | undefined) ?? existing.actions
      const candidateOnClose = (patch.onCloseActions as RuleAction[] | undefined) ?? existing.on_close_actions
      const candidateTrigger = (patch.trigger as RuleRow['trigger'] | undefined) ?? existing.trigger
      validateAppGroupReferences(
        [candidateTrigger, ...((patch.additionalTriggers as RuleTrigger[] | undefined) ?? existing.additional_triggers ?? [])],
        (patch.conditions as RuleCondition[] | undefined) ?? existing.conditions ?? [],
        settings.getAll().appGroups,
        [...candidateActions, ...candidateOnClose]
      )
      validateRulePlaceholders(
        [...candidateActions, ...candidateOnClose],
        settings.getAll().userVariables,
        [candidateTrigger, ...((patch.additionalTriggers as RuleTrigger[] | undefined) ?? existing.additional_triggers ?? [])]
      )
      const conflicts = findRuleConflicts({ id, actions: [...candidateActions, ...candidateOnClose] }, rules.list())
      if (conflicts.length && !await deps.confirmConflicts(conflicts)) throw new Error('Saving the rule was canceled after reviewing its conflicts.')
      rules.update(id, patch as never)
      const updated = rules.get(id)!
      const cycle = engine.checkLoopOnSave(updated, rules.list())
      if (cycle) {
        rules.update(id, {
          name: existing.name,
          trigger: existing.trigger,
          additionalTriggers: existing.additional_triggers ?? [],
          triggerCombination: existing.trigger_combination ?? 'any',
          conditions: existing.conditions ?? [],
          actions: existing.actions,
          undoWhenClosed: existing.undo_when_closed,
          reverseCloseMode: existing.reverse_close_mode,
          closeEvenIfNotStarted: existing.close_even_if_not_started,
          onCloseActions: existing.on_close_actions,
          runIfAlreadyOpen: existing.run_if_already_open,
          approvalMode: existing.approval_mode,
          priority: existing.priority,
          notificationOverride: existing.notification_override,
          hotkey: existing.hotkey ?? '',
          enabled: existing.enabled
        } as never)
        throw new Error(`Saving this rule would create a loop: ${cycle}`)
      }
      if (!updated.enabled) rules.update(id, { activeSince: null })
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      const triggerChanged = JSON.stringify(existing.trigger) !== JSON.stringify(updated.trigger)
        || JSON.stringify(existing.additional_triggers) !== JSON.stringify(updated.additional_triggers)
      if (updated.enabled && (!existing.enabled || triggerChanged)) await deps.onRuleEnabled(updated)
      return ok(rules.get(id))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE, async (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      rules.softDelete(id)
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      return ok({ undoDeadlineSec: UNDO_SECONDS, ruleName: rule.name })
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_DELETE_UNDO, async (_e, input: unknown) => {
    try {
      const { id } = validate<{ id: string }>(IPC.RULES_DELETE_UNDO, input)
      rules.restore(id)
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      const restored = rules.get(id)
      if (restored) send(IPC.EVENT_UNDO_DELETE, { ruleId: id, ruleName: restored.name })
      return ok(restored)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_SET_ENABLED, async (_e, input: unknown) => {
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
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      if (enabled) await deps.onRuleEnabled(updated)
      return ok(updated)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_SNOOZE, (_e, input: unknown) => {
    try {
      const { id, minutes } = validate<{ id: string; minutes: number }>(IPC.RULES_SNOOZE, input)
      if (!rules.get(id)) throw new Error('Rule not found')
      if (!engine.getRunner().snoozeRule(id, 'Snoozed from the rules list', minutes)) throw new Error('Could not snooze this rule.')
      return ok(true)
    } catch (e) { return fail(e) }
  })

  ipcMain.handle(IPC.RULES_SET_PINNED, (_e, input: unknown) => {
    try {
      const { id, pinned } = validate<{ id: string; pinned: boolean }>(IPC.RULES_SET_PINNED, input)
      if (!rules.get(id)) throw new Error('Rule not found')
      rules.setPinned(id, pinned)
      return ok(rules.get(id))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_REORDER, (_e, input: unknown) => {
    try {
      const { orderedIds } = validate<{ orderedIds: string[] }>(IPC.RULES_REORDER, input)
      rules.reorder(orderedIds)
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_BULK_UPDATE, async (_e, input: unknown) => {
    try {
      const { ids, patch } = validate<{ ids: string[]; patch: { enabled?: boolean; folderId?: string | null } }>(IPC.RULES_BULK_UPDATE, input)
      const uniqueIds = [...new Set(ids)]
      const selected = uniqueIds.map((id) => rules.get(id))
      if (selected.some((rule) => !rule)) throw new Error('One or more selected rules no longer exist.')
      if (patch.folderId && !settings.getAll().ruleFolders.some((folder) => folder.id === patch.folderId)) throw new Error('Choose an existing folder.')
      if (patch.enabled === true) {
        for (const rule of selected) {
          const cycle = engine.checkLoopOnSave({ ...rule!, enabled: true }, rules.list())
          if (cycle) throw new Error(`${rule!.name} cannot be enabled because it would create a loop: ${cycle}`)
        }
      }
      await deps.beforeBulkChange?.()
      for (const rule of selected) {
        const change: Record<string, unknown> = {}
        if (patch.folderId !== undefined) change.folderId = patch.folderId
        if (patch.enabled !== undefined) {
          change.enabled = patch.enabled
          change.status = patch.enabled ? 'ok' : rule!.status
          change.enabledAt = patch.enabled ? Date.now() : null
          change.activeSince = null
        }
        rules.update(rule!.id, change as never)
        if (patch.enabled) deps.onRuleEnabled(rules.get(rule!.id)!)
      }
      await engine.refreshRuleSubscriptions()
      deps.refreshHotkeys()
      return ok(undefined)
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_PREVIEW, (_e, input: unknown) => {
    try {
      const previewInput = validate<RulePreviewInput>(IPC.RULES_PREVIEW, input)
      return ok(buildRulePreview(previewInput, settings.getAll().userVariables))
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_RUN, async (_e, input: unknown) => {
    try {
      const { id, confirmed } = validate<{ id: string; confirmed: true }>(IPC.RULES_RUN, input)
      if (confirmed !== true) throw new Error('Run for real requires explicit confirmation')
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      const success = await engine.getRunner().run(rule, `Manual run of ${rule.name} (confirmed)`, false)
      return ok({ success })
    } catch (e) {
      return fail(e)
    }
  })

  ipcMain.handle(IPC.RULES_CREATE_SHORTCUT, async (_e, input: unknown) => {
    try {
      const { id, target } = validate<{ id: string; target: RuleShortcutTarget }>(IPC.RULES_CREATE_SHORTCUT, input)
      const rule = rules.get(id)
      if (!rule) throw new Error('Rule not found')
      return ok({ path: await deps.createShortcut(rule, target) })
    } catch (e) {
      return fail(e)
    }
  })
}

export function buildRulePreview(previewInput: RulePreviewInput, userVariables: import('../../shared/types/domain').UserVariable[] = []): RulePreview {
  const triggers = [previewInput.trigger, ...(previewInput.additionalTriggers ?? [])]
  const triggerDescriptions: string[] = []
  const batteryAlerts: RuleAction[] = []
  for (const [index, triggerInput] of triggers.entries()) {
    const definition = automationRegistry.triggers.get(triggerInput.type)
    if (!definition) throw new Error(`No trigger definition registered for "${triggerInput.type}"`)
    const validation = automationRegistry.triggers.validate(triggerInput.type, triggerInput)
    if (!validation.success) throw validationMessage(`Trigger ${index + 1}`, validation.issues)
    triggerDescriptions.push(definition.describe(triggerInput as never))
    if (triggerInput.type === 'battery') {
      batteryAlerts.push(...triggerInput.thresholds.map((threshold) => ({ type: 'notify' as const, title: threshold.alert.title, text: threshold.alert.message })))
    }
  }
  validateRulePlaceholders([...previewInput.actions, ...previewInput.onCloseActions], userVariables, triggers)

  const steps = [
    ...previewInput.actions.map((action) => ({ phase: 'On trigger' as const, action })),
    ...batteryAlerts.map((action) => ({ phase: 'On trigger' as const, action })),
    ...previewInput.onCloseActions.map((action) => ({ phase: 'When watched app closes' as const, action }))
  ].map(({ phase, action }) => {
    const validation = automationRegistry.actions.validate(action.type, action)
    if (!validation.success) throw validationMessage(`Action ${action.type}`, validation.issues)
    const previewRule = { name: previewInput.ruleName ?? 'Rule', trigger: previewInput.trigger } as RuleRow
    const context = createVariableContext(previewRule, new Date(), {
      'mode.name': '<available at run time: mode.name>',
      ...(previewInput.trigger.type === 'battery'
        ? { 'battery.percent': '<available at run time: battery.percent>', 'battery.minutes': '<available at run time: battery.minutes>' }
        : {})
    })
    const resolved = resolveActionVariables(action, userVariables, context, true)
    const simulation = automationRegistry.actions.simulate(resolved as never)
    return {
      phase,
      actionType: action.type,
      description: simulation.description,
      changesSystemState: simulation.changesSystemState,
      reversible: simulation.reversible
    }
  })

  return {
    triggerDescription: triggerDescriptions.length === 1
      ? triggerDescriptions[0]
      : `${previewInput.triggerCombination === 'all' ? 'All of' : 'Any of'}: ${triggerDescriptions.join('; ')}`,
    conditions: (previewInput.conditions ?? []).map(describeCondition),
    steps,
    permissions: summarizePermissions([...previewInput.actions, ...previewInput.onCloseActions, ...batteryAlerts])
  }
}

function validateRulePlaceholders(actions: RuleAction[], variables: UserVariable[], triggers: RuleTrigger[]): void {
  const errors = [
    ...validateActionVariables(actions, variables, availableBuiltinsForTriggers(triggers)),
    ...triggers.flatMap((trigger) => trigger.type === 'battery'
      ? validateActionVariables(trigger.thresholds.map((threshold) => ({
        type: 'notify' as const,
        title: threshold.alert.title,
        text: threshold.alert.message
      })), variables, availableBuiltinsForTriggers([trigger]))
      : [])
  ]
  if (errors.length) throw new Error(`Placeholders are invalid: ${errors.join('; ')}`)
}

function makeCandidateRule(data: Record<string, unknown>): RuleRow {
  const now = Date.now()
  return {
    schema_version: CURRENT_RECORD_SCHEMA_VERSION,
    id: '__candidate__',
    name: String(data.name ?? 'New rule'),
    enabled: Boolean(data.enabled),
    status: 'ok',
    trigger: data.trigger as RuleRow['trigger'],
    additional_triggers: (data.additionalTriggers as RuleRow['additional_triggers']) ?? [],
    trigger_combination: (data.triggerCombination as RuleRow['trigger_combination']) ?? 'any',
    conditions: (data.conditions as RuleRow['conditions']) ?? [],
    actions: data.actions as RuleAction[],
    undo_when_closed: Boolean(data.undoWhenClosed),
    reverse_close_mode: (data.reverseCloseMode as RuleRow['reverse_close_mode']) ?? 'graceful',
    close_even_if_not_started: Boolean(data.closeEvenIfNotStarted),
    on_close_actions: data.onCloseActions as RuleAction[],
    run_if_already_open: Boolean(data.runIfAlreadyOpen),
    approval_mode: (data.approvalMode as RuleRow['approval_mode']) ?? 'automatic',
    priority: Number(data.priority ?? 0),
    notification_override: (data.notificationOverride as RuleRow['notification_override']) ?? null,
    source: 'manual',
    source_ref: null,
    folder_id: (data.folderId as string | null) ?? null,
    tags: (data.tags as string[]) ?? [],
    icon: (data.icon as string | null) ?? null,
    color: (data.color as string | null) ?? null,
    pinned: false,
    sort_order: 0,
    consecutive_failures: 0,
    enabled_at: null,
    active_since: null,
    last_fired_at: null,
    created_at: now,
    updated_at: now,
    deleted_at: null
  }
}

export function validateAppGroupReferences(triggers: RuleTrigger[], conditions: RuleCondition[], groups: AppGroup[], actions: RuleAction[] = []): void {
  const available = new Set(groups.map((group) => group.id))
  const references = [
    ...triggers.flatMap((trigger) => isAppTrigger(trigger) && trigger.match?.mode === 'group' ? [trigger.match.pattern] : []),
    ...conditions.flatMap((condition) => condition.type === 'appRunning' && condition.app.mode === 'group' ? [condition.app.pattern] : []),
    ...actions.flatMap((action) => action.type === 'closeApp' && action.appGroupId ? [action.appGroupId] : [])
  ]
  const missing = [...new Set(references.filter((id) => !available.has(id)))]
  if (missing.length) throw new Error(`Choose an existing app group for every group selector. Missing group ID: ${missing.join(', ')}`)
}

function validateFolderReference(folderId: string | null | undefined, folders: Array<{ id: string }>): void {
  if (folderId && !folders.some((folder) => folder.id === folderId)) throw new Error('Choose an existing rule folder.')
}

function isAppTrigger(trigger: RuleTrigger): trigger is Extract<RuleTrigger, { type: 'appOpens' | 'appCloses' }> {
  return trigger.type === 'appOpens' || trigger.type === 'appCloses'
}


function validationMessage(name: string, issues: Array<{ path: string; message: string }>): Error {
  const details = issues.map((issue) => `${issue.path || 'value'}: ${issue.message}`).join('; ')
  return new Error(`${name} is invalid: ${details}`)
}
