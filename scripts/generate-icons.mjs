#!/usr/bin/env node
/**
 * Keeps the packaged app and both tray states on the supplied Relay logo.
 * The tray tooltip and menu communicate pause state without replacing the brand mark.
 *
 *   node scripts/generate-icons.mjs
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = resolve(__dirname, '..', 'resources')
const appIcon = resolve(OUT_DIR, 'app.ico')
const fallbackIcon = resolve(__dirname, '..', 'src', 'renderer', 'assets', 'RELAY.ico')
const sourceIcon = existsSync(appIcon) ? appIcon : fallbackIcon

mkdirSync(OUT_DIR, { recursive: true })

for (const name of ['tray-active.ico', 'tray-paused.ico']) {
  copyFileSync(sourceIcon, resolve(OUT_DIR, name))
}
if (!existsSync(appIcon)) {
  copyFileSync(sourceIcon, appIcon)
}

console.log('wrote tray-active.ico, tray-paused.ico from', sourceIcon, '->', OUT_DIR)
