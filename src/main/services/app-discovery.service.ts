import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog, BrowserWindow } from 'electron'
import type { AppListItem, ProcessInfo } from '../../shared/types/domain'
import { cachedUwpAppIdForPath } from './watcher.service'
import { appIdFromShortcutArguments } from '../../shared/utils/app-matching'

/** App discovery (F6, spec §10.4). */

const INSTALLED_CACHE_TTL_MS = 300_000
const ICON_CACHE_MAX = 250

const iconCache = new Map<string, string | null>()
let iconQueueChain: Promise<void> = Promise.resolve()
let installedCache: { at: number; items: AppListItem[] } | null = null
let pendingInstalledScan: Promise<AppListItem[]> | null = null

function friendlyNameFromExe(exeName: string): string {
  return exeName.replace(/\.exe$/i, '')
}

function isLocalPath(target: string): boolean {
  // Skip UNC/network paths (\\server\share) so existsSync/getFileIcon never hang the UI.
  return /^[A-Za-z]:[\\/]/.test(target)
}

function safeExistsLocalExe(target: string): boolean {
  if (!target || !isLocalPath(target) || !target.toLowerCase().endsWith('.exe')) return false
  try {
    return existsSync(target)
  } catch {
    return false
  }
}

/** Resolve Squirrel/Electron Update.exe --processStart Foo.exe shortcuts to the real app executable. */
function resolveSquirrelTarget(updateExePath: string, args: string): string | null {
  if (path.basename(updateExePath).toLowerCase() !== 'update.exe') return null
  const match = args.match(/--processStart(?:\s+|=)(?:"([^"]+\.exe)"|([^\s"]+\.exe))/i)
  const targetExe = match?.[1] ?? match?.[2]
  if (!targetExe) return null
  const rootDir = path.dirname(updateExePath)
  const direct = path.join(rootDir, targetExe)
  if (safeExistsLocalExe(direct)) return direct
  try {
    const appDirs = fs.readdirSync(rootDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^app-/i.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const dir of appDirs) {
      const candidate = path.join(rootDir, dir, targetExe)
      if (safeExistsLocalExe(candidate)) return candidate
    }
  } catch {
    return null
  }
  return null
}

/** One hidden PowerShell Get-Process query when the picker opens (spec §10.4). */
export function queryWindowedProcesses(): Promise<ProcessInfo[]> {
  return new Promise((resolve) => {
    const script = `
      $out = @()
      Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.Path } | ForEach-Object {
        $out += [pscustomobject]@{
          name = $_.ProcessName + '.exe'
          path = $_.Path
          pid = $_.Id
          title = $_.MainWindowTitle
          desc = if ($_.Description) { [string]$_.Description } else { '' }
        }
      }
      $out | ConvertTo-Json -Compress
    `
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    let settled = false
    const finish = (items: ProcessInfo[]): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(items)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish([])
    }, 6000)
    child.stdout.on('data', (d) => (out += String(d)))
    child.on('exit', () => {
      try {
        const parsed = JSON.parse(out || '[]')
        const arr = Array.isArray(parsed) ? parsed : [parsed]
        finish(arr.filter((p) => p && p.name && p.path).map((p) => {
          const name = String(p.name)
          const exePath = String(p.path)
          const desc = typeof p.desc === 'string' && p.desc.trim() ? p.desc.trim() : null
          return {
            name,
            displayName: desc || friendlyNameFromExe(name),
            path: exePath,
            pid: Number(p.pid),
            hasWindow: true,
            windowTitle: typeof p.title === 'string' ? p.title : null,
            appId: cachedUwpAppIdForPath(exePath)
          }
        }))
      } catch {
        finish([])
      }
    })
    child.on('error', () => finish([]))
  })
}

const SKIP_SHORTCUT_PATTERN = /\b(uninstall|readme|release notes|license|help|manual|website|documentation)\b/i

interface RawShortcutEntry {
  name?: unknown
  target?: unknown
  args?: unknown
}

function addShortcutEntry(entry: RawShortcutEntry, seen: Map<string, AppListItem>): void {
  const displayName = typeof entry.name === 'string' ? entry.name.trim() : ''
  if (!displayName || SKIP_SHORTCUT_PATTERN.test(displayName)) return
  const args = typeof entry.args === 'string' ? entry.args : ''
  const appId = appIdFromShortcutArguments(args)
  if (appId) {
    const key = `app:${appId.toLowerCase()}`
    if (!seen.has(key)) seen.set(key, { name: displayName, displayName, path: '', appId })
    return
  }
  const rawTarget = typeof entry.target === 'string' ? entry.target.trim() : ''
  if (!rawTarget || !safeExistsLocalExe(rawTarget)) return
  const target = resolveSquirrelTarget(rawTarget, args) ?? rawTarget
  const exeName = path.basename(target)
  if (exeName.toLowerCase() === 'update.exe') return
  const key = target.toLowerCase()
  const existing = seen.get(key)
  if (!existing || (existing.displayName && displayName.length < existing.displayName.length)) {
    seen.set(key, { name: exeName, displayName, path: target })
  }
}

/**
 * Scan Start Menu .lnk files out-of-process with WScript.Shell.
 * Electron 32's native shell.readShortcutLink() can trigger a fatal C++
 * NOTREACHED check crash (check.cc:376) on certain Windows shortcuts that
 * JS try/catch cannot intercept. Running WScript.Shell in PowerShell isolates
 * shortcut parsing completely and keeps the main thread non-blocking.
 */
