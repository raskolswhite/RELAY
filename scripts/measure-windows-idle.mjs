import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const options = new Map()
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index]
  const value = process.argv[index + 1]
  if (!key?.startsWith('--') || !value || value.startsWith('--')) {
    throw new Error(`Expected a value after ${key ?? 'argument'}`)
  }
  options.set(key.slice(2), value)
  index += 1
}

const executable = resolve(options.get('executable') ?? '')
const profile = resolve(options.get('profile') ?? '')
const output = resolve(options.get('output') ?? '')
const durationSeconds = Number(options.get('duration-seconds') ?? 300)
const intervalSeconds = Number(options.get('interval-seconds') ?? 15)
if (!options.has('executable') || !options.has('profile') || !options.has('output')) {
  throw new Error('Usage: node scripts/measure-windows-idle.mjs --executable <Relay.exe> --profile <isolated-user-data> --output <csv> [--duration-seconds 300] [--interval-seconds 15]')
}
if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 60 || !Number.isSafeInteger(intervalSeconds) || intervalSeconds < 1) {
  throw new Error('Duration must be at least 60 seconds and sample interval must be a positive whole number.')
}

mkdirSync(dirname(output), { recursive: true })
mkdirSync(profile, { recursive: true })
const app = await electron.launch({
  executablePath: executable,
  args: ['--disable-gpu'],
  cwd: dirname(executable),
  env: { ...process.env, RELAY_TEST_USER_DATA: profile }
})

try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  const onboardingHeading = page.getByRole('heading', { name: 'Welcome to Relay' })
  const dashboardHeading = page.getByRole('heading', { name: 'Dashboard', exact: true })
  const firstVisibleScreen = await Promise.race([
    onboardingHeading.waitFor({ state: 'visible' }).then(() => 'onboarding', () => ''),
    dashboardHeading.waitFor({ state: 'visible' }).then(() => 'dashboard', () => '')
  ])
  if (firstVisibleScreen === 'onboarding') {
    await page.getByRole('button', { name: 'Skip' }).click()
    await dashboardHeading.waitFor({ state: 'visible' })
  } else if (firstVisibleScreen !== 'dashboard') {
    throw new Error('Relay did not show onboarding or the dashboard.')
  }
  const testProcessId = app.process().pid
  await page.close()
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000))

  const sampler = resolve(root, 'scripts', 'sample-windows-process.ps1')
  const result = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', sampler,
    '-ExecutablePath', executable,
    '-OutputPath', output,
    '-DurationSeconds', String(durationSeconds),
    '-IntervalSeconds', String(intervalSeconds)
  ], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: (durationSeconds + 120) * 1000 })
  process.stdout.write(result.stdout ?? '')
  process.stderr.write(result.stderr ?? '')
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Windows idle sampler exited with code ${result.status}`)
  console.log(`Launched packaged Relay.exe PID ${testProcessId}; tray-only idle sample complete.`)
} finally {
  await app.close()
}
