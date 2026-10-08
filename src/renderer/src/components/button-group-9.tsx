import { cn } from '@renderer/lib/utils'

import { Button } from '@renderer/components/base-ui/button'

const OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
  { value: 'errored', label: 'Errored' }
] as const

interface ButtonGroup9Props {
  value: string
  onChange: (value: string) => void
}

/** Rules list filter (registry button-group-9, adapted per spec §10.2). */
function ButtonGroup9({ value, onChange }: ButtonGroup9Props): React.ReactElement {
  return (
    <div className="inline-flex w-fit -space-x-px rounded-full shadow-xs rtl:space-x-reverse" role="group" aria-label="Filter rules">
      {OPTIONS.map((option, index) => {
        const isFirst = index === 0
        const isLast = index === OPTIONS.length - 1
        const active = option.value === value

        return (
          <Button
            key={option.value}
            variant="outline"
            aria-pressed={active}
            className={cn(
              'border-border/70 bg-background text-foreground hover:[&_svg]:text-muted-foreground h-7 gap-1.5 rounded-none px-2.5 text-[0.8rem] shadow-none focus-visible:z-10 sm:h-8 sm:gap-2 sm:px-3 sm:text-sm',
              isFirst ? 'rounded-l-full' : '',
              isLast ? 'rounded-r-full' : '',
              active && 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground'
            )}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        )
      })}
    </div>
  )
}

export default ButtonGroup9
export { ButtonGroup9 }
