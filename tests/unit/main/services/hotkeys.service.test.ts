import { describe, expect, it, vi } from 'vitest'
import type { RuleRow } from '../../../../src/shared/types/domain'
import { normalizeAccelerator, RuleHotkeyService } from '../../../../src/main/services/hotkeys.service'

function rule(id: string, hotkey: string, enabled = true): RuleRow {
  return { id, name: `Rule ${id}`, enabled, hotkey } as RuleRow
}

describe('rule global hotkeys', () => {
  it('normalizes common labels and registers only enabled rules', () => {
    const callbacks = new Map<string, () => void>()
    const shortcuts = {
      register: vi.fn((accelerator: string, callback: () => void) => { callbacks.set(accelerator, callback); return true }),
      unregister: vi.fn((accelerator: string) => { callbacks.delete(accelerator) })
    }
    const runRule = vi.fn()
    const service = new RuleHotkeyService(shortcuts, { log: vi.fn() } as never, runRule)

    expect(normalizeAccelerator('Ctrl + alt + r')).toBe('Control+Alt+R')
    service.sync([rule('enabled', 'Ctrl+Alt+R'), rule('disabled', 'Control+Shift+R', false)])
    expect([...callbacks.keys()]).toEqual(['Control+Alt+R'])
    callbacks.get('Control+Alt+R')?.()
    expect(runRule).toHaveBeenCalledWith(expect.objectContaining({ id: 'enabled' }), 'Control+Alt+R')
  })

  it('unregisters changed and removed rules, and logs collisions once', () => {
    const callbacks = new Map<string, () => void>()
    const log = vi.fn()
    const shortcuts = {
      register: vi.fn((accelerator: string, callback: () => void) => {
        if (callbacks.has(accelerator)) return false
        callbacks.set(accelerator, callback)
        return true
      }),
      unregister: vi.fn((accelerator: string) => { callbacks.delete(accelerator) })
    }
    const service = new RuleHotkeyService(shortcuts, { log } as never, vi.fn())

    service.sync([rule('one', 'Control+Alt+R'), rule('two', 'Ctrl+Alt+R')])
    service.sync([rule('one', 'Control+Shift+R')])
    expect(shortcuts.unregister).toHaveBeenCalledWith('Control+Alt+R')
    expect([...callbacks.keys()]).toEqual(['Control+Shift+R'])
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('logs invalid accelerators without throwing an uncaught error', () => {
    const log = vi.fn()
    const shortcuts = {
      register: vi.fn((accelerator: string) => {
        if (accelerator === 'BadKey') throw new Error('Error processing argument at index 0, conversion failure from BadKey')
        return true
      }),
      unregister: vi.fn()
    }
    const service = new RuleHotkeyService(shortcuts, { log } as never, vi.fn())

    expect(() => service.sync([rule('bad', 'BadKey'), rule('good', 'Control+Alt+G')])).not.toThrow()
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      rule_id: 'bad',
      result: 'failed',
      message: expect.stringContaining('Invalid global hotkey "BadKey"')
    }))
    expect(shortcuts.register).toHaveBeenCalledWith('Control+Alt+G', expect.any(Function))
  })
})
