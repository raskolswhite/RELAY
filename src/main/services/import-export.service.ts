import { readFileSync, mkdirSync, copyFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { ExportFileSchema, RelayPackSchema } from '../../shared/ipc/schemas'
import { CURRENT_RELAY_FILE_VERSION, CURRENT_RELAY_RULE_SCHEMA_VERSION } from '../../shared/types/domain'
import type { AppGroup, ImportedFileRow, ImportReview, ImportReviewRule, ImportSummary, RuleAction, RuleRow, RuleTrigger } from '../../shared/types/domain'
import { parseTaskSchedulerXml } from '../utils/task-scheduler'
import type { RuleRepository, ImportedFileRepository, SettingsRepository, UserTemplateRepository } from './repositories.service'
import type { ModesService } from './modes.service'
import { summarizePermissions } from './safety.service'

/** File import/export (spec §9). */

export class ImportExportService {
  constructor(
    private rules: RuleRepository,
    private files: ImportedFileRepository,
    private importsDir: string,
    private settings: Pick<SettingsRepository, 'getAll' | 'update'>,
    private beforeImport?: () => Promise<unknown>,
    private packStores?: { templates: UserTemplateRepository; modes: ModesService },
    private database?: Database.Database
  ) {
    mkdirSync(importsDir, { recursive: true })
  }

  async importFile(filePath: string): Promise<{ row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] }> {
    const review = this.reviewFile(filePath)
    return this.importSelected(filePath, review.rules.map((rule) => rule.index), review.sha256)
  }

  reviewFile(filePath: string): ImportReview {
    if (!existsSync(filePath)) throw new Error('File not found')
    const fileName = path.basename(filePath)
    const ext = path.extname(fileName).toLowerCase()
    const raw = readFileSync(filePath)
    const sha256 = createHash('sha256').update(raw).digest('hex')

    if (ext === '.xml') {
      const parsed = parseTaskSchedulerXml(decodeUtf16OrUtf8(raw))
      return {
        fileName, kind: 'task-scheduler-xml', sha256,
        rules: parsed.tasks.flatMap((task, index) => task.trigger ? [makeImportReviewRule(index, task.name, task.trigger, task.actions, task.runAsAdmin)] : [])
      }
    }
    if (fileName.toLowerCase().endsWith('.relay.json')) {
      const migrated = migrateRelayExport(JSON.parse(raw.toString('utf8')))
      return {
        fileName, kind: 'relay', sha256,
        rules: migrated.rules.map((rule, index) => makeImportReviewRule(index, rule.name, rule.trigger, [...rule.actions, ...rule.onCloseActions], rule.actions.some(isAdminAction)))
      }
    }
    if (ext === '.relaypack') {
      const pack = RelayPackSchema.parse(JSON.parse(raw.toString('utf8')))
      const migrated = migrateRelayExport({ format: 'relay-rules', version: 1, rules: pack.contents.rules, appGroups: pack.contents.appGroups })
      const modeActions = pack.contents.modes.flatMap((mode) => mode.actions)
      const templateActions = pack.contents.templates.flatMap((template) => [...template.definition.actions, ...template.definition.onCloseActions])
      return {
        fileName, kind: 'relaypack', sha256,
        rules: migrated.rules.map((rule, index) => makeImportReviewRule(index, rule.name, rule.trigger, [...rule.actions, ...rule.onCloseActions], rule.actions.some(isAdminAction))),
        packSummary: {
          modes: pack.contents.modes.length,
          templates: pack.contents.templates.length,
          groups: pack.contents.appGroups.length,
          variables: pack.contents.userVariables.length,
          permissionSummary: summarizePermissions([...modeActions, ...templateActions])
        }
      }
    }
    throw new Error('Unsupported file type. Import .xml, .relay.json, or .relaypack files.')
  }

  async importSelected(filePath: string, selectedIndexes: number[], expectedSha256: string): Promise<{ row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] }> {
    const review = this.reviewFile(filePath)
    if (review.sha256 !== expectedSha256) throw new Error('The selected file changed after review. Review it again before importing.')
    const allowed = new Set(review.rules.map((rule) => rule.index))
    const selected = [...new Set(selectedIndexes)]
    const packHasResources = review.kind === 'relaypack' && !!review.packSummary && Object.values(review.packSummary).some((value) => typeof value === 'number' && value > 0)
    if ((!selected.length && !packHasResources) || selected.some((index) => !allowed.has(index))) throw new Error('Choose at least one reviewed rule or pack resource to import.')
    await this.beforeImport?.()
    return review.kind === 'task-scheduler-xml'
      ? this.importTaskSchedulerXml(filePath, new Set(selected))
      : review.kind === 'relaypack'
        ? this.importRelayPack(filePath, new Set(selected))
        : this.importRelayFile(filePath, new Set(selected))
  }

  exportPack(destPath: string): void {
    if (!this.packStores) throw new Error('Relay pack export is unavailable.')
    const settings = this.settings.getAll()
    const contents = {
      rules: this.rules.list().map((rule) => serializeRule(rule)),
      modes: this.packStores.modes.list().map((mode) => ({ name: mode.name, description: mode.description, actions: mode.actions, hotkey: mode.hotkey })),
      templates: this.packStores.templates.list().map((template) => ({ name: template.name, description: template.description, definition: template.definition })),
      appGroups: settings.appGroups,
      userVariables: settings.userVariables
    }
    const validated = RelayPackSchema.parse({ format: 'relaypack', version: 1, contents })
    writeFileSync(destPath, JSON.stringify(validated, null, 2), 'utf8')
  }

  private importTaskSchedulerXml(filePath: string, selectedIndexes?: Set<number>): { row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] } {
    const raw = readFileSync(filePath)
    const text = decodeUtf16OrUtf8(raw)
    const { tasks, summary } = parseTaskSchedulerXml(text)
    if (tasks.length === 0) {
      throw new Error('No convertible tasks found in this file.')
    }
    const storedPath = this.store(filePath, 'task-scheduler-xml')
    const createdRuleIds: string[] = []
    const createdRuleIndexes: number[] = []
    for (const [index, task] of tasks.entries()) {
      if (selectedIndexes && !selectedIndexes.has(index)) continue
      if (!task.trigger) continue
      const rule = this.rules.create({
        name: uniqueName(this.rules, task.name),
        enabled: false,
        trigger: task.trigger!,
        actions: task.actions,
        undoWhenClosed: false,
        reverseCloseMode: 'graceful',
        closeEvenIfNotStarted: false,
        onCloseActions: [],
        runIfAlreadyOpen: false,
        source: 'imported',
        sourceRef: path.basename(filePath)
      })
      createdRuleIds.push(rule.id)
      createdRuleIndexes.push(index)
    }
    const fullSummary: ImportSummary = {
      ...summary,
      converted: createdRuleIds.flatMap((id) => { const rule = this.rules.get(id); return rule ? [{ element: rule.name, detail: `${rule.actions.length} action(s)`, reason: 'Imported as a disabled rule after review' }] : [] }),
      createdRuleIds
    }
    const row = this.files.create({
      file_name: path.basename(filePath),
      stored_path: storedPath,
      kind: 'task-scheduler-xml',
      summary: fullSummary,
      source_version: null
    })
    return { row, createdRuleIds, createdRuleIndexes }
  }

  private importRelayFile(filePath: string, selectedIndexes?: Set<number>): { row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] } {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const migrated = migrateRelayExport(parsed)
    const indexedRules = migrated.rules.map((rule, index) => ({ rule, index })).filter(({ index }) => !selectedIndexes || selectedIndexes.has(index))
    const selectedRules = indexedRules.map(({ rule }) => rule)
    const { groups, idMap } = mergeImportedAppGroups(migrated.appGroups, this.settings.getAll().appGroups)
    validateImportedGroupReferences(selectedRules, groups, idMap)
    if (selectedRules.length) this.settings.update({ appGroups: groups })
    const storedPath = this.store(filePath, 'relay')
    const createdRuleIds: string[] = []
    const createdRuleIndexes: number[] = []
    for (const { rule: original, index } of indexedRules) {
      const r = remapRuleAppGroups(original, idMap)
      const rule = this.rules.create({
        name: uniqueName(this.rules, r.name),
        enabled: false,
        trigger: r.trigger,
        additionalTriggers: r.additionalTriggers ?? [],
        triggerCombination: r.triggerCombination ?? 'any',
        conditions: r.conditions ?? [],
        actions: r.actions as RuleRow['actions'],
        undoWhenClosed: r.undoWhenClosed,
        reverseCloseMode: r.reverseCloseMode,
        closeEvenIfNotStarted: r.closeEvenIfNotStarted,
        onCloseActions: r.onCloseActions as RuleRow['on_close_actions'],
        runIfAlreadyOpen: r.runIfAlreadyOpen,
        source: 'imported',
        sourceRef: path.basename(filePath),
        approvalMode: r.approvalMode,
        priority: r.priority,
        notificationOverride: r.notificationOverride,
        hotkey: r.hotkey,
        tags: r.tags ?? [],
        icon: r.icon ?? null,
        color: r.color ?? null
      })
      createdRuleIds.push(rule.id)
      createdRuleIndexes.push(index)
    }
    const summary: ImportSummary = {
      converted: selectedRules.map((r) => ({ element: r.name, detail: `${r.actions.length} action(s)`, reason: 'Imported as a disabled rule' })),
      notConverted: [],
      createdRuleIds
    }
    const row = this.files.create({
      file_name: path.basename(filePath),
      stored_path: storedPath,
      kind: 'relay',
      summary,
      source_version: migrated.sourceVersion
    })
    return { row, createdRuleIds, createdRuleIndexes }
  }

  private importRelayPack(filePath: string, selectedIndexes: Set<number>): { row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] } {
    if (!this.packStores) throw new Error('Relay pack import is unavailable.')
    const pack = RelayPackSchema.parse(JSON.parse(readFileSync(filePath, 'utf8')))
    const migrated = migrateRelayExport({ format: 'relay-rules', version: 1, rules: pack.contents.rules, appGroups: pack.contents.appGroups })
    const indexedRules = migrated.rules.map((rule, index) => ({ rule, index })).filter(({ index }) => selectedIndexes.has(index))
    const selectedRules = indexedRules.map(({ rule }) => rule)
    const { groups, idMap } = mergeImportedAppGroups(migrated.appGroups, this.settings.getAll().appGroups)
    validateImportedGroupReferences(selectedRules, groups, idMap)
    for (const mode of pack.contents.modes) this.packStores.modes.preview(mode)
    for (const mode of pack.contents.modes) validateGroupReferencesInActions(mode.actions, groups, idMap)
    for (const template of pack.contents.templates) validateGroupReferencesInActions([...template.definition.actions, ...template.definition.onCloseActions], groups, idMap)
    const mergedVariables = mergeVariables(this.settings.getAll().userVariables, pack.contents.userVariables)

    let storedPath: string | null = null
    const createdRuleIds: string[] = []
    const createdRuleIndexes: number[] = []
    const mutate = (): { row: ImportedFileRow; createdRuleIds: string[]; createdRuleIndexes: number[] } => {
      this.settings.update({ appGroups: groups, userVariables: mergedVariables })
      for (const { rule: original, index } of indexedRules) {
        const r = remapRuleAppGroups(original, idMap)
        const rule = this.rules.create({
          name: uniqueName(this.rules, r.name), enabled: false, trigger: r.trigger,
          additionalTriggers: r.additionalTriggers ?? [], triggerCombination: r.triggerCombination ?? 'any', conditions: r.conditions ?? [],
          actions: r.actions as RuleRow['actions'], undoWhenClosed: r.undoWhenClosed, reverseCloseMode: r.reverseCloseMode,
          closeEvenIfNotStarted: r.closeEvenIfNotStarted, onCloseActions: r.onCloseActions as RuleRow['on_close_actions'],
          runIfAlreadyOpen: r.runIfAlreadyOpen, source: 'imported', sourceRef: path.basename(filePath),
          approvalMode: r.approvalMode, priority: r.priority, notificationOverride: r.notificationOverride, hotkey: r.hotkey,
          tags: r.tags ?? [], icon: r.icon ?? null, color: r.color ?? null
        })
        createdRuleIds.push(rule.id)
        createdRuleIndexes.push(index)
      }
      for (const mode of pack.contents.modes) this.packStores!.modes.create({
        name: uniqueResourceName(mode.name, this.packStores!.modes.list().map((item) => item.name)),
        description: mode.description,
        actions: remapGroupActions(mode.actions, idMap),
        hotkey: ''
      })
      for (const template of pack.contents.templates) {
        const definition = remapTemplateGroups(template.definition, idMap)
        this.packStores!.templates.create({ name: uniqueResourceName(template.name, this.packStores!.templates.list().map((item) => item.name)), description: template.description, definition })
      }
      storedPath = this.store(filePath, 'relaypack')
      const summary: ImportSummary = {
        converted: indexedRules.map(({ rule }) => ({ element: rule.name, detail: `${rule.actions.length} action(s)`, reason: 'Imported as a disabled rule after pack review' })),
        notConverted: [], createdRuleIds
      }
      return { row: this.files.create({ file_name: path.basename(filePath), stored_path: storedPath, kind: 'relaypack', summary, source_version: 1 }), createdRuleIds, createdRuleIndexes }
    }
    try { return this.database ? this.database.transaction(mutate)() : mutate() }
    catch (error) {
      if (storedPath && existsSync(storedPath)) unlinkSync(storedPath)
      throw error
    }
  }

  private store(filePath: string, kind: ImportedFileRow['kind']): string {
    const sub = path.join(this.importsDir, kind)
    mkdirSync(sub, { recursive: true })
    const dest = path.join(sub, `${Date.now()}-${path.basename(filePath)}`)
    copyFileSync(filePath, dest)
    return dest
  }

  exportRules(rules: RuleRow[], destPath: string): void {
    const payload = {
      format: 'relay-rules',
      version: CURRENT_RELAY_FILE_VERSION,
      schemaVersion: CURRENT_RELAY_FILE_VERSION,
      appGroups: this.settings.getAll().appGroups,
      rules: rules.map((r) => ({
        schemaVersion: CURRENT_RELAY_RULE_SCHEMA_VERSION,
        id: r.id,
        name: r.name,
        enabled: false, // imported rules are always disabled (spec §9)
        trigger: r.trigger,
        additionalTriggers: r.additional_triggers ?? [],
        triggerCombination: r.trigger_combination ?? 'any',
        conditions: r.conditions ?? [],
        actions: r.actions,
        undoWhenClosed: r.undo_when_closed,
        reverseCloseMode: r.reverse_close_mode,
        closeEvenIfNotStarted: r.close_even_if_not_started,
        onCloseActions: r.on_close_actions,
        runIfAlreadyOpen: r.run_if_already_open,
        approvalMode: r.approval_mode,
        priority: r.priority,
        notificationOverride: r.notification_override,
        hotkey: r.hotkey ?? '',
        tags: r.tags ?? [],
        icon: r.icon ?? null,
        color: r.color ?? null
      }))
    }
    writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf8')
  }
}

interface MigratedRelayExport {
  sourceVersion: number
  rules: NonNullable<ReturnType<typeof ExportFileSchema.parse>['rules']>
  appGroups: AppGroup[]
}

/**
 * Convert versioned Relay exports to the current validated rule shape. Version 1
 * files predate explicit schema tags and remain importable; the original file is
 * kept byte-for-byte in the imports folder while normalized rules enter SQLite.
 */
export function migrateRelayExport(value: unknown): MigratedRelayExport {
  if (!isRecord(value) || value.format !== 'relay-rules') {
    throw new Error('This file is not a valid Relay export (validation failed).')
  }

  let sourceVersion: number
  let legacyShape: unknown
  if (value.version === 1) {
    sourceVersion = 1
    legacyShape = value
  } else if (typeof value.version === 'number' && value.version >= 2 && value.version <= CURRENT_RELAY_FILE_VERSION) {
    if (value.schemaVersion !== value.version || !Array.isArray(value.rules)) {
      throw new Error('This file is not a valid Relay export (validation failed).')
    }
    const rules = value.rules.map((rule) => {
      if (!isRecord(rule) || rule.schemaVersion !== value.version) {
        throw new Error('This file is not a valid Relay export (validation failed).')
      }
      const legacyRule = { ...rule }
      delete legacyRule.schemaVersion
      return legacyRule
    })
    sourceVersion = value.version
    legacyShape = { format: value.format, version: 1, rules, appGroups: Array.isArray(value.appGroups) ? value.appGroups : [] }
  } else {
    throw new Error('Unsupported Relay export version.')
  }

  const validated = ExportFileSchema.safeParse(legacyShape)
  if (!validated.success) {
    throw new Error('This file is not a valid Relay export (validation failed).')
  }
  return { sourceVersion, rules: validated.data.rules, appGroups: validated.data.appGroups }
}

