export interface RectBox {
  top: number
  left: number
  width: number
  height: number
  right: number
  bottom: number
}

export interface SizeBox {
  width: number
  height: number
}

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right' | 'auto'

const VIEWPORT_MARGIN = 12
const TITLEBAR_CLEARANCE = 44
const SPOTLIGHT_PAD = 6
const TOOLTIP_GAP = 12

export function padSpotlightRect(rect: RectBox, viewport: SizeBox): RectBox {
  const top = Math.max(0, rect.top - SPOTLIGHT_PAD)
  const left = Math.max(0, rect.left - SPOTLIGHT_PAD)
  const right = Math.min(viewport.width, rect.right + SPOTLIGHT_PAD)
  const bottom = Math.min(viewport.height, rect.bottom + SPOTLIGHT_PAD)
  return {
    top,
    left,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top)
  }
}

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min
  return Math.min(Math.max(value, min), max)
}

export function computeTooltipPosition(params: {
  targetRect: RectBox | null
  tooltipSize: SizeBox
  viewport: SizeBox
  preferred?: TooltipPlacement
}): { top: number; left: number; placement: Exclude<TooltipPlacement, 'auto'> | 'center' } {
  const { targetRect, tooltipSize, viewport, preferred = 'auto' } = params
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - tooltipSize.width - VIEWPORT_MARGIN)
  const maxTop = Math.max(TITLEBAR_CLEARANCE, viewport.height - tooltipSize.height - VIEWPORT_MARGIN)

  if (!targetRect) {
    return {
      left: clamp((viewport.width - tooltipSize.width) / 2, VIEWPORT_MARGIN, maxLeft),
      top: clamp((viewport.height - tooltipSize.height) / 2, TITLEBAR_CLEARANCE, maxTop),
      placement: 'center'
    }
  }

  const padded = padSpotlightRect(targetRect, viewport)
  const spaceAbove = padded.top - TITLEBAR_CLEARANCE
  const spaceBelow = viewport.height - padded.bottom - VIEWPORT_MARGIN
  const spaceLeft = padded.left - VIEWPORT_MARGIN
  const spaceRight = viewport.width - padded.right - VIEWPORT_MARGIN

  const candidates: Array<Exclude<TooltipPlacement, 'auto'>> =
    preferred === 'auto'
      ? ['bottom', 'top', 'right', 'left']
      : [
          preferred,
          ...(['bottom', 'top', 'right', 'left'] as const).filter((side) => side !== preferred)
        ]

  const fits = (side: Exclude<TooltipPlacement, 'auto'>): boolean => {
    if (side === 'bottom') return spaceBelow >= tooltipSize.height + TOOLTIP_GAP
    if (side === 'top') return spaceAbove >= tooltipSize.height + TOOLTIP_GAP
    if (side === 'right') return spaceRight >= tooltipSize.width + TOOLTIP_GAP
    return spaceLeft >= tooltipSize.width + TOOLTIP_GAP
  }

  const chosen = candidates.find(fits) ?? (spaceBelow >= spaceAbove ? 'bottom' : 'top')
  const centeredLeft = padded.left + padded.width / 2 - tooltipSize.width / 2
  const centeredTop = padded.top + padded.height / 2 - tooltipSize.height / 2

  if (chosen === 'bottom') {
    return {
      left: clamp(centeredLeft, VIEWPORT_MARGIN, maxLeft),
      top: clamp(padded.bottom + TOOLTIP_GAP, TITLEBAR_CLEARANCE, maxTop),
      placement: 'bottom'
    }
  }
  if (chosen === 'top') {
    return {
      left: clamp(centeredLeft, VIEWPORT_MARGIN, maxLeft),
      top: clamp(padded.top - tooltipSize.height - TOOLTIP_GAP, TITLEBAR_CLEARANCE, maxTop),
      placement: 'top'
    }
  }
  if (chosen === 'right') {
    return {
      left: clamp(padded.right + TOOLTIP_GAP, VIEWPORT_MARGIN, maxLeft),
      top: clamp(centeredTop, TITLEBAR_CLEARANCE, maxTop),
      placement: 'right'
    }
  }
  return {
    left: clamp(padded.left - tooltipSize.width - TOOLTIP_GAP, VIEWPORT_MARGIN, maxLeft),
    top: clamp(centeredTop, TITLEBAR_CLEARANCE, maxTop),
    placement: 'left'
  }
}
