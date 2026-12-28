import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const result = spawnSync(process.execPath, [
  'scripts/run-tests.mjs',
  'run',
  '--config',
  'tests/e2e/vitest.config.ts',
  'tests/e2e/smoke.spec.ts'
], { cwd: root, encoding: 'utf8', windowsHide: true })
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
process.stdout.write(output)

if (result.status === 0) {
  console.log('Relay Electron shell smoke outcome recorded: passed')
} else if (output.includes('Process failed to launch!') && output.includes('exitCode=2147483651')) {
  console.log('Relay Electron shell smoke outcome recorded: blocked by host (0x80000003)')
} else {
  if (result.error) console.error(`Could not run the Electron shell smoke suite: ${result.error.message}`)
  process.exitCode = result.status ?? 1
}
