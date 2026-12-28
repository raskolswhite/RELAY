import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { Activity, ArrowDown, ArrowRight, ArrowUp, Check, GripVertical, PauseCircle, Power, Settings2 } from 'lucide-react'
import { AlertError } from '../../components/alert-error'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Progress } from '../../components/ui/progress'
import { Skeleton } from '../../components/ui/skeleton'
import { reducedFade, spring } from '../../lib/motion'
import { cn } from '../../lib/utils'
import type { ActivityEntry, Counts, DashboardWidgetId, EngineState, RuleRow } from '@shared/types/domain'
import { DashboardActivityCard } from './dashboard-activity-card'
import { DashboardRulesCard } from './dashboard-rules-card'
import { DashboardModesCard } from './dashboard-modes-card'
import { DashboardBatteryCard, DashboardHealthCard, DashboardNextRunCard } from './dashboard-status-cards'
import { ContextualHint } from '../onboarding/contextual-hint'

interface BentoDashboardProps {
  counts: Counts
  engineState: EngineState['state']
  rules: RuleRow[]
  recent: ActivityEntry[]
  loading: boolean
  error: string | null
  onRetry: () => void
  widgets: DashboardWidgetId[]
  onWidgetsChange: (widgets: DashboardWidgetId[]) => Promise<void>
}

interface WidgetSlotApi {
  el: HTMLDivElement
  syncToAnchor: (clientX: number, clientY: number, grabRatioX: number, grabOffsetY: number) => void
}

interface LastSwap {
  id: DashboardWidgetId
  px: number
  py: number
}

interface DragSession {
  id: DashboardWidgetId
  pointerId: number
  startX: number
  startY: number
  grabRatioX: number
  grabOffsetY: number
  startOrder: DashboardWidgetId[]
  latestOrder: DashboardWidgetId[]
  started: boolean
  lastSwap: LastSwap | null
}

interface DragAnchor {
  clientX: number
  clientY: number
  grabRatioX: number
  grabOffsetY: number
}

const DRAG_THRESHOLD_PX = 5
const HYSTERESIS_PX = 36
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"]'
const panelClass = 'overflow-hidden rounded-2xl border-border/70 shadow-sm'

type SpanCols = 5 | 6 | 7 | 12

const SPAN_CLASS: Record<SpanCols, string> = {
  5: 'md:col-span-5',
  6: 'md:col-span-6',
  7: 'md:col-span-7',
  12: 'md:col-span-12'
}

function engineDescription(engineState: EngineState['state'], enabledCount: number): string {
  if (engineState !== 'running') return 'Nothing will run until you enable a rule.'
  if (enabledCount === 0) return 'Set up a rule to give Relay something to watch.'
  return 'Relay is watching for app and schedule changes.'
}

/** Relay's data-driven adaptation of the asymmetric bento-01 dashboard grid. */
const WIDGETS: Array<{ id: DashboardWidgetId; label: string; preferredCols: 5 | 7 | 12 }> = [
  { id: 'modes', label: 'Modes and templates', preferredCols: 12 },
  { id: 'rules', label: 'Rules', preferredCols: 7 },
  { id: 'nextRun', label: 'Next scheduled runs', preferredCols: 5 },
  { id: 'battery', label: 'Battery', preferredCols: 5 },
  { id: 'activity', label: 'Recent activity', preferredCols: 7 },
  { id: 'health', label: 'Rule health', preferredCols: 5 }
]

const WIDGET_MAP = new Map(WIDGETS.map((widget) => [widget.id, widget]))

/**
 * Pack ordered widgets into 12-column rows so every row fills 100% of available
 * width (`12`, `7+5`, `5+7`, or `6+6`) regardless of user reorder or visibility.
 */
