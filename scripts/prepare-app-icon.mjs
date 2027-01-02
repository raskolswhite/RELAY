import { deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const svgPath = resolve(root, 'RELAY.svg')
const outIconPath = resolve(root, 'resources', 'app.ico')
const rendererIconPath = resolve(root, 'src', 'renderer', 'assets', 'RELAY.ico')

const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256]

function parseHex(hex) {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

function pointInPolygon(x, y, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function shiftPoly(poly, dx, dy) {
  return poly.map(([x, y]) => [x + dx, y + dy])
}

// Exact geometry from RELAY.svg (viewBox 0 0 1000 1000).
const BG = parseHex('#16120e')
const SHADOW = parseHex('#8a8174')
const FG = parseHex('#e8e0d0')
const ACCENT = parseHex('#d9502b')

const R_OUTER = [
  [250, 230],
  [718, 230],
  [718, 560],
  [664, 560],
  [690, 628],
  [533, 628],
  [507, 560],
  [395, 560],
  [395, 770],
  [250, 770]
]
const R_HOLE = [
  [395, 352],
  [573, 352],
  [573, 442],
  [395, 442]
]
const R_LEG = [
  [542, 652],
  [699, 652],
  [749, 770],
  [592, 770]
]

const SHADOW_OUTER = shiftPoly(R_OUTER, 28, 28)
const SHADOW_HOLE = shiftPoly(R_HOLE, 28, 28)
const SHADOW_LEG = shiftPoly(R_LEG, 28, 28)

function sampleColor(x, y) {
  if (pointInPolygon(x, y, R_LEG)) return ACCENT
  if (pointInPolygon(x, y, R_OUTER) && !pointInPolygon(x, y, R_HOLE)) return FG
  if (pointInPolygon(x, y, SHADOW_LEG)) return SHADOW
  if (pointInPolygon(x, y, SHADOW_OUTER) && !pointInPolygon(x, y, SHADOW_HOLE)) return SHADOW
  return BG
}

function renderIconRgba(size) {
  // Use higher supersampling for smaller icons so edges stay razor-sharp.
  const samples = size <= 32 ? 8 : size <= 64 ? 4 : 2
  const total = samples * samples
  const step = 1000 / (size * samples)
  const pixels = Buffer.alloc(size * size * 4)

  for (let py = 0; py < size; py++) {
    const baseY = py * samples * step
    for (let px = 0; px < size; px++) {
      const baseX = px * samples * step
      let r = 0
      let g = 0
      let b = 0
      for (let sy = 0; sy < samples; sy++) {
        const y = baseY + (sy + 0.5) * step
        for (let sx = 0; sx < samples; sx++) {
          const x = baseX + (sx + 0.5) * step
          const c = sampleColor(x, y)
          r += c[0]
          g += c[1]
          b += c[2]
        }
      }
      const at = (py * size + px) * 4
      pixels[at] = Math.round(r / total)
      pixels[at + 1] = Math.round(g / total)
      pixels[at + 2] = Math.round(b / total)
      pixels[at + 3] = 255
    }
  }
  return pixels
}

const crcTable = new Uint32Array(256)
for (let number = 0; number < 256; number++) {
  let crc = number
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  crcTable[number] = crc >>> 0
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const crcInput = Buffer.concat([typeBuffer, data])
  const length = Buffer.alloc(4)
  const crc = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  crc.writeUInt32BE(crc32(crcInput))
  return Buffer.concat([length, crcInput, crc])
}

function encodePng(size, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA

  const rows = Buffer.alloc(size * (1 + size * 4))
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 4)
    rows[row] = 0
    pixels.copy(rows, row + 1, y * size * 4, (y + 1) * size * 4)
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// Sanity check: confirm RELAY.svg still matches the expected brand colors.
const svgSource = readFileSync(svgPath, 'utf8')
for (const color of ['#16120e', '#8a8174', '#e8e0d0', '#d9502b']) {
  if (!svgSource.toLowerCase().includes(color)) {
    throw new Error(`RELAY.svg no longer contains expected brand color ${color}; update prepare-app-icon.mjs geometry.`)
  }
}

const outputEntries = ICON_SIZES.map((size) => ({
  size,
  bitCount: 32,
  data: encodePng(size, renderIconRgba(size))
}))

const header = Buffer.alloc(6)
header.writeUInt16LE(1, 2) // ICO type
header.writeUInt16LE(outputEntries.length, 4)
const directory = []
const blobs = []
let dataOffset = 6 + outputEntries.length * 16

for (const entry of outputEntries) {
  const directoryEntry = Buffer.alloc(16)
  directoryEntry[0] = entry.size === 256 ? 0 : entry.size
  directoryEntry[1] = entry.size === 256 ? 0 : entry.size
  directoryEntry.writeUInt16LE(1, 4) // color planes
  directoryEntry.writeUInt16LE(entry.bitCount, 6)
  directoryEntry.writeUInt32LE(entry.data.length, 8)
  directoryEntry.writeUInt32LE(dataOffset, 12)
  directory.push(directoryEntry)
  blobs.push(entry.data)
  dataOffset += entry.data.length
}

const icoBuffer = Buffer.concat([header, ...directory, ...blobs])
writeFileSync(outIconPath, icoBuffer)
writeFileSync(rendererIconPath, icoBuffer)
console.log(`Generated multi-size Relay icons (${ICON_SIZES.join(', ')}px) -> resources/app.ico & src/renderer/assets/RELAY.ico (${icoBuffer.length} bytes)`)
