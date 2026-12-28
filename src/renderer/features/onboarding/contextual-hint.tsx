import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { useAppStore } from '../../stores/app.store'
import { useTypingActivity } from '../../hooks/use-typing-activity'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import { CONTEXTUAL_HINTS } from '@shared/onboarding/tour-config'
import { computeTooltipPosition, type TooltipPlacement } from '@shared/onboarding/tour-positioning'
import { cn } from '../../lib/utils'

interface ContextualHintProps {
  id: string
  children: ReactNode
  isLoading?: boolean
  hasError?: boolean
  placement?: TooltipPlacement
  className?: string
}

function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
}

export function ContextualHint({
  id,
  children,
  isLoading = false,
  hasError = false,
  placement = 'bottom',
  className
}: ContextualHintProps): JSX.Element {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  const descId = useId()

  const isTyping = useTypingActivity()
  const reduceMotion = useReducedMotionPref()

  const onboarding = useAppStore((s) => s.onboarding)
  const onboardingLoaded = useAppStore((s) => s.onboardingLoaded)
  const tourOpen = useAppStore((s) => s.tourOpen)
  const activeHintId = useAppStore((s) => s.activeHintId)
  const tryActivateHint = useAppStore((s) => s.tryActivateHint)
  const clearActiveHint = useAppStore((s) => s.clearActiveHint)
  const dismissHint = useAppStore((s) => s.dismissHint)

  const [modalOpen, setModalOpen] = useState(hasOpenModal)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  const visible = activeHintId === id
  const definition = CONTEXTUAL_HINTS[id]

  // Watch for open dialogs/alertdialogs so hints never overlap modals
  useEffect(() => {
    if (!onboardingLoaded) return
    const observer = new MutationObserver(() => {
      setModalOpen(hasOpenModal())
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [onboardingLoaded])

  // Activate only when all gating rules pass; suppress immediately when typing/loading/error/modal
  useEffect(() => {
    if (!onboardingLoaded || !definition) return

    if (isTyping || isLoading || hasError || modalOpen || tourOpen || !onboarding.showTips) {
      if (activeHintId === id) clearActiveHint(id)
      return
    }

    const timer = window.setTimeout(() => {
      tryActivateHint(id, {
        isTyping,
        isLoading,
        hasError,
        hasModalOpen: hasOpenModal()
      })
    }, 350)

    return () => window.clearTimeout(timer)
  }, [
    id,
    definition,
    onboardingLoaded,
    onboarding,
    tourOpen,
    activeHintId,
    isTyping,
    isLoading,
    hasError,
    modalOpen,
    tryActivateHint,
    clearActiveHint
  ])

  // Clear active hint on unmount without marking it permanently dismissed
  useEffect(() => {
    return () => {
      clearActiveHint(id)
    }
  }, [id, clearActiveHint])

  // Position floating tooltip safely inside viewport on resize/scroll
  useLayoutEffect(() => {
    if (!visible || !anchorRef.current) {
      setPos(null)
      return
    }

    const sync = (): void => {
      const anchor = anchorRef.current
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        setPos(null)
        return
      }
      const cardRect = cardRef.current?.getBoundingClientRect()
      const tooltipSize = {
        width: cardRect?.width && cardRect.width > 0 ? cardRect.width : 272,
        height: cardRect?.height && cardRect.height > 0 ? cardRect.height : 112
      }
      const computed = computeTooltipPosition({
        targetRect: {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          right: rect.right,
          bottom: rect.bottom
        },
        tooltipSize,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        preferred: placement
      })
      setPos({ top: computed.top, left: computed.left })
    }

    sync()
    window.addEventListener('resize', sync)
    window.addEventListener('scroll', sync, true)
    const observer = new ResizeObserver(sync)
    observer.observe(anchorRef.current)
    if (cardRef.current) observer.observe(cardRef.current)

    return () => {
      window.removeEventListener('resize', sync)
      window.removeEventListener('scroll', sync, true)
      observer.disconnect()
    }
  }, [visible, placement])

  const handleDismiss = (): void => {
    void dismissHint(id)
  }

  return (
    <div ref={anchorRef} className={cn('relative inline-flex', className)}>
      {children}
      {visible && definition && (
        <>
          <span
            className="pointer-events-none absolute -right-1 -top-1 z-20 flex h-2.5 w-2.5"
            aria-hidden="true"
          >
            {!reduceMotion && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
            )}
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" />
          </span>

          {typeof document !== 'undefined' &&
            createPortal(
              <div
                ref={cardRef}
                role="region"
                aria-labelledby={titleId}
                aria-describedby={descId}
                data-contextual-hint={id}
                style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}
                className="fixed z-40 w-[min(17rem,calc(100vw-24px))] rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    handleDismiss()
                  }
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <p id={titleId} className="text-xs font-semibold leading-snug">{definition.title}</p>
                  <button
                    type="button"
                    onClick={handleDismiss}
                    aria-label={`Dismiss tip: ${definition.title}`}
                    className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <p id={descId} className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {definition.body}
                </p>
                <div className="mt-2.5 flex justify-end">
                  <Button type="button" size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onClick={handleDismiss}>
                    Got it
                  </Button>
                </div>
              </div>,
              document.body
            )}
        </>
      )}
    </div>
  )
}
