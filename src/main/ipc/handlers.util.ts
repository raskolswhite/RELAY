import { BrowserWindow } from 'electron'
import { IpcInputSchemas } from '../../shared/ipc/input-schemas'

export const UNDO_SECONDS = 10

/** Validate payload against the schema for a channel. */
export function validate<T>(channel: string, payload: unknown): T {
  const schema = IpcInputSchemas[channel]
  if (schema) {
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(`Invalid input for ${channel}`)
    }
    return parsed.data as T
  }
  return payload as T
}

export function ok<T>(data: T) {
  return { ok: true, data }
}

export function fail(error: unknown) {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

/** Push a streaming event to the renderer window when it exists. */
export function send(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0]
  win?.webContents.send(channel, payload)
}