function mergeImportedAppGroups(imported: AppGroup[], existing: AppGroup[]): { groups: AppGroup[]; idMap: Map<string, string> } {
  const groups = [...existing]
  const idMap = new Map<string, string>()
  for (const source of imported) {
    const sameId = groups.find((group) => group.id === source.id)
    if (sameId && JSON.stringify(sameId) === JSON.stringify(source)) {
      idMap.set(source.id, sameId.id)
      continue
    }
    const nextId = sameId ? randomUUID() : source.id
    const name = uniqueGroupName(source.name, groups)
    groups.push({ ...source, id: nextId, name })
    idMap.set(source.id, nextId)
  }
  return { groups, idMap }
}

function uniqueGroupName(name: string, groups: AppGroup[]): string {
  const names = new Set(groups.map((group) => group.name.toLocaleLowerCase()))
  if (!names.has(name.toLocaleLowerCase())) return name
  let suffix = 2
  while (names.has(`${name} (imported ${suffix})`.toLocaleLowerCase())) suffix += 1
  return `${name} (imported ${suffix})`
}

type RelayExportRule = NonNullable<ReturnType<typeof ExportFileSchema.parse>['rules']>[number]

function validateImportedGroupReferences(rules: RelayExportRule[], groups: AppGroup[], idMap: Map<string, string>): void {
  const available = new Set(groups.map((group) => group.id))
  const missing = new Set<string>()
  for (const rule of rules) {
    const triggers = [rule.trigger, ...(rule.additionalTriggers ?? [])]
    for (const trigger of triggers) {
      if (isAppTrigger(trigger) && trigger.match?.mode === 'group') {
        const mapped = idMap.get(trigger.match.pattern) ?? trigger.match.pattern
        if (!available.has(mapped)) missing.add(trigger.match.pattern)
      }
    }
    for (const condition of rule.conditions ?? []) {
      if (condition.type === 'appRunning' && condition.app.mode === 'group') {
        const mapped = idMap.get(condition.app.pattern) ?? condition.app.pattern
        if (!available.has(mapped)) missing.add(condition.app.pattern)
      }
    }
    for (const action of [...rule.actions, ...rule.onCloseActions]) {
      if (action.type === 'closeApp' && action.appGroupId) {
        const mapped = idMap.get(action.appGroupId) ?? action.appGroupId
        if (!available.has(mapped)) missing.add(action.appGroupId)
      }
    }
  }
  if (missing.size) throw new Error(`This Relay export is missing app-group definitions for: ${[...missing].join(', ')}`)
}

