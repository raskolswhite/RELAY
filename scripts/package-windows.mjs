import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const updateUrl = process.env['RELAY_UPDATE_URL']?.trim()
const publisher = process.env['RELAY_WINDOWS_PUBLISHER']?.trim()
const certificateSubject = process.env['RELAY_WINDOWS_CERTIFICATE_SUBJECT']?.trim()

if (updateUrl) {
  let parsed
  try {
    parsed = new URL(updateUrl)
  } catch {
    console.error('RELAY_UPDATE_URL must be a valid HTTPS URL.')
    process.exit(2)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    console.error('RELAY_UPDATE_URL must use HTTPS and may not contain credentials, a query, or a fragment.')
    process.exit(2)
  }
  if (!publisher) {
    console.error('RELAY_WINDOWS_PUBLISHER is required when configuring an update feed so electron-updater can verify signed releases.')
    process.exit(2)
  }
  const hasFileCertificate = !!(process.env['CSC_LINK'] || process.env['WIN_CSC_LINK'])
  if (!hasFileCertificate && !certificateSubject) {
    console.error('Provide signing credentials through CSC_LINK/WIN_CSC_LINK or an installed EV certificate named by RELAY_WINDOWS_CERTIFICATE_SUBJECT.')
    process.exit(2)
  }
}

const config = { extends: resolve(root, 'electron-builder.json5') }
if (updateUrl) {
  config.publish = [{ provider: 'generic', url: updateUrl }]
  config.win = { publisherName: [publisher] }
  if (certificateSubject) config.win.certificateSubjectName = certificateSubject
}
const hasSigningConfig = Boolean(
  process.env['CSC_LINK'] || process.env['WIN_CSC_LINK'] || certificateSubject
)
// On Windows without Developer Mode/Admin, electron-builder's winCodeSign
// archive fails to extract unused darwin/*.dylib symlinks. For unsigned local
// builds, disable electron-builder's built-in edit step and let afterPack
// apply the icon and metadata directly with rcedit-x64.exe.
if (process.env['RELAY_DISABLE_EXE_RESOURCE_EDITING'] === '1' || (process.platform === 'win32' && !hasSigningConfig)) {
  config.win = { ...config.win, signAndEditExecutable: false }
}

const tempRoot = mkdtempSync(join(tmpdir(), 'relay-electron-builder-'))
const configPath = join(tempRoot, 'config.json')
writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 })

try {
  const cli = resolve(root, 'node_modules', 'electron-builder', 'cli.js')
  const child = spawn(process.execPath, [cli, '--win', 'nsis', '--config', configPath, ...process.argv.slice(2)], {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })
  const privateValues = [
    updateUrl,
    process.env['CSC_LINK'],
    process.env['WIN_CSC_LINK'],
    process.env['CSC_KEY_PASSWORD'],
    process.env['WIN_CSC_KEY_PASSWORD']
  ].filter((value) => typeof value === 'string' && value.length > 0)

  const redact = (text) => privateValues.reduce((value, secret) => value.split(secret).join('[REDACTED_RELEASE_SECRET]'), text)
  const streamLines = (stream, output) => {
    let pending = ''
    stream.on('data', (chunk) => {
      pending += chunk.toString()
      const lines = pending.split(/\r\n|\r|\n/)
      pending = lines.pop() ?? ''
      for (const line of lines) output.write(`${redact(line)}\n`)
    })
    stream.on('end', () => { if (pending) output.write(redact(pending)) })
  }
  streamLines(child.stdout, process.stdout)
  streamLines(child.stderr, process.stderr)

  const exitCode = await new Promise((resolveExit, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolveExit(code))
  }).catch((error) => {
    console.error(`Could not start electron-builder: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  })
  if (exitCode !== 0) {
    process.exitCode = typeof exitCode === 'number' ? exitCode : 1
  }
} finally {
  rmSync(tempRoot, { recursive: true, force: true })
}
