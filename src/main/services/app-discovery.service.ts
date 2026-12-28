import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog, shell, BrowserWindow } from 'electron'
import type { AppListItem, ProcessInfo } from '../../shared/types/domain'
import { cachedUwpAppIdForPath } from './watcher.service'
import { appIdFromShortcutArguments } from '../../shared/utils/app-matching'

/** App discovery (F6, spec §10.4). */

/** One hidden PowerShell Get-Process query when the Running tab opens (spec §10.4). */
export function queryWindowedProcesses(): Promise<ProcessInfo[]> {
  return new Promise((resolve) => {
    const script = `
      $out = @()
      Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.Path } | ForEach-Object {
        $out += [pscustomobject]@{ name = $_.ProcessName + '.exe'; path = $_.Path; pid = $_.Id; title = $_.MainWindowTitle }
      }
      $out | ConvertTo-Json -Compress
    `
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve([])
    }, 10000)
    child.stdout.on('data', (d) => (out += String(d)))
    child.on('exit', () => {
      clearTimeout(timer)
      try {
        const parsed = JSON.parse(out || '[]')
        const arr = Array.isArray(parsed) ? parsed : [parsed]
        resolve(arr.filter((p) => p && p.name && p.path).map((p) => ({
          name: String(p.name), path: String(p.path), pid: Number(p.pid), hasWindow: true,
          windowTitle: typeof p.title === 'string' ? p.title : null,
          appId: cachedUwpAppIdForPath(String(p.path))
        })))
      } catch {
        resolve([])
      }
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve([])
    })
  })
}

function startMenuDirs(): string[] {
  const appData = process.env.APPDATA ?? ''
  const programData = process.env.PROGRAMDATA ?? ''
  return [
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  ].filter((d) => d && existsSync(d))
}

function walkLnks(dir: string, acc: string[], depth = 0): void {
  if (depth > 6) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkLnks(full, acc, depth + 1)
    else if (e.isFile() && e.name.toLowerCase().endsWith('.lnk')) acc.push(full)
  }
}

/** Installed apps: Start Menu shortcuts resolved with shell.readShortcutLink (spec §10.4). */
export function listInstalledApps(): AppListItem[] {
  const lnks: string[] = []
  for (const dir of startMenuDirs()) walkLnks(dir, lnks)
  const seen = new Map<string, AppListItem>()
  for (const lnk of lnks) {
    try {
      const link = shell.readShortcutLink(lnk) as unknown as { path?: string; target?: string; args?: string }
      const appId = appIdFromShortcutArguments(link.args ?? '')
      if (appId) {
        const item = { name: path.basename(lnk, '.lnk'), path: '', appId }
        if (!seen.has(`app:${appId.toLowerCase()}`)) seen.set(`app:${appId.toLowerCase()}`, item)
        continue
      }
      const target = link.target ?? link.path
      if (!target || !target.toLowerCase().endsWith('.exe') || !existsSync(target)) continue
      const key = target.toLowerCase()
      if (!seen.has(key)) {
        seen.set(key, { name: path.basename(target), path: target })
      }
    } catch {
      // unreadable shortcut: skip
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}


/** Browse tab: file dialog filtered to .exe (spec §10.4). */
export async function browseForExe(): Promise<AppListItem | null> {
  const win = BrowserWindow.getAllWindows()[0]
  const result = win
    ? await dialog.showOpenDialog(win, {
        title: 'Choose an application',
        filters: [{ name: 'Applications', extensions: ['exe'] }],
        properties: ['openFile']
      })
    : await dialog.showOpenDialog({ filters: [{ name: 'Applications', extensions: ['exe'] }], properties: ['openFile'] })
  if (result.canceled || result.filePaths.length === 0) return null
  const p = result.filePaths[0]
  return { name: path.basename(p), path: p }
}

/** Read an icon as a data URL through app.getFileIcon (spec §10.4). */
export async function getFileIconDataUrl(exePath: string, size: 16 | 32 | 48 | 256 = 32): Promise<string | null> {
  try {
    const iconSize = size >= 48 ? 'large' : size >= 32 ? 'normal' : 'small'
    const icon = await app.getFileIcon(exePath, { size: iconSize })
    return icon.toDataURL()
  } catch {
    return null
  }
}
