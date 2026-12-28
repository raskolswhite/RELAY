import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagePath = resolve(root, 'release', '1.0.0', 'Relay Setup 1.0.0.exe')
const expectedBytes = 119664230
const expectedSha256 = '84C73B581909E249E76F25F36AECD22363846731A9C41CD8546D424CE256AE65'
const metadata = statSync(packagePath)
const sha256 = createHash('sha256').update(readFileSync(packagePath)).digest('hex').toUpperCase()

if (metadata.size !== expectedBytes || sha256 !== expectedSha256) {
  console.error(`Unexpected H installer artifact: bytes=${metadata.size} sha256=${sha256}`)
  process.exit(1)
}

console.log(`H unsigned NSIS package verified: bytes=${metadata.size} sha256=${sha256}`)
