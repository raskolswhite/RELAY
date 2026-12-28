import path from 'node:path'
import type { RuleAction, RuleRow } from '../../shared/types/domain'

const PROTECTED_NAMES = new Set([
  'explorer.exe', 'relay.exe', 'system', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe',
  'services.exe', 'lsass.exe', 'svchost.exe', 'dwm.exe', 'fontdrvhost.exe', 'secure system', 'memory compression',
  'msmpeng.exe', 'mrt.exe', 'securityhealthservice.exe', 'securityhealthsystray.exe', 'sense.exe', 'avp.exe', 'avgsvc.exe', 'avguard.exe'
])

export function isProtectedTarget(name: string, executablePath?: string | null, relayExecutable = process.execPath, windowsDirectory = process.env['WINDIR'] ?? 'C:\\Windows'): boolean {
  const base = path.basename(name).toLowerCase()
  if (PROTECTED_NAMES.has(base)) return true
  if (executablePath && samePath(executablePath, relayExecutable)) return true
  if (executablePath && isInside(executablePath, path.join(windowsDirectory, 'System32'))) return true
  return false
}

export function summarizePermissions(actions: RuleAction[]): string[] {
  const closes = new Set<string>()
  const starts = new Set<string>()
  const programs = new Set<string>()
  const elevated = new Set<string>()
  let notifications = 0
  let waits = 0
  const systemChanges = new Set<string>()
  const fileChanges = new Set<string>()
  const networkUses = new Set<string>()
  let prompts = 0
  let keyboardInput = 0
  let modes = 0
  const pluginActions = new Set<string>()
  for (const action of flattenActions(actions)) {
    if (action.type === 'closeApp') {
      closes.add(path.basename(action.exeName))
      if (action.runAsAdmin) elevated.add(`Closes ${path.basename(action.exeName)}`)
    } else if (action.type === 'startApp') {
      starts.add(path.basename(action.exePath))
      if (action.runAsAdmin) elevated.add(`Starts ${path.basename(action.exePath)}`)
    } else if (action.type === 'runCommand') {
      programs.add(path.basename(action.exePath))
      if (action.runAsAdmin) elevated.add(`Runs ${path.basename(action.exePath)}`)
    }
    else if (action.type === 'notify') notifications++
    else if (action.type === 'wait') waits++
    else if (action.type === 'systemAction') {
      systemChanges.add(action.operation)
      if (action.runAsAdmin) elevated.add(`Changes ${action.operation}`)
    } else if (action.type === 'processAction') {
      const target = action.pid ? `PID ${action.pid}` : action.exeName || 'selected process'
      if (['closeGracefully', 'forceClose', 'terminateTree'].includes(action.operation)) closes.add(target)
      else systemChanges.add(`${action.operation} for ${target}`)
      if (action.runAsAdmin) elevated.add(`${action.operation} for ${target}`)
    } else if (action.type === 'windowAction') {
      systemChanges.add(`${action.operation} ${action.targetTitle || (action.targetPid ? `PID ${action.targetPid}` : 'the Relay window')}`)
    } else if (action.type === 'fileWebAction') {
      fileChanges.add(action.operation)
      if (action.operation === 'webhook') {
        let host = action.sourcePath ?? 'an unspecified endpoint'
        try { host = new URL(action.sourcePath ?? '').host || host } catch { /* execution validates malformed endpoints */ }
        networkUses.add(`${action.method ?? 'POST'} to ${host}`)
      }
    } else if (action.type === 'promptAction') {
      if (action.operation === 'sendKeys' || action.operation === 'typeText') keyboardInput++
      else if (action.operation === 'message' || action.operation === 'choice') prompts++
    } else if (action.type === 'flowAction') {
      if (action.operation === 'enterMode' || action.operation === 'leaveMode') modes++
    } else if (action.type === 'pluginAction') {
      pluginActions.add(`${action.pluginId}.${action.actionId}`)
    }
  }
  return [
    closes.size ? `Closes ${closes.size} app${closes.size === 1 ? '' : 's'}: ${[...closes].join(', ')}` : '',
    starts.size ? `Starts ${starts.size} app${starts.size === 1 ? '' : 's'}: ${[...starts].join(', ')}` : '',
    programs.size ? `Runs ${programs.size} program${programs.size === 1 ? '' : 's'}: ${[...programs].join(', ')}` : '',
    systemChanges.size ? `Changes system state: ${[...systemChanges].map(prettyOperation).join(', ')}` : '',
    fileChanges.size ? `File and web operations: ${[...fileChanges].map(prettyOperation).join(', ')}` : '',
    networkUses.size ? `Uses network: sends webhook requests (${[...networkUses].join(', ')})` : '',
    prompts ? `Shows ${prompts} prompt${prompts === 1 ? '' : 's'}` : '',
    keyboardInput ? `Sends keyboard input in ${keyboardInput} action${keyboardInput === 1 ? '' : 's'} after confirmation` : '',
    elevated.size ? `Requests administrator access: ${[...elevated].join(', ')}` : '',
    modes ? `Changes mode state in ${modes} action${modes === 1 ? '' : 's'}` : '',
    pluginActions.size ? `Runs third-party plug-in action${pluginActions.size === 1 ? '' : 's'}: ${[...pluginActions].join(', ')}` : '',
    notifications ? `Shows ${notifications} notification${notifications === 1 ? '' : 's'}` : '',
    waits ? `Waits ${waits} time${waits === 1 ? '' : 's'}` : ''
  ].filter(Boolean)
}

function flattenActions(actions: RuleAction[], depth = 0): RuleAction[] {
  if (depth >= 8) return []
  return actions.flatMap((action) => action.type === 'flowAction'
    ? [action, ...flattenActions([...(action.thenActions ?? []), ...(action.elseActions ?? [])], depth + 1)]
    : [action])
}

function prettyOperation(operation: string): string {
  return operation.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

export function ruleActionList(rule: Pick<RuleRow, 'actions' | 'on_close_actions'>): RuleAction[] {
  return [...rule.actions, ...rule.on_close_actions]
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
}

function isInside(candidate: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}
