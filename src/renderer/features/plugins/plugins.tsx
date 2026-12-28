import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Check, FolderOpen, Info, Play, Plus, Puzzle, ShieldAlert, Zap } from 'lucide-react'
import type { InstalledPlugin } from '@shared/types/domain'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { EmptyState } from '../../components/empty-state'
import { PageHeader } from '../../components/page-header'
import { AlertError } from '../../components/alert-error'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card'
import { HoldToDeleteButton } from '../../components/ui/hold-to-delete-button'
import { Switch } from '../../components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../components/ui/tooltip'
import { unwrap } from '../../lib/ipc'
import { AddPluginDialog } from './add-plugin-dialog'
import { PLUGIN_CREATION_GUIDE, PLUGIN_HOVER_SUMMARY } from './plugin-guide'

export function Plugins(): JSX.Element {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [copiedGuide, setCopiedGuide] = useState(false)
  const [runningCommand, setRunningCommand] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setPlugins(unwrap(await window.api.pluginsList()))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load plug-ins.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const offChanged = window.api.onPluginsChanged((next) => setPlugins(next))
    return () => offChanged()
  }, [load])

  const copyGuide = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(PLUGIN_CREATION_GUIDE)
      setCopiedGuide(true)
      toast.success('Plug-in guide copied to clipboard', {
        description: 'Paste it anywhere to see the manifest format and starter script.'
      })
      window.setTimeout(() => setCopiedGuide(false), 2000)
    } catch {
      toast.error('Could not copy guide to clipboard')
    }
  }

  const toggleEnabled = async (plugin: InstalledPlugin, enabled: boolean): Promise<void> => {
    try {
      const updated = unwrap(await window.api.pluginsSetEnabled(plugin.manifest.id, enabled))
      setPlugins((prev) => prev.map((item) => item.manifest.id === updated.manifest.id ? updated : item))
      toast.success(`${updated.manifest.name} ${enabled ? 'enabled' : 'disabled'}`)
    } catch (cause) {
      toast.error('Could not update plug-in state', {
        description: cause instanceof Error ? cause.message : String(cause)
      })
    }
  }

  const removePlugin = async (plugin: InstalledPlugin): Promise<void> => {
    try {
      unwrap(await window.api.pluginsDelete(plugin.manifest.id))
      setPlugins((prev) => prev.filter((item) => item.manifest.id !== plugin.manifest.id))
      toast.success(`Removed ${plugin.manifest.name}`)
    } catch (cause) {
      toast.error('Could not remove plug-in', {
        description: cause instanceof Error ? cause.message : String(cause)
      })
    }
  }

  const runCommand = async (plugin: InstalledPlugin, commandId: string, commandName: string): Promise<void> => {
    const key = `${plugin.manifest.id}:${commandId}`
    setRunningCommand(key)
    try {
      const result = unwrap(await window.api.pluginsRunCommand(plugin.manifest.id, commandId))
      if (!result.ok) {
        toast.error(`Command failed: ${commandName}`, { description: result.message ?? 'Plug-in returned an error.' })
      } else {
        toast.success(`Ran ${commandName}`, { description: result.message })
      }
      await load()
    } catch (cause) {
      toast.error('Could not run plug-in command', {
        description: cause instanceof Error ? cause.message : String(cause)
      })
    } finally {
      setRunningCommand(null)
    }
  }

  const openPluginsFolder = async (pluginId?: string): Promise<void> => {
    const res = await window.api.pluginsOpenDir(pluginId)
    if (!res.ok) toast.error('Could not open plug-ins folder', { description: res.error })
  }

  return (
    <div className="relative">
      {/* Corner information icon: shows creation guide on hover and copies full guide + starter template on click */}
      <div className="fixed right-6 top-12 z-30">
        <TooltipProvider delayDuration={120}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => void copyGuide()}
                aria-label="How to create plug-ins (hover for info, click to copy)"
                className="h-9 w-9 rounded-full border-border/80 bg-background/90 shadow-sm backdrop-blur transition-transform hover:scale-105"
              >
                {copiedGuide ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Info className="h-4 w-4" aria-hidden />}
              </Button>
            </TooltipTrigger>
            <TooltipContent
              side="left"
              align="start"
              className="max-w-md whitespace-pre-wrap rounded-xl border border-border bg-popover p-3.5 text-left text-xs leading-relaxed text-popover-foreground shadow-lg"
            >
              <p className="mb-1.5 font-semibold text-foreground">How to create a Relay plug-in</p>
              <p className="text-muted-foreground">{PLUGIN_HOVER_SUMMARY}</p>
              <p className="mt-2 font-medium text-primary">
                {copiedGuide ? 'Copied full guide & starter code!' : 'Click icon to copy full guide & starter code'}
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <Breadcrumbs items={[{ label: 'Plug-ins' }]} />

      <div className="pr-12">
        <PageHeader
          title="Plug-ins"
          description="Third-party, original, and custom features that connect into Relay without being maintained or managed by Relay’s official developers."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void openPluginsFolder()}>
                <FolderOpen className="mr-2 h-4 w-4" aria-hidden /> Plug-ins folder
              </Button>
              <Button onClick={() => setAddOpen(true)}>
                <Plus className="mr-2 h-4 w-4" aria-hidden /> Add plug-in
              </Button>
            </div>
          }
        />
      </div>

      <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        <p>
          <span className="font-medium text-foreground">Third-party extensions:</span> Plug-ins run independently from Relay’s core features and are not maintained or managed by Relay’s official developers. Original and custom actions, triggers, and commands connect through this system.
        </p>
      </div>

      {error && <AlertError title="Plug-in error" description={error} className="mb-4" />}

      {!loading && plugins.length === 0 ? (
        <EmptyState
          icon={Puzzle}
          title="No plug-ins added yet"
          description="Plug-ins add third-party, original, and custom features that are not maintained or managed by Relay’s official developers. Custom triggers, rule actions, and tools connect through here."
          action={
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden /> Add your first plug-in
            </Button>
          }
        />
      ) : (
        <div className="stagger grid gap-4">
          {plugins.map((plugin) => {
            const { manifest } = plugin
            return (
              <Card key={manifest.id} className="rounded-xl shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{manifest.name}</CardTitle>
                        <Badge variant="secondary">v{manifest.version}</Badge>
                        <Badge variant="outline">Third-party</Badge>
                        <Badge
                          variant={
                            plugin.status === 'active'
                              ? 'default'
                              : plugin.status === 'error'
                                ? 'destructive'
                                : 'secondary'
                          }
                        >
                          {plugin.status === 'active' ? 'Active' : plugin.status === 'error' ? 'Error' : 'Disabled'}
                        </Badge>
                      </div>
                      <CardDescription>
                        {manifest.description}
                        {manifest.author ? ` · By ${manifest.author}` : ''}
                      </CardDescription>
                      <p className="font-mono text-[11px] text-muted-foreground">ID: {manifest.id}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        checked={plugin.enabled}
                        aria-label={`Enable ${manifest.name}`}
                        onCheckedChange={(checked) => void toggleEnabled(plugin, checked)}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void openPluginsFolder(manifest.id)}
                        title="Open plug-in folder"
                      >
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                      <HoldToDeleteButton
                        aria-label={`Remove ${manifest.name}`}
                        onDelete={() => void removePlugin(plugin)}
                      />
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3">
                  {plugin.lastError && (
                    <AlertError title="Plug-in runtime error" description={plugin.lastError} />
                  )}

                  {manifest.permissions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-muted-foreground">Permissions:</span>
                      {manifest.permissions.map((perm) => (
                        <Badge key={perm} variant="outline" className="font-normal">
                          {perm}
                        </Badge>
                      ))}
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="rounded-lg border bg-muted/20 p-3">
                      <p className="mb-1 text-xs font-semibold">Rule actions ({manifest.actions.length})</p>
                      {manifest.actions.length === 0 ? (
                        <p className="text-xs text-muted-foreground">None declared</p>
                      ) : (
                        <ul className="space-y-1 text-xs text-muted-foreground">
                          {manifest.actions.map((action) => (
                            <li key={action.id} className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-foreground">{action.name}</span>
                              <span className="font-mono text-[10px]">{action.id}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="rounded-lg border bg-muted/20 p-3">
                      <p className="mb-1 text-xs font-semibold">Rule triggers ({manifest.triggers.length})</p>
                      {manifest.triggers.length === 0 ? (
                        <p className="text-xs text-muted-foreground">None declared</p>
                      ) : (
                        <ul className="space-y-1 text-xs text-muted-foreground">
                          {manifest.triggers.map((trigger) => (
                            <li key={trigger.id} className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-foreground">{trigger.name}</span>
                              <span className="font-mono text-[10px]">{trigger.id}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="rounded-lg border bg-muted/20 p-3">
                      <p className="mb-1 text-xs font-semibold">Commands ({manifest.commands.length})</p>
                      {manifest.commands.length === 0 ? (
                        <p className="text-xs text-muted-foreground">None declared</p>
                      ) : (
                        <div className="space-y-1.5">
                          {manifest.commands.map((cmd) => {
                            const key = `${manifest.id}:${cmd.id}`
                            return (
                              <div key={cmd.id} className="flex items-center justify-between gap-2 text-xs">
                                <span className="truncate font-medium text-foreground">{cmd.name}</span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  className="h-6 px-2 text-[11px]"
                                  disabled={!plugin.enabled || runningCommand === key}
                                  onClick={() => void runCommand(plugin, cmd.id, cmd.name)}
                                >
                                  <Play className="mr-1 h-3 w-3" aria-hidden />
                                  {runningCommand === key ? 'Running…' : 'Run'}
                                </Button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {(manifest.actions.length > 0 || manifest.triggers.length > 0) && (
                    <div className="flex justify-end">
                      <Button asChild variant="ghost" size="sm">
                        <Link to="/rules/new">
                          <Zap className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Connect in a new rule
                        </Link>
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <AddPluginDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={() => void load()}
      />
    </div>
  )
}
