import { useCallback, useEffect, useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { Home, ListChecks, Plus, LayoutTemplate, ScrollText, FileInput, Settings as SettingsIcon, Bell } from 'lucide-react'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import NotificationPanel, { type RelayNotification } from './notification-panel'
import { useToast } from '../hooks/use-toast'
import { useAppStore } from '../stores/app.store'
import type { ImportResultPayload } from '../../../shared/types/domain'

const NAV = [
  { to: '/', label: 'Dashboard', icon: Home, exact: true },
  { to: '/rules', label: 'Rules', icon: ListChecks },
  { to: '/templates', label: 'Templates', icon: LayoutTemplate },
  { to: '/activity', label: 'Activity', icon: ScrollText },
  { to: '/files', label: 'Imported Files', icon: FileInput },
  { to: '/settings', label: 'Settings', icon: SettingsIcon }
]

export function AppLayout({ children }: { children: React.ReactNode }): JSX.Element {
  const location = useLocation()
  const { toast } = useToast()
  const refreshCounts = useAppStore((s) => s.refreshCounts)
  const refreshEngineState = useAppStore((s) => s.refreshEngineState)
  const [notifications, setNotifications] = useState<RelayNotification[]>([])
  const [notesOpen, setNotesOpen] = useState(false)

  const pushNotification = useCallback((n: Omit<RelayNotification, 'id' | 'timestamp' | 'unread'>) => {
    setNotifications((prev) => [
      {
        ...n,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        unread: true
      },
      ...prev
    ].slice(0, 20))
  }, [])

  useEffect(() => {
    const offFired = window.api.onFired((p) => {
      toast({ title: `Rule fired: ${p.ruleName}`, description: p.message })
      pushNotification({ kind: 'fired', title: `Rule fired: ${p.ruleName}`, subtitle: p.message })
      void refreshCounts()
    })
    const offFailure = window.api.onFailure((p) => {
      const description = p.suggestedFix ? `${p.message} — ${p.suggestedFix}` : p.message
      toast({ title: 'Action failed', description, variant: 'destructive' })
      pushNotification({ kind: 'failed', title: `Action failed: ${p.ruleName}`, subtitle: description })
      void refreshCounts()
    })
    const offPaused = window.api.onPaused((p) => {
      const message = p.message || `${p.ruleName} was paused`
      toast({ title: 'Rule paused', description: message, variant: 'destructive' })
      pushNotification({ kind: 'paused', title: `Rule paused: ${p.ruleName}`, subtitle: message })
      void refreshCounts()
    })
    const offImport = window.api.onImport((payload) => {
      const p = payload as ImportResultPayload
      pushNotification({
        kind: 'import',
        title: 'Import complete',
        subtitle: `${p.fileName}: ${p.createdRuleIds.length} rule(s) created, ${p.notConvertedCount} not converted`
      })
      void refreshCounts()
    })
    const offUndo = window.api.onUndoDelete((p) => {
      pushNotification({ kind: 'undo', title: 'Deletion undone', subtitle: `${p.ruleName} was restored` })
      void refreshCounts()
    })
    const offState = window.api.onEngineState((p) => {
      useAppStore.setState({ engineState: p.state })
    })
    void refreshCounts()
    void refreshEngineState()
    return () => {
      offFired()
      offFailure()
      offPaused()
      offImport()
      offUndo()
      offState()
    }
  }, [toast, refreshCounts, refreshEngineState, pushNotification])

  const onRules = location.pathname.startsWith('/rules')
  const unread = notifications.filter((n) => n.unread).length

  const openNotifications = (open: boolean): void => {
    setNotesOpen(open)
    if (open) setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })))
  }

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-sidebar-background p-4 md:flex" aria-label="Main navigation">
        <Link to="/" className="mb-6 flex items-center gap-2 px-2 text-lg font-semibold">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">R</span>
          Relay
        </Link>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon, exact }) => (
            <NavLink
              key={to}
              to={to}
              end={exact}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50'
                )
              }
            >
              <Icon className="h-4 w-4" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <Popover open={notesOpen} onOpenChange={openNotifications}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="mt-2 w-full justify-between" aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}>
              <span className="flex items-center gap-2">
                <Bell className="h-4 w-4" aria-hidden /> Notifications
              </span>
              {unread > 0 && <Badge variant="secondary" className="tabular-nums">{unread}</Badge>}
            </Button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" className="w-96 border-0 bg-transparent p-0 shadow-none">
            <NotificationPanel
              items={notifications}
              onDismiss={(id) => setNotifications((prev) => prev.filter((n) => n.id !== id))}
              onClose={() => setNotesOpen(false)}
            />
          </PopoverContent>
        </Popover>
        <Button asChild className="mt-4 w-full" aria-label="Create a new rule">
          <Link to="/rules/new">
            <Plus className="mr-2 h-4 w-4" aria-hidden /> New rule
          </Link>
        </Button>
      </aside>
      <main className="flex-1 overflow-auto p-6" aria-label="Content">
        {children}
        {onRules && (
          <Button asChild className="fixed bottom-6 right-6 md:hidden" size="sm" aria-label="Create a new rule">
            <Link to="/rules/new">
              <Plus className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
        )}
      </main>
    </div>
  )
}