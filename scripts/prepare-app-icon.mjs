import { deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const iconPath = resolve(root, 'src', 'renderer', 'assets', 'RELAY.ico')
const outIconPath = resolve(root, 'resources', 'app.ico')
const icon = readFileSync(iconPath)
const imageCount = icon.readUInt16LE(4)
const entries = []

for (let index = 0; index < imageCount; index++) {
  const entryOffset = 6 + index * 16
  const size = icon[entryOffset] || 256
  const dataSize = icon.readUInt32LE(entryOffset + 8)
  const dataOffset = icon.readUInt32LE(entryOffset + 12)
  entries.push({
    size,
    data: icon.subarray(dataOffset, dataOffset + dataSize),
    bitCount: icon.readUInt16LE(entryOffset + 6),
  })
}

if (entries.some(({ size }) => size >= 256)) {
  writeFileSync(outIconPath, icon)
  console.log('RELAY.ico already includes a 256px image')
  process.exit(0)
}

const source = entries.toSorted((a, b) => b.size - a.size)[0]
if (!source || source.data.readUInt32LE(0) < 40) {
  throw new Error('RELAY.ico needs a Windows bitmap image to create its 256px entry')
}

const dib = source.data
const headerSize = dib.readUInt32LE(0)
const width = dib.readInt32LE(4)
const storedHeight = dib.readInt32LE(8)
const height = Math.abs(storedHeight) / 2
const bitCount = dib.readUInt16LE(14)
const compression = dib.readUInt32LE(16)

if (headerSize < 40 || width !== source.size || height !== source.size || bitCount !== 32 || compression !== 0) {
  throw new Error('RELAY.ico source must be a 32-bit uncompressed Windows icon bitmap')
}

const pixelsOffset = headerSize
const rowStride = width * 4
const maskOffset = pixelsOffset + rowStride * height
const maskStride = Math.ceil(width / 32) * 4
const rgba = Buffer.alloc(width * height * 4)
let hasAlpha = false

for (let y = 0; y < height; y++) {
  const sourceY = storedHeight < 0 ? y : height - 1 - y
  for (let x = 0; x < width; x++) {
    const sourceOffset = pixelsOffset + sourceY * rowStride + x * 4
    const targetOffset = (y * width + x) * 4
    rgba[targetOffset] = dib[sourceOffset + 2]
    rgba[targetOffset + 1] = dib[sourceOffset + 1]
    rgba[targetOffset + 2] = dib[sourceOffset]
    rgba[targetOffset + 3] = dib[sourceOffset + 3]
    if (dib[sourceOffset + 3] !== 0) hasAlpha = true
  }
}

if (!hasAlpha && maskOffset + maskStride * height <= dib.length) {
  for (let y = 0; y < height; y++) {
    const sourceY = storedHeight < 0 ? y : height - 1 - y
    for (let x = 0; x < width; x++) {
      const maskByte = dib[maskOffset + sourceY * maskStride + Math.floor(x / 8)]
      rgba[(y * width + x) * 4 + 3] = (maskByte & (0x80 >> (x % 8))) === 0 ? 255 : 0
    }
  }
}

function resize(sourcePixels, sourceSize, targetSize) {
  const output = Buffer.alloc(targetSize * targetSize * 4)
  const scale = sourceSize / targetSize

  for (let y = 0; y < targetSize; y++) {
    const sourceY = Math.max(0, Math.min(sourceSize - 1, (y + 0.5) * scale - 0.5))
    const y0 = Math.floor(sourceY)
    const y1 = Math.min(sourceSize - 1, y0 + 1)
    const fy = sourceY - y0
    for (let x = 0; x < targetSize; x++) {
      const sourceX = Math.max(0, Math.min(sourceSize - 1, (x + 0.5) * scale - 0.5))
      const x0 = Math.floor(sourceX)
      const x1 = Math.min(sourceSize - 1, x0 + 1)
      const fx = sourceX - x0
      const samples = [
        [y0, x0, (1 - fy) * (1 - fx)],
        [y0, x1, (1 - fy) * fx],
        [y1, x0, fy * (1 - fx)],
        [y1, x1, fy * fx],
      ]
      let alpha = 0
      let red = 0
      let green = 0
      let blue = 0

      for (const [sampleY, sampleX, weight] of samples) {
        const at = (sampleY * sourceSize + sampleX) * 4
        const sampleAlpha = sourcePixels[at + 3] / 255
        alpha += sampleAlpha * weight
        red += sourcePixels[at] * sampleAlpha * weight
        green += sourcePixels[at + 1] * sampleAlpha * weight
        blue += sourcePixels[at + 2] * sampleAlpha * weight
      }

      const at = (y * targetSize + x) * 4
      if (alpha > 0) {
        output[at] = Math.round(red / alpha)
        output[at + 1] = Math.round(green / alpha)
        output[at + 2] = Math.round(blue / alpha)
      }
      output[at + 3] = Math.round(alpha * 255)
    }
  }

  return output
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
  header[8] = 8
  header[9] = 6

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
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const outputEntries = [source]
for (const size of [64, 128, 256]) {
  outputEntries.push({ size, data: encodePng(size, resize(rgba, width, size)), bitCount: 32 })
}

const header = Buffer.alloc(6)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(outputEntries.length, 4)
const directory = []
const blobs = []
let dataOffset = 6 + outputEntries.length * 16

for (const entry of outputEntries) {
  const directoryEntry = Buffer.alloc(16)
  directoryEntry[0] = entry.size === 256 ? 0 : entry.size
  directoryEntry[1] = entry.size === 256 ? 0 : entry.size
  directoryEntry.writeUInt16LE(1, 4)
  directoryEntry.writeUInt16LE(entry.bitCount, 6)
  directoryEntry.writeUInt32LE(entry.data.length, 8)
  directoryEntry.writeUInt32LE(dataOffset, 12)
  directory.push(directoryEntry)
  blobs.push(entry.data)
  dataOffset += entry.data.length
}

writeFileSync(outIconPath, Buffer.concat([header, ...directory, ...blobs]))
console.log('Added 64px, 128px, and 256px images to resources/app.ico')
