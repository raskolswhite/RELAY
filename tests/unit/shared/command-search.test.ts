import { describe, expect, it } from 'vitest'
import { acceleratorMatches, matchesCommandQuery, type AcceleratorKeyEvent } from '../../../src/renderer/lib/command-search'

describe('command palette search and shortcut', () => {
  it('matches labels and details without case or surrounding whitespace sensitivity', () => {
    expect(matchesCommandQuery('Open settings', 'Navigation', '  SETT ')).toBe(true)
    expect(matchesCommandQuery('Run · Focus mode', 'Toggle mode', 'navigation')).toBe(false)
    expect(matchesCommandQuery('Open dashboard', 'Navigation', '')).toBe(true)
  })

  it('requires the configured modifiers and key exactly', () => {
    const keyboardEvent = (event: Partial<AcceleratorKeyEvent>): AcceleratorKeyEvent => ({
      key: '', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...event
    })
    const event = keyboardEvent({ key: 'k', ctrlKey: true })
    expect(acceleratorMatches(event, 'Control+K')).toBe(true)
    expect(acceleratorMatches(keyboardEvent({ key: 'k', ctrlKey: true, shiftKey: true }), 'Control+K')).toBe(false)
    expect(acceleratorMatches(keyboardEvent({ key: 'Escape', ctrlKey: true, altKey: true }), 'Control+Alt+Escape')).toBe(true)
  })
})
