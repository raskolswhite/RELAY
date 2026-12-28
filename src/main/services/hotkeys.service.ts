import type { ModeRow, RuleRow } from '../../shared/types/domain'
import type { ActivityRepository } from './repositories.service'

export interface GlobalShortcutAdapter {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}

/** Keeps enabled rule accelerators in sync with Electron's global shortcut registry. */
export class RuleHotkeyService {
  private readonly registered = new Map<string, { accelerator: string; signature: string }>()
  private readonly reported = new Set<string>()

  constructor(
    private readonly shortcuts: GlobalShortcutAdapter,
    private readonly activity: Pick<ActivityRepository, 'log'>,
    private readonly runRule: (rule: RuleRow, accelerator: string) => void
  ) {}

  sync(rules: RuleRow[]): void {
    const desired = new Map(rules.filter((rule) => rule.enabled && rule.hotkey?.trim()).map((rule) => [rule.id, rule]))
    for (const [id, existing] of this.registered) {
      const next = desired.get(id)
      if (!next || normalizeAccelerator(next.hotkey ?? '') !== existing.accelerator) {
        try {
          if (existing.accelerator) this.shortcuts.unregister(existing.accelerator)
        } catch {
          // Ignore unregister errors for stale or invalid accelerators.
        }
        this.registered.delete(id)
      }
    }

    const owners = new Map<string, RuleRow>()
    for (const rule of desired.values()) {
      const accelerator = normalizeAccelerator(rule.hotkey ?? '')
      if (!accelerator) continue
      const signature = `${rule.id}:${accelerator}`
      const owner = owners.get(accelerator.toLowerCase())
      if (owner) {
        this.reportOnce(`${signature}:duplicate`, rule, `Global hotkey ${accelerator} is already assigned to ${owner.name}`)
        continue
      }
      owners.set(accelerator.toLowerCase(), rule)
      if (this.registered.get(rule.id)?.accelerator === accelerator) continue
      let registered = false
      try {
        registered = this.shortcuts.register(accelerator, () => this.runRule(rule, accelerator))
      } catch (error) {
        this.reportOnce(`${signature}:invalid`, rule, `Invalid global hotkey "${accelerator}": ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      if (!registered) {
        this.reportOnce(`${signature}:unavailable`, rule, `Could not register global hotkey ${accelerator}; another app may already use it`)
        continue
      }
      this.registered.set(rule.id, { accelerator, signature })
      this.reported.delete(`${signature}:unavailable`)
      this.reported.delete(`${signature}:duplicate`)
    }
  }

  dispose(): void {
    for (const { accelerator } of this.registered.values()) {
      try {
        if (accelerator) this.shortcuts.unregister(accelerator)
      } catch {
        // Ignore unregister errors during shutdown.
      }
    }
    this.registered.clear()
    this.reported.clear()
  }

  private reportOnce(key: string, rule: RuleRow, message: string): void {
    if (this.reported.has(key)) return
    this.reported.add(key)
    this.activity.log({
      rule_id: rule.id,
      rule_name: rule.name,
      event: 'system',
      result: 'failed',
      message
    })
  }
}

/** Keeps optional mode toggle accelerators registered while Relay is running. */
export class ModeHotkeyService {
  private readonly registered = new Map<string, { accelerator: string; signature: string }>()
  private readonly reported = new Set<string>()

  constructor(
    private readonly shortcuts: GlobalShortcutAdapter,
    private readonly activity: Pick<ActivityRepository, 'log'>,
    private readonly toggleMode: (modeId: string) => void
  ) {}

  sync(modes: ModeRow[]): void {
    const desired = new Map(modes.filter((mode) => mode.hotkey?.trim()).map((mode) => [mode.id, mode]))
    for (const [id, existing] of this.registered) {
      const next = desired.get(id)
      if (!next || normalizeAccelerator(next.hotkey) !== existing.accelerator) {
        try {
          if (existing.accelerator) this.shortcuts.unregister(existing.accelerator)
        } catch {
          // Ignore unregister errors for stale or invalid accelerators.
        }
        this.registered.delete(id)
      }
    }
    const owners = new Map<string, ModeRow>()
    for (const mode of desired.values()) {
      const accelerator = normalizeAccelerator(mode.hotkey)
      if (!accelerator) continue
      const signature = `${mode.id}:${accelerator}`
      const owner = owners.get(accelerator.toLowerCase())
      if (owner) {
        this.reportOnce(`${signature}:duplicate`, mode, `Global hotkey ${accelerator} is already assigned to ${owner.name}`)
        continue
      }
      owners.set(accelerator.toLowerCase(), mode)
      if (this.registered.get(mode.id)?.accelerator === accelerator) continue
      let registered = false
      try {
        registered = this.shortcuts.register(accelerator, () => this.toggleMode(mode.id))
      } catch (error) {
        this.reportOnce(`${signature}:invalid`, mode, `Invalid global hotkey "${accelerator}": ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      if (!registered) {
        this.reportOnce(`${signature}:unavailable`, mode, `Could not register global hotkey ${accelerator}; another app may already use it`)
        continue
      }
      this.registered.set(mode.id, { accelerator, signature })
      this.reported.delete(`${signature}:unavailable`)
      this.reported.delete(`${signature}:duplicate`)
    }
  }

  dispose(): void {
    for (const { accelerator } of this.registered.values()) {
      try {
        if (accelerator) this.shortcuts.unregister(accelerator)
      } catch {
        // Ignore unregister errors during shutdown.
      }
    }
    this.registered.clear()
    this.reported.clear()
  }

  private reportOnce(key: string, mode: ModeRow, message: string): void {
    if (this.reported.has(key)) return
    this.reported.add(key)
    this.activity.log({ rule_id: mode.id, rule_name: mode.name, event: 'system', result: 'failed', message })
  }
}

/** Canonicalize common keyboard labels while keeping Electron accelerator syntax. */
export function normalizeAccelerator(value: string): string {
  return value.trim().split('+').map((part) => {
    const key = part.trim()
    if (/^ctrl$/i.test(key)) return 'Control'
    if (/^cmd$/i.test(key)) return 'Command'
    if (/^cmdorctrl$/i.test(key)) return 'CommandOrControl'
    if (/^alt$/i.test(key)) return 'Alt'
    if (/^shift$/i.test(key)) return 'Shift'
    if (/^super$/i.test(key)) return 'Super'
    return key.length === 1 ? key.toUpperCase() : key
  }).filter(Boolean).join('+')
}
