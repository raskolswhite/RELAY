import type { RulePreview } from '../../shared/ipc/contract'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { LiquidScroll } from './liquid-scroll'

interface AutomationReviewDialogsProps {
  preview: RulePreview | null
  confirmOpen: boolean
  confirmDescription: string
  running: boolean
  onClosePreview: () => void
  onRunForReal: () => void
  onCancelRun: () => void
  onConfirmRun: () => void
}

function PreviewSteps({ preview }: { preview: RulePreview }): JSX.Element {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-muted/40 p-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Trigger</p>
        <p className="mt-1 text-sm">{preview.triggerDescription}</p>
      </div>
      {!!preview.conditions?.length && (
        <div className="rounded-lg border bg-muted/20 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Run only when</p>
          <ul className="mt-2 space-y-1 text-sm">{preview.conditions.map((condition) => <li key={condition}>{condition}</li>)}</ul>
        </div>
      )}
      {preview.permissions.length > 0 && (
        <section className="rounded-lg border border-warning/30 bg-warning/5 p-3" aria-label="Rule permissions">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Permissions this rule uses</p>
          <ul className="mt-2 space-y-1 text-sm">
            {preview.permissions.map((permission) => <li key={permission}>{permission}</li>)}
          </ul>
        </section>
      )}
      {preview.steps.length > 0 ? (
        <ol className="space-y-2" aria-label="Action effects">
          {preview.steps.map((step, index) => (
            <li key={`${step.phase}-${index}`} className="rounded-lg border p-3">
              <div className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">{index + 1}</span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{step.phase}</p>
                  <p className="mt-1 break-words text-sm font-medium">{step.description}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {step.changesSystemState ? 'Performs a real action' : 'No system change'}
                    {' · '}
                    {step.reversible ? 'Undo supported' : 'No automatic undo'}
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">There are no action steps to simulate.</p>
      )}
    </div>
  )
}

export function AutomationReviewDialogs({
  preview,
  confirmOpen,
  confirmDescription,
  running,
  onClosePreview,
  onRunForReal,
  onCancelRun,
  onConfirmRun
}: AutomationReviewDialogsProps): JSX.Element {
  return (
    <>
      <Dialog open={preview !== null && !confirmOpen} onOpenChange={(open) => !open && onClosePreview()}>
        <DialogContent className="flex max-h-[85vh] min-h-0 flex-col overflow-hidden sm:max-w-xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>Preview actions</DialogTitle>
            <DialogDescription>This is a simulation. Relay will not run actions, send notifications, or change app state.</DialogDescription>
          </DialogHeader>
          <LiquidScroll className="min-h-0 flex-1" viewportClassName="pr-2">
            {preview && <PreviewSteps preview={preview} />}
          </LiquidScroll>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={onClosePreview}>Close</Button>
            <Button onClick={onRunForReal} disabled={!preview || running}>Run for real</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !open && onCancelRun()}>
        <AlertDialogContent className="flex max-h-[85vh] min-h-0 flex-col overflow-hidden sm:max-w-xl">
          <AlertDialogHeader className="shrink-0">
            <AlertDialogTitle>Run these actions for real?</AlertDialogTitle>
          </AlertDialogHeader>
          <LiquidScroll className="min-h-0 flex-1" viewportClassName="pr-2">
            <div className="space-y-4">
            <AlertDialogDescription>
              {confirmDescription}
              {preview?.steps.some((step) => step.phase === 'When watched app closes') && (
                <> Steps labeled “When watched app closes” remain configured for that event; this one-time run performs the “On trigger” steps now.</>
              )}
            </AlertDialogDescription>
            {preview && <PreviewSteps preview={preview} />}
            </div>
          </LiquidScroll>
          <AlertDialogFooter className="shrink-0">
            <AlertDialogCancel disabled={running} onClick={onCancelRun}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={running || !preview}
              onClick={(event) => {
                event.preventDefault()
                onConfirmRun()
              }}
            >
              {running ? 'Running…' : 'Confirm and run'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