function remapRuleAppGroups<T extends RelayExportRule>(
  rule: T,
  idMap: Map<string, string>
): T {
  const remapTrigger = (trigger: RuleTrigger): RuleTrigger => {
    if ((trigger.type === 'appOpens' || trigger.type === 'appCloses') && trigger.match?.mode === 'group') {
      return { ...trigger, match: { ...trigger.match, pattern: idMap.get(trigger.match.pattern) ?? trigger.match.pattern } }
    }
    return trigger
  }
  return {
    ...rule,
    trigger: remapTrigger(rule.trigger),
    additionalTriggers: rule.additionalTriggers?.map(remapTrigger),
    conditions: rule.conditions?.map((condition) => condition.type === 'appRunning' && condition.app.mode === 'group'
      ? { ...condition, app: { ...condition.app, pattern: idMap.get(condition.app.pattern) ?? condition.app.pattern } }
      : condition),
    actions: rule.actions.map(remapAction),
    onCloseActions: rule.onCloseActions.map(remapAction)
  } as T

  function remapAction(action: RuleAction): RuleAction {
    return action.type === 'closeApp' && action.appGroupId
      ? { ...action, appGroupId: idMap.get(action.appGroupId) ?? action.appGroupId }
      : action
  }
}

function isAppTrigger(trigger: RuleTrigger): trigger is Extract<RuleTrigger, { type: 'appOpens' | 'appCloses' }> {
  return trigger.type === 'appOpens' || trigger.type === 'appCloses'
}

