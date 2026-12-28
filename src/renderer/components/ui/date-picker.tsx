import * as React from "react"
import { Calendar as CalendarIcon, X } from "lucide-react"
import { cn } from "@renderer/lib/utils"
import { Button } from "./button"
import { Calendar } from "./calendar"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"

export interface DatePickerProps {
  value?: string | null
  onChange: (dateStr: string) => void
  placeholder?: string
  className?: string
  label?: string
  align?: "start" | "center" | "end"
}

function parseDate(str: string): Date | undefined {
  if (!str) return undefined
  const parts = str.split("-").map(Number)
  if (parts.length !== 3 || parts.some(isNaN)) return undefined
  return new Date(parts[0], parts[1] - 1, parts[2])
}

function formatDateToIso(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function DatePicker({
  value,
  onChange,
  placeholder = "Pick date",
  className,
  label,
  align = "start"
}: DatePickerProps): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const date = value ? parseDate(value) : undefined

  const handleSelect = (selected: Date | undefined) => {
    if (selected) {
      onChange(formatDateToIso(selected))
    } else {
      onChange("")
    }
    setOpen(false)
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange("")
  }

  const formattedDate = date
    ? date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric"
      })
    : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            "h-9 px-3 text-sm font-normal justify-between shadow-xs border-input hover:bg-accent text-foreground",
            !date && "text-muted-foreground",
            className
          )}
        >
          <div className="flex items-center gap-2 truncate">
            <CalendarIcon className="size-3.5 opacity-60 shrink-0" />
            <span className="truncate">
              {date ? (
                <>
                  {label && <span className="text-muted-foreground mr-1">{label}:</span>}
                  <span className="font-medium text-foreground">{formattedDate}</span>
                </>
              ) : (
                label || placeholder
              )}
            </span>
          </div>
          {date && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date"
              className="ml-1 rounded-sm p-0.5 opacity-60 hover:opacity-100 hover:bg-muted"
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  e.stopPropagation()
                  onChange("")
                }
              }}
            >
              <X className="size-3.5" />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto overflow-hidden p-0 rounded-xl shadow-lg border border-border" align={align}>
        <Calendar
          mode="single"
          selected={date}
          onSelect={handleSelect}
        />
      </PopoverContent>
    </Popover>
  )
}
