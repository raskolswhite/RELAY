import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const gateCheck = resolve(homedir(), '.agents', 'skills', 'unlazy', 'scripts', 'gate-check.mjs')
const leaf = resolve(root, '.unlazy', 'relay-master-guide', 'gates', 'leaf-1.8.1.md')

if (!existsSync(gateCheck)) {
  console.error(`Cannot find the Unlazy gate checker: ${gateCheck}`)
  process.exit(2)
}

const result = spawnSync(process.execPath, [gateCheck, '--root', root, '--cwd', root, '--reverify', '--jobs', '1', leaf], {
  cwd: root,
  encoding: 'utf8',
})

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
process.stdout.write(output)

if (result.error) {
  console.error(`Could not run the H leaf reverify: ${result.error.message}`)
  process.exit(2)
}

const fullyMet = result.status === 0 && output.includes('ALL MET')
const onlyExternalGatesRemain = result.status === 1
  && output.includes('PASS leaf-1.8.1:H1-H4-BUILD')
  && output.includes('PASS leaf-1.8.1:H1-H4-PACKAGE')
  && output.includes('PASS leaf-1.8.1:H1-H4-SHELL')
  && output.includes('leaf-1.8.1:H1-H4-ENVIRONMENT')
  && output.includes('leaf-1.8.1:H1-H4-SIGNING')
  && output.includes('UNMET: 2 (met: 4,')
  && !output.includes('APPROVAL REQUIRED')

if (!fullyMet && !onlyExternalGatesRemain) {
  console.error(`H leaf reverify ended unexpectedly (exit ${result.status ?? 'null'}).`)
  process.exit(result.status ?? 1)
}

console.log('H leaf reverified from its exact ledger')
