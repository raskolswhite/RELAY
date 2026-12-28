import { useState } from 'react'
import { X, BellRing } from 'lucide-react'
import { cn } from '../lib/utils'
import { LiquidScroll } from './liquid-scroll'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import type { NotificationButton } from '@shared/types/domain'

/**
 * In-app notifications (registry notification-4, adapted per spec §10.2):
 * rule fired, action failed, rule paused, import result, delete undo.
 */

export interface RelayNotification {
  id: string
  kind: 'fired' | 'failed' | 'paused' | 'import' | 'undo' | 'alert'
  title: string
  subtitle: string
  timestamp: string
  unread?: boolean
  promptId?: string
  actionButtons?: NotificationButton[]
  allowSuppressForApp?: boolean
}

export interface NotificationPanelProps {
  title?: string
  items?: RelayNotification[]
  onDismiss?: (id: string) => void
  onAction?: (promptId: string, action: NotificationButton, suppressForApp: boolean) => void
  onClose?: () => void
  className?: string
}

const KIND_LABEL: Record<RelayNotification['kind'], string> = {
  fired: 'Fired',
  failed: 'Failed',
  paused: 'Paused',
  import: 'Import',
  undo: 'Deleted',
  alert: 'Alert'
}

export default function NotificationPanel({
  title = 'Notifications',
  items = [],
  onDismiss,
  onAction,
  onClose,
  className
}: NotificationPanelProps) {
  const unreadCount = items.filter((item) => item.unread).length

  return (
    <section className={cn('material-panel w-full overflow-hidden rounded-2xl border border-border/70 shadow-2xl', className)}>
      <header className="flex items-center justify-between border-b border-border/60 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <BellRing className="h-4 w-4" aria-hidden />
          <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
          <Badge variant="secondary" className="rounded-full text-xs font-medium tabular-nums">
            {unreadCount}
          </Badge>
        </div>
        <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground" aria-label="Close notifications" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </header>

      <LiquidScroll maxHeight="24rem" className="max-h-96" viewportClassName="p-2">
        {items.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing new.</p>
        ) : (
          items.map((item) => <NotificationRow key={item.id} item={item} onDismiss={onDismiss} onAction={onAction} />)
        )}
      </LiquidScroll>
    </section>
  )
}

function NotificationRow({ item, onDismiss, onAction }: { item: RelayNotification; onDismiss?: (id: string) => void; onAction?: NotificationPanelProps['onAction'] }) {
  const [suppressForApp, setSuppressForApp] = useState(false)
  return (
    <article className="group rounded-lg px-2 py-2 transition duration-150 ease-out hover:bg-muted/60">
      <div className="flex items-center gap-3 active:scale-[0.99]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate text-sm font-medium">{item.title}</h3>
          <Badge
            variant={item.kind === 'failed' || item.kind === 'paused' ? 'destructive' : 'outline'}
            className="shrink-0 text-[10px]"
          >
            {KIND_LABEL[item.kind]}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className="text-xs tabular-nums text-muted-foreground">{item.timestamp}</span>
        {onDismiss && (
          <button
            type="button"
            aria-label={`Dismiss ${item.title}`}
            onClick={() => onDismiss(item.id)}
            className="rounded-full p-1 text-muted-foreground transition duration-150 ease-out hover:bg-muted hover:text-foreground active:scale-90"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      </div>
      {item.actionButtons && item.promptId && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {item.actionButtons.map((action) => (
            <Button key={action} size="sm" variant={action === 'run' ? 'default' : 'outline'} onClick={() => onAction?.(item.promptId!, action, suppressForApp)}>
              {action === 'run' ? 'Run' : action === 'skip' ? 'Skip' : action === 'snooze' ? 'Snooze' : action === 'undo' ? 'Undo' : 'Stop'}
            </Button>
          ))}
        </div>
      )}
      {item.allowSuppressForApp && (
        <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={suppressForApp} onChange={(event) => setSuppressForApp(event.target.checked)} />
          Don’t ask for this app again for 30 days
        </label>
      )}
    </article>
  )
}