function computeBentoSpans(order: DashboardWidgetId[]): Map<DashboardWidgetId, SpanCols> {
  const spans = new Map<DashboardWidgetId, SpanCols>()
  const pairBuffer: DashboardWidgetId[] = []

  const flushBuffer = (): void => {
    if (pairBuffer.length === 0) return
    if (pairBuffer.length === 1) {
      spans.set(pairBuffer[0], 12)
      pairBuffer.length = 0
      return
    }
    const [first, second] = pairBuffer
    const firstPref = WIDGET_MAP.get(first)?.preferredCols ?? 6
    const secondPref = WIDGET_MAP.get(second)?.preferredCols ?? 6
    if (firstPref + secondPref === 12) {
      spans.set(first, firstPref)
      spans.set(second, secondPref)
    } else {
      spans.set(first, 6)
      spans.set(second, 6)
    }
    pairBuffer.length = 0
  }

  for (const id of order) {
    const meta = WIDGET_MAP.get(id)
    if (!meta) continue
    if (meta.preferredCols === 12) {
      flushBuffer()
      spans.set(id, 12)
      continue
    }
    pairBuffer.push(id)
    if (pairBuffer.length === 2) flushBuffer()
  }
  flushBuffer()

  return spans
}

function ordersEqual(a: DashboardWidgetId[], b: DashboardWidgetId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

function isInsideElement(px: number, py: number, el: HTMLDivElement): boolean {
  return (
    px >= el.offsetLeft &&
    px <= el.offsetLeft + el.offsetWidth &&
    py >= el.offsetTop &&
    py <= el.offsetTop + el.offsetHeight
  )
}

/**
 * Determine whether the pointer crossed the directional entry zone of `targetEl`
 * without triggering oscillation on cards of unequal sizes.
 */
function shouldSwapWithTarget(
  px: number,
  py: number,
  dragEl: HTMLDivElement,
  targetEl: HTMLDivElement,
  dragIdx: number,
  targetIdx: number,
  lastSwap: LastSwap | null,
  targetId: DashboardWidgetId
): boolean {
  if (!isInsideElement(px, py, targetEl)) return false

  const left = targetEl.offsetLeft
  const top = targetEl.offsetTop
  const width = targetEl.offsetWidth
  const height = targetEl.offsetHeight
  const dragTop = dragEl.offsetTop
  const dragHeight = dragEl.offsetHeight
  const verticalOverlap = Math.min(dragTop + dragHeight, top + height) - Math.max(dragTop, top)
  const sameRow = verticalOverlap > Math.min(dragHeight, height) * 0.4

  const threshX = Math.min(48, width * 0.35)
  const threshY = Math.min(48, height * 0.35)

  if (sameRow) {
    const crossed = targetIdx > dragIdx ? px >= left + threshX : px <= left + width - threshX
    if (!crossed) return false
    if (lastSwap && lastSwap.id === targetId) {
      return targetIdx > dragIdx ? px >= lastSwap.px + HYSTERESIS_PX : px <= lastSwap.px - HYSTERESIS_PX
    }
    return true
  }

  const crossed = targetIdx > dragIdx ? py >= top + threshY : py <= top + height - threshY
  if (!crossed) return false
  if (lastSwap && lastSwap.id === targetId) {
    return targetIdx > dragIdx ? py >= lastSwap.py + HYSTERESIS_PX : py <= lastSwap.py - HYSTERESIS_PX
  }
  return true
}

interface WidgetSlotProps {
  id: DashboardWidgetId
  label: string
  spanClass: string
  index: number
  total: number
  editing: boolean
  isDragging: boolean
  anyDragging: boolean
  reduceMotion: boolean
  orderKey: string
  dragAnchorRef: MutableRefObject<DragAnchor | null>
  registerSlot: (id: DashboardWidgetId, api: WidgetSlotApi | null) => void
  onStartDrag: (id: DashboardWidgetId, event: ReactPointerEvent<HTMLDivElement>) => void
  onMove: (delta: number) => void
  children: ReactNode
}

function WidgetSlot({
  id,
  label,
  spanClass,
  index,
  total,
  editing,
  isDragging,
  anyDragging,
  reduceMotion,
  orderKey,
  dragAnchorRef,
  registerSlot,
  onStartDrag,
  onMove,
  children
}: WidgetSlotProps): JSX.Element {
  const elRef = useRef<HTMLDivElement | null>(null)
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const wasDraggingRef = useRef(false)
  const settleControlsRef = useRef<Array<{ stop: () => void }>>([])

  const syncToAnchor = useCallback((clientX: number, clientY: number, grabRatioX: number, grabOffsetY: number): void => {
    const el = elRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const naturalLeft = rect.left - x.get()
    const naturalTop = rect.top - y.get()
    const desiredLeft = clientX - grabRatioX * el.offsetWidth
    const desiredTop = clientY - grabOffsetY
    x.jump(desiredLeft - naturalLeft)
    y.jump(desiredTop - naturalTop)
  }, [x, y])

  const setNodeRef = useCallback((node: HTMLDivElement | null): void => {
    elRef.current = node
    registerSlot(id, node ? { el: node, syncToAnchor } : null)
  }, [id, registerSlot, syncToAnchor])

  useLayoutEffect(() => {
    if (!isDragging || !dragAnchorRef.current) return
    const { clientX, clientY, grabRatioX, grabOffsetY } = dragAnchorRef.current
    syncToAnchor(clientX, clientY, grabRatioX, grabOffsetY)
  }, [orderKey, isDragging, dragAnchorRef, syncToAnchor])

  useEffect(() => {
    if (isDragging) {
      wasDraggingRef.current = true
      settleControlsRef.current.forEach((ctrl) => ctrl.stop())
      settleControlsRef.current = []
      return
    }
    if (!wasDraggingRef.current) return
    wasDraggingRef.current = false
    if (reduceMotion) {
      x.jump(0)
      y.jump(0)
      return
    }
    const transition = spring()
    settleControlsRef.current = [
      animate(x, 0, transition),
      animate(y, 0, transition)
    ]
  }, [isDragging, reduceMotion, x, y])

  useEffect(() => {
    return () => {
      settleControlsRef.current.forEach((ctrl) => ctrl.stop())
    }
  }, [])

  return (
    <motion.div
      ref={setNodeRef}
      layout={isDragging ? false : 'position'}
      transition={reduceMotion ? reducedFade : spring()}
      style={{ x, y, zIndex: isDragging ? 30 : undefined }}
      onPointerDown={(event) => {
        if (!editing) return
        if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) return
        onStartDrag(id, event)
      }}
      className={cn(
        'h-full min-w-0',
        spanClass,
        editing && (isDragging ? 'cursor-grabbing select-none' : 'cursor-grab select-none')
      )}
    >
      <motion.div
        animate={isDragging && !reduceMotion ? { scale: 1.015 } : { scale: 1 }}
        transition={reduceMotion ? reducedFade : spring()}
        className={cn(
          'flex h-full flex-col rounded-2xl transition-shadow duration-150 ease-out',
          isDragging && 'shadow-2xl ring-2 ring-primary/40',
          anyDragging && !isDragging && 'opacity-90'
        )}
      >
        <AnimatePresence initial={false}>
          {editing && (
            <motion.div
              key="edit-bar"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', marginBottom: 8 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0 }}
              transition={reduceMotion ? reducedFade : spring()}
              className="shrink-0 overflow-hidden"
            >
              <div
                onPointerDown={(event) => {
                  if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) return
                  event.stopPropagation()
                  onStartDrag(id, event)
                }}
                className={cn(
                  'flex touch-none select-none items-center justify-between rounded-lg border border-dashed bg-muted/30 p-1.5 transition-colors duration-150 ease-out hover:border-primary/45 hover:bg-muted/60',
                  isDragging ? 'cursor-grabbing border-primary/60 bg-muted/70' : 'cursor-grab'
                )}
              >
                <span className="flex items-center gap-1.5 pl-1 text-xs text-muted-foreground">
                  <GripVertical className="h-4 w-4 shrink-0" aria-hidden />
                  <span>Drag to reorder</span>
                  <span className="sr-only">{label}</span>
                </span>
                <span className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    disabled={index === 0}
                    aria-label={`Move ${label} up`}
                    onClick={() => onMove(-1)}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    disabled={index === total - 1}
                    aria-label={`Move ${label} down`}
                    onClick={() => onMove(1)}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="min-h-0 flex-1">{children}</div>
      </motion.div>
    </motion.div>
  )
}

export function BentoDashboard({ counts, engineState, rules, recent, loading, error, onRetry, widgets, onWidgetsChange }: BentoDashboardProps): JSX.Element {
  const osReduced = useReducedMotion()
  const reduceMotion = Boolean(osReduced) || (typeof document !== 'undefined' && document.documentElement.dataset.reducedMotion === 'true')
  const enabledPercent = counts.total > 0 ? Math.min(100, Math.round((counts.on / counts.total) * 100)) : 0
  const engineActive = !loading && engineState === 'running'
  const [editingWidgets, setEditingWidgets] = useState(false)
  const [localWidgets, setLocalWidgets] = useState<DashboardWidgetId[]>(widgets)
  const [draggedWidget, setDraggedWidget] = useState<DashboardWidgetId | null>(null)

  const gridRef = useRef<HTMLElement | null>(null)
  const slotApisRef = useRef<Map<DashboardWidgetId, WidgetSlotApi>>(new Map())
  const localWidgetsRef = useRef<DashboardWidgetId[]>(localWidgets)
  const dragSessionRef = useRef<DragSession | null>(null)
  const dragAnchorRef = useRef<DragAnchor | null>(null)

  localWidgetsRef.current = localWidgets

  const spanMap = useMemo(() => computeBentoSpans(localWidgets), [localWidgets])

  useEffect(() => {
    if (!dragSessionRef.current?.started) {
      setLocalWidgets(widgets)
    }
  }, [widgets])

  const registerSlot = useCallback((id: DashboardWidgetId, api: WidgetSlotApi | null): void => {
    if (api) slotApisRef.current.set(id, api)
    else slotApisRef.current.delete(id)
  }, [])

  const saveOrder = useCallback((next: DashboardWidgetId[]): void => {
    setLocalWidgets(next)
    void onWidgetsChange(next).catch(() => undefined)
  }, [onWidgetsChange])

  const moveWidget = useCallback((id: DashboardWidgetId, delta: number): void => {
    const currentList = localWidgetsRef.current
    const current = currentList.indexOf(id)
    const target = current + delta
    if (current < 0 || target < 0 || target >= currentList.length) return
    const next = [...currentList]
    ;[next[current], next[target]] = [next[target], next[current]]
    saveOrder(next)
  }, [saveOrder])

  const cleanupDragBodyState = useCallback((): void => {
    document.body.classList.remove('select-none', 'cursor-grabbing')
  }, [])

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent): void => {
      const session = dragSessionRef.current
      if (!session || event.pointerId !== session.pointerId) return

      if (!session.started) {
        if (Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < DRAG_THRESHOLD_PX) return
        session.started = true
        setDraggedWidget(session.id)
        document.body.classList.add('select-none', 'cursor-grabbing')
      }

      dragAnchorRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
        grabRatioX: session.grabRatioX,
        grabOffsetY: session.grabOffsetY
      }

      const dragSlot = slotApisRef.current.get(session.id)
      const gridEl = gridRef.current
      if (!dragSlot || !gridEl) return

      dragSlot.syncToAnchor(event.clientX, event.clientY, session.grabRatioX, session.grabOffsetY)

      const gridRect = gridEl.getBoundingClientRect()
      const px = event.clientX - gridRect.left
      const py = event.clientY - gridRect.top
      const currentOrder = session.latestOrder
      const dragIdx = currentOrder.indexOf(session.id)
      if (dragIdx < 0) return

      if (session.lastSwap) {
        const prevTarget = slotApisRef.current.get(session.lastSwap.id)
        if (!prevTarget || !isInsideElement(px, py, prevTarget.el)) {
          session.lastSwap = null
        }
      }

      let moved = false
      for (let i = 0; i < currentOrder.length; i += 1) {
        const targetId = currentOrder[i]
        if (targetId === session.id) continue
        const targetSlot = slotApisRef.current.get(targetId)
        if (!targetSlot) continue

        if (shouldSwapWithTarget(px, py, dragSlot.el, targetSlot.el, dragIdx, i, session.lastSwap, targetId)) {
          const next = [...currentOrder]
          next.splice(dragIdx, 1)
          next.splice(i, 0, session.id)
          session.latestOrder = next
          session.lastSwap = { id: targetId, px, py }
          setLocalWidgets(next)
          moved = true
          break
        }
      }

      if (!moved && currentOrder.length > 1) {
        const lastId = currentOrder[currentOrder.length - 1]
        const lastSlot = slotApisRef.current.get(lastId)
        if (lastSlot && py > lastSlot.el.offsetTop + lastSlot.el.offsetHeight + 8 && dragIdx < currentOrder.length - 1) {
          const next = currentOrder.filter((id) => id !== session.id)
          next.push(session.id)
          session.latestOrder = next
          session.lastSwap = null
          setLocalWidgets(next)
        }
      }
    }

    const finishDrag = (commit: boolean, pointerId?: number): void => {
      const session = dragSessionRef.current
      if (!session) return
      if (pointerId !== undefined && pointerId !== session.pointerId) return

      dragSessionRef.current = null
      dragAnchorRef.current = null
      cleanupDragBodyState()

      if (!session.started) return
      setDraggedWidget(null)

      if (commit) {
        if (!ordersEqual(session.startOrder, session.latestOrder)) {
          saveOrder(session.latestOrder)
        }
      } else {
        setLocalWidgets(session.startOrder)
      }
    }

    const handlePointerUp = (event: PointerEvent): void => finishDrag(true, event.pointerId)
    const handlePointerCancel = (event: PointerEvent): void => finishDrag(false, event.pointerId)
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && dragSessionRef.current?.started) {
        finishDrag(false)
      }
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
      window.removeEventListener('keydown', handleKeyDown)
      cleanupDragBodyState()
    }
  }, [cleanupDragBodyState, saveOrder])

  const startDrag = useCallback((id: DashboardWidgetId, event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!editingWidgets) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const slot = slotApisRef.current.get(id)
    if (!slot) return

    const rect = slot.el.getBoundingClientRect()
    const currentOrder = [...localWidgetsRef.current]
    const grabRatioX = rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0.5
    const grabOffsetY = Math.min(Math.max(0, event.clientY - rect.top), Math.max(24, rect.height - 16))
    dragSessionRef.current = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      grabRatioX,
      grabOffsetY,
      startOrder: currentOrder,
      latestOrder: currentOrder,
      started: false,
      lastSwap: null
    }
  }, [editingWidgets])

  const renderWidget = (id: DashboardWidgetId): JSX.Element => {
    if (id === 'modes') return <DashboardModesCard rules={rules} />
    if (id === 'rules') return <DashboardRulesCard rules={rules} loading={loading} />
    if (id === 'nextRun') return <DashboardNextRunCard rules={rules} />
    if (id === 'battery') return <DashboardBatteryCard />
    if (id === 'activity') return <DashboardActivityCard recent={recent} loading={loading} />
    return <DashboardHealthCard rules={rules} />
  }

  if (error) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <AlertError title="Dashboard could not load" description={error} className="min-w-0 flex-1" />
        <Button variant="outline" onClick={onRetry}>Try again</Button>
      </div>
    )
  }

  const orderKey = localWidgets.join(',')

  return (
    <MotionConfig reducedMotion="user">
      <section ref={gridRef} className="relative grid grid-cols-1 gap-4 md:grid-cols-12" aria-label="Relay overview">
        <Card data-tour="engine-overview" className={cn(panelClass, 'relative border-l-2 md:col-span-7', engineActive ? 'border-l-success' : 'border-l-transparent')}>
          {engineActive && <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-success/[0.07] blur-3xl" aria-hidden />}
          <CardHeader className="relative flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground"><Activity className="h-4 w-4" aria-hidden /></span>
              Automation engine
            </CardTitle>
            {loading ? <Skeleton className="h-5 w-20" /> : (
              <div
                role="status"
                aria-label={engineActive ? 'Automation engine active' : 'All rules paused'}
                className={cn('inline-flex items-center gap-2 text-xs font-semibold', engineActive ? 'text-success' : 'text-muted-foreground')}
              >
                {engineActive ? <Power className="h-4 w-4" aria-hidden /> : <PauseCircle className="h-4 w-4" aria-hidden />}
                <span>{engineActive ? 'Active' : 'Paused'}</span>
              </div>
            )}
          </CardHeader>
          <CardContent className="relative">
            {loading ? (
              <div className="space-y-4">
                <Skeleton className="h-12 w-32" />
                <Skeleton className="h-4 w-3/5" />
                <div className="grid grid-cols-3 gap-3 border-t border-border/60 pt-4">
                  {[0, 1, 2].map((item) => <Skeleton key={item} className="h-10 w-16" />)}
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="flex items-baseline gap-2 text-foreground">
                      <span className="text-5xl font-semibold leading-none tracking-[-0.05em] tabular-nums">{counts.on}</span>
                      <span className="text-sm text-muted-foreground">enabled {counts.on === 1 ? 'rule' : 'rules'}</span>
                    </p>
                    <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
                      {engineDescription(engineState, counts.on)}
                    </p>
                  </div>
                  <Link to="/rules" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-foreground underline-offset-4 hover:underline">
                    Manage rules <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </div>
                <div className="mt-6 grid grid-cols-3 gap-3 border-t border-border/60 pt-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Total rules</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{counts.total}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Turned off</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{counts.off}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Needs attention</p>
                    <p className={cn('mt-1 text-lg font-semibold tabular-nums', counts.broken > 0 && 'text-destructive')}>{counts.broken}</p>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className={cn(panelClass, 'md:col-span-5')}>
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground"><Check className="h-4 w-4" aria-hidden /></span>
              Rule coverage
            </CardTitle>
            {loading ? <Skeleton className="h-4 w-20" /> : <span className="text-xs tabular-nums text-muted-foreground">{enabledPercent}% enabled</span>}
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-3"><Skeleton className="h-9 w-20" /><Skeleton className="h-2 w-full" /><Skeleton className="h-4 w-2/3" /></div>
            ) : (
              <>
                <p className="text-4xl font-semibold leading-none tracking-[-0.04em] tabular-nums">{counts.total}</p>
                <p className="mt-2 text-sm text-muted-foreground">{counts.total === 1 ? 'rule set up' : 'rules set up'} on this device</p>
                <Progress value={enabledPercent} className="mt-5 h-2 bg-muted [&>div]:bg-success" aria-label={`${enabledPercent}% of rules are enabled`} />
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{counts.on} on</span>
                  <span>{counts.off} off</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <div className="flex items-center justify-between gap-3 md:col-span-12">
          <h2 className="text-sm font-semibold">Dashboard widgets</h2>
          <ContextualHint id="hint-dashboard-customize" isLoading={loading} hasError={Boolean(error)} placement="bottom">
            <Button size="sm" variant="outline" aria-pressed={editingWidgets} onClick={() => setEditingWidgets((value) => !value)}>
              <Settings2 className="mr-2 h-4 w-4" aria-hidden />
              {editingWidgets ? 'Done' : 'Customize'}
            </Button>
          </ContextualHint>
        </div>

        <AnimatePresence initial={false}>
          {editingWidgets && (
            <motion.div
              key="widget-picker"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={reduceMotion ? reducedFade : spring()}
              className="overflow-hidden md:col-span-12"
            >
              <div className="flex flex-wrap gap-2" aria-label="Choose dashboard widgets">
                {WIDGETS.map(({ id, label }) => {
                  const visible = localWidgets.includes(id)
                  return (
                    <Button
                      key={id}
                      size="sm"
                      variant={visible ? 'secondary' : 'outline'}
                      aria-pressed={visible}
                      onClick={() => saveOrder(visible ? localWidgets.filter((item) => item !== id) : [...localWidgets, id])}
                    >
                      {visible ? '✓ ' : '+ '}{label}
                    </Button>
                  )
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {localWidgets.map((id, index) => {
          const definition = WIDGET_MAP.get(id)
          if (!definition) return null
          const cols = spanMap.get(id) ?? definition.preferredCols
          return (
            <WidgetSlot
              key={id}
              id={id}
              label={definition.label}
              spanClass={SPAN_CLASS[cols]}
              index={index}
              total={localWidgets.length}
              editing={editingWidgets}
              isDragging={draggedWidget === id}
              anyDragging={draggedWidget !== null}
              reduceMotion={reduceMotion}
              orderKey={orderKey}
              dragAnchorRef={dragAnchorRef}
              registerSlot={registerSlot}
              onStartDrag={startDrag}
              onMove={(delta) => moveWidget(id, delta)}
            >
              {renderWidget(id)}
            </WidgetSlot>
          )
        })}
      </section>
    </MotionConfig>
  )
}
