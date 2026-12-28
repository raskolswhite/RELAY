import type { IpcResult } from '@shared/ipc/contract'

/** Assert that an IPC envelope succeeded, then return its payload. */
export function unwrap<T>(res: IpcResult<T>): T {
  if (!res || !res.ok) throw new Error(res?.error || 'Relay could not complete that request.')
  return res.data as T
}
