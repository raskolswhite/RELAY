export function matchesCommandQuery(label: string, detail: string, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase()
  return !normalized || `${label} ${detail}`.toLocaleLowerCase().includes(normalized)
}

export interface AcceleratorKeyEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function acceleratorMatches(event: AcceleratorKeyEvent, accelerator: string): boolean {
  const parts = accelerator.toLocaleLowerCase().split('+').map((part) => part.trim())
  const key = parts.at(-1)
  if (!key || event.key.toLocaleLowerCase() !== key) return false
  const has = (value: string): boolean => parts.includes(value)
  return event.ctrlKey === (has('control') || has('ctrl') || has('commandorcontrol')) &&
    event.metaKey === has('command') && event.altKey === has('alt') && event.shiftKey === has('shift')
}
