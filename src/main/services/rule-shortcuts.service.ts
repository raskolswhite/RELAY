import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { APP_ID } from '../../shared/constants/app'
import type { RuleRow } from '../../shared/types/domain'

export type RuleShortcutTarget = 'desktop' | 'startMenu'

export interface ShortcutDetails {
  target: string
  args: string
  description: string
  icon: string
  iconIndex: number
  appUserModelId: string
}

export type ShortcutWriter = (shortcutPath: string, operation: 'create', details: ShortcutDetails) => boolean

export function createRuleShortcut(options: {
  rule: RuleRow
  target: RuleShortcutTarget
  executablePath: string
  desktopPath: string
  startMenuPath: string
  writeShortcut: ShortcutWriter
  ensureDirectory?: (directory: string) => void
}): string {
  const { rule, target, executablePath, writeShortcut } = options
  if (!rule.id || !rule.name.trim()) throw new Error('Choose a saved rule before creating a shortcut')
  const directory = target === 'desktop' ? options.desktopPath : options.startMenuPath
  const ensureDirectory = options.ensureDirectory ?? ((value: string) => mkdirSync(value, { recursive: true }))
  ensureDirectory(directory)
  const label = safeShortcutLabel(rule.name)
  const shortcutPath = path.join(directory, `${label} - ${rule.id.slice(0, 6)}.lnk`)
  const success = writeShortcut(shortcutPath, 'create', {
    target: executablePath,
    // IDs are UUIDs, so this argument vector contains no user-controlled shell text.
    args: `run --id ${rule.id}`,
    description: `Run the Relay rule: ${rule.name}`,
    icon: executablePath,
    iconIndex: 0,
    appUserModelId: APP_ID
  })
  if (!success) throw new Error('Windows could not create the shortcut')
  return shortcutPath
}

export function safeShortcutLabel(name: string): string {
  const withoutControl = Array.from(name, (char) => (char.charCodeAt(0) <= 0x1f ? ' ' : char)).join('')
  const clean = withoutControl.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim()
  const base = clean || 'Relay rule'
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(base) ? `_${base}` : base.slice(0, 100)
}
