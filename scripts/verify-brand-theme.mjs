#!/usr/bin/env node
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const readBytes = (path) => readFileSync(resolve(root, path))
const rendererLogo = readBytes('src/renderer/assets/RELAY.svg')
const sourceLogo = readBytes('RELAY.svg')
assert.deepEqual(rendererLogo, sourceLogo, 'renderer SVG logo must be an exact copy of RELAY.svg')
const fallbackIcon = readBytes('src/renderer/assets/RELAY.ico')
const packagedIcon = readBytes('resources/app.ico')
assert.ok(fallbackIcon.length > 0 && packagedIcon.length > 0, 'fallback RELAY.ico and packaged resources/app.ico must exist')

const theme = read('src/renderer/styles/index.css')
for (const token of [
  '--relay-midnight: 214.4 62.9% 19%',
  '--relay-pearl: 54.8 74.2% 93.9%',
  '--relay-noir: 0 0% 0%',
  '--relay-ocean: 209 36.1% 52.7%'
]) {
  assert.ok(theme.includes(token), `missing palette token: ${token}`)
}
assert.match(theme, /:root\s*\{[^}]*--background:\s*var\(--relay-pearl\)/s, 'light theme must use the Pearl background')
assert.match(theme, /\.dark\s*\{[^}]*--background:\s*var\(--relay-midnight\)/s, 'dark theme must use the Midnight background')
assert.match(theme, /--primary:\s*var\(--relay-ocean\)/, 'light theme must use Ocean as its primary color')
assert.match(theme, /\.dark\s*\{[^}]*--primary:\s*var\(--relay-ocean\)/s, 'dark theme must use Ocean as its primary color')

for (const file of ['src/renderer/components/app-layout.tsx', 'src/renderer/components/window-titlebar.tsx']) {
  const component = read(file)
  assert.match(component, /import relayLogo from ['"]\.\.\/assets\/RELAY\.svg['"]/, `${file} must import RELAY.svg`)
  assert.match(component, /src=\{relayLogo\}/, `${file} must render RELAY.svg as an image`)
}

const layout = read('src/renderer/components/app-layout.tsx')
for (const color of ['#122C4F', '#FBF9E4', '#000000', '#5B88B2']) {
  assert.ok(layout.includes(color), `aurora must use palette color ${color}`)
}
assert.ok(read('src/renderer/components/aurora.tsx').includes("'#5B88B2', '#FBF9E4', '#122C4F'"), 'default aurora colors must use the new palette')
assert.ok(read('src/shared/ipc/schemas.ts').includes(".default('#5B88B2')"), 'settings schema accent must default to Ocean')
assert.ok(read('src/main/services/repositories.service.ts').includes("accent: '#5B88B2'"), 'settings repository accent must default to Ocean')
assert.match(read('src/main/services/repositories.service.ts'), /settings\.appearance\.accent\.toUpperCase\(\) === '#CF5C36'[\s\S]*?accent: '#5B88B2'/, 'settings repository must migrate the former default accent to Ocean')
assert.ok(read('src/renderer/features/builder/rule-builder.tsx').includes("state.color ?? '#5B88B2'"), 'new rule colors must default to Ocean')
assert.ok(read('src/renderer/stores/app.store.ts').includes("setProperty('--relay-ocean'"), 'custom accent must update the Ocean theme token')

const builder = read('electron-builder.json5')
assert.match(builder, /"icon"\s*:\s*"resources\/app\.ico"/, 'Windows packaging must use resources/app.ico')
assert.match(builder, /"from"\s*:\s*"resources\/app\.ico"[\s\S]*?"to"\s*:\s*"RELAY\.ico"/, 'packaged app must include RELAY.ico for the window')
const main = read('src/main/index.ts')
assert.match(main, /icon:\s*app\.isPackaged[\s\S]*?'RELAY\.ico'[\s\S]*?'src\/renderer\/assets\/RELAY\.ico'/, 'Electron window must load the development or packaged icon')
assert.match(main, /backgroundColor:\s*nativeTheme\.shouldUseDarkColors\s*\?\s*'#122C4F'\s*:\s*'#FBF9E4'/, 'native window background must use Midnight and Pearl')

const iconGenerator = read('scripts/generate-icons.mjs')
assert.match(iconGenerator, /src', 'renderer', 'assets', 'RELAY\.ico'/, 'icon generation must fall back to src/renderer/assets/RELAY.ico')
assert.match(iconGenerator, /for \(const name of \['tray-active\.ico', 'tray-paused\.ico'\]\)/, 'both tray states must be generated from the Relay icon')
assert.match(iconGenerator, /copyFileSync\(sourceIcon, resolve\(OUT_DIR, name\)\)/, 'icon generation must preserve the supplied tray icons')
assert.deepEqual(readBytes('resources/tray-active.ico'), packagedIcon, 'active tray icon must match resources/app.ico')
assert.deepEqual(readBytes('resources/tray-paused.ico'), packagedIcon, 'paused tray icon must match resources/app.ico')
assert.match(read('src/renderer/index.html'), /rel="icon"[^>]*href="\.\/assets\/RELAY\.svg"/, 'renderer favicon must use RELAY.svg')
console.log('Relay brand verification passed')
