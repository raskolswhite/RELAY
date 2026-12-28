import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import FileUploader from '../../components/file-uploader'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { AlertError } from '../../components/alert-error'
import { EmptyState } from '../../components/empty-state'
import { PageHeader } from '../../components/page-header'
import { FileInput, ShieldCheck } from 'lucide-react'
import { unwrap } from '../../lib/ipc'
import { ContextualHint } from '../onboarding/contextual-hint'
import type { ImportReview, ImportedFileRow } from '@shared/types/domain'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Checkbox } from '../../components/ui/checkbox'

export function ImportedFiles(): JSX.Element {
  const [files, setFiles] = useState<ImportedFileRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [review, setReview] = useState<ImportReview | null>(null)
  const [reviewPath, setReviewPath] = useState<string | null>(null)
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([])
  const [enableIndexes, setEnableIndexes] = useState<number[]>([])
  const [importBusy, setImportBusy] = useState(false)
  const canImport = selectedIndexes.length > 0 || (review?.kind === 'relaypack' && !!review.packSummary && Object.values(review.packSummary).some((value) => typeof value === 'number' && value > 0))

  const load = useCallback(async () => {
    setFiles(unwrap(await window.api.filesList()))
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const requestReview = async (path: string): Promise<void> => {
    setError(null)
    const res = await window.api.filesReview(path)
    if (!res.ok || !res.data) {
      setError(res.error ?? 'Relay could not prepare that file for review.')
      return
    }
    setReview(res.data)
    setReviewPath(path)
    setSelectedIndexes(res.data.rules.map((rule) => rule.index))
    setEnableIndexes([])
  }

  const importReviewed = async (): Promise<void> => {
    if (!review) return
    setImportBusy(true)
    try {
      if (!reviewPath) throw new Error('The selected import file is no longer available. Review it again.')
      const result = unwrap(await window.api.importFile(reviewPath, selectedIndexes, enableIndexes, review.sha256))
      const pack = review?.kind === 'relaypack' ? review.packSummary : undefined
      const resources = pack ? ` ${pack.modes} mode(s), ${pack.templates} template(s), ${pack.groups} app group(s), and ${pack.variables} variable(s) imported.` : ''
      toast.success('Import complete', { description: `${result.createdRuleIds.length} rule(s) imported; ${result.enabledRuleIds.length} enabled.${resources} Everything else stays off.` })
      if (result.enableErrors.length) toast.warning('Some rules stayed off', { description: result.enableErrors.join(' · ') })
      setReview(null)
      setReviewPath(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Relay could not import the reviewed rules.')
    } finally { setImportBusy(false) }
  }

  const exportRules = async (): Promise<void> => {
    const res = await window.api.exportRules()
    if (!res.ok || !res.data?.savedPath) return
    toast.success('Rules exported', { description: res.data.savedPath })
  }

  const exportPack = async (): Promise<void> => {
    const res = await window.api.filesExportPack()
    if (!res.ok || !res.data?.savedPath) return
    toast.success('Relay pack exported', { description: res.data.savedPath })
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Imported Files' }]} />
      <PageHeader
        title="Imported Files"
        description="Task Scheduler exports and Relay rules you brought in, with what converted."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void exportRules()}>Export rules</Button>
            <Button variant="outline" onClick={() => void exportPack()}>Export .relaypack</Button>
          </div>
        }
      />

      <div className="mb-6">
        <ContextualHint id="hint-files-import" hasError={Boolean(error)} placement="bottom" className="block w-full">
          <FileUploader onFile={(f) => void requestReview(f.path)} />
        </ContextualHint>
      </div>

      <Dialog open={review !== null} onOpenChange={(open) => { if (!open && !importBusy) setReview(null) }}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Review imported rules</DialogTitle>
            <DialogDescription>{review?.fileName}. Inspect commands and permissions. Rules stay disabled unless you explicitly choose “Enable after import”.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {review?.rules.map((rule) => {
              const selected = selectedIndexes.includes(rule.index)
              const enabled = enableIndexes.includes(rule.index)
              return <section key={rule.index} className="space-y-3 rounded-xl border p-4" aria-label={`Imported rule ${rule.name}`}>
                <label className="flex items-start gap-3">
                  <Checkbox checked={selected} onCheckedChange={(checked) => {
                    setSelectedIndexes((current) => checked === true ? [...current, rule.index] : current.filter((index) => index !== rule.index))
                    if (checked !== true) setEnableIndexes((current) => current.filter((index) => index !== rule.index))
                  }} aria-label={`Import ${rule.name}`} />
                  <span className="min-w-0 flex-1"><span className="block font-medium">{rule.name}</span><span className="text-xs text-muted-foreground">{rule.trigger.type} · {rule.actions.length} action(s)</span></span>
                  <Badge variant="outline">Disabled by default</Badge>
                </label>
                <div className="grid gap-3 pl-7 md:grid-cols-2">
                  {rule.commands.length > 0 && <div><h3 className="mb-1 text-xs font-semibold">Commands</h3><ul className="space-y-1 text-xs text-muted-foreground">{rule.commands.map((command, index) => <li key={index} className="break-all font-mono">{command}</li>)}</ul></div>}
                  {rule.scripts.length > 0 && <div><h3 className="mb-1 text-xs font-semibold">Scripts · run through Relay command runner</h3><ul className="space-y-1 text-xs text-muted-foreground">{rule.scripts.map((script) => <li key={script} className="break-all font-mono">{script}</li>)}</ul></div>}
                  <div className="md:col-span-2"><h3 className="mb-1 flex items-center gap-1 text-xs font-semibold"><ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Permissions</h3>{rule.needsAdministrator && <Badge variant="destructive" className="mb-1 mr-1">Administrator access</Badge>}<ul className="space-y-1 text-xs text-muted-foreground">{rule.permissions.map((permission, index) => <li key={index}>{permission}</li>)}{rule.permissions.length === 0 && <li>No administrator, command, or system access was identified.</li>}</ul></div>
                  <label className="flex items-center gap-2 text-sm md:col-span-2"><Checkbox checked={enabled} disabled={!selected} onCheckedChange={(checked) => setEnableIndexes((current) => checked === true ? [...current, rule.index] : current.filter((index) => index !== rule.index))} aria-label={`Enable ${rule.name} after import`} />Enable after import</label>
                </div>
              </section>
            })}
            {review?.kind === 'relaypack' && review.packSummary && <section className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-4" aria-label="Relay pack contents">
              <h3 className="text-sm font-semibold">This pack also includes shared resources</h3>
              <p className="text-xs text-muted-foreground">Importing the pack adds all listed resources, even when you select only some rules. New rules remain disabled and modes remain inactive.</p>
              <p className="text-sm">{review.packSummary.modes} mode(s) · {review.packSummary.templates} template(s) · {review.packSummary.groups} app group(s) · {review.packSummary.variables} variable(s)</p>
              {review.packSummary.permissionSummary.length > 0 && <div><h4 className="text-xs font-semibold">Network and action permissions for pack modes/templates</h4><ul className="mt-1 space-y-1 text-xs text-muted-foreground">{review.packSummary.permissionSummary.map((permission) => <li key={permission}>{permission}</li>)}</ul></div>}
              {review.packSummary.permissionSummary.length === 0 && <p className="text-xs text-muted-foreground">No additional mode or template actions were found.</p>}
            </section>}
            {review?.rules.length === 0 && review.kind !== 'relaypack' && <EmptyState icon={FileInput} title="No convertible rules" description="Relay did not find a rule it can import from this file." />}
            {review?.rules.length === 0 && review.kind === 'relaypack' && <EmptyState icon={FileInput} title="This pack has no rules" description="Review the shared resources above, then import them as an inactive pack." />}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={importBusy} onClick={() => setReview(null)}>Cancel</Button>
            <Button disabled={importBusy || !canImport} onClick={() => void importReviewed()}>{importBusy ? 'Importing…' : review?.kind === 'relaypack' ? `Import pack and ${selectedIndexes.length} selected rule(s)` : `Import ${selectedIndexes.length} selected`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {error && <AlertError title="Import failed" description={error} className="mb-4" />}

      <div className="stagger space-y-4">
        {files.length === 0 ? (
          <EmptyState
            icon={FileInput}
            title="Nothing imported yet"
            description="Upload a Task Scheduler .xml export or a Relay .relay.json file to turn it into rules."
          />
        ) : (
          files.map((f) => (
            <Card key={f.id} className="rounded-xl shadow-sm transition-shadow duration-150 ease-out hover:shadow-md">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-3">
                  <CardTitle className="truncate text-base">{f.file_name}</CardTitle>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant="outline">{f.kind === 'relaypack' ? 'Relay pack' : f.kind === 'relay' ? 'Relay' : 'Task Scheduler XML'}</Badge>
                    <span className="text-xs tabular-nums text-muted-foreground">{new Date(f.imported_at).toLocaleString()}</span>
                  </div>
                </div>
                <p className="truncate text-xs text-muted-foreground">Stored at {f.stored_path}</p>
              </CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm font-medium">Converted</h3>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    {(f.summary.converted ?? []).map((c, i) => (
                      <li key={i}>{c.element}: {c.reason}</li>
                    ))}
                    {(f.summary.converted ?? []).length === 0 && <li>Nothing was converted.</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-medium">Not converted</h3>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    {(f.summary.notConverted ?? []).map((c, i) => (
                      <li key={i}>{c.element}: {c.reason}</li>
                    ))}
                    {(f.summary.notConverted ?? []).length === 0 && <li>Everything was converted.</li>}
                  </ul>
                </div>
                <div className="md:col-span-2">
                  <h3 className="mb-2 text-sm font-medium">Rules created</h3>
                  <ul className="space-y-1 text-sm">
                    {(f.summary.createdRuleIds ?? []).map((rid) => (
                      <li key={rid}>
                        <Link className="underline" to={`/rules/${rid}`}>Open rule</Link>
                      </li>
                    ))}
                    {(f.summary.createdRuleIds ?? []).length === 0 && <li className="text-muted-foreground">No rules were created.</li>}
                  </ul>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
