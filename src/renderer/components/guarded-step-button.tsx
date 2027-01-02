import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Button, type ButtonProps } from './ui/button'
import { cn } from '../lib/utils'
import { useReducedMotionPref } from '../hooks/use-reduced-motion-pref'

interface GuardedStepButtonProps extends Omit<ButtonProps, 'onClick' | 'disabled'> {
  /** Whether the step requirements are satisfied and navigation is allowed. */
  ready: boolean
  /** Plain-English explanation shown when blocked and clicked. */
  blockedReason?: string | null
  /** Optional external counter to re-trigger the shake animation. */
  shakeKey?: number
  /** Called only when `ready` is true. */
  onProceed: () => void
  /** Called when the user clicks while blocked (e.g., to reveal an inline error banner). */
  onBlockedClick?: (reason: string) => void
}

/**
 * Step navigation button that looks muted/unavailable when prerequisites are
 * missing, yet stays clickable so clicking shakes it and surfaces what is wrong.
 */
export function GuardedStepButton({
  ready,
  blockedReason,
  shakeKey = 0,
  onProceed,
  onBlockedClick,
  className,
  children,
  ...props
}: GuardedStepButtonProps): JSX.Element {
  const reduceMotion = useReducedMotionPref()
  const [localShake, setLocalShake] = useState(0)
  const triggerCount = localShake + shakeKey

  useEffect(() => {
    if (ready && localShake > 0) setLocalShake(0)
  }, [ready, localShake])

  const handleClick = (): void => {
    if (ready) {
      onProceed()
      return
    }
    setLocalShake((count) => count + 1)
    if (blockedReason) onBlockedClick?.(blockedReason)
  }

  return (
    <motion.div
      key={ready ? 'ready' : `blocked-${triggerCount}`}
      initial={false}
      animate={!ready && triggerCount > 0 && !reduceMotion ? { x: [0, -7, 7, -5, 5, -2, 2, 0] } : { x: 0 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
      className="inline-flex"
    >
      <Button
        {...props}
        type="button"
        aria-disabled={!ready}
        title={!ready && blockedReason ? blockedReason : props.title}
        onClick={handleClick}
        className={cn(
          !ready &&
            'cursor-not-allowed opacity-55 shadow-none hover:opacity-65 active:scale-100',
          !ready &&
            props.variant !== 'ghost' &&
            props.variant !== 'outline' &&
            'bg-muted text-muted-foreground hover:bg-muted',
          className
        )}
      >
        {children}
      </Button>
    </motion.div>
  )
}
