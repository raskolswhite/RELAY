import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Keyboard, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/utils'

// Well-known Windows system shortcuts that should always be flagged.
const WINDOWS_RESERVED: ReadonlySet<string> = new Set([
  'Alt+Tab', 'Alt+F4', 'Alt+Space', 'Alt+Enter', 'Alt+Escape',
  'Alt+Shift+Tab', 'Alt+Print',
  'Control+Alt+Delete', 'Control+Shift+Escape',
  'Control+C', 'Control+V', 'Control+X', 'Control+Z', 'Control+Y',
  'Control+A', 'Control+S', 'Control+W', 'Control+F', 'Control+N',
  'Control+P', 'Control+T', 'Control+Shift+T',
  'Super+D', 'Super+E', 'Super+I', 'Super+L', 'Super+R', 'Super+S',
  'Super+Tab', 'Super+A', 'Super+X', 'Super+V', 'Super+K',
  'Super+G', 'Super+H', 'Super+P', 'Super+M', 'Super+B',
  'Super+Shift+S',
  'Super+1', 'Super+2', 'Super+3', 'Super+4', 'Super+5',
  'Super+6', 'Super+7', 'Super+8', 'Super+9', 'Super+0',
  'Control+Escape', 'Print',
])

interface Conflict {
  kind: 'windows' | 'rule'
  label: string
}

interface Props {
  open: boolean
  currentHotkey: string
  /** Other rules' hotkeys (already normalized). Pass rule name + hotkey. */
  existingHotkeys: Array<{ name: string; hotkey: string }>
  /** Editing rule id — excluded from conflict check. */
  editingRuleId?: string
  onAccept: (hotkey: string) => void
  onClear: () => void
  onCancel: () => void
}

/** Map browser KeyboardEvent.key to Electron accelerator part. */
function mapKey(key: string): string | null {
  // Modifier-only or non-accelerator composition presses return null.
  if (['Control', 'Alt', 'AltGraph', 'Shift', 'Meta', 'OS', 'Dead', 'Unidentified', 'Process', 'Compose'].includes(key)) return null

  const map: Record<string, string> = {
    ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left',
    ArrowRight: 'Right', Escape: 'Escape', Enter: 'Return', Backspace: 'Backspace',
    Delete: 'Delete', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp',
    PageDown: 'PageDown', Insert: 'Insert', PrintScreen: 'Print',
    CapsLock: 'CapsLock', NumLock: 'NumLock', ScrollLock: 'ScrollLock',
    ContextMenu: 'ContextMenu', Pause: 'Pause',
  }
  if (map[key]) return map[key]
  if (/^F(\d{1,2})$/.test(key)) return key
  if (key.length === 1) return key.toUpperCase()
  return key
}

function buildAccelerator(e: KeyboardEvent): string | null {
  const key = mapKey(e.key)
  if (!key) return null

  const parts: string[] = []
  if (e.ctrlKey) parts.push('Control')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  if (e.metaKey) parts.push('Super')

  // Require at least one modifier for a valid global hotkey.
  if (parts.length === 0 && !['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'Print', 'Pause'].includes(key)) {
    return null
  }

  parts.push(key)
  return parts.join('+')
}

function checkConflict(accelerator: string, existingHotkeys: Props['existingHotkeys']): Conflict | null {
  const normalized = accelerator.toLowerCase()

  if (WINDOWS_RESERVED.has(accelerator)) {
    return { kind: 'windows', label: `${accelerator} is a reserved Windows shortcut` }
  }

  const clash = existingHotkeys.find((entry) => entry.hotkey.toLowerCase() === normalized)
  if (clash) {
    return { kind: 'rule', label: `Already used by rule "${clash.name}"` }
  }

  return null
}

export function HotkeyRecorderDialog({ open, currentHotkey, existingHotkeys, onAccept, onClear, onCancel }: Props): JSX.Element {
  const [recorded, setRecorded] = useState<string | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [listening, setListening] = useState(true)
  const containerRef = useRef<HTMLDivElement>(null)

  // Reset state on open
  useEffect(() => {
    if (open) {
      setRecorded(null)
      setConflict(null)
      setListening(true)
    }
  }, [open])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (!listening) return
    e.preventDefault()
    e.stopPropagation()

    const accelerator = buildAccelerator(e)
    if (!accelerator) return

    setRecorded(accelerator)
    setConflict(checkConflict(accelerator, existingHotkeys))
    setListening(false)
  }, [listening, existingHotkeys])

  useEffect(() => {
    if (!open || !listening) return
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [open, listening, handleKeyDown])

  // Focus the container so keyboard events are captured
  useEffect(() => {
    if (open && listening) {
      // small delay so the dialog animation finishes
      const timeout = setTimeout(() => containerRef.current?.focus(), 100)
      return () => clearTimeout(timeout)
    }
  }, [open, listening])

  const displayKeys = recorded?.split('+') ?? []
  const hasConflict = conflict !== null

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onCancel() }}>
      <DialogContent className="sm:max-w-md" ref={containerRef} tabIndex={-1} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="h-5 w-5" /> Record hotkey
          </DialogTitle>
          <DialogDescription>
            {currentHotkey ? `Current: ${currentHotkey}` : 'No hotkey set.'}
            {' '}Press your desired key combination.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-6">
          {listening ? (
            <div className="flex flex-col items-center gap-3">
              <div className="flex h-24 w-full items-center justify-center rounded-lg border-2 border-dashed border-muted-foreground/30">
                <span className="animate-pulse text-sm text-muted-foreground">Press a key combination…</span>
              </div>
              <p className="text-xs text-muted-foreground">Use at least one modifier (Ctrl, Alt, Shift, Win) + a key, or a function key alone.</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <div className={cn(
                'flex h-24 w-full items-center justify-center gap-1.5 rounded-lg border-2',
                hasConflict ? 'border-destructive/50 bg-destructive/5' : 'border-primary/50 bg-primary/5'
              )}>
                {displayKeys.map((key, i) => (
                  <span key={i}>
                    {i > 0 && <span className="mx-0.5 text-muted-foreground">+</span>}
                    <kbd className="inline-flex min-w-[2rem] items-center justify-center rounded-md border bg-muted px-2 py-1.5 text-sm font-medium shadow-sm">
                      {key === 'Super' ? '⊞ Win' : key}
                    </kbd>
                  </span>
                ))}
              </div>

              {hasConflict && (
                <div className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{conflict.label}</span>
                </div>
              )}

              {!hasConflict && (
                <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-400">
                  <Check className="h-4 w-4" /> No conflicts detected
                </div>
              )}

              <Button size="sm" variant="ghost" onClick={() => { setRecorded(null); setConflict(null); setListening(true) }}>
                Try again
              </Button>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          {currentHotkey && (
            <Button variant="outline" className="text-destructive hover:text-destructive" onClick={onClear}>
              <X className="mr-1.5 h-4 w-4" /> Remove hotkey
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button
            disabled={!recorded}
            onClick={() => recorded && onAccept(recorded)}
          >
            {hasConflict ? 'Use anyway' : 'Accept'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

