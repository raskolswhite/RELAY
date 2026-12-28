import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { Input } from '../../components/ui/input'
import { LiquidScroll } from '../../components/liquid-scroll'
import { Button } from '../../components/ui/button'
import { FolderOpen } from 'lucide-react'
import type { AppListItem, ProcessInfo } from '@shared/types/domain'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (item: { name: string; path: string; windowTitle?: string | null; appId?: string }) => void
}

/** Only windowed processes with a resolved executable path can be watched. */
type RunnableProcess = ProcessInfo & { path: string }

export function AppPickerDialog({ open, onOpenChange, onPick }: Props): JSX.Element {
  const [running, setRunning] = useState<RunnableProcess[]>([])
  const [installed, setInstalled] = useState<AppListItem[]>([])
  const [query, setQuery] = useState('')
  const [icons, setIcons] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const requestedIcons = useRef(new Set<string>())

  /** Fetch each icon at most once per dialog instance; callers don't await a redraw. */
  const loadIcon = useCallback(async (path: string): Promise<void> => {
    if (requestedIcons.current.has(path)) return
    requestedIcons.current.add(path)
    const res = await window.api.appIcon(path, 32)
    if (res.ok && typeof res.data === 'string') setIcons((prev) => ({ ...prev, [path]: res.data as string }))
  }, [])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setLoading(true)
    void (async () => {
      const runningRes = await window.api.appsRunning()
      const list = runningRes.ok && runningRes.data ? runningRes.data.filter((p): p is RunnableProcess => Boolean(p.path)) : []
      setRunning(list)
      for (const p of list.slice(0, 40)) void loadIcon(p.path)
      const installedRes = await window.api.appsInstalled()
      setInstalled(installedRes.ok && installedRes.data ? installedRes.data : [])
      setLoading(false)
    })()
  }, [open, loadIcon])

  const matches = useCallback((name: string): boolean => name.toLowerCase().includes(query.toLowerCase()), [query])

  const runningFiltered = useMemo(() => running.filter((p) => matches(p.name)), [running, matches])
  const installedFiltered = useMemo(() => installed.filter((p) => matches(p.name)), [installed, matches])

  const browse = async (): Promise<void> => {
    const res = await window.api.appsBrowse()
    if (res.ok && res.data) onPick({ name: res.data.name, path: res.data.path })
  }

  const rowClass =
    'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition duration-150 ease-out hover:bg-muted active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Choose an app</DialogTitle>
          <DialogDescription>Pick a running app, an installed app, or browse for an .exe file.</DialogDescription>
        </DialogHeader>
        <Input placeholder="Search apps…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search apps" autoFocus />
        <Tabs defaultValue="running">
          <TabsList className="w-full">
            <TabsTrigger value="running" className="flex-1">Running</TabsTrigger>
            <TabsTrigger value="installed" className="flex-1">Installed</TabsTrigger>
            <TabsTrigger value="browse" className="flex-1">Browse</TabsTrigger>
          </TabsList>
          <TabsContent value="running">
            <LiquidScroll className="h-[min(16rem,40vh)]">
              {runningFiltered.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  {loading ? 'Looking for running apps…' : 'No running apps with a window match your search.'}
                </p>
              ) : (
                runningFiltered.map((p) => (
                  <button key={p.pid} className={rowClass} onClick={() => onPick({ name: p.name, path: p.path, windowTitle: p.windowTitle, appId: p.appId ?? undefined })}>
                    {icons[p.path] ? (
                      <img src={icons[p.path]} alt="" className="h-4 w-4" />
                    ) : (
                      <span className="h-4 w-4" aria-hidden />
                    )}
                    <span className="min-w-0 truncate">{p.name}{p.windowTitle ? <span className="ml-2 text-xs text-muted-foreground">{p.windowTitle}</span> : null}</span>
                  </button>
                ))
              )}
            </LiquidScroll>
          </TabsContent>
          <TabsContent value="installed">
            <LiquidScroll className="h-[min(16rem,40vh)]">
              {installedFiltered.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  {loading ? 'Reading installed apps…' : 'No installed apps match your search.'}
                </p>
              ) : (
                installedFiltered.map((p) => (
                  <button key={p.appId ?? p.path} className={rowClass} onClick={() => void (p.path ? loadIcon(p.path) : Promise.resolve()).then(() => onPick(p))}>
                    {p.path && icons[p.path] ? (
                      <img src={icons[p.path]} alt="" className="h-4 w-4" />
                    ) : (
                      <span className="h-4 w-4" aria-hidden />
                    )}
                    <span className="truncate">{p.name}</span>
                  </button>
                ))
              )}
            </LiquidScroll>
          </TabsContent>
          <TabsContent value="browse" className="pt-4">
            <Button variant="outline" onClick={() => void browse()} className="w-full">
              <FolderOpen className="mr-2 h-4 w-4" aria-hidden /> Browse for an .exe file…
            </Button>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
