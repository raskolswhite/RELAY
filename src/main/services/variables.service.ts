import type { RuleAction, RuleRow, RuleTrigger, UserVariable, UserVariableType } from '../../shared/types/domain'

export type VariableValue = string | number

export interface VariableContext {
  'trigger.app': VariableValue
  'trigger.pid'?: VariableValue
  'trigger.time': VariableValue
  'rule.name': VariableValue
  'file.path'?: VariableValue
  'battery.percent'?: VariableValue
  'battery.minutes'?: VariableValue
  'wifi.name'?: VariableValue
  'mode.name'?: VariableValue
}

export const BUILTIN_VARIABLE_TYPES: Readonly<Record<keyof VariableContext, UserVariableType>> = {
  'trigger.app': 'text',
  'trigger.pid': 'number',
  'trigger.time': 'text',
  'rule.name': 'text',
  'file.path': 'path',
  'battery.percent': 'number',
  'battery.minutes': 'number',
  'wifi.name': 'text',
  'mode.name': 'text'
}

/** Built-ins guaranteed to exist for every way this rule can run. */
export function availableBuiltinsForTriggers(triggers: RuleTrigger[]): ReadonlySet<string> {
  const common = new Set(['trigger.app', 'trigger.time', 'rule.name', 'mode.name'])
  if (triggers.length === 0) return common

  const availablePerTrigger = triggers.map((trigger) => {
    const available = new Set(common)
    if (trigger.type === 'appOpens' || trigger.type === 'appCloses') available.add('trigger.pid')
    if (trigger.type === 'battery') {
      available.add('battery.percent')
      available.add('battery.minutes')
    }
    if (trigger.type === 'fileEvent') available.add('file.path')
    if (trigger.type === 'systemEvent' && (
      trigger.event === 'wifiTrusted' || trigger.event === 'wifiUntrusted' ||
      (trigger.event.startsWith('wifi') && Boolean(trigger.networkName))
    )) available.add('wifi.name')
    return available
  })

  return new Set([...availablePerTrigger[0]].filter((name) => availablePerTrigger.every((available) => available.has(name))))
}

const TOKEN = /\{([^{}]+)\}/g
const GUID_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SEND_KEYS_LITERAL_TOKENS = new Set(['ENTER', 'TAB', 'ESC', 'BACKSPACE', 'DELETE', 'INSERT', 'HOME', 'END', 'PGUP', 'PGDN', 'LEFT', 'RIGHT', 'UP', 'DOWN', 'CAPSLOCK', 'NUMLOCK', 'SCROLLLOCK', 'PRINTSCREEN', 'PAUSE', ...Array.from({ length: 16 }, (_, index) => `F${index + 1}`)])

export function validateUserVariables(variables: UserVariable[]): string[] {
  const errors: string[] = []
  const names = new Set<string>()
  for (const variable of variables) {
    const normalized = variable.name.toLowerCase()
    if (Object.hasOwn(BUILTIN_VARIABLE_TYPES, normalized)) errors.push(`Variable name "${variable.name}" is reserved`)
    if (names.has(normalized)) errors.push(`Variable name "${variable.name}" is duplicated`)
    names.add(normalized)
    if (variable.type === 'number' && (typeof variable.value !== 'number' || !Number.isFinite(variable.value))) {
      errors.push(`Variable "${variable.name}" needs a finite number value`)
    }
    if (variable.type !== 'number' && typeof variable.value !== 'string') {
      errors.push(`Variable "${variable.name}" needs a text value`)
    }
  }
  return errors
}

export function validateActionVariables(actions: RuleAction[], variables: UserVariable[], availableBuiltins?: ReadonlySet<string>): string[] {
  const errors = validateUserVariables(variables)
  const userTypes = new Map(variables.map((variable) => [variable.name.toLowerCase(), variable.type]))
  const visit = (action: RuleAction, path: string, depth: number): void => {
    if (depth > 8) {
      errors.push(`Action ${path}: nested flow exceeds the safe depth of 8`)
      return
    }
    for (const [field, value] of actionStringFields(action)) {
      for (const match of value.matchAll(TOKEN)) {
        const name = match[1]
        if (action.type === 'promptAction' && action.operation === 'sendKeys' && field === 'text' && SEND_KEYS_LITERAL_TOKENS.has(name.toUpperCase())) continue
        if (GUID_TOKEN.test(name)) continue // Windows package/temp paths commonly include literal {GUID} segments.
        const builtinType = BUILTIN_VARIABLE_TYPES[name.toLowerCase() as keyof VariableContext]
        const userType = userTypes.get(name.toLowerCase())
        if (!builtinType && !userType) {
          errors.push(`Action ${path} ${field}: unknown placeholder {${name}}`)
          continue
        }
        if (builtinType && availableBuiltins && !availableBuiltins.has(name.toLowerCase())) {
          errors.push(`Action ${path} ${field}: {${name}} is not available for this trigger`)
          continue
        }
        const resolvedType = builtinType ?? userType
        if (field === 'exePath' && resolvedType !== 'path') {
          errors.push(`Action ${path} ${field}: {${name}} must be a path variable`)
        } else if (field === 'exeName' && resolvedType !== 'text') {
          errors.push(`Action ${path} ${field}: {${name}} must be a text variable`)
        }
      }
    }
    if (action.type === 'flowAction') {
      for (const [index, nested] of (action.thenActions ?? []).entries()) visit(nested, `${path}.thenActions.${index + 1}`, depth + 1)
      for (const [index, nested] of (action.elseActions ?? []).entries()) visit(nested, `${path}.elseActions.${index + 1}`, depth + 1)
    }
  }
  for (const [index, action] of actions.entries()) visit(action, String(index + 1), 0)
  return errors
}

