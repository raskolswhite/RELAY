import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'

const SafeName = z.string().min(1).max(260).regex(/^[A-Za-z0-9 ._()-]+\.exe$/i)
const SafeArgs = z.array(z.string().max(4096)).max(128)

export const ElevationRequestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('startApp'), exePath: z.string().min(1).max(1024), args: SafeArgs, windowMode: z.enum(['normal', 'minimized', 'hidden']) }),
  z.object({
    operation: z.literal('runCommand'),
    exePath: z.string().min(1).max(1024).regex(/\.exe$/i),
    args: SafeArgs,
    workingDirectory: z.string().min(1).max(1024).optional(),
    windowMode: z.enum(['normal', 'minimized', 'hidden']).default('normal'),
    environment: z.object({ RELAY_RULE: z.string().max(200), RELAY_TRIGGER_APP: z.string().max(260) }),
    timeoutMs: z.number().int().min(100).max(60 * 60 * 1000)
  }),
  z.object({ operation: z.literal('closeProcess'), exeName: SafeName, force: z.boolean() }),
  z.object({ operation: z.literal('startService'), serviceName: z.string().min(1).max(128).regex(/^[A-Za-z0-9_.-]+$/) }),
  z.object({ operation: z.literal('stopService'), serviceName: z.string().min(1).max(128).regex(/^[A-Za-z0-9_.-]+$/) }),
  z.object({ operation: z.literal('setPowerPlan'), guid: z.string().regex(/^\{?[0-9a-fA-F-]{36}\}?$/) }),
  z.object({ operation: z.literal('setWifi'), adapterName: z.string().min(1).max(256).refine((value) => !/[\r\n\0]/.test(value)), enabled: z.boolean() }),
  z.object({ operation: z.literal('setBluetooth'), instanceId: z.string().min(1).max(1024).refine((value) => !/[\r\n\0]/.test(value)), enabled: z.boolean() })
])

export type ElevationRequest = z.infer<typeof ElevationRequestSchema>

export interface ElevationResult {
  ok: boolean
  message: string
  exitCode?: number | null
  output?: string
}

export async function executeElevatedRequest(request: ElevationRequest, helperPath: string, signal?: AbortSignal): Promise<ElevationResult> {
  const validated = ElevationRequestSchema.safeParse(request)
  if (!validated.success) return { ok: false, message: 'The requested administrator operation is not on Relay’s allow-list.' }
  if (process.platform !== 'win32') return { ok: false, message: 'The administrator helper is available only on Windows.' }
  if (!existsSync(helperPath)) return { ok: false, message: 'The administrator helper file is missing. Repair the Relay installation.' }

  const resultDirectory = validated.data.operation === 'runCommand' ? mkdtempSync(path.join(os.tmpdir(), 'relay-elevated-')) : null
  const resultPath = resultDirectory ? path.join(resultDirectory, 'result.json') : null
  if (resultPath) writeFileSync(resultPath, '', 'utf8')
  const requestBase64 = Buffer.from(JSON.stringify(validated.data), 'utf8').toString('base64')
  const escapedHelper = helperPath.replace(/'/g, "''")
  const resultArgument = resultPath ? ` -ResultPath '${resultPath.replace(/'/g, "''")}'` : ''
  // The inner script is encoded separately. Its Base64 contains no spaces, so
  // Start-Process can pass it through ArgumentList without path/argument splitting.
  const innerScript = `& '${escapedHelper}' -RequestBase64 '${requestBase64}'${resultArgument}; exit $LASTEXITCODE`
  const innerEncoded = Buffer.from(innerScript, 'utf16le').toString('base64')
  const launchScript = `$p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${innerEncoded}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`
  const encoded = Buffer.from(launchScript, 'utf16le').toString('base64')

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: 'ignore',
      shell: false
    })
    let settled = false
    const finish = (result: ElevationResult): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', abort)
      if (resultDirectory) {
        try { rmSync(resultDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch { /* result cleanup must not hide the action result */ }
      }
      resolve(result)
    }
    const abort = (): void => {
      child.kill()
      finish({ ok: false, message: 'Administrator operation canceled because its action timed out.' })
    }
    child.once('error', () => finish({ ok: false, message: 'Could not start the administrator helper.' }))
    child.once('close', (code) => {
      if (validated.data.operation === 'runCommand' && resultPath) {
        const result = readElevatedCommandResult(resultPath, code)
        if (result) {
          finish(result)
          return
        }
      }
      finish(code === 0
        ? { ok: true, message: `Administrator operation completed: ${validated.data.operation}` }
        : { ok: false, message: 'Administrator approval was declined or the helper rejected the operation.' })
    })
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

function readElevatedCommandResult(resultPath: string, helperExitCode: number | null): ElevationResult | null {
  try {
    const text = readFileSync(resultPath, 'utf8').replace(/^\uFEFF/, '').trim()
    return parseElevatedCommandResult(text, helperExitCode)
  } catch {
    return null
  }
}

export function parseElevatedCommandResult(text: string, helperExitCode: number | null): ElevationResult | null {
  if (!text.trim()) return null
  try {
    const payload = JSON.parse(text) as { exitCode?: unknown; timedOut?: unknown; output?: unknown; error?: unknown }
    const exitCode = typeof payload.exitCode === 'number' ? payload.exitCode : null
    const timedOut = payload.timedOut === true
    const outputBytes = typeof payload.output === 'string' ? Buffer.from(payload.output, 'utf8') : Buffer.alloc(0)
    const output = outputBytes.subarray(Math.max(0, outputBytes.byteLength - 64 * 1024)).toString('utf8')
    const error = typeof payload.error === 'string' ? payload.error : ''
    const ok = helperExitCode === 0 && exitCode === 0 && !timedOut
    return {
      ok,
      exitCode,
      output,
      message: timedOut ? 'The elevated command timed out and its process tree was stopped.'
        : error || (exitCode === null ? 'The elevated helper returned an invalid command result.' : `The elevated command exited with code ${exitCode}.`)
    }
  } catch {
    return null
  }
}

export function getElevationHelperPath(isPackaged: boolean, resourcesPath: string, workingDirectory = process.cwd()): string {
  return isPackaged
    ? path.join(resourcesPath, 'resources', 'elevation-helper.ps1')
    : path.resolve(workingDirectory, 'resources', 'elevation-helper.ps1')
}
