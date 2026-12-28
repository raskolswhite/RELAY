import type { ActionContext } from '../../src/main/services/actions.service'
import type { ActionExecutionResult, ActionUndoResult } from '../../src/shared/registries'
import type { PlatformAction, RuleAction } from '../../src/shared/types/domain'

interface FakeUndoToken {
  key: string
  previous: string | undefined
  applied: string
}

/** A4 provider used by E action flows; it records state and never touches the host OS. */
export class FakePlatformActions {
  readonly effects: Array<{ type: PlatformAction['type']; operation: string; value: string }> = []
  private readonly state = new Map<string, string>()

  value(key: string, fallback = ''): string {
    return this.state.get(key) ?? fallback
  }

  async execute(action: PlatformAction, context: ActionContext): Promise<ActionExecutionResult> {
    const key = actionKey(action)
    const applied = actionValue(action)
    const previous = this.state.get(key)
    this.state.set(key, applied)
    this.effects.push({ type: action.type, operation: action.operation, value: applied })

    if (action.type === 'promptAction' && action.operation === 'choice' && action.resultVariable) {
      context.setRuntimeVariable?.(action.resultVariable, action.choices?.[0] ?? '')
    }
    const reversible = reversibleAction(action)
    return {
      ok: true,
      message: `Fake ${action.type} ${action.operation} completed`,
      ...(reversible ? { undoToken: { key, previous, applied } satisfies FakeUndoToken } : {})
    }
  }

  async undo(_action: PlatformAction, _context: ActionContext, token?: unknown): Promise<ActionUndoResult> {
    if (!token || typeof token !== 'object' || !('key' in token) || !('applied' in token)) return { status: 'notSupported', message: 'Fake provider has no undo token.' }
    const saved = token as FakeUndoToken
    if (this.state.get(saved.key) !== saved.applied) return { status: 'failed', message: 'Fake state changed after the rule; the later value was kept.' }
    if (saved.previous === undefined) this.state.delete(saved.key)
    else this.state.set(saved.key, saved.previous)
    return { status: 'undone', message: `Restored fake state for ${saved.key}` }
  }
}

function actionKey(action: PlatformAction): string {
  if (action.type === 'systemAction') return `system:${action.operation}${action.target ? `:${action.target}` : ''}`
  if (action.type === 'windowAction') return `window:${action.targetPid ?? action.targetTitle ?? 'relay'}`
  if (action.type === 'processAction') return `process:${action.pid ?? action.exeName ?? 'unknown'}:${action.operation}`
  if (action.type === 'fileWebAction') return action.operation === 'clipboard' ? 'clipboard' : `file:${action.operation}:${action.sourcePath ?? ''}`
  return `prompt:${action.operation}`
}

function actionValue(action: PlatformAction): string {
  if (action.type === 'systemAction') return String(action.value ?? action.durationSeconds ?? action.operation)
  if (action.type === 'windowAction') return JSON.stringify({ operation: action.operation, x: action.x, y: action.y, enabled: action.enabled })
  if (action.type === 'processAction') return JSON.stringify({ operation: action.operation, priority: action.priority, cores: action.cpuCores })
  if (action.type === 'fileWebAction') return action.text ?? action.destinationPath ?? action.operation
  return action.text
}

function reversibleAction(action: PlatformAction): boolean {
  if (action.type === 'systemAction') return ['setTheme', 'setPowerPlan', 'setWifi', 'setBluetooth', 'setRefreshRate', 'keepAwake'].includes(action.operation)
  if (action.type === 'windowAction') return ['minimize', 'maximize', 'restore', 'move', 'resize', 'snap', 'alwaysOnTop'].includes(action.operation)
  if (action.type === 'processAction') return ['pause', 'resume', 'setPriority', 'setCpuAffinity'].includes(action.operation)
  if (action.type === 'fileWebAction') return ['move', 'clipboard'].includes(action.operation)
  return false
}

export function isPlatformAction(action: RuleAction): action is PlatformAction {
  return ['systemAction', 'windowAction', 'processAction', 'fileWebAction', 'promptAction'].includes(action.type)
}
