import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ElementType, HTMLAttributes, PointerEvent as ReactPointerEvent, ReactNode, RefAttributes } from 'react'
import { cn } from '../lib/utils'
import './liquid-scroll.css'

interface LiquidScrollProps {
  children: ReactNode
  className?: string
  viewportClassName?: string
  viewportAs?: ElementType<HTMLAttributes<HTMLDivElement> & RefAttributes<HTMLDivElement>>
  contentClassName?: string
  maxHeight?: CSSProperties['maxHeight']
}

interface EdgeSpring {
  position: number
  velocity: number
}

interface ScrollGeometry {
  trackHeight: number
  baseThumbHeight: number
  scrollRange: number
  baseThumbTop: number
  scrollable: boolean
}

interface DragState {
  pointerId: number
  startY: number
  startScrollTop: number
}

const INITIAL_GEOMETRY: ScrollGeometry = {
  trackHeight: 0,
  baseThumbHeight: 0,
  scrollRange: 0,
  baseThumbTop: 0,
  scrollable: false
}

export function LiquidScroll({
  children,
  className,
  viewportClassName,
  viewportAs,
  contentClassName,
  maxHeight
}: LiquidScrollProps): JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const geometryRef = useRef<ScrollGeometry>(INITIAL_GEOMETRY)
  const topEdgeRef = useRef<EdgeSpring>({ position: 0, velocity: 0 })
  const bottomEdgeRef = useRef<EdgeSpring>({ position: 0, velocity: 0 })
  const directionRef = useRef<'up' | 'down'>('down')
  const previousScrollTopRef = useRef(0)
  const dragRef = useRef<DragState | null>(null)
  const animationFrameRef = useRef<number | null>(null)
  const lastFrameTimeRef = useRef(0)
  const scrollFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reducedMotionRef = useRef(false)
  const initializedRef = useRef(false)
  const [scrollable, setScrollable] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [scrollActivity, setScrollActivity] = useState(false)
  const bounded = maxHeight !== undefined
  const visible = scrollable && (hovered || dragging || scrollActivity)
  const Viewport = viewportAs ?? 'div'

  const renderThumb = useCallback((): void => {
    const thumb = thumbRef.current
    const geometry = geometryRef.current
    if (!thumb || !geometry.scrollable) return

    const top = topEdgeRef.current.position
    const bottom = bottomEdgeRef.current.position
    const height = Math.max(20, Math.min(geometry.trackHeight + 12, bottom - top))
    const renderTop = Math.max(-6, Math.min(geometry.trackHeight - height + 6, top))
    const stretch = (height - geometry.baseThumbHeight) / geometry.baseThumbHeight
    const scaleX = 1 - Math.min(0.35, Math.abs(stretch) * 0.5)
    thumb.style.height = `${height}px`
    thumb.style.transform = `translate3d(0, ${renderTop}px, 0) scaleX(${scaleX})`
  }, [])

  const cancelAnimation = useCallback((): void => {
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
    lastFrameTimeRef.current = 0
  }, [])

  const animate = useCallback((timestamp: number): void => {
    animationFrameRef.current = null
    const geometry = geometryRef.current
    if (!geometry.scrollable) return

    if (reducedMotionRef.current) {
      topEdgeRef.current.position = geometry.baseThumbTop
      topEdgeRef.current.velocity = 0
      bottomEdgeRef.current.position = geometry.baseThumbTop + geometry.baseThumbHeight
      bottomEdgeRef.current.velocity = 0
      renderThumb()
      lastFrameTimeRef.current = 0
      return
    }

    const dt = Math.min(lastFrameTimeRef.current ? (timestamp - lastFrameTimeRef.current) / 1000 : 1 / 60, 1 / 30)
    lastFrameTimeRef.current = timestamp
    const topIsLeader = directionRef.current === 'up'
    const topStiffness = topIsLeader ? 260 : 110
    const topDamping = topIsLeader ? 20 : 11
    const bottomStiffness = topIsLeader ? 110 : 260
    const bottomDamping = topIsLeader ? 11 : 20
    const top = topEdgeRef.current
    const bottom = bottomEdgeRef.current
    const topTarget = geometry.baseThumbTop
    const bottomTarget = geometry.baseThumbTop + geometry.baseThumbHeight

    const topAcceleration = topStiffness * (topTarget - top.position) - topDamping * top.velocity
    top.velocity += topAcceleration * dt
    top.position += top.velocity * dt

    const bottomAcceleration = bottomStiffness * (bottomTarget - bottom.position) - bottomDamping * bottom.velocity
    bottom.velocity += bottomAcceleration * dt
    bottom.position += bottom.velocity * dt

    top.position = Math.max(-6, Math.min(geometry.trackHeight + 6, top.position))
    bottom.position = Math.max(-6, Math.min(geometry.trackHeight + 6, bottom.position))
    renderThumb()

    const topSettled = Math.abs(topTarget - top.position) < 0.05 && Math.abs(top.velocity) < 0.05
    const bottomSettled = Math.abs(bottomTarget - bottom.position) < 0.05 && Math.abs(bottom.velocity) < 0.05
    if (topSettled && bottomSettled) {
      top.position = topTarget
      top.velocity = 0
      bottom.position = bottomTarget
      bottom.velocity = 0
      renderThumb()
      lastFrameTimeRef.current = 0
      return
    }

    animationFrameRef.current = requestAnimationFrame(animate)
  }, [renderThumb])

  const startAnimation = useCallback((): void => {
    if (!geometryRef.current.scrollable) return
    if (reducedMotionRef.current) {
      const geometry = geometryRef.current
      topEdgeRef.current = { position: geometry.baseThumbTop, velocity: 0 }
      bottomEdgeRef.current = { position: geometry.baseThumbTop + geometry.baseThumbHeight, velocity: 0 }
      renderThumb()
      return
    }
    if (animationFrameRef.current === null) animationFrameRef.current = requestAnimationFrame(animate)
  }, [animate, renderThumb])

  const measure = useCallback((): void => {
    const viewport = viewportRef.current
    const track = trackRef.current
    if (!viewport || !track) return

    const trackHeight = track.clientHeight
    const { clientHeight, scrollHeight, scrollTop } = viewport
    const scrollRange = scrollHeight - clientHeight
    if (scrollHeight <= clientHeight + 1 || trackHeight <= 0) {
      geometryRef.current = { trackHeight, baseThumbHeight: trackHeight, scrollRange: 0, baseThumbTop: 0, scrollable: false }
      setScrollable(false)
      cancelAnimation()
      return
    }

    const ratio = clientHeight / scrollHeight
    const baseThumbHeight = Math.min(trackHeight, Math.max(36, ratio * trackHeight))
    const baseThumbTop = (scrollTop / scrollRange) * Math.max(0, trackHeight - baseThumbHeight)
    const wasScrollable = geometryRef.current.scrollable
    geometryRef.current = { trackHeight, baseThumbHeight, scrollRange, baseThumbTop, scrollable: true }
    setScrollable(true)

    if (reducedMotionRef.current) {
      topEdgeRef.current = { position: baseThumbTop, velocity: 0 }
      bottomEdgeRef.current = { position: baseThumbTop + baseThumbHeight, velocity: 0 }
      renderThumb()
      return
    }

    if (!initializedRef.current || !wasScrollable) {
      initializedRef.current = true
      topEdgeRef.current = { position: baseThumbTop, velocity: 0 }
      bottomEdgeRef.current = { position: baseThumbTop + baseThumbHeight, velocity: 0 }
      renderThumb()
      return
    }

    startAnimation()
  }, [cancelAnimation, renderThumb, startAnimation])

  const showForScroll = useCallback((): void => {
    setScrollActivity(true)
    if (scrollFadeTimerRef.current) clearTimeout(scrollFadeTimerRef.current)
    scrollFadeTimerRef.current = setTimeout(() => {
      setScrollActivity(false)
    }, 900)
  }, [])

  const handleScroll = useCallback((): void => {
    const viewport = viewportRef.current
    if (!viewport) return
    const scrollTop = viewport.scrollTop
    const previousScrollTop = previousScrollTopRef.current
    if (scrollTop !== previousScrollTop) directionRef.current = scrollTop > previousScrollTop ? 'down' : 'up'
    previousScrollTopRef.current = scrollTop
    showForScroll()
    measure()
    startAnimation()
  }, [measure, showForScroll, startAnimation])

  useEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport || !content) return

    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotionRef.current = mediaQuery.matches
    const onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
      reducedMotionRef.current = event.matches
      if (event.matches) {
        cancelAnimation()
        measure()
      } else {
        measure()
        startAnimation()
      }
    }
    mediaQuery.addEventListener('change', onMotionPreferenceChange)

    viewport.addEventListener('scroll', handleScroll, { passive: true })
    const observer = new ResizeObserver(() => measure())
    observer.observe(viewport)
    observer.observe(content)
    measure()

    return () => {
      viewport.removeEventListener('scroll', handleScroll)
      observer.disconnect()
      mediaQuery.removeEventListener('change', onMotionPreferenceChange)
      if (scrollFadeTimerRef.current) clearTimeout(scrollFadeTimerRef.current)
      cancelAnimation()
    }
  }, [cancelAnimation, handleScroll, measure, startAnimation])

  const handlePointerEnter = (): void => {
    setHovered(true)
  }

  const handlePointerLeave = (): void => {
    setHovered(false)
  }

  const handleThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !viewportRef.current) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startScrollTop: viewportRef.current.scrollTop
    }
    setDragging(true)
    showForScroll()
  }

  const handleThumbPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    const viewport = viewportRef.current
    const geometry = geometryRef.current
    if (!drag || drag.pointerId !== event.pointerId || !viewport) return
    const travel = geometry.trackHeight - geometry.baseThumbHeight
    if (travel <= 0) return
    viewport.scrollTop = drag.startScrollTop + (event.clientY - drag.startY) * (geometry.scrollRange / travel)
    measure()
    startAnimation()
  }

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    setDragging(false)
  }

  const handleTrackClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const viewport = viewportRef.current
    const thumb = thumbRef.current
    if (!viewport || !thumb || event.target === thumb || !geometryRef.current.scrollable) return
    const thumbRect = thumb.getBoundingClientRect()
    const direction = event.clientY < thumbRect.top ? -1 : 1
    viewport.scrollTo({ top: viewport.scrollTop + direction * viewport.clientHeight, behavior: 'smooth' })
  }

  return (
    <div
      className={cn('liquid-scroll', bounded && 'liquid-scroll--bounded', className)}
      style={maxHeight === undefined ? undefined : { '--liquid-scroll-max-height': typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight } as CSSProperties}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <Viewport ref={viewportRef} className={cn('liquid-scroll__viewport', viewportClassName)}>
        <div ref={contentRef} className={cn('liquid-scroll__content', contentClassName)}>{children}</div>
      </Viewport>
      <div
        ref={trackRef}
        className={cn('liquid-scroll__track', scrollable && 'liquid-scroll__track--scrollable', visible && 'liquid-scroll__track--visible')}
        onClick={handleTrackClick}
        aria-hidden="true"
      >
        <div
          ref={thumbRef}
          className="liquid-scroll__thumb"
          data-wide={hovered || dragging}
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        />
      </div>
    </div>
  )
}
