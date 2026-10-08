"use client"

import * as React from "react"
import { Card, CardContent, CardFooter, CardHeader } from "@renderer/components/ui/card"
import { CloudUpload, FileCode2, X } from "lucide-react"

/**
 * Import dialog (registry file-upload-1, adapted per spec §10.2 and §9):
 * accepts only .xml (Task Scheduler export) and .relay.json (Relay export).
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
  return lower.endsWith(".xml") || lower.endsWith(".relay.json")
}

export function FileUploader({
  title = "Import a file",
  description = "Upload a Windows Task Scheduler export (.xml) or a Relay rules export (.relay.json).",
  acceptedLabel = "Task Scheduler .xml · Relay .relay.json",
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
      setError("Unsupported file type. Only .xml (Task Scheduler export) and .relay.json (Relay export) files can be imported.")
      setPicked(null)
      return
    }
    const path = (f as File & { path?: string }).path ?? ""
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
    <Card className={`mx-auto w-full shadow-[0px_0px_0px_1px_rgba(0,0,0,0.06),0px_1px_2px_-1px_rgba(0,0,0,0.06),0px_2px_4px_0px_rgba(0,0,0,0.04)] ring-0 ${className ?? ""}`}>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-foreground text-base leading-snug font-semibold tracking-tight">{title}</h2>
            <p className="text-muted-foreground text-sm leading-relaxed">{description}</p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <button
          type="button"
          id="file-upload-drop-zone"
          aria-label="Drag and drop a file or click to browse"
          className={[
            "focus-visible:ring-ring relative flex w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-8 transition-all duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
            isDragging ? "border-primary bg-primary/5" : "border-border bg-muted/40 hover:border-primary/50 hover:bg-muted/60",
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
              "flex size-11 items-center justify-center rounded-xl border transition-colors duration-200",
              isDragging ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground",
            ].join(" ")}
          >
            <CloudUpload className="size-5" />
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <p className="text-foreground text-sm font-medium">{isDragging ? "Release to add the file" : "Drag & drop or click to browse"}</p>
            <p className="text-muted-foreground text-xs">{acceptedLabel}</p>
          </div>
        </button>

        {picked && (
          <div className="bg-muted/40 border-border flex items-center gap-3 rounded-lg border px-3 py-2.5">
            <span className="text-muted-foreground shrink-0">
              <FileCode2 className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-foreground truncate text-sm leading-none font-medium">{picked.name}</p>
            </div>
            <button
              type="button"
              id="remove-file"
              aria-label="Remove file"
              onClick={() => setPicked(null)}
              className="text-muted-foreground hover:text-destructive transition-colors duration-150"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {error && (
          <p className="text-destructive text-sm" role="alert">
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
