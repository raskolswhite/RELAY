import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'

const PERMISSIVE = [
  'MIT',
  'MIT*',
  'Apache-2.0',
  'Apache 2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSD',
  'ISC',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'Python-2.0',
  'BlueOak-1.0.0'
]

const BANNED = ['GPL', 'LGPL', 'AGPL', 'SSPL', 'BUSL', 'CC-BY', 'CPL', 'EPL', 'MPL', 'WTFPL']

function extractName(spdx) {
  const match = /\(([^)]+)\)/.exec(spdx)
  return (match ? match[1] : spdx).replace(/\*$/g, '').trim()
}

function extractLicensesFromPackage() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const results = []
  for (const name of Object.keys(deps)) {
    try {
      const version = execSync(`pnpm list ${name} --depth=0 --json`, { encoding: 'utf8' })
      const parsed = JSON.parse(version)
      const entry = parsed[0]?.dependencies?.[name]
      if (entry) {
        results.push({ name, version: entry.version, license: extractName(entry.license || 'UNKNOWN') })
      }
    } catch (e) {
      results.push({ name, version: 'unknown', license: 'UNKNOWN' })
    }
  }
  return results
}

const licenses = extractLicensesFromPackage()
const violations = []
const report = licenses.map(({ name, version, license }) => {
  if (BANNED.some((b) => license.toUpperCase().includes(b))) {
    violations.push({ name, version, license })
  }
  return { name, version, license }
})

const reportText =	report
  .map((r) => `| ${r.name} | ${r.version} | ${r.license} |`)
  .join('\n')
writeFileSync(
  'license-report.md',
  `# Relay dependency license report\n\n| Package | Version | License |\n|---------|---------|---------|\n${reportText}\n`
)

if (violations.length > 0) {
  console.error('LICENSE VIOLATIONS FOUND:')
  violations.forEach((v) => console.error(`  ${v.name}@${v.version}: ${v.license}`))
  process.exit(1)
} else {
  console.log(`License audit passed. ${report.length} dependencies checked.`)
}
