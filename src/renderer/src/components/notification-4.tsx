import React from "react"
import { X, BellRing } from "lucide-react"
import { cn } from "@renderer/lib/utils"
import { Badge } from "@renderer/components/ui/badge"
import { Button } from "@renderer/components/ui/button"
import { Card, CardContent, CardHeader } from "@renderer/components/ui/card"

/**
 * In-app notifications (registry notification-4, adapted per spec §10.2):
 * rule fired, action failed, rule paused, import result, delete undo.
 */

export interface RelayNotification {
  id: string
  kind: "fired" | "failed" | "paused" | "import" | "undo"
  title: string
  subtitle: string
  timestamp: string
  unread?: boolean
}

export interface Notification4Props {
  title?: string
  items?: RelayNotification[]
  onDismiss?: (id: string) => void
  onClose?: () => void
  className?: string
}

const KIND_LABEL: Record<RelayNotification["kind"], string> = {
  fired: "Fired",
  failed: "Failed",
  paused: "Paused",
  import: "Import",
  undo: "Deleted"
}

export default function Notification4({
  title = "Notifications",
  items = [],
  onDismiss,
  onClose,
  className,
}: Notification4Props) {
  const unreadCount = items.filter((item) => item.unread).length

  return (
    <section className={cn("bg-background flex items-center justify-center", className)}>
      <Card className="bg-muted w-full max-w-sm gap-0 rounded-3xl pb-2 ring-0">
        <CardHeader className="flex flex-row items-center justify-between px-3">
          <div className="flex items-center gap-1.5">
            <BellRing className="text-foreground h-4 w-4" aria-hidden />
            <h2 className="text-foreground text-base font-semibold tracking-tight">{title}</h2>
            <Badge variant="secondary" className="rounded-full text-xs font-medium tabular-nums">
              {unreadCount}
            </Badge>
          </div>
          <Button variant="ghost" size="icon" className="text-muted-foreground rounded-full" aria-label="Close notifications" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>

        <CardContent className="space-y-1 px-2">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing new.</p>
          ) : (
            items.map((item) => <NotificationRow key={item.id} item={item} onDismiss={onDismiss} />)
          )}
        </CardContent>
      </Card>
    </section>
  )
}

function NotificationRow({ item, onDismiss }: { item: RelayNotification; onDismiss?: (id: string) => void }) {
  return (
    <article className="group hover:bg-muted/50 flex items-center gap-3 rounded-md px-2 py-2 transition-colors">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="text-foreground truncate text-sm font-medium">{item.title}</h3>
          <Badge
            variant={item.kind === "failed" || item.kind === "paused" ? "destructive" : "outline"}
            className="shrink-0 text-[10px]"
          >
            {KIND_LABEL[item.kind]}
          </Badge>
        </div>
        <p className="text-muted-foreground mt-0.5 truncate text-xs">{item.subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className="text-muted-foreground text-xs">{item.timestamp}</span>
        {onDismiss && (
          <button
            type="button"
            aria-label={`Dismiss ${item.title}`}
            onClick={() => onDismiss(item.id)}
            className="text-muted-foreground hover:text-foreground rounded p-0.5 transition-colors"
          >
            <X className="size-3" />
          </button>
        )}
      </div>
    </article>
  )
}