function makeImportReviewRule(index: number, name: string, trigger: RuleTrigger, actions: RuleAction[], taskRequiresAdmin = false): ImportReviewRule {
  const flattened = flattenImportActions(actions)
  const commands = flattened.flatMap((action) => action.type === 'runCommand' ? [`${action.exePath}${action.args.length ? ` ${action.args.join(' ')}` : ''}`] : [])
  const scripts = commands.filter((command) => /\.(?:ps1|bat|cmd|vbs|py)(?:\s|$)/i.test(command))
  const permissions = summarizePermissions(actions)
  if (taskRequiresAdmin) permissions.push('Task Scheduler requested administrator privileges')
  if (scripts.length) permissions.push(`Runs scripts through Relay's command runner: ${scripts.map((script) => script.split(/[\\/]/).pop()).join(', ')}`)
  return { index, name, trigger, actions, commands, scripts, needsAdministrator: taskRequiresAdmin || flattened.some(isAdminAction), permissions, enabledByDefault: false }
}

function flattenImportActions(actions: RuleAction[], depth = 0): RuleAction[] {
  if (depth >= 8) return []
  return actions.flatMap((action) => action.type === 'flowAction'
    ? [action, ...flattenImportActions([...(action.thenActions ?? []), ...(action.elseActions ?? [])], depth + 1)]
    : [action])
}

