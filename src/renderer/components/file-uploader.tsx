"use client"

import * as React from "react"
import { Card, CardContent, CardFooter, CardHeader } from "./ui/card"
import { Button } from "./ui/button"
import { CloudUpload, FileCode2, X } from "lucide-react"

/**
 * Import dialog (registry file-upload-1, adapted per spec §10.2 and §9):
 * accepts Task Scheduler XML, Relay rules JSON and declarative Relay packs.
 * In Electron the File object carries the full path via the `path` property.
 */

export interface PickedFile {
  name: string
  path: string
  size: number
}

export interface FileUploaderProps {
  title?: string
  description?: string
  acceptedLabel?: string
  submitLabel?: string
  cancelLabel?: string
  onFile?: (file: PickedFile) => void
  onCancel?: () => void
  className?: string
}

function isAccepted(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith(".xml") || lower.endsWith(".relay.json") || lower.endsWith(".relaypack")
}

export function FileUploader({
  title = "Import a file",
  description = "Review a Task Scheduler export, Relay rules file or Relay pack before importing.",
  acceptedLabel = "Task Scheduler .xml · Relay .relay.json · Relay .relaypack",
  submitLabel = "Import",
  cancelLabel = "Cancel",
  onFile,
  onCancel,
  className,
}: FileUploaderProps) {
  const [picked, setPicked] = React.useState<PickedFile | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [isDragging, setIsDragging] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const dragCounter = React.useRef(0)

  function acceptFile(f: File): void {
    if (!isAccepted(f.name)) {
      setError("Unsupported file type. Use .xml, .relay.json or .relaypack files.")
      setPicked(null)
      return
    }
    let path = ""
    try {
      path = window.api.getPathForFile(f) || (f as File & { path?: string }).path || ""
    } catch {
      path = (f as File & { path?: string }).path ?? ""
    }
    if (!path) {
      setError("The file path could not be determined. Please use the file picker.")
      return
    }
    setError(null)
    setPicked({ name: f.name, path, size: f.size })
  }

  function handleDrop(e: React.DragEvent): void {
    e.preventDefault()
    dragCounter.current = 0
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) acceptFile(file)
  }

  function handleSubmit(): void {
    if (picked) onFile?.(picked)
  }

  return (
    <Card className={`mx-auto w-full rounded-xl shadow-sm ring-0 ${className ?? ""}`}>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold leading-snug tracking-tight">{title}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <button
          type="button"
          id="file-upload-drop-zone"
          aria-label="Drag and drop a file or click to browse"
          className={[
            "relative flex w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-8",
            "transition duration-150 ease-out active:scale-[0.995]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            isDragging
              ? "scale-[1.01] border-primary bg-primary/5 ring-2 ring-primary/30"
              : "border-border bg-muted/40 hover:border-primary/50 hover:bg-muted/60",
          ].join(" ")}
          onClick={() => inputRef.current?.click()}
          onDragEnter={(e) => {
            e.preventDefault()
            dragCounter.current += 1
            setIsDragging(true)
          }}
          onDragLeave={(e) => {
            e.preventDefault()
            dragCounter.current -= 1
            if (dragCounter.current === 0) setIsDragging(false)
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
        >
          <div
            className={[
              "flex size-11 items-center justify-center rounded-xl border transition duration-150 ease-out",
              isDragging ? "border-primary/30 bg-primary/10 text-foreground" : "border-border bg-background text-muted-foreground",
            ].join(" ")}
          >
            <CloudUpload className="size-5" />
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <p className="text-sm font-medium">{isDragging ? "Release to add the file" : "Drag & drop or click to browse"}</p>
            <p className="text-xs text-muted-foreground">{acceptedLabel}</p>
          </div>
        </button>

        {picked && (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            <span className="shrink-0 text-muted-foreground">
              <FileCode2 className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="truncate text-sm font-medium leading-none">{picked.name}</p>
            </div>
            <button
              type="button"
              id="remove-file"
              aria-label="Remove file"
              onClick={() => setPicked(null)}
              className="rounded-full p-1 text-muted-foreground transition duration-150 ease-out hover:bg-muted hover:text-destructive active:scale-90"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>

      <CardFooter className="flex items-center justify-end gap-2">
        <Button
          id="file-upload-cancel"
          variant="outline"
          size="sm"
          onClick={() => {
            setPicked(null)
            onCancel?.()
          }}
        >
          {cancelLabel}
        </Button>
        <Button id="file-upload-submit" variant="default" size="sm" disabled={!picked} onClick={handleSubmit}>
          {submitLabel}
        </Button>
      </CardFooter>

      <input
        ref={inputRef}
        id="file-upload-input"
        type="file"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) acceptFile(file)
        }}
        aria-hidden="true"
      />
    </Card>
  )
}

export default FileUploader
