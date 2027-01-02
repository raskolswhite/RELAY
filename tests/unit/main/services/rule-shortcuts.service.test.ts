import { describe, expect, it, vi } from 'vitest'
import type { RuleRow } from '../../../../src/shared/types/domain'
import { createRuleShortcut, safeShortcutLabel } from '../../../../src/main/services/rule-shortcuts.service'

describe('rule shortcuts', () => {
  it('writes stable-ID arguments into a safe desktop shortcut path', () => {
    const writeShortcut = vi.fn(() => true)
    const ensureDirectory = vi.fn()
    const shortcutPath = createRuleShortcut({
      rule: { id: 'ba850ce3-8ca0-4a33-bcca-c100f5a7e901', name: 'Focus / Meeting' } as RuleRow,
      target: 'desktop',
      executablePath: 'C:\\Apps\\Relay.exe',
      desktopPath: 'C:\\Users\\Me\\Desktop',
      startMenuPath: 'C:\\Users\\Me\\Start Menu',
      writeShortcut,
      ensureDirectory
    })

    expect(shortcutPath).toContain('Focus Meeting - ba850c.lnk')
    expect(ensureDirectory).toHaveBeenCalledWith('C:\\Users\\Me\\Desktop')
    expect(writeShortcut).toHaveBeenCalledWith(shortcutPath, 'create', {
      target: 'C:\\Apps\\Relay.exe',
      args: 'run --id ba850ce3-8ca0-4a33-bcca-c100f5a7e901',
      description: 'Run the Relay rule: Focus / Meeting',
      icon: 'C:\\Apps\\Relay.exe',
      iconIndex: 0,
      appUserModelId: 'com.relay.app'
    })
  })

  it('guards Windows reserved shortcut names', () => {
    expect(safeShortcutLabel('CON')).toBe('_CON')
    expect(safeShortcutLabel('')).toBe('Relay rule')
  })
})