function isAdminAction(action: RuleAction): boolean {
  return (action.type === 'startApp' || action.type === 'closeApp' || action.type === 'runCommand' || action.type === 'systemAction' || action.type === 'processAction') && action.runAsAdmin === true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Decode Task Scheduler XML saved as UTF-16 (BOM) or UTF-8 (spec §9). */
export function decodeUtf16OrUtf8(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.toString('utf16le', 2)
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Big-endian UTF-16: swap byte pairs.
    const swapped = Buffer.from(buf)
    swapped.swap16()
    return swapped.toString('utf16le', 2)
  }
  return buf.toString('utf8')
}

function uniqueName(rules: RuleRepository, name: string): string {
  const existing = new Set(rules.list().map((r) => r.name.toLowerCase()))
  if (!existing.has(name.toLowerCase())) return name
  return `${name}  (imported) `
}

function serializeRule(rule: RuleRow) {
  return {
    schemaVersion: CURRENT_RELAY_RULE_SCHEMA_VERSION,
    id: rule.id,
    name: rule.name,
    enabled: false,
    trigger: rule.trigger,
    additionalTriggers: rule.additional_triggers ?? [],
    triggerCombination: rule.trigger_combination ?? 'any',
    conditions: rule.conditions ?? [],
    actions: rule.actions,
    undoWhenClosed: rule.undo_when_closed,
    reverseCloseMode: rule.reverse_close_mode,
    closeEvenIfNotStarted: rule.close_even_if_not_started,
    onCloseActions: rule.on_close_actions,
    runIfAlreadyOpen: rule.run_if_already_open,
    approvalMode: rule.approval_mode,
    priority: rule.priority,
    notificationOverride: rule.notification_override,
    hotkey: rule.hotkey ?? '',
    tags: rule.tags ?? [],
    icon: rule.icon ?? null,
    color: rule.color ?? null
  }
}

