import type { ActivityRepository, ModeRepository } from './repositories.service'
import type { CreateModeInput, ModeRow, RuleAction } from '../../shared/types/domain'
import { automationRegistry } from './actions.service'

/** Mode entry is deliberately narrower than a rule: every step must be a reversible state change. */
export function isAllowedModeAction(action: RuleAction): boolean {
  if (action.type === 'systemAction') {
    return ['setPowerPlan', 'setVolume', 'setOutputMuted', 'setMicrophoneMuted', 'setBrightness', 'setTheme', 'setWallpaper', 'keepAwake', 'setWifi', 'setBluetooth', 'setRefreshRate'].includes(action.operation)
  }
  if (action.type === 'windowAction') {
    return ['minimize', 'maximize', 'restore', 'move', 'resize', 'snap', 'alwaysOnTop'].includes(action.operation)
  }
  if (action.type === 'processAction') {
    return ['pause', 'resume', 'setPriority', 'setCpuAffinity'].includes(action.operation)
  }
  return false
}

function validateMode(input: CreateModeInput): void {
  const name = input.name.trim()
  if (!name || name.length > 120) throw new Error('Mode names must be between 1 and 120 characters.')
  if (input.description.length > 500) throw new Error('Mode descriptions may not exceed 500 characters.')
  if (input.hotkey && !/^((Control|Ctrl|Alt|Shift|Super|CommandOrControl|Command)\+)+([A-Z0-9]|F([1-9]|1[0-2]))$/i.test(input.hotkey.trim())) {
    throw new Error('Use a modifier and one key for a mode hotkey, such as Control+Alt+M.')
  }
  if (input.actions.length === 0 || input.actions.length > 32) throw new Error('A mode needs between 1 and 32 enter actions.')
  if (input.actions.some((action) => !isAllowedModeAction(action))) {
    throw new Error('Modes can contain reversible system, window, or process state changes only.')
  }
  if (input.actions.some((action) => !automationRegistry.actions.simulate(action).reversible)) {
    throw new Error('Every mode action must provide a safe undo operation.')
  }
}

export interface ModeActionAdapter {
  apply: (mode: ModeRow) => Promise<boolean>
  undo: (mode: ModeRow) => Promise<void>
}

/** Persists mode membership and serializes stack changes so overlapping modes restore correctly. */
export class ModesService {
  private queue: Promise<void> = Promise.resolve()

  constructor(
    private readonly repository: ModeRepository,
    private readonly activity: ActivityRepository,
    private readonly actions: ModeActionAdapter,
    private readonly bootId: () => string
  ) {}

  list(): ModeRow[] { return this.repository.list() }
  get(id: string): ModeRow | null { return this.repository.get(id) }
  active(): ModeRow[] { return this.repository.listActive() }
  activeIds(): string[] { return this.repository.listActive().map((mode) => mode.id) }

  preview(input: CreateModeInput) {
    validateMode(input)
    return {
      name: input.name.trim(),
      steps: input.actions.map((action) => {
        const simulation = automationRegistry.actions.simulate(action)
        return { actionType: action.type, description: simulation.description, reversible: simulation.reversible }
      })
    }
  }

  create(input: CreateModeInput): ModeRow {
    validateMode(input)
    return this.repository.create(input)
  }

  update(id: string, input: Pick<CreateModeInput, 'name' | 'description' | 'actions' | 'hotkey'>): ModeRow {
    validateMode({ ...input, sourceTemplateId: null })
    const updated = this.repository.update(id, input)
    if (!updated) throw new Error('Mode not found or active modes cannot be edited.')
    return updated
  }

  delete(id: string): void {
    if (!this.repository.delete(id)) throw new Error('Mode not found or active modes cannot be deleted.')
  }

  setActive(id: string, active: boolean): Promise<boolean> {
    const operation = this.queue.then(() => this.setActiveQueued(id, active))
    this.queue = operation.then(() => undefined, () => undefined)
    return operation
  }

  /** Forget active modes from another OS boot: their undo snapshots were intentionally expired. */
  reconcileBoot(): void {
    const currentBoot = this.bootId()
    const active = this.repository.listActive()
    if (!active.length || active.every((mode) => mode.active_boot_id === currentBoot)) return
    this.repository.clearActiveStack()
    this.activity.log({ event: 'system', result: 'info', message: 'Cleared active modes after Windows restarted because their saved restore state had expired.' })
  }

  private async setActiveQueued(id: string, shouldActivate: boolean): Promise<boolean> {
    const target = this.repository.get(id)
    if (!target) return false
    const previous = this.repository.listActive()
    const previousIds = previous.map((mode) => mode.id)
    if (shouldActivate && previousIds.includes(id)) return true
    if (!shouldActivate && !previousIds.includes(id)) return true

    if (shouldActivate) {
      const applied = await this.actions.apply(target)
      if (!applied) {
        await this.actions.undo(target)
        this.log(target, 'failed', `Could not activate mode ${target.name}; Relay restored any steps that had already applied.`)
        return false
      }
      try {
        this.repository.setActiveStack([...previousIds, id], this.bootId())
      } catch (error) {
        await this.actions.undo(target)
        this.log(target, 'failed', error instanceof Error ? error.message : String(error))
        return false
      }
      this.log(target, 'success', `Activated mode ${target.name}.`)
      return true
    }

    // Rebase every remaining layer after removing any mode, including a middle layer.
    // Unwind top-to-bottom, then reapply the desired stack in its original order.
    for (const mode of [...previous].reverse()) await this.actions.undo(mode)
    const next = previous.filter((mode) => mode.id !== id)
    const applied: ModeRow[] = []
    for (const mode of next) {
      if (!await this.actions.apply(mode)) {
        for (const appliedMode of [...applied].reverse()) await this.actions.undo(appliedMode)
        const restored: ModeRow[] = []
        for (const priorMode of previous) {
          if (await this.actions.apply(priorMode)) restored.push(priorMode)
        }
        this.repository.setActiveStack(restored.map((mode) => mode.id), this.bootId())
        this.log(target, 'failed', `Could not restore the remaining modes after removing ${target.name}.`)
        return false
      }
      applied.push(mode)
    }
    this.repository.setActiveStack(next.map((mode) => mode.id), this.bootId())
    this.log(target, 'success', `Deactivated mode ${target.name}; the remaining mode stack was restored in order.`)
    return true
  }

  private log(mode: ModeRow, result: 'success' | 'failed', message: string): void {
    this.activity.log({ event: 'system', rule_name: mode.name, result, message })
  }
}
