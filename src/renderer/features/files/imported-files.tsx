import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import FileUploader from '../../components/file-uploader'
import { Breadcrumbs } from '../../components/breadcrumbs'
import { AlertError } from '../../components/alert-error'
import { useToast } from '../../hooks/use-toast'
import type { ImportedFileRow } from '../../../shared/types/domain'

export function ImportedFiles(): JSX.Element {
  const [files, setFiles] = useState<ImportedFileRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const { toast } = useToast()

  const load = useCallback(async () => {
    const res = await window.api.filesList()
    setFiles(Array.isArray(res) ? res : [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pickFile = async (path: string): Promise<void> => {
    setError(null)
    const res = await window.api.importFile(path)
    if (res && typeof res === 'object' && 'error' in res && res.error) {
      setError(String(res.error))
      return
    }
    toast({ title: 'Import complete', description: 'Rules were created as disabled. Review them in the rules list.' })
    await load()
  }

  return (
    <div>
      <Breadcrumbs items={[{ label: 'Imported Files' }]} />
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Imported Files</h1>
        <Button variant="outline" onClick={() => void window.api.exportRules().then((r) => {
          if (r && typeof r === 'object' && 'data' in r && r.data) {
            const d = r.data as { savedPath: string }
            if (d.savedPath) toast({ title: 'Rules exported', description: d.savedPath })
          }
        })}>
          Export rules
        </Button>
      </div>

      <div className="mb-6">
        <FileUploader onFile={(f) => void pickFile((f as File & { path?: string }).path ?? '')} accept=".xml,.relay.json" />
      </div>

      {error && <AlertError title="Import failed" description={error} className="mb-4" />}

      <div className="space-y-4">
        {files.length === 0 ? (
          <Card className="rounded-xl shadow-sm">
            <CardContent className="p-8 text-center text-sm text-muted-foreground">
              Nothing imported yet. Upload a Windows Task Scheduler .xml export or a Relay .relay.json file.
            </CardContent>
          </Card>
        ) : (
          files.map((f) => (
            <Card key={f.id} className="rounded-xl shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">{f.file_name}</CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{f.kind === 'relay' ? 'Relay' : 'Task Scheduler XML'}</Badge>
                    <span className="text-xs text-muted-foreground">{new Date(f.imported_at).toLocaleString()}</span>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Stored at {f.stored_path}</p>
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