function uniqueResourceName(name: string, existing: string[]): string {
  const taken = new Set(existing.map((value) => value.toLocaleLowerCase()))
  if (!taken.has(name.toLocaleLowerCase())) return name
  let suffix = 2
  while (taken.has(`${name} (imported ${suffix})`.toLocaleLowerCase())) suffix += 1
  return `${name.slice(0, 120 - ` (imported ${suffix})`.length)} (imported ${suffix})`
}

function mergeVariables(existing: import('../../shared/types/domain').UserVariable[], incoming: import('../../shared/types/domain').UserVariable[]): import('../../shared/types/domain').UserVariable[] {
  const merged = [...existing]
  for (const variable of incoming) {
    const previous = merged.find((item) => item.name.toLocaleLowerCase() === variable.name.toLocaleLowerCase())
    if (previous) {
      if (previous.type !== variable.type || previous.value !== variable.value) throw new Error(`Variable “${variable.name}” already exists with a different value. Rename it in Settings before importing this pack.`)
      continue
    }
    merged.push(variable)
  }
  return merged
}

function validateGroupReferencesInActions(actions: RuleAction[], groups: AppGroup[], idMap: Map<string, string>): void {
  const available = new Set(groups.map((group) => group.id))
  const missing: string[] = []
  const visit = (items: RuleAction[], depth = 0): void => {
    if (depth >= 8) return
    for (const action of items) {
      if (action.type === 'closeApp' && action.appGroupId) {
        const mapped = idMap.get(action.appGroupId) ?? action.appGroupId
        if (!available.has(mapped)) missing.push(action.appGroupId)
      }
      if (action.type === 'flowAction') visit([...(action.thenActions ?? []), ...(action.elseActions ?? [])], depth + 1)
    }
  }
  visit(actions)
  if (missing.length) throw new Error(`Pack actions reference missing app groups: ${[...new Set(missing)].join(', ')}`)
}

function remapGroupActions(actions: RuleAction[], idMap: Map<string, string>): RuleAction[] {
  return actions.map((action) => {
    if (action.type === 'closeApp' && action.appGroupId) return { ...action, appGroupId: idMap.get(action.appGroupId) ?? action.appGroupId }
    if (action.type === 'flowAction') return { ...action, thenActions: remapGroupActions(action.thenActions ?? [], idMap), elseActions: remapGroupActions(action.elseActions ?? [], idMap) }
    return action
  })
}

function remapTemplateGroups(definition: import('../../shared/types/domain').RuleTemplateDefinition, idMap: Map<string, string>): import('../../shared/types/domain').RuleTemplateDefinition {
  const remapTrigger = (trigger: RuleTrigger): RuleTrigger => (trigger.type === 'appOpens' || trigger.type === 'appCloses') && trigger.match?.mode === 'group'
    ? { ...trigger, match: { ...trigger.match, pattern: idMap.get(trigger.match.pattern) ?? trigger.match.pattern } }
    : trigger
  return {
    ...definition,
    trigger: remapTrigger(definition.trigger),
    additionalTriggers: definition.additionalTriggers?.map(remapTrigger),
    conditions: definition.conditions?.map((condition) => condition.type === 'appRunning' && condition.app.mode === 'group'
      ? { ...condition, app: { ...condition.app, pattern: idMap.get(condition.app.pattern) ?? condition.app.pattern } }
      : condition),
    actions: remapGroupActions(definition.actions, idMap),
    onCloseActions: remapGroupActions(definition.onCloseActions, idMap)
  }
}
