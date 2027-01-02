/** Pictures as Windows keeps them (`.bmp`, and the same without its head), which no browser and no model shows, as PNG. A page in a browser opens emails too, so nothing of Node is here. */
import { zlibSync } from 'fflate'
import { viewOf } from './bytes.ts'
import { crcOf } from './sum-of-32.ts'

/** Nobody puts a larger one into an email. */
const MOST_PIXELS = 50_000_000
const HEAD = 14

/** Null: it is none, or one that is written in a way that no program writes any more. */
export function bitmapAsPng(given: Uint8Array): Uint8Array | null {
  const hasHead = given[0] === 0x42 && given[1] === 0x4d
  const own = hasHead ? given.subarray(HEAD) : given
  if (own.length < 40) return null
  const view = viewOf(own)
  const [size, width, tall, bits, kind, used] = [view.getUint32(0, true), view.getInt32(4, true), view.getInt32(8, true), view.getUint16(14, true), view.getUint32(16, true), view.getUint32(32, true)]
  const height = Math.abs(tall)
  const isPlain = kind === 0 || (kind === 3 && bits === 32)
  if (size < 40 || size > 200 || !isPlain || ![1, 4, 8, 24, 32].includes(bits) || width < 1 || height < 1 || width * height > MOST_PIXELS) return null
  const colours = bits <= 8 ? used || 1 << bits : 0
  const begin = hasHead ? viewOf(given).getUint32(10, true) - HEAD : size + (kind === 3 && size === 40 ? 12 : 0) + colours * 4
  // each line ends at a whole number of four bytes
  const line = ((width * bits + 31) >> 5) * 4
  if (colours > 256 || begin < size + colours * 4 || own.length < begin + line * height) return null
  const rows = new Uint8Array((width * 3 + 1) * height)
  let to = 0
  for (let y = 0; y < height; y++) {
    to++ // no filter
    // the lowest line comes first, unless the height says otherwise
    const from = begin + line * (tall > 0 ? height - 1 - y : y)
    for (let x = 0; x < width; x++, to += 3) {
      const at = bits > 8 ? from + (x * bits) / 8 : size + 4 * Math.min(colours - 1, (own[from + ((x * bits) >> 3)]! >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1))
      rows[to] = own[at + 2]!
      rows[to + 1] = own[at + 1]!
      rows[to + 2] = own[at]!
    }
  }
  const about = new Uint8Array(13)
  viewOf(about).setUint32(0, width)
  viewOf(about).setUint32(4, height)
  about.set([8, 2], 8)
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', about), chunk('IDAT', zlibSync(rows)), chunk('IEND', new Uint8Array())]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12)
  viewOf(out).setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  viewOf(out).setUint32(8 + data.length, crcOf(out.subarray(4, 8 + data.length)))
  return out
}
