import type { AppGroup, AppMatchSelector, AppTrigger } from '../types/domain'

export interface AppMatchCandidate {
  name: string
  path?: string | null
  windowTitle?: string | null
  commandLine?: string | null
  appId?: string | null
}

/** Case-insensitive glob matching. Only `*` and `?` are special characters. */
export function wildcardMatch(pattern: string, value: string): boolean {
  let expression = '^'
  for (const char of pattern) {
    if (char === '*') expression += '.*'
    else if (char === '?') expression += '.'
    else expression += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')
  }
  expression += '$'
  try {
    return new RegExp(expression, 'i').test(value)
  } catch {
    return false
  }
}

/** Pull an AUMID from a Start Menu shortcut argument string. */
export function appIdFromShortcutArguments(args: string): string | null {
  return args.match(/[A-Za-z0-9._-]+_[A-Za-z0-9._-]+![A-Za-z0-9._-]+/)?.[0] ?? null
}

export function matchesAppSelector(selector: AppMatchSelector, candidate: AppMatchCandidate, groups: AppGroup[] = []): boolean {
  if (selector.mode === 'group') {
    const group = groups.find((item) => item.id === selector.pattern)
    return !!group?.selectors.some((member) => matchesAppSelector(member, candidate, groups))
  }
  const value = selector.mode === 'name'
    ? candidate.name
    : selector.mode === 'path'
      ? candidate.path
      : selector.mode === 'windowTitle'
        ? candidate.windowTitle
        : selector.mode === 'commandLine'
          ? candidate.commandLine
          : candidate.appId
  if (typeof value !== 'string' || value.length === 0) return false
  const expected = selector.mode === 'path' ? normalizePath(selector.pattern) : selector.pattern
  const actual = selector.mode === 'path' ? normalizePath(value) : value
  return wildcardMatch(expected, actual)
}

export function matchesAppTrigger(trigger: AppTrigger, candidate: AppMatchCandidate, groups: AppGroup[] = []): boolean {
  return trigger.match
    ? matchesAppSelector(trigger.match, candidate, groups)
    : candidate.name.toLowerCase() === trigger.exeName.toLowerCase()
}

function normalizePath(value: string): string {
  const separators = value.replace(/\\/g, '/')
  const uncPrefix = separators.startsWith('//') ? '//' : ''
  return `${uncPrefix}${separators.slice(uncPrefix.length).replace(/\/{2,}/g, '/').replace(/\/$/, '')}`
}
