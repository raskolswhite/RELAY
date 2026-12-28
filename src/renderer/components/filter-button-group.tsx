import { cn } from '../lib/utils'
import { motion } from 'motion/react'
import { useId } from 'react'

const OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
  { value: 'errored', label: 'Errored' }
] as const

interface FilterButtonGroupProps {
  value: string
  onChange: (value: string) => void
}

/** Rules list filter with animated sliding indicator. */
function FilterButtonGroup({ value, onChange }: FilterButtonGroupProps): React.ReactElement {
  const layoutId = useId()

  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted/50 p-1" role="group" aria-label="Filter rules">
      {OPTIONS.map((option) => {
        const active = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={cn(
              'relative z-10 rounded-md px-3 py-1.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
              active
                ? 'text-foreground'
                : 'text-muted-foreground hover:text-foreground/80'
            )}
            onClick={() => onChange(option.value)}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-md bg-background shadow-sm ring-1 ring-border/60"
                transition={{ type: 'spring', duration: 0.35, bounce: 0.15 }}
              />
            )}
            <span className="relative">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export default FilterButtonGroup
export { FilterButtonGroup }
