import { useState } from 'react'
import { toast } from 'sonner'
import { CloudUpload, Code2, FolderOpen, Puzzle, ShieldAlert } from 'lucide-react'
import type { InstalledPlugin, PluginPermission, PluginReview } from '@shared/types/domain'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { Textarea } from '../../components/ui/textarea'
import { unwrap } from '../../lib/ipc'
import { STARTER_PLUGIN_CODE, STARTER_PLUGIN_MANIFEST } from './plugin-guide'

interface AddPluginDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: (plugin: InstalledPlugin) => void
}

const PERMISSION_OPTIONS: Array<{ id: PluginPermission; label: string; hint: string }> = [
  { id: 'notifications', label: 'Notifications', hint: 'Show desktop/in-app alerts' },
  { id: 'triggers', label: 'Emit triggers', hint: 'Start connected Relay rules' },
  { id: 'rules', label: 'Run rules', hint: 'Invoke enabled rules by ID or name' },
  { id: 'storage', label: 'Local storage', hint: 'Save per-plug-in JSON data' },
  { id: 'network', label: 'Network', hint: 'Make HTTP/HTTPS requests' },
  { id: 'shell', label: 'Run programs', hint: 'Spawn external commands' }
]

function slugifyId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'custom-plugin'
}

export function AddPluginDialog({ open, onOpenChange, onAdded }: AddPluginDialogProps): JSX.Element {
  const [tab, setTab] = useState<'import' | 'create'>('import')
  const [review, setReview] = useState<PluginReview | null>(null)
  const [enableAfterInstall, setEnableAfterInstall] = useState(false)
  const [busy, setBusy] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  // Creator form state
  const [name, setName] = useState(STARTER_PLUGIN_MANIFEST.name)
  const [id, setId] = useState(STARTER_PLUGIN_MANIFEST.id)
  const [idTouched, setIdTouched] = useState(false)
  const [version, setVersion] = useState(STARTER_PLUGIN_MANIFEST.version)
  const [author, setAuthor] = useState(STARTER_PLUGIN_MANIFEST.author)
  const [description, setDescription] = useState(STARTER_PLUGIN_MANIFEST.description)
  const [permissions, setPermissions] = useState<PluginPermission[]>([...STARTER_PLUGIN_MANIFEST.permissions])
  const [actionId, setActionId] = useState('greet')
  const [actionName, setActionName] = useState('Send custom greeting')
  const [paramKey, setParamKey] = useState('target')
  const [paramLabel, setParamLabel] = useState('Recipient name')
  const [triggerId, setTriggerId] = useState('pulse')
  const [triggerName, setTriggerName] = useState('Custom plug-in pulse')
  const [commandId, setCommandId] = useState('emitPulse')
  const [commandName, setCommandName] = useState('Emit pulse trigger now')
  const [code, setCode] = useState(STARTER_PLUGIN_CODE)
  const [enableOnCreate, setEnableOnCreate] = useState(true)

  const resetImport = (): void => {
    setReview(null)
    setEnableAfterInstall(false)
  }

  const reviewPath = async (sourcePath: string): Promise<void> => {
    setBusy(true)
    try {
      const reviewed = unwrap(await window.api.pluginsReview(sourcePath))
      setReview(reviewed)
      setEnableAfterInstall(false)
    } catch (error) {
      toast.error('Could not read plug-in', {
        description: error instanceof Error ? error.message : 'Check the manifest and entry script.'
      })
    } finally {
      setBusy(false)
    }
  }

  const browse = async (kind: 'file' | 'folder'): Promise<void> => {
    const res = await window.api.pluginsBrowse(kind)
    if (!res.ok) {
      toast.error('Could not open picker', { description: res.error })
      return
    }
    if (res.data) await reviewPath(res.data)
  }

  const installReviewed = async (): Promise<void> => {
    if (!review) return
    setBusy(true)
    try {
      const installed = unwrap(await window.api.pluginsInstallFile(review.sourcePath, enableAfterInstall))
      toast.success(`Plug-in added: ${installed.manifest.name}`, {
        description: installed.enabled ? 'Enabled and running.' : 'Installed disabled. Turn it on when ready.'
      })
      onAdded(installed)
      resetImport()
      onOpenChange(false)
    } catch (error) {
      toast.error('Could not install plug-in', {
        description: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setBusy(false)
    }
  }

  const createCustomPlugin = async (): Promise<void> => {
    setBusy(true)
    try {
      const cleanId = (idTouched ? id : slugifyId(name)).trim()
      const created = unwrap(await window.api.pluginsCreate({
        manifest: {
          id: cleanId,
          name: name.trim(),
          version: version.trim() || '1.0.0',
          author: author.trim() || undefined,
          description: description.trim() || 'Custom user plug-in',
          permissions,
          actions: actionId.trim() ? [{
            id: actionId.trim(),
            name: actionName.trim() || actionId.trim(),
            params: paramKey.trim() ? [{
              key: paramKey.trim(),
              label: paramLabel.trim() || paramKey.trim(),
              type: 'text',
              defaultValue: 'Relay user'
            }] : []
          }] : [],
          triggers: triggerId.trim() ? [{
            id: triggerId.trim(),
            name: triggerName.trim() || triggerId.trim()
          }] : [],
          commands: commandId.trim() ? [{
            id: commandId.trim(),
            name: commandName.trim() || commandId.trim()
          }] : []
        },
        code,
        enableAfterCreate: enableOnCreate
      }))
      toast.success(`Plug-in created: ${created.manifest.name}`, {
        description: created.enabled ? 'Loaded and ready to connect in rules or run commands.' : 'Saved as disabled.'
      })
      onAdded(created)
      onOpenChange(false)
    } catch (error) {
      toast.error('Could not create plug-in', {
        description: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setBusy(false)
    }
  }

  const togglePermission = (perm: PluginPermission, checked: boolean): void => {
    setPermissions((current) => checked ? [...new Set([...current, perm])] : current.filter((item) => item !== perm))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) { if (!next) resetImport(); onOpenChange(next) } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add a third-party or custom plug-in</DialogTitle>
          <DialogDescription>
            Plug-ins are not maintained or managed by Relay’s official developers. Review permissions and code before enabling.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(val) => setTab(val as 'import' | 'create')}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="import" className="gap-1.5">
              <FolderOpen className="h-3.5 w-3.5" aria-hidden /> Import file or folder
            </TabsTrigger>
            <TabsTrigger value="create" className="gap-1.5">
              <Code2 className="h-3.5 w-3.5" aria-hidden /> Create plug-in
            </TabsTrigger>
          </TabsList>

          <TabsContent value="import" className="space-y-4 pt-2">
            {!review ? (
              <div
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDragging(false)
                  const file = e.dataTransfer.files[0] as (File & { path?: string }) | undefined
                  let droppedPath = ''
                  if (file) {
                    try {
                      droppedPath = window.api.getPathForFile(file) || file.path || ''
                    } catch {
                      droppedPath = file.path ?? ''
                    }
                  }
                  if (droppedPath) void reviewPath(droppedPath)
                  else toast.error('Drop a plug-in file or folder from disk')
                }}
                className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition ${
                  isDragging ? 'border-primary bg-primary/5' : 'border-border bg-muted/30'
                }`}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl border bg-background text-muted-foreground">
                  <CloudUpload className="h-5 w-5" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-medium">Drop a plug-in file or folder here</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Supports a folder with <code className="rounded bg-muted px-1">relay-plugin.json</code>, a <code className="rounded bg-muted px-1">.json</code> / <code className="rounded bg-muted px-1">.relayplugin</code> bundle, or a <code className="rounded bg-muted px-1">.js</code> file with <code className="rounded bg-muted px-1">@relay-plugin</code>.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => void browse('file')}>
                    Choose plug-in file
                  </Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => void browse('folder')}>
                    Choose plug-in folder
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Puzzle className="h-4 w-4 text-primary" aria-hidden />
                      <h3 className="font-semibold">{review.manifest.name}</h3>
                      <Badge variant="secondary">v{review.manifest.version}</Badge>
                      {review.existingPlugin && <Badge variant="outline">Replaces existing</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      ID: <span className="font-mono">{review.manifest.id}</span>
                      {review.manifest.author ? ` · By ${review.manifest.author}` : ''}
                    </p>
                    <p className="mt-1.5 text-sm">{review.manifest.description}</p>
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={resetImport}>Choose another</Button>
                </div>

                <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
                  <p className="mb-1 flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-3.5 w-3.5 text-warning" aria-hidden /> Permissions & Third-party Notice
                  </p>
                  <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                    {review.warnings.map((warning, idx) => <li key={idx}>{warning}</li>)}
                  </ul>
                </div>

                <div className="grid gap-2 text-xs sm:grid-cols-3">
                  <div className="rounded-lg border p-2.5">
                    <p className="font-semibold">Actions ({review.manifest.actions.length})</p>
                    <p className="mt-0.5 text-muted-foreground">
                      {review.manifest.actions.length ? review.manifest.actions.map((a) => a.name).join(', ') : 'None'}
                    </p>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <p className="font-semibold">Triggers ({review.manifest.triggers.length})</p>
                    <p className="mt-0.5 text-muted-foreground">
                      {review.manifest.triggers.length ? review.manifest.triggers.map((t) => t.name).join(', ') : 'None'}
                    </p>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <p className="font-semibold">Commands ({review.manifest.commands.length})</p>
                    <p className="mt-0.5 text-muted-foreground">
                      {review.manifest.commands.length ? review.manifest.commands.map((c) => c.name).join(', ') : 'None'}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="mb-1 text-xs font-semibold">Entry script preview</p>
                  <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px]">{review.codePreview}</pre>
                </div>

                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={enableAfterInstall} onCheckedChange={(checked) => setEnableAfterInstall(checked === true)} />
                  Enable plug-in immediately after install
                </label>

                <DialogFooter>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
                  <Button type="button" disabled={busy} onClick={() => void installReviewed()}>
                    {busy ? 'Installing…' : 'Install plug-in'}
                  </Button>
                </DialogFooter>
              </div>
            )}
          </TabsContent>

          <TabsContent value="create" className="space-y-4 pt-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="plugin-name">Plug-in name</Label>
                <Input
                  id="plugin-name"
                  value={name}
                  onChange={(e) => {
                    const nextName = e.target.value
                    setName(nextName)
                    if (!idTouched) setId(slugifyId(nextName))
                  }}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="plugin-id">Plug-in ID</Label>
                <Input
                  id="plugin-id"
                  value={id}
                  className="font-mono text-xs"
                  onChange={(e) => {
                    setIdTouched(true)
                    setId(e.target.value)
                  }}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="plugin-author">Author (optional)</Label>
                <Input id="plugin-author" value={author} onChange={(e) => setAuthor(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="plugin-version">Version</Label>
                <Input id="plugin-version" value={version} onChange={(e) => setVersion(e.target.value)} />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="plugin-description">Description</Label>
                <Input id="plugin-description" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-xs font-semibold">Permissions</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {PERMISSION_OPTIONS.map((perm) => (
                  <label key={perm.id} className="flex items-start gap-2 text-xs">
                    <Checkbox
                      checked={permissions.includes(perm.id)}
                      onCheckedChange={(checked) => togglePermission(perm.id, checked === true)}
                    />
                    <span>
                      <span className="block font-medium">{perm.label}</span>
                      <span className="text-muted-foreground">{perm.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
              <p className="text-xs font-semibold sm:col-span-2">Connected features (leave ID blank to omit)</p>
              <div className="grid gap-1">
                <Label htmlFor="plugin-action-id" className="text-xs">Rule Action ID</Label>
                <Input id="plugin-action-id" className="h-8 font-mono text-xs" value={actionId} onChange={(e) => setActionId(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-action-name" className="text-xs">Rule Action Name</Label>
                <Input id="plugin-action-name" className="h-8 text-xs" value={actionName} onChange={(e) => setActionName(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-param-key" className="text-xs">Action Param Key</Label>
                <Input id="plugin-param-key" className="h-8 font-mono text-xs" value={paramKey} onChange={(e) => setParamKey(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-param-label" className="text-xs">Action Param Label</Label>
                <Input id="plugin-param-label" className="h-8 text-xs" value={paramLabel} onChange={(e) => setParamLabel(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-trigger-id" className="text-xs">Rule Trigger ID</Label>
                <Input id="plugin-trigger-id" className="h-8 font-mono text-xs" value={triggerId} onChange={(e) => setTriggerId(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-trigger-name" className="text-xs">Rule Trigger Name</Label>
                <Input id="plugin-trigger-name" className="h-8 text-xs" value={triggerName} onChange={(e) => setTriggerName(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-cmd-id" className="text-xs">Command ID</Label>
                <Input id="plugin-cmd-id" className="h-8 font-mono text-xs" value={commandId} onChange={(e) => setCommandId(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="plugin-cmd-name" className="text-xs">Command Name</Label>
                <Input id="plugin-cmd-name" className="h-8 text-xs" value={commandName} onChange={(e) => setCommandName(e.target.value)} />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="plugin-code">Plug-in JavaScript (<code className="text-xs">index.js</code>)</Label>
              <Textarea
                id="plugin-code"
                rows={11}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={enableOnCreate} onCheckedChange={(checked) => setEnableOnCreate(checked === true)} />
              Enable plug-in immediately
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button type="button" disabled={busy || !name.trim() || !code.trim()} onClick={() => void createCustomPlugin()}>
                {busy ? 'Creating…' : 'Create plug-in'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
