import { useCallback, useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { Button, type ButtonProps } from './button'
import { cn } from '@renderer/lib/utils'

export interface HoldToDeleteButtonProps extends Omit<ButtonProps, 'onClick'> {
  /** Called once the user holds for `holdDurationMs`. */
  onDelete: () => void
  /** Hold duration in milliseconds before `onDelete` fires. */
  holdDurationMs?: number
  /** Optional custom icon; defaults to `Trash2`. */
  iconClassName?: string
}

/**
 * Tactile hold-to-delete button with a composite-only fill sweep and
 * keyboard Space/Enter hold support to prevent accidental deletions.
 */
export function HoldToDeleteButton({
  onDelete,
  holdDurationMs = 750,
  disabled,
  className,
  children,
  iconClassName,
  size = 'icon',
  variant = 'ghost',
  title = 'Hold to delete',
  ...props
}: HoldToDeleteButtonProps): JSX.Element {
  const reduceMotion = useReducedMotion()
  const [holding, setHolding] = useState(false)
  const [progress, setProgress] = useState(0)
  const rafRef = useRef<number | null>(null)
  const startTimeRef = useRef<number>(0)
  const completedRef = useRef(false)
  const onDeleteRef = useRef(onDelete)
  onDeleteRef.current = onDelete

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    setHolding(false)
    setProgress(0)
  }, [])

  const startHold = useCallback(() => {
    if (disabled || rafRef.current !== null) return
    completedRef.current = false
    setHolding(true)
    startTimeRef.current = performance.now()

    const tick = (now: number) => {
      const elapsed = now - startTimeRef.current
      const next = Math.min(1, elapsed / holdDurationMs)
      setProgress(next)
      if (next >= 1) {
        rafRef.current = null
        completedRef.current = true
        setHolding(false)
        setProgress(0)
        onDeleteRef.current()
        return
      }
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
  }, [disabled, holdDurationMs])

  useEffect(() => {
    if (disabled) stopHold()
  }, [disabled, stopHold])

  useEffect(() => stopHold, [stopHold])

  const isIconOnly = size === 'icon' && !children

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={disabled}
      title={title}
      data-holding={holding ? 'true' : undefined}
      className={cn(
        'relative overflow-hidden select-none touch-none transition-colors duration-150',
        holding
          ? 'text-destructive hover:text-destructive'
          : 'text-muted-foreground hover:text-destructive',
        !reduceMotion && holding && 'scale-[0.96]',
        className
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 || disabled) return
        event.currentTarget.setPointerCapture(event.pointerId)
        startHold()
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        stopHold()
      }}
      onPointerCancel={stopHold}
      onLostPointerCapture={stopHold}
      onKeyDown={(event) => {
        if (event.repeat) return
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault()
          startHold()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault()
          stopHold()
        }
      }}
      onBlur={stopHold}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 origin-left bg-destructive/20',
          !holding && 'transition-transform duration-150 ease-out'
        )}
        style={{
          transform: isIconOnly
            ? `scaleY(${progress})`
            : `scaleX(${progress})`,
          transformOrigin: isIconOnly ? 'bottom center' : 'left center'
        }}
      />
      <span className="relative z-10 inline-flex items-center justify-center">
        {children ?? <Trash2 className={cn('h-4 w-4', iconClassName)} aria-hidden="true" />}
      </span>
    </Button>
  )
}
