import { cn } from '../lib/utils'
import { Button } from './ui/button'

interface BuilderFooterProps {
  onCancel: () => void
  onSave: () => void
  onSaveAndEnable: () => void
  saveDisabled?: boolean
}

/** Rule builder footer (registry button-group-10, adapted per spec §10.2). */
function BuilderFooter({ onCancel, onSave, onSaveAndEnable, saveDisabled = false }: BuilderFooterProps): React.ReactElement {
  const items = [
    { label: 'Cancel', onClick: onCancel, variant: 'outline' as const, disabled: false },
    { label: 'Save', onClick: onSave, variant: 'outline' as const, disabled: saveDisabled },
    { label: 'Save and enable', onClick: onSaveAndEnable, variant: 'default' as const, disabled: saveDisabled }
  ]
  return (
    <div className="inline-flex w-fit -space-x-px overflow-hidden rounded-full shadow-xs" role="group" aria-label="Builder actions">
      {items.map((item, index) => {
        const isFirst = index === 0
        const isLast = index === items.length - 1
        return (
          <Button
            key={item.label}
            variant={item.variant}
            disabled={item.disabled}
            className={cn(
              'h-8 gap-1.5 rounded-none px-3 text-sm shadow-none focus-visible:z-10 sm:px-4',
              isFirst ? 'rounded-l-full' : '',
              isLast ? 'rounded-r-full' : ''
            )}
            onClick={item.onClick}
          >
            {item.label}
          </Button>
        )
      })}
    </div>
  )
}

export default BuilderFooter
export { BuilderFooter }