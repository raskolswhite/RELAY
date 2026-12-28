'use client'

import { useMemo, useState } from 'react'
import { AnimatePresence, MotionConfig, Reorder, motion, useDragControls } from 'motion/react'
import { Pin, ChevronsUpDown, GripVertical } from 'lucide-react'
import { cn } from '../lib/utils'
import { spring, reducedFade } from '../lib/motion'

/**
 * Rules list adapted from the `shuffle-pinned-item` registry template:
 * pinned rules promote to a shuffleable hero pill, and rows can be dragged
 * into a custom order (persisted through `rules:reorder`) or pinned.
 */
export interface RuleListItem {
  id: string
  name: string
  isPinned: boolean
  /** Leading medallion icon (trigger kind). */
  icon: React.ReactNode
  /** Trigger/status badges rendered next to the name. */
  badges?: React.ReactNode
  /** Switch + action buttons rendered on the trailing edge. */
  trailing?: React.ReactNode
}

export interface ShufflePinnedListProps {
  items: RuleListItem[]
  onTogglePin: (id: string, pinned: boolean) => void
  /** Called with the full id order after a drag; omit to disable dragging. */
  onReorder?: (orderedIds: string[]) => void
}

export function ShufflePinnedList({ items, onTogglePin, onReorder }: ShufflePinnedListProps): JSX.Element {
  const pinnedItems = useMemo(() => items.filter((item) => item.isPinned), [items])
  const [heroCycle, setHeroCycle] = useState(0)

  // Clamp: unpinning can shrink the pinned set below the stored cycle index.
  const heroItem = pinnedItems.length > 0 ? pinnedItems[heroCycle % pinnedItems.length] : undefined

  return (
    <MotionConfig transition={onReorder ? spring() : reducedFade} reducedMotion="user">
      <div className="space-y-3">
        <AnimatePresence mode="popLayout" initial={false}>
          {heroItem && (
            <motion.div
              layout
              initial={{ opacity: 0, scale: 0.9, y: -12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: -12 }}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-full border border-border bg-sidebar-accent/60 py-2 pr-2 pl-3"
              onClick={() => setHeroCycle((i) => (i + 1) % pinnedItems.length)}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm">
                  <Pin className="h-4 w-4" fill="currentColor" aria-hidden />
                </div>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={heroItem.id}
                    initial={{ opacity: 0, scale: 0.8, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, scale: 0.8, filter: 'blur(6px)' }}
                    transition={{ type: 'spring', duration: 0.35, bounce: 0 }}
                    className="min-w-0 truncate text-sm font-semibold tracking-tight"
                  >
                    {heroItem.name}
                  </motion.span>
                </AnimatePresence>
              </div>
              {pinnedItems.length > 1 && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  aria-label="Show next pinned rule"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronsUpDown className="h-4 w-4" aria-hidden />
                </motion.button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase" aria-hidden>
          {items.length} {items.length === 1 ? 'rule' : 'rules'}
          {pinnedItems.length > 0 ? ` · ${pinnedItems.length} pinned` : ''}
        </p>

        <Reorder.Group axis="y" values={items.map((item) => item.id)} onReorder={(ids) => onReorder?.(ids)} as="ul" className="space-y-2">
          {items.map((item) => (
            <RuleRow key={item.id} item={item} draggable={!!onReorder} onTogglePin={onTogglePin} />
          ))}
        </Reorder.Group>
      </div>
    </MotionConfig>
  )
}

function RuleRow({
  item,
  draggable,
  onTogglePin
}: {
  item: RuleListItem
  draggable: boolean
  onTogglePin: (id: string, pinned: boolean) => void
}): JSX.Element {
  const controls = useDragControls()

  return (
    <Reorder.Item
      value={item.id}
      dragListener={false}
      dragControls={draggable ? controls : undefined}
      whileDrag={{ scale: 1.02, zIndex: 10 }}
      className="group relative list-none"
    >
      <div className="flex items-center justify-between gap-2 rounded-full border border-transparent bg-background px-2 py-1.5 transition-colors duration-150 hover:border-border hover:bg-muted/40">
        {draggable && (
          <button
            type="button"
            aria-label={`Reorder ${item.name}`}
            onPointerDown={(e) => controls.start(e)}
            className="ml-1 flex h-8 w-6 shrink-0 cursor-grab items-center justify-center rounded-full text-muted-foreground/50 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" aria-hidden />
          </button>
        )}
        <div className="relative flex min-w-0 flex-1 items-center gap-3 pl-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
            {item.icon}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 truncate text-sm font-medium">{item.name}</span>
            {item.badges}
          </div>
        </div>
        <div className="relative flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={item.isPinned ? `Unpin ${item.name}` : `Pin ${item.name}`}
            aria-pressed={item.isPinned}
            onClick={(e) => {
              e.stopPropagation()
              onTogglePin(item.id, !item.isPinned)
            }}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-full transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              item.isPinned
                ? 'text-foreground opacity-100'
                : 'text-muted-foreground opacity-0 group-hover:opacity-70 hover:text-foreground hover:opacity-100'
            )}
          >
            <Pin className="h-4 w-4" fill={item.isPinned ? 'currentColor' : 'none'} aria-hidden />
          </button>
          {item.trailing}
        </div>
      </div>
    </Reorder.Item>
  )
}
