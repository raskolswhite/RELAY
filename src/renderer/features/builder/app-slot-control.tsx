import { useState } from 'react'
import { FolderOpen, Keyboard, MousePointerClick } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { cn } from '../../lib/utils'
import { AppIcon } from './app-icon'

function baseName(filePath: string): string {
  return filePath.replace(/^.*[\\/]/, '')
}

function displayFromValue(value: string, displayName?: string | null): string {
  if (displayName?.trim()) return displayName.trim()
  const base = baseName(value.trim())
  return base.replace(/\.exe$/i, '') || base
}

interface AppSlotControlProps {
  /** Current saved value: full exe path (for startApp/trigger) or exe name (for closeApp). */
  value: string
  /** Optional exe path to resolve the real app icon when value is just an exe name. */
  iconPath?: string | null
  /** Optional friendly name shown above the exe subtitle. */
  displayName?: string | null
  /** Button headline when no app is chosen yet. */
  emptyLabel: string
  /** Helper text shown inside the empty picker button. */
  emptyHint?: string
  /** Manual input label and placeholder (stays available for manual additions). */
  manualLabel: string
  manualPlaceholder: string
  inputAriaLabel: string
  pickAriaLabel: string
  allowPicker?: boolean
  onPick: () => void
  onChangeManual: (next: string) => void
}

export function AppSlotControl({
  value,
  iconPath,
  displayName,
  emptyLabel,
  emptyHint = 'Pick from running or installed apps, or browse an .exe.',
  manualLabel,
  manualPlaceholder,
  inputAriaLabel,
  pickAriaLabel,
  allowPicker = true,
  onPick,
  onChangeManual
}: AppSlotControlProps): JSX.Element {
  const [manualOpen, setManualOpen] = useState(false)
  const hasValue = value.trim().length > 0
  const resolvedIconPath = iconPath ?? (value.includes('\\') || value.includes('/') ? value : null)
  const primaryName = hasValue ? displayFromValue(value, displayName) : ''
  const subtitle = hasValue ? (value.includes('\\') || value.includes('/') ? baseName(value) : value) : ''

  return (
    <div className="space-y-2">
      {hasValue ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-muted/20 p-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <AppIcon exePath={resolvedIconPath} size={32} className="h-9 w-9" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{primaryName}</p>
              <p className="truncate text-[11px] text-muted-foreground" title={value}>{subtitle}</p>
            </div>
          </div>
          {allowPicker && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={pickAriaLabel}
              onClick={onPick}
            >
              <FolderOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Change
            </Button>
          )}
        </div>
      ) : allowPicker ? (
        <button
          type="button"
          aria-label={pickAriaLabel}
          onClick={onPick}
          className={cn(
            'flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 px-3.5 py-3 text-left transition-all duration-150',
            'hover:border-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]'
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <MousePointerClick className="h-4 w-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">{emptyLabel}</span>
            <span className="block truncate text-xs text-muted-foreground">{emptyHint}</span>
          </span>
        </button>
      ) : null}

      <div className="space-y-1.5">
        {allowPicker && (
          <button
            type="button"
            onClick={() => setManualOpen((open) => !open)}
            aria-expanded={manualOpen}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Keyboard className="h-3 w-3" aria-hidden />
            <span>{manualOpen ? `Hide ${manualLabel.toLowerCase()}` : `Enter ${manualLabel.toLowerCase()} manually`}</span>
          </button>
        )}

        {(manualOpen || !allowPicker) && (
          <label className="grid gap-1 text-xs text-muted-foreground">
            <span>{manualLabel}</span>
            <Input
              value={value}
              placeholder={manualPlaceholder}
              aria-label={inputAriaLabel}
              onChange={(event) => onChangeManual(event.target.value)}
            />
          </label>
        )}
      </div>
    </div>
  )
}
