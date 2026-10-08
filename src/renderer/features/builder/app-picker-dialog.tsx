import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { Input } from '../../components/ui/input'
import { ScrollArea } from '../../components/ui/scroll-area'
import { Button } from '../../components/ui/button'
import { FolderOpen } from 'lucide-react'
import type { AppListItem, ProcessInfo } from '../../../shared/types/domain'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (item: { name: string; path: string }) => void
}

export function AppPickerDialog({ open, onOpenChange, onPick }: Props): JSX.Element {
  const [running, setRunning] = useState<ProcessInfo[]>([])
  const [installed, setInstalled] = useState<AppListItem[]>([])
  const [query, setQuery] = useState('')
  const [icons, setIcons] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setQuery('')
    void window.api.appsRunning().then((list) => {
      const arr = Array.isArray(list) ? list : []
      setRunning(arr)
      for (const p of arr.slice(0, 40)) void loadIcon(p.path)
    })
    void window.api.appsInstalled().then((list) => {
      const arr = Array.isArray(list) ? list : []
      setInstalled(arr)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const loadIcon = async (path: string): Promise<void> => {
    if (icons[path]) return
    const url = await window.api.appIcon(path, 32)
    if (url && typeof url === 'string') setIcons((prev) => ({ ...prev, [path]: url }))
  }

  const matches = (name: string): boolean => name.toLowerCase().includes(query.toLowerCase())

  const runningFiltered = useMemo(() => running.filter((p) => matches(p.name)), [running, query]) // eslint-disable-line react-hooks/exhaustive-deps
  const installedFiltered = useMemo(() => installed.filter((p) => matches(p.name)), [installed, query]) // eslint-disable-line react-hooks/exhaustive-deps

  const browse = async (): Promise<void> => {
    const picked = await window.api.appsBrowse()
    if (picked && typeof picked === 'object' && 'name' in picked && picked.name) onPick(picked as { name: string; path: string })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Choose an app</DialogTitle>
          <DialogDescription>Pick a running app, an installed app, or browse for an .exe file.</DialogDescription>
        </DialogHeader>
        <Input placeholder="Search apps…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search apps" />
        <Tabs defaultValue="running">
          <TabsList className="w-full">
            <TabsTrigger value="running" className="flex-1">Running</TabsTrigger>
            <TabsTrigger value="installed" className="flex-1">Installed</TabsTrigger>
            <TabsTrigger value="browse" className="flex-1">Browse</TabsTrigger>
          </TabsList>
          <TabsContent value="running">
            <ScrollArea className="h-64">
              {runningFiltered.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No running apps with a window match your search.</p>
              ) : (
                runningFiltered.map((p) => (
                  <button
                    key={p.pid}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onPick({ name: p.name, path: p.path })}
                  >
                    {icons[p.path] ? <img src={icons[p.path]} alt="" className="h-4 w-4" /> : <span className="h-4 w-4" aria-hidden />}
                    <span className="truncate">{p.name}</span>
                  </button>
                ))
              )}
            </ScrollArea>
          </TabsContent>
          <TabsContent value="installed">
            <ScrollArea className="h-64">
              {installedFiltered.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">No installed apps match your search.</p>
              ) : (
                installedFiltered.map((p) => (
                  <button
                    key={p.path}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => void loadIcon(p.path).then(() => onPick(p))}
                  >
                    {icons[p.path] ? <img src={icons[p.path]} alt="" className="h-4 w-4" /> : <span className="h-4 w-4" aria-hidden />}
                    <span className="truncate">{p.name}</span>
                  </button>
                ))
              )}
            </ScrollArea>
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