export function createVariableContext(rule: RuleRow, now: Date, extra: Partial<VariableContext> = {}): VariableContext {
  const app = rule.trigger.type === 'appOpens' || rule.trigger.type === 'appCloses'
    ? rule.trigger.exeName
    : rule.trigger.type === 'battery' ? 'Battery' : 'schedule'
  return {
    'trigger.app': app,
    'trigger.time': now.toISOString(),
    'rule.name': rule.name,
    'mode.name': extra['mode.name'] ?? 'None',
    ...extra
  }
}

export function resolveActionVariables(
  action: RuleAction,
  variables: UserVariable[],
  context: VariableContext,
  allowUnavailable = false
): RuleAction {
  const values = new Map<string, VariableValue>(variables.map((variable) => [variable.name.toLowerCase(), variable.value]))
  const resolve = (value: string, sendKeysText = false): string => value.replace(TOKEN, (_token, name: string) => {
    if (sendKeysText && SEND_KEYS_LITERAL_TOKENS.has(name.toUpperCase())) return `{${name}}`
    if (GUID_TOKEN.test(name)) return `{${name}}`
    const builtin = context[name.toLowerCase() as keyof VariableContext]
    const user = values.get(name.toLowerCase())
    const resolved = builtin ?? user
    if (resolved === undefined) {
      if (allowUnavailable) return `<available at run time: ${name}>`
      throw new Error(`Placeholder {${name}} is not available for this run`)
    }
    return String(resolved)
  })

  const resolveValue = (value: unknown, sendKeysText = false): unknown => {
    if (typeof value === 'string') return resolve(value, sendKeysText)
    if (Array.isArray(value)) return value.map((item) => resolveValue(item, sendKeysText))
    if (value && typeof value === 'object') {
      const actionValue = value as Partial<RuleAction>
      const isSendKeysAction = actionValue.type === 'promptAction' && actionValue.operation === 'sendKeys'
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveValue(item, isSendKeysAction && key === 'text')]))
    }
    return value
  }
  return resolveValue(action) as RuleAction
}

function actionStringFields(action: RuleAction): Array<[string, string]> {
  if (action.type === 'startApp') return [['exePath', action.exePath], ...(action.args === undefined ? [] : [['args', action.args] as [string, string]])]
  if (action.type === 'runCommand') return [
    ['exePath', action.exePath],
    ...action.args.map((arg, index) => [`argument ${index + 1}`, arg] as [string, string]),
    ...(action.workingDirectory ? [['workingDirectory', action.workingDirectory] as [string, string]] : [])
  ]
  if (action.type === 'closeApp') return [['exeName', action.exeName]]
  if (action.type === 'notify') return [['text', action.text], ...(action.title === undefined ? [] : [['title', action.title] as [string, string]])]
  if (action.type === 'systemAction') return [
    ...(typeof action.value === 'string' ? [['value', action.value] as [string, string]] : []),
    ...(action.target ? [['target', action.target] as [string, string]] : [])
  ]
  if (action.type === 'windowAction') return [
    ...(action.targetTitle ? [['targetTitle', action.targetTitle] as [string, string]] : []),
    ...(action.exePath ? [['exePath', action.exePath] as [string, string]] : []),
    ...(action.args ?? []).map((value, index) => [`argument ${index + 1}`, value] as [string, string])
  ]
  if (action.type === 'processAction') return action.exeName ? [['exeName', action.exeName]] : []
  if (action.type === 'fileWebAction') return [
    ...(['sourcePath', 'destinationPath', 'pattern', 'text'] as const).flatMap((field) => action[field] === undefined ? [] : [[field, action[field] as string] as [string, string]])
  ]
  if (action.type === 'promptAction') return [
    ['text', action.text],
    ...(action.title ? [['title', action.title] as [string, string]] : []),
    ...(action.choices ?? []).map((value, index) => [`choice ${index + 1}`, value] as [string, string])
  ]
  if (action.type === 'flowAction') return [
    ...(action.ruleId ? [['ruleId', action.ruleId] as [string, string]] : []),
    ...(action.modeId ? [['modeId', action.modeId] as [string, string]] : []),
    ...(action.conditions ?? []).flatMap((condition, index) => {
      if (condition.type === 'wifi' && condition.name) return [[`conditions.${index + 1}.name`, condition.name] as [string, string]]
      if (condition.type === 'appRunning') return [[`conditions.${index + 1}.app.pattern`, condition.app.pattern] as [string, string]]
      if (condition.type === 'modeActive') return [[`conditions.${index + 1}.modeId`, condition.modeId] as [string, string]]
      return []
    })
  ]
  if (action.type === 'pluginAction' && action.params) {
    return Object.entries(action.params).flatMap(([key, value]) =>
      typeof value === 'string' ? [[`params.${key}`, value] as [string, string]] : []
    )
  }
  return []
}
