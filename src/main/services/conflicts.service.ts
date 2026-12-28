import type { RuleAction, RuleRow } from '../../shared/types/domain'

export interface RuleConflict {
  ruleId: string
  ruleName: string
  target: string
}

export function findRuleConflicts(candidate: { id?: string; actions: RuleAction[] }, rules: RuleRow[]): RuleConflict[] {
  const candidateTargets = new Set(candidate.actions.flatMap(actionTargets))
  const conflicts = new Map<string, RuleConflict>()
  for (const rule of rules) {
    if (rule.id === candidate.id || rule.deleted_at !== null) continue
    for (const target of [...rule.actions, ...rule.on_close_actions].flatMap(actionTargets)) {
      if (candidateTargets.has(target)) conflicts.set(`${rule.id}:${target}`, { ruleId: rule.id, ruleName: rule.name, target: target.slice(4) })
    }
  }
  return [...conflicts.values()].sort((a, b) => a.ruleName.localeCompare(b.ruleName) || a.target.localeCompare(b.target))
}

export function actionTarget(action: RuleAction): string | null {
  if (action.type === 'startApp') return `app:${baseName(action.exePath).toLowerCase()}`
  if (action.type === 'closeApp') return action.appGroupId ? `app-group:${action.appGroupId}` : `app:${baseName(action.exeName).toLowerCase()}`
  if (action.type === 'runCommand') return `app:${baseName(action.exePath).toLowerCase()}`
  if (action.type === 'systemAction') {
    const shared = action.operation === 'setPowerPlan' ? 'power-plan'
      : action.operation === 'setTheme' ? 'theme'
        : action.operation.startsWith('setVolume') || action.operation.startsWith('setOutput') ? 'audio-output'
          : action.operation.startsWith('setMicrophone') || action.operation.startsWith('setDefaultAudioInput') ? 'audio-input'
            : action.operation === 'setBrightness' ? `brightness:${(action.target ?? 'primary').toLowerCase()}`
              : action.operation === 'setWifi' ? `wifi:${(action.target ?? 'default').toLowerCase()}`
                : action.operation === 'setBluetooth' ? 'bluetooth'
                  : action.operation === 'setRefreshRate' ? `refresh-rate:${(action.target ?? 'primary').toLowerCase()}`
                    : `${action.operation}:${(action.target ?? 'default').toLowerCase()}`
    return `system:${shared}`
  }
  if (action.type === 'windowAction') return `window:${action.targetPid ? `pid:${action.targetPid}` : action.targetTitle ? `title:${action.targetTitle.toLowerCase()}` : 'relay'}`
  if (action.type === 'processAction') return `process:${action.pid ? `pid:${action.pid}` : (action.exeName ?? '*').toLowerCase()}`
  if (action.type === 'fileWebAction') {
    if (action.operation === 'clipboard') return 'system:clipboard'
    if (action.operation === 'appendLog') return action.destinationPath || action.sourcePath ? `file:${pathKey(action.destinationPath ?? action.sourcePath ?? '')}` : null
    if (action.operation === 'webhook') {
      try { return `network:${new URL(action.sourcePath ?? '').host.toLowerCase()}` } catch { return null }
    }
    if (action.sourcePath) return `file:${pathKey(action.sourcePath)}`
  }
  if (action.type === 'promptAction' && (action.operation === 'sendKeys' || action.operation === 'typeText')) return 'input:focused-window'
  return null
}

function actionTargets(action: RuleAction): string[] {
  if (action.type === 'flowAction') return [...(action.thenActions ?? []), ...(action.elseActions ?? [])].flatMap(actionTargets)
  const target = actionTarget(action)
  return target ? [target] : []
}

function baseName(value: string): string {
  return value.replace(/^.*[\\/]/, '')
}

function pathKey(value: string): string {
  return value.replace(/[\\/]+/g, '\\').toLowerCase()
}
