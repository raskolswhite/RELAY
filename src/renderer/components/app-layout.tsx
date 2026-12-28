import { useCallback, useEffect, useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import { toast } from 'sonner'
import { Home, ListChecks, Plus, LayoutTemplate, ScrollText, FileInput, Puzzle, Settings as SettingsIcon, Bell, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react'
import { cn } from '../lib/utils'
import { spring, reducedFade } from '../lib/motion'
import relayLogo from '../assets/RELAY.svg'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { TitleBar } from './window-titlebar'
import { LiquidScroll } from './liquid-scroll'
import Aurora from './aurora'
import NotificationPanel, { type RelayNotification } from './notification-panel'
import { useAppStore } from '../stores/app.store'
import type { ImportResultPayload, NotificationButton } from '@shared/types/domain'
import type { WindowState } from '../../shared/ipc/contract'
import { CommandPalette } from './command-palette'
import { translate } from '../lib/i18n'

const NAV = [
  { to: '/', labelKey: 'nav.dashboard', icon: Home, exact: true },
  { to: '/rules', labelKey: 'nav.rules', icon: ListChecks },
  { to: '/templates', labelKey: 'nav.templates', icon: LayoutTemplate },
  { to: '/activity', labelKey: 'nav.activity', icon: ScrollText },
  { to: '/files', labelKey: 'nav.files', icon: FileInput },
  { to: '/plugins', labelKey: 'nav.plugins', icon: Puzzle },
  { to: '/settings', labelKey: 'nav.settings', icon: SettingsIcon }
] as const

const LIGHT_AURORA_COLORS = ['#5B88B2', '#122C4F', '#FBF9E4'] as const
const DARK_AURORA_COLORS = ['#5B88B2', '#FBF9E4', '#000000'] as const

export function AppLayout({ children }: { children: React.ReactNode }): JSX.Element {
  const location = useLocation()
  const reduceMotion = useReducedMotion()
  const refreshCounts = useAppStore((s) => s.refreshCounts)
  const refreshEngineState = useAppStore((s) => s.refreshEngineState)
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const resolvedTheme = useAppStore((s) => s.resolvedTheme)
  const language = useAppStore((s) => s.language)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const [notifications, setNotifications] = useState<RelayNotification[]>([])
  const [notesOpen, setNotesOpen] = useState(false)
  const [windowState, setWindowState] = useState<WindowState>({ maximized: false })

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
      toast.success(`Rule fired: ${p.ruleName}`, { description: p.message })
      pushNotification({ kind: 'fired', title: `Rule fired: ${p.ruleName}`, subtitle: p.message })
      void refreshCounts()
    })
    const offFailure = window.api.onFailure((p) => {
      const description = p.suggestedFix ? `${p.message} — ${p.suggestedFix}` : p.message
      toast.error('Action failed', { description })
      pushNotification({ kind: 'failed', title: `Action failed: ${p.ruleName}`, subtitle: description })
      void refreshCounts()
    })
    const offPaused = window.api.onPaused((p) => {
      const message = p.message || `${p.ruleName} was paused`
      toast.warning('Rule paused', { description: message })
      pushNotification({ kind: 'paused', title: `Rule paused: ${p.ruleName}`, subtitle: message })
      void refreshCounts()
    })
    const offImport = window.api.onImport((p: ImportResultPayload) => {
      pushNotification({
        kind: 'import',
        title: 'Import complete',
        subtitle: `${p.fileName}: ${p.createdRuleIds.length} rule(s) created, ${p.notConvertedCount} not converted${p.packResources ? ` · ${p.packResources.modes} mode(s), ${p.packResources.templates} template(s)` : ''}`
      })
      void refreshCounts()
    })
    const offUndo = window.api.onUndoDelete((p) => {
      pushNotification({ kind: 'undo', title: 'Deletion undone', subtitle: `${p.ruleName} was restored` })
      void refreshCounts()
    })
    const offNotification = window.api.onNotification((payload) => {
      toast.info(payload.title, { description: payload.message })
      pushNotification({
        kind: 'alert',
        title: payload.title,
        subtitle: payload.message,
        promptId: payload.id,
        actionButtons: payload.buttons,
        allowSuppressForApp: payload.allowSuppressForApp
      })
      if (payload.requiresResponse || payload.buttons.length) setNotesOpen(true)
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
      offNotification()
      offState()
    }
  }, [refreshCounts, refreshEngineState, pushNotification])

  const onRules = location.pathname.startsWith('/rules')
  const unread = notifications.filter((n) => n.unread).length

  const openNotifications = (open: boolean): void => {
    setNotesOpen(open)
    if (open) setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })))
  }

  return (
    <div className={cn('relay-shell relative isolate flex flex-col overflow-hidden bg-background text-foreground', windowState.maximized && 'relay-shell--edge-free')}>
      <CommandPalette />
      <Aurora
        className="z-0 opacity-45"
        colorStops={resolvedTheme === 'dark' ? DARK_AURORA_COLORS : LIGHT_AURORA_COLORS}
        amplitude={0.55}
        blend={0.78}
        speed={0.16}
      />
      <TitleBar onWindowStateChange={setWindowState}>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="no-drag ml-1 hidden h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          <button
            type="button"
            data-tour="command-palette-trigger"
            onClick={() => window.dispatchEvent(new CustomEvent('relay:openCommandPalette'))}
            aria-label="Open command palette"
            title="Command palette (Ctrl+K)"
            className="no-drag ml-1 flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Search className="h-3.5 w-3.5" aria-hidden />
          </button>
      </TitleBar>
      <div className="relative z-10 flex min-h-0 min-w-0 flex-1">
          <aside
            className={cn(
              'relay-sidebar material-chrome hidden shrink-0 flex-col border-r border-sidebar-border/60 p-4 transition-[width] duration-200 ease-out md:flex',
              sidebarCollapsed ? 'w-14 items-center px-2' : 'w-60'
            )}
            aria-label={translate(language, 'nav.main')}
          >
            <Link
              to="/"
              aria-label="Relay home"
              className={cn(
                'relay-sidebar__brand mb-6 flex items-center gap-2 rounded-lg px-2 py-1 text-lg font-semibold tracking-tight transition duration-150 ease-out active:scale-[0.98]',
                sidebarCollapsed && 'justify-center px-0'
              )}
            >
              <img
                src={relayLogo}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="inline-flex h-8 w-8 shrink-0 rounded-lg object-contain"
              />
              {!sidebarCollapsed && <span className="relay-sidebar__brand-name min-w-0 truncate">Relay</span>}
            </Link>
            <nav className="flex min-h-0 flex-1 flex-col">
              <LiquidScroll className="min-h-0 flex-1" viewportClassName="pr-1">
                <div className="flex flex-col gap-1">
                  {NAV.map((item) => {
                    const { to, labelKey, icon: Icon } = item
                    const exact = 'exact' in item && item.exact
                    const label = translate(language, labelKey)
                    return (
                    <NavLink
                      key={to}
                      to={to}
                      end={exact}
                      aria-label={label}
                      title={label}
                      className={({ isActive }) =>
                        cn(
                          'relay-sidebar__navlink relative flex items-center gap-3 rounded-lg text-sm font-medium transition duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          sidebarCollapsed ? 'h-9 w-9 justify-center px-0' : 'px-3 py-2',
                          isActive
                            ? 'text-sidebar-accent-foreground'
                            : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <motion.span
                              layoutId="nav-active"
                              transition={reduceMotion ? reducedFade : spring()}
                              className="absolute inset-0 rounded-lg bg-sidebar-accent shadow-sm"
                              aria-hidden
                            />
                          )}
                          <Icon className="relative h-4 w-4" aria-hidden />
                          {!sidebarCollapsed && <span className="relative">{label}</span>}
                        </>
                      )}
                    </NavLink>
                    )
                  })}
                </div>
              </LiquidScroll>
            </nav>
            <Popover open={notesOpen} onOpenChange={openNotifications}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn('relay-sidebar__notifications-button mt-2', sidebarCollapsed ? 'w-9 px-0' : 'w-full justify-between')}
                  aria-label={`${translate(language, 'nav.notifications')}${unread > 0 ? `, ${unread} unread` : ''}`}
                  title={translate(language, 'nav.notifications')}
                >
                  <span className={cn('flex items-center gap-2', sidebarCollapsed && 'justify-center')}>
                    <Bell className="h-4 w-4" aria-hidden />
                    {!sidebarCollapsed && <span className="relay-sidebar__notifications-label">{translate(language, 'nav.notifications')}</span>}
                  </span>
                  {unread > 0 && !sidebarCollapsed && (
                    <motion.span
                      key={unread}
                      initial={reduceMotion ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
                      animate={reduceMotion ? { opacity: 1 } : { scale: 1, opacity: 1 }}
                      transition={reduceMotion ? reducedFade : spring(true)}
                    >
                      <Badge variant="secondary" className="relay-sidebar__notification-count tabular-nums">{unread}</Badge>
                    </motion.span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent side="right" align="start" className="w-96 border-0 bg-transparent p-0 shadow-none">
                <NotificationPanel
                  items={notifications}
                  onDismiss={(id) => {
                    const item = notifications.find((notification) => notification.id === id)
                    if (item?.promptId) void window.api.notificationRespond(item.promptId, 'skip')
                    setNotifications((prev) => prev.filter((n) => n.id !== id))
                  }}
                  onAction={(promptId, action: NotificationButton, suppressForApp) => {
                    void window.api.notificationRespond(promptId, action, suppressForApp)
                    setNotifications((prev) => prev.filter((item) => item.promptId !== promptId))
                  }}
                  onClose={() => setNotesOpen(false)}
                />
              </PopoverContent>
            </Popover>
            <Button asChild className={cn('relay-sidebar__new-rule mt-4', sidebarCollapsed ? 'w-9 px-0' : 'w-full')} aria-label="Create a new rule" title="New rule">
              <Link to="/rules/new" className={cn(sidebarCollapsed && 'justify-center')}>
                {!sidebarCollapsed && <Plus className="mr-2 h-4 w-4" aria-hidden />}
                {sidebarCollapsed ? <Plus className="h-4 w-4" aria-hidden /> : 'New rule'}
              </Link>
            </Button>
          </aside>
          <motion.main
            key={location.pathname}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? reducedFade : spring()}
            className="min-h-0 min-w-0 flex-1"
            aria-label="Content"
          >
            <LiquidScroll className="h-full w-full" viewportClassName="p-6 md:p-8 max-[479px]:p-3">
              {children}
            </LiquidScroll>
            {onRules && (
              <Button asChild className="fixed bottom-6 right-6 md:hidden" size="sm" aria-label="Create a new rule">
                <Link to="/rules/new">
                  <Plus className="h-4 w-4" aria-hidden />
                </Link>
              </Button>
            )}
          </motion.main>
      </div>
    </div>
  )
}