function scanStartMenuShortcutsOutOfProcess(): Promise<RawShortcutEntry[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  return new Promise((resolve) => {
    const script = `
      $ErrorActionPreference = 'SilentlyContinue'
      $dirs = @()
      if ($env:APPDATA) { $dirs += Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs' }
      if ($env:PROGRAMDATA) { $dirs += Join-Path $env:PROGRAMDATA 'Microsoft\\Windows\\Start Menu\\Programs' }
      $sh = New-Object -ComObject WScript.Shell
      $out = New-Object System.Collections.Generic.List[object]
      foreach ($dir in $dirs) {
        if (-not (Test-Path -LiteralPath $dir)) { continue }
        Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.lnk' -File -ErrorAction SilentlyContinue | ForEach-Object {
          try {
            $l = $sh.CreateShortcut($_.FullName)
            $out.Add([pscustomobject]@{ name = $_.BaseName; target = [string]$l.TargetPath; args = [string]$l.Arguments })
          } catch {}
        }
      }
      $out | ConvertTo-Json -Compress
    `
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let stdout = ''
    let settled = false
    const finish = (entries: RawShortcutEntry[]): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(entries)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish([])
    }, 12_000)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
      if (stdout.length > 4_000_000) {
        child.kill()
        finish([])
      }
    })
    child.on('error', () => finish([]))
    child.on('exit', () => {
      try {
        const parsed = JSON.parse(stdout || '[]') as unknown
        finish(Array.isArray(parsed) ? parsed as RawShortcutEntry[] : [parsed as RawShortcutEntry])
      } catch {
        finish([])
      }
    })
  })
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/** Installed apps: out-of-process scan, cached for 5 minutes so opening the picker is instant and crash-free. */
export async function listInstalledAppsAsync(): Promise<AppListItem[]> {
  if (installedCache && Date.now() - installedCache.at < INSTALLED_CACHE_TTL_MS) {
    return installedCache.items
  }
  if (pendingInstalledScan) return pendingInstalledScan

  pendingInstalledScan = (async () => {
    const rawEntries = await scanStartMenuShortcutsOutOfProcess()
    const seen = new Map<string, AppListItem>()
    for (let i = 0; i < rawEntries.length; i++) {
      addShortcutEntry(rawEntries[i], seen)
      if ((i + 1) % 25 === 0) await yieldTick()
    }
    const items = [...seen.values()].sort((a, b) => (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name))
    installedCache = { at: Date.now(), items }
    return items
  })().finally(() => {
    pendingInstalledScan = null
  })

  return pendingInstalledScan
}

/** Synchronous compatibility helper backed by the shared cache (never calls native readShortcutLink). */
export function listInstalledApps(): AppListItem[] {
  return installedCache?.items ?? []
}

/** Warm the installed-apps cache lazily in the background after startup. */
export function warmInstalledAppsCache(): void {
  if (process.platform !== 'win32' || installedCache || pendingInstalledScan) return
  void listInstalledAppsAsync().catch(() => undefined)
}

/** Browse tab: file dialog filtered to .exe (spec §10.4). */
export async function browseForExe(): Promise<AppListItem | null> {
  const candidates = [BrowserWindow.getFocusedWindow(), ...BrowserWindow.getAllWindows()]
  const win = candidates.find((w) => w && !w.isDestroyed()) ?? null
  const options: Electron.OpenDialogOptions = {
    title: 'Choose an application',
    filters: [{ name: 'Applications', extensions: ['exe'] }],
    properties: ['openFile']
  }
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  const p = result.filePaths[0]
  const exeName = path.basename(p)
  return { name: exeName, displayName: friendlyNameFromExe(exeName), path: p }
}

function setIconCache(key: string, value: string | null): void {
  if (iconCache.size >= ICON_CACHE_MAX) {
    const oldest = iconCache.keys().next().value
    if (oldest !== undefined) iconCache.delete(oldest)
  }
  iconCache.set(key, value)
}

/**
 * Read and cache an icon as a data URL through app.getFileIcon (spec §10.4).
 * Strictly serialized so concurrent renderer requests never storm Windows Shell COM.
 */
export function getFileIconDataUrl(exePath: string, size: 16 | 32 | 48 | 256 = 32): Promise<string | null> {
  const cacheKey = `${exePath.toLowerCase()}:${size}`
  if (iconCache.has(cacheKey)) {
    return Promise.resolve(iconCache.get(cacheKey) ?? null)
  }
  if (!safeExistsLocalExe(exePath)) {
    setIconCache(cacheKey, null)
    return Promise.resolve(null)
  }

  let resolveResult!: (value: string | null) => void
  const resultPromise = new Promise<string | null>((resolve) => {
    resolveResult = resolve
  })

  iconQueueChain = iconQueueChain
    .then(async () => {
      if (iconCache.has(cacheKey)) {
        resolveResult(iconCache.get(cacheKey) ?? null)
        return
      }
      try {
        const iconSize = size >= 48 ? 'large' : size >= 32 ? 'normal' : 'small'
        const icon = await app.getFileIcon(exePath, { size: iconSize })
        const dataUrl = icon.isEmpty() ? null : icon.toDataURL()
        setIconCache(cacheKey, dataUrl)
        resolveResult(dataUrl)
      } catch {
        setIconCache(cacheKey, null)
        resolveResult(null)
      }
      await yieldTick()
    })
    .catch(() => {
      resolveResult(null)
    })

  return resultPromise
}
