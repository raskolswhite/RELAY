import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, RefreshCw, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/utils'
import type { AppListItem, ProcessInfo } from '@shared/types/domain'
import { AppIcon } from './app-icon'

export interface PickedApp {
  name: string
  displayName?: string
  path: string
  windowTitle?: string | null
  appId?: string
}

interface Props {
  open: boolean
  title?: string
  description?: string
  /** When true (start/close actions), hide or mark Store apps that have no .exe path. */
  requireExePath?: boolean
  onOpenChange: (open: boolean) => void
  onPick: (item: PickedApp) => void
}

type PickerEntry = PickedApp & {
  key: string
  running: boolean
  subtitle: string
}

const INITIAL_VISIBLE_LIMIT = 60

function exeNameFromPath(exePath: string, fallback: string): string {
  const base = exePath.replace(/^.*[\\/]/, '')
  return base.toLowerCase().endsWith('.exe') ? base : fallback
}

function toFriendlyName(name: string, displayName?: string | null): string {
  if (displayName?.trim()) return displayName.trim()
  return name.replace(/\.exe$/i, '')
}

export function AppPickerDialog({
  open,
  title = 'Choose an app',
  description = 'Click any running or installed app below, or switch to Manual to browse or type a path.',
  requireExePath = false,
  onOpenChange,
  onPick
}: Props): JSX.Element {
  const [running, setRunning] = useState<Array<ProcessInfo & { path: string }>>([])
  const [installed, setInstalled] = useState<AppListItem[]>([])
  const [query, setQuery] = useState('')
  const [manualPath, setManualPath] = useState('')
  const [loadingRunning, setLoadingRunning] = useState(false)
  const [loadingInstalled, setLoadingInstalled] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_LIMIT)
  const [tab, setTab] = useState<'all' | 'running' | 'installed' | 'browse'>('all')
  const refreshIdRef = useRef(0)

  const refreshApps = useCallback((): void => {
    const requestId = ++refreshIdRef.current
    setLoadingRunning(true)
    setLoadingInstalled(true)

    void window.api.appsRunning()
      .then((res) => {
        if (refreshIdRef.current !== requestId) return
        const runningList = res.ok && res.data
          ? res.data.filter((p): p is ProcessInfo & { path: string } => Boolean(p.path))
          : []
        setRunning(runningList)
      })
      .catch(() => {
        if (refreshIdRef.current === requestId) setRunning([])
      })
      .finally(() => {
        if (refreshIdRef.current === requestId) setLoadingRunning(false)
      })

    void window.api.appsInstalled()
      .then((res) => {
        if (refreshIdRef.current !== requestId) return
        setInstalled(res.ok && res.data ? res.data : [])
      })
      .catch(() => {
        if (refreshIdRef.current === requestId) setInstalled([])
      })
      .finally(() => {
        if (refreshIdRef.current === requestId) setLoadingInstalled(false)
      })
  }, [])

  useEffect(() => {
    if (!open) {
      refreshIdRef.current++
      return
    }
    setQuery('')
    setManualPath('')
    setVisibleLimit(INITIAL_VISIBLE_LIMIT)
    setTab('all')
    refreshApps()
  }, [open, refreshApps])

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_LIMIT)
  }, [query, tab])

  const runningEntries = useMemo<PickerEntry[]>(() => {
    const seen = new Set<string>()
    const rows: PickerEntry[] = []
    for (const proc of running) {
      const dedupeKey = proc.path.toLowerCase()
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const exeName = exeNameFromPath(proc.path, proc.name)
      const displayName = toFriendlyName(exeName, proc.displayName)
      rows.push({
        key: `run:${proc.pid}:${dedupeKey}`,
        name: exeName,
        displayName,
        path: proc.path,
        windowTitle: proc.windowTitle,
        appId: proc.appId ?? undefined,
        running: true,
        subtitle: proc.windowTitle?.trim() || exeName
      })
    }
    return rows.sort((a, b) => (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name))
  }, [running])

  const installedEntries = useMemo<PickerEntry[]>(() => {
    const runningPaths = new Set(runningEntries.map((item) => item.path.toLowerCase()))
    const runningAppIds = new Set(runningEntries.map((item) => item.appId?.toLowerCase()).filter(Boolean))
    return installed.map((item) => {
      const isRunning = (item.path && runningPaths.has(item.path.toLowerCase())) ||
        Boolean(item.appId && runningAppIds.has(item.appId.toLowerCase()))
      const exeName = item.path ? exeNameFromPath(item.path, item.name) : item.name
      const displayName = toFriendlyName(exeName, item.displayName)
      return {
        key: `inst:${item.appId ?? item.path}`,
        name: exeName,
        displayName,
        path: item.path,
        appId: item.appId,
        running: isRunning,
        subtitle: item.path ? exeName : 'Microsoft Store app'
      }
    })
  }, [installed, runningEntries])

  const allEntries = useMemo<PickerEntry[]>(() => {
    const merged: PickerEntry[] = [...runningEntries]
    const seenPaths = new Set(runningEntries.map((item) => item.path.toLowerCase()))
    const seenAppIds = new Set(runningEntries.map((item) => item.appId?.toLowerCase()).filter(Boolean))
    for (const item of installedEntries) {
      if (item.path && seenPaths.has(item.path.toLowerCase())) continue
      if (item.appId && seenAppIds.has(item.appId.toLowerCase())) continue
      merged.push(item)
    }
    return merged
  }, [runningEntries, installedEntries])

  const matches = useCallback((entry: PickerEntry): boolean => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [entry.displayName, entry.name, entry.windowTitle, entry.path]
      .some((field) => field?.toLowerCase().includes(q))
  }, [query])

  const filteredAll = useMemo(() => allEntries.filter(matches), [allEntries, matches])
  const filteredRunning = useMemo(() => runningEntries.filter(matches), [runningEntries, matches])
  const filteredInstalled = useMemo(() => installedEntries.filter(matches), [installedEntries, matches])

  const loading = loadingRunning || loadingInstalled

  // Close the Radix modal before opening Windows' native file dialog so modal focus
  // traps cannot deadlock with the native OpenFileDialog. Capture onPick before
  // closing so callers that reset state on close still receive the selected app.
  const browse = (): void => {
    const commitPick = onPick
    onOpenChange(false)
    setTimeout(() => {
      void window.api.appsBrowse().then((res) => {
        if (res.ok && res.data) {
          commitPick({
            name: exeNameFromPath(res.data.path, res.data.name),
            displayName: res.data.displayName ?? toFriendlyName(res.data.name),
            path: res.data.path
          })
        }
      }).catch(() => undefined)
    }, 60)
  }

  const submitManual = (): void => {
    const trimmed = manualPath.trim().replace(/^"+|"+$/g, '')
    if (!trimmed) return
    const exeName = exeNameFromPath(trimmed, trimmed.endsWith('.exe') ? trimmed : `${trimmed}.exe`)
    const looksLikePath = trimmed.includes('\\') || trimmed.includes('/')
    onPick({
      name: exeName,
      displayName: toFriendlyName(exeName),
      path: looksLikePath ? trimmed : exeName
    })
  }

  const renderGrid = (entries: PickerEntry[], emptyText: string, isLoading: boolean): JSX.Element => {
    if (entries.length === 0) {
      return (
        <div className="flex h-40 flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <p>{isLoading ? 'Finding apps on this PC…' : emptyText}</p>
        </div>
      )
    }
    const visible = entries.slice(0, visibleLimit)
    const remaining = entries.length - visible.length
    return (
      <div className="space-y-2 p-1">
        <div className="grid gap-2 sm:grid-cols-2">
          {visible.map((entry) => {
            const disabledForAction = requireExePath && !entry.path
            return (
              <button
                key={entry.key}
                type="button"
                disabled={disabledForAction}
                onClick={() => onPick({
                  name: entry.name,
                  displayName: entry.displayName,
                  path: entry.path,
                  windowTitle: entry.windowTitle,
                  appId: entry.appId
                })}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl border border-border/80 bg-card p-2.5 text-left transition-colors duration-100',
                  'hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  disabledForAction && 'cursor-not-allowed opacity-50 hover:border-border/80 hover:bg-card'
                )}
                title={disabledForAction ? 'Microsoft Store apps can be watched as triggers, but do not have a direct .exe path for this action.' : entry.path || entry.displayName}
              >
                <div className="relative shrink-0">
                  <AppIcon exePath={entry.path} size={32} className="h-9 w-9" />
                  {entry.running && (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-success"
                      aria-label="Currently running"
                      title="Currently running"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{entry.displayName || entry.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {disabledForAction ? 'Trigger only (Store app)' : entry.subtitle}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
        {remaining > 0 && (
          <div className="flex justify-center pt-1">
            <Button type="button" variant="outline" size="sm" onClick={() => setVisibleLimit((limit) => limit + 60)}>
              Show more ({remaining} remaining)
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              className="pl-9"
              placeholder="Search by app name, window title, or .exe…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search apps"
              autoFocus
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={refreshApps}
            disabled={loading}
            aria-label="Refresh app list"
            title="Refresh app list"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden />
          </Button>
        </div>

        <Tabs value={tab} onValueChange={(next) => setTab(next as typeof tab)}>
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="all">All ({allEntries.length})</TabsTrigger>
            <TabsTrigger value="running">Running ({runningEntries.length})</TabsTrigger>
            <TabsTrigger value="installed">Installed ({installedEntries.length})</TabsTrigger>
            <TabsTrigger value="browse">Manual</TabsTrigger>
          </TabsList>

          <TabsContent value="all" className="mt-3">
            <div className="h-[min(22rem,48vh)] overflow-y-auto overflow-x-hidden pr-1">
              {renderGrid(filteredAll, 'No apps match your search. Try the Manual tab to browse or enter a path.', loading)}
            </div>
          </TabsContent>

          <TabsContent value="running" className="mt-3">
            <div className="h-[min(22rem,48vh)] overflow-y-auto overflow-x-hidden pr-1">
              {renderGrid(filteredRunning, 'No running apps with a visible window match your search.', loadingRunning)}
            </div>
          </TabsContent>

          <TabsContent value="installed" className="mt-3">
            <div className="h-[min(22rem,48vh)] overflow-y-auto overflow-x-hidden pr-1">
              {renderGrid(filteredInstalled, 'No installed apps match your search.', loadingInstalled)}
            </div>
          </TabsContent>

          <TabsContent value="browse" className="mt-3 space-y-4 py-2">
            <div className="rounded-xl border bg-muted/20 p-4">
              <p className="mb-2 text-sm font-medium">Browse for an executable</p>
              <Button type="button" variant="outline" onClick={browse} className="w-full">
                <FolderOpen className="mr-2 h-4 w-4" aria-hidden /> Browse for an .exe file…
              </Button>
            </div>

            <div className="space-y-2 rounded-xl border bg-muted/20 p-4">
              <label className="block text-sm font-medium" htmlFor="manual-app-path">
                Or paste an app path / executable name
              </label>
              <div className="flex gap-2">
                <Input
                  id="manual-app-path"
                  placeholder="C:\Program Files\App\app.exe"
                  value={manualPath}
                  onChange={(e) => setManualPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      submitManual()
                    }
                  }}
                />
                <Button type="button" disabled={!manualPath.trim()} onClick={submitManual}>
                  Use
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Useful for portable apps or executables not listed in Start Menu.</p>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
