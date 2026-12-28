import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Badge } from '../../components/ui/badge'
import { useAppStore } from '../../stores/app.store'
import { reducedFade, spring } from '../../lib/motion'
import { useReducedMotionPref } from '../../hooks/use-reduced-motion-pref'
import { TOUR_WELCOME, getStepText } from '@shared/onboarding/tour-config'
import { computeTooltipPosition, padSpotlightRect, type RectBox, type SizeBox } from '@shared/onboarding/tour-positioning'

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

function toRectBox(rect: DOMRect): RectBox {
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.right,
    bottom: rect.bottom
  }
}

function isEditableFocused(): boolean {
  const el = document.activeElement
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
}

export function Onboarding(): JSX.Element | null {
  const navigate = useNavigate()
  const location = useLocation()
  const reduceMotion = useReducedMotionPref()

  const tourOpen = useAppStore((s) => s.tourOpen)
  const tourMode = useAppStore((s) => s.tourMode)
  const tourPhase = useAppStore((s) => s.tourPhase)
  const tourStepIndex = useAppStore((s) => s.tourStepIndex)
  const tourSteps = useAppStore((s) => s.tourSteps)
  const beginTourFromWelcome = useAppStore((s) => s.beginTourFromWelcome)
  const setTourStepIndex = useAppStore((s) => s.setTourStepIndex)
  const finishTour = useAppStore((s) => s.finishTour)
  const skipTour = useAppStore((s) => s.skipTour)

  const titleId = useId()
  const descId = useId()
  const cardRef = useRef<HTMLDivElement | null>(null)
  const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null)
  const setCardRefs = useCallback((node: HTMLDivElement | null) => {
    cardRef.current = node
    setCardEl(node)
  }, [])
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const navDirectionRef = useRef<1 | -1>(1)
  const attemptedStepsRef = useRef<Set<number>>(new Set())

  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null)
  const [targetRect, setTargetRect] = useState<RectBox | null>(null)
  const [tooltipSize, setTooltipSize] = useState<SizeBox>({ width: 340, height: 190 })
  const [viewport, setViewport] = useState<SizeBox>(() => ({
    width: typeof document !== 'undefined' ? document.documentElement.clientWidth : 1100,
    height: typeof document !== 'undefined' ? document.documentElement.clientHeight : 720
  }))

  const currentStep = tourPhase === 'step' ? tourSteps[tourStepIndex] ?? null : null
  const isLastStep = tourStepIndex >= tourSteps.length - 1 || Boolean(currentStep?.isFinal)

  const goToStep = useCallback(
    (nextIndex: number, direction: 1 | -1) => {
      navDirectionRef.current = direction
      if (nextIndex >= tourSteps.length) {
        void finishTour()
        return
      }
      if (nextIndex < 0) return
      void setTourStepIndex(nextIndex)
    },
    [finishTour, setTourStepIndex, tourSteps.length]
  )

  const handleAdvance = useCallback(() => {
    attemptedStepsRef.current.clear()
    if (isLastStep) {
      void finishTour()
    } else {
      goToStep(tourStepIndex + 1, 1)
    }
  }, [finishTour, goToStep, isLastStep, tourStepIndex])

  const handleBack = useCallback(() => {
    attemptedStepsRef.current.clear()
    if (tourStepIndex > 0) goToStep(tourStepIndex - 1, -1)
  }, [goToStep, tourStepIndex])

  const handleSkip = useCallback(() => {
    attemptedStepsRef.current.clear()
    void skipTour()
  }, [skipTour])

  // Capture and restore focus around tour open/close
  useEffect(() => {
    if (tourOpen) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      attemptedStepsRef.current.clear()
      return
    }
    const prev = previousFocusRef.current
    previousFocusRef.current = null
    if (prev && prev.isConnected) {
      prev.focus({ preventScroll: true })
    }
  }, [tourOpen])

  // Navigate to step's route if needed
  useEffect(() => {
    if (!tourOpen || tourPhase !== 'step' || !currentStep?.route) return
    if (location.pathname !== currentStep.route) {
      navigate(currentStep.route)
    }
  }, [tourOpen, tourPhase, currentStep?.route, location.pathname, navigate])

  // Locate the anchored UI element; gracefully skip missing anchors
  useEffect(() => {
    if (!tourOpen || tourPhase !== 'step' || !currentStep) {
      setTargetEl(null)
      setTargetRect(null)
      return
    }

    if (currentStep.route && location.pathname !== currentStep.route) {
      setTargetEl(null)
      setTargetRect(null)
      return
    }

    let cancelled = false
    let rafId = 0

    const findTarget = (): HTMLElement | null => {
      const candidate = document.querySelector(currentStep.anchor)
      return isElementVisible(candidate) ? candidate : null
    }

    const immediate = findTarget()
    if (immediate) {
      attemptedStepsRef.current.clear()
      immediate.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' })
      setTargetEl(immediate)
      setTargetRect(toRectBox(immediate.getBoundingClientRect()))
      return
    }

    const deadline = performance.now() + 1000
    const poll = (): void => {
      if (cancelled) return
      const found = findTarget()
      if (found) {
        attemptedStepsRef.current.clear()
        found.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' })
        setTargetEl(found)
        setTargetRect(toRectBox(found.getBoundingClientRect()))
        return
      }
      if (performance.now() < deadline) {
        rafId = window.requestAnimationFrame(poll)
        return
      }

      // Anchor missing or hidden: skip gracefully without crashing
      attemptedStepsRef.current.add(tourStepIndex)
      const dir = navDirectionRef.current
      let candidateIdx = tourStepIndex + dir
      while (candidateIdx >= 0 && candidateIdx < tourSteps.length && attemptedStepsRef.current.has(candidateIdx)) {
        candidateIdx += dir
      }
      if (candidateIdx >= 0 && candidateIdx < tourSteps.length) {
        void setTourStepIndex(candidateIdx)
      } else {
        attemptedStepsRef.current.clear()
        void finishTour()
      }
    }

    rafId = window.requestAnimationFrame(poll)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(rafId)
    }
  }, [tourOpen, tourPhase, currentStep, location.pathname, tourStepIndex, tourSteps.length, reduceMotion, setTourStepIndex, finishTour])

  // Reposition on resize, scroll, and target resize
  useEffect(() => {
    if (!tourOpen) return

    const sync = (): void => {
      setViewport({
        width: document.documentElement.clientWidth || window.innerWidth,
        height: document.documentElement.clientHeight || window.innerHeight
      })
      if (targetEl && targetEl.isConnected && isElementVisible(targetEl)) {
        setTargetRect(toRectBox(targetEl.getBoundingClientRect()))
      }
    }

    sync()
    window.addEventListener('resize', sync)
    window.addEventListener('scroll', sync, true)

    const observer = new ResizeObserver(sync)
    if (targetEl) observer.observe(targetEl)
    observer.observe(document.documentElement)

    return () => {
      window.removeEventListener('resize', sync)
      window.removeEventListener('scroll', sync, true)
      observer.disconnect()
    }
  }, [tourOpen, targetEl])

  // Track tooltip dimensions for accurate viewport clamping
  useLayoutEffect(() => {
    if (!cardEl) return
    const updateSize = (): void => {
      const rect = cardEl.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setTooltipSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height }
        )
      }
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(cardEl)
    return () => observer.disconnect()
  }, [cardEl])

  // Advance automatically when user completes the step's real action
  useEffect(() => {
    if (!tourOpen || tourPhase !== 'step' || !currentStep?.action || !targetEl) return
    const action = currentStep.action
    const actionEl = action.targetSelector
      ? (targetEl.querySelector(action.targetSelector) ?? document.querySelector(action.targetSelector))
      : targetEl
    if (!actionEl || !(actionEl instanceof HTMLElement)) return

    if (action.type === 'click') {
      const onClick = (): void => {
        handleAdvance()
      }
      actionEl.addEventListener('click', onClick, { once: true })
      return () => actionEl.removeEventListener('click', onClick)
    }

    if (action.type === 'input') {
      const inputEl =
        actionEl instanceof HTMLInputElement || actionEl instanceof HTMLTextAreaElement
          ? actionEl
          : actionEl.querySelector('input, textarea')
      if (!inputEl || !(inputEl instanceof HTMLInputElement || inputEl instanceof HTMLTextAreaElement)) return

      let debounceId: number | null = null
      const clearDebounce = (): void => {
        if (debounceId !== null) {
          window.clearTimeout(debounceId)
          debounceId = null
        }
      }
      const onInput = (): void => {
        clearDebounce()
        if (inputEl.value.trim().length > 0) {
          debounceId = window.setTimeout(() => {
            handleAdvance()
          }, 650)
        }
      }
      const onKeyDown = (event: Event): void => {
        if (event instanceof KeyboardEvent && event.key === 'Enter' && inputEl.value.trim().length > 0) {
          clearDebounce()
          handleAdvance()
        }
      }
      inputEl.addEventListener('input', onInput)
      inputEl.addEventListener('keydown', onKeyDown)
      return () => {
        clearDebounce()
        inputEl.removeEventListener('input', onInput)
        inputEl.removeEventListener('keydown', onKeyDown)
      }
    }
  }, [tourOpen, tourPhase, currentStep, targetEl, handleAdvance])

  // Move focus into the tour card when opening welcome or moving to a step
  useEffect(() => {
    if (!tourOpen) return
    const card = cardRef.current
    if (!card) return
    if (tourPhase === 'step' && currentStep?.action?.type === 'input' && targetEl?.contains(document.activeElement)) {
      return
    }
    const timer = window.setTimeout(() => {
      card.focus({ preventScroll: true })
    }, 20)
    return () => window.clearTimeout(timer)
  }, [tourOpen, tourPhase, tourStepIndex, currentStep?.action?.type, targetEl])

  // Keyboard navigation: Esc closes (= skipped), Arrows move Back/Next, Tab trapped on Welcome
  useEffect(() => {
    if (!tourOpen) return

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (document.querySelector('[data-radix-dialog-content], [role="alertdialog"]')) return

      if (event.key === 'Escape') {
        event.preventDefault()
        handleSkip()
        return
      }

      if (tourPhase === 'welcome') {
        if (event.key === 'Tab' && cardRef.current) {
          const focusables = Array.from(
            cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')
          )
          if (focusables.length > 0) {
            const first = focusables[0]
            const last = focusables[focusables.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first.focus()
            }
          }
        }
        return
      }

      if (isEditableFocused()) return

      if (event.key === 'ArrowRight') {
        event.preventDefault()
        handleAdvance()
      } else if (event.key === 'ArrowLeft' && tourStepIndex > 0) {
        event.preventDefault()
        handleBack()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tourOpen, tourPhase, tourStepIndex, handleSkip, handleAdvance, handleBack])

  if (!tourOpen || typeof document === 'undefined') return null

  const transition = reduceMotion ? reducedFade : spring()

  if (tourPhase === 'welcome') {
    return createPortal(
      <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="presentation">
        <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px]" aria-hidden="true" />
        <motion.div
          ref={setCardRefs}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descId}
          tabIndex={-1}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={transition}
          className="relative z-10 w-full max-w-md rounded-2xl border bg-background p-6 text-foreground shadow-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="space-y-2">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">{TOUR_WELCOME.title}</h2>
            <p id={descId} className="text-sm leading-relaxed text-muted-foreground">{TOUR_WELCOME.sentence}</p>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Button type="button" variant="outline" className="w-full" onClick={handleSkip}>
              {TOUR_WELCOME.skipLabel}
            </Button>
            <Button type="button" variant="secondary" className="w-full" onClick={() => void beginTourFromWelcome()}>
              {TOUR_WELCOME.startLabel}
            </Button>
          </div>
        </motion.div>
      </div>,
      document.body
    )
  }

  if (!currentStep) return null

  const spotlight = targetRect ? padSpotlightRect(targetRect, viewport) : null
  const tooltipPos = computeTooltipPosition({
    targetRect,
    tooltipSize,
    viewport,
    preferred: currentStep.placement ?? 'auto'
  })
  const stepText = getStepText(currentStep, tourMode)

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[60]" role="presentation">
      {spotlight ? (
        <>
          <div
            className="pointer-events-none fixed left-0 right-0 top-0 bg-black/55 transition-[height] duration-150"
            style={{ height: spotlight.top }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed bottom-0 left-0 right-0 bg-black/55 transition-[top] duration-150"
            style={{ top: spotlight.bottom }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed left-0 bg-black/55 transition-[top,width,height] duration-150"
            style={{ top: spotlight.top, width: spotlight.left, height: spotlight.height }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed right-0 bg-black/55 transition-[top,left,height] duration-150"
            style={{ top: spotlight.top, left: spotlight.right, height: spotlight.height }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed rounded-xl ring-2 ring-primary shadow-[0_0_0_1px_hsl(var(--primary)/0.35)] transition-all duration-150"
            style={{
              top: spotlight.top,
              left: spotlight.left,
              width: spotlight.width,
              height: spotlight.height
            }}
            aria-hidden="true"
          />
        </>
      ) : (
        <div className="pointer-events-none fixed inset-0 bg-black/55" aria-hidden="true" />
      )}

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${tourMode}-${currentStep.id}`}
          ref={setCardRefs}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={descId}
          tabIndex={-1}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={transition}
          style={{ top: tooltipPos.top, left: tooltipPos.left }}
          className="pointer-events-auto fixed z-10 w-[min(22rem,calc(100vw-24px))] rounded-2xl border bg-background p-4 text-foreground shadow-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              {tourMode === 'refresher' && (
                <Badge variant="secondary" className="px-2 py-0 text-[10px]">Refresher</Badge>
              )}
              {tourMode === 'whats_new' && (
                <Badge variant="secondary" className="px-2 py-0 text-[10px]">What&apos;s new</Badge>
              )}
              <h2 id={titleId} className="text-base font-semibold leading-snug tracking-tight">
                {currentStep.title}
              </h2>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0 text-muted-foreground"
              aria-label="Skip tour"
              onClick={handleSkip}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <p id={descId} className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {stepText}
          </p>

          {currentStep.action && (
            <p className="mt-2 text-xs font-medium text-primary" aria-live="polite">
              {currentStep.action.hint}
            </p>
          )}

          <div className="mt-4 flex items-center justify-between gap-2">
            <div
              className="flex items-center gap-1.5"
              role="group"
              aria-label={`Step ${tourStepIndex + 1} of ${tourSteps.length}`}
            >
              {tourSteps.map((step, index) => (
                <span
                  key={step.id}
                  aria-hidden="true"
                  className={
                    index === tourStepIndex
                      ? 'h-1.5 w-5 rounded-full bg-primary transition-all duration-150'
                      : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/30'
                  }
                />
              ))}
              <span className="sr-only">
                Step {tourStepIndex + 1} of {tourSteps.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={handleSkip}>
                Skip
              </Button>
              {tourStepIndex > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={handleBack}>
                  Back
                </Button>
              )}
              <Button type="button" size="sm" onClick={handleAdvance}>
                {isLastStep ? 'Done' : 'Next'}
              </Button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>,
    document.body
  )
}
