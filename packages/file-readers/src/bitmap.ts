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

const PNG = [0x89, 0x50, 0x4e, 0x47]

/** The largest picture of an icon of Windows (`.ico`), such as of the small one that a browser shows for a page. Null: it is none. */
export function iconAsPng(given: Uint8Array): Uint8Array | null {
  const view = viewOf(given)
  const count = given.length > 6 && view.getUint32(0, true) === 0x10000 ? view.getUint16(4, true) : 0
  if (count === 0 || given.length < 6 + count * 16) return null
  // a side of 256 dots is written as 0
  const all = Array.from({ length: count }, (_, i) => 6 + i * 16).map((at) => ({ side: given[at] || 256, bits: view.getUint16(at + 6, true), size: view.getUint32(at + 8, true), from: view.getUint32(at + 12, true) }))
  const largest = all.sort((a, b) => b.side - a.side || b.bits - a.bits)[0]!
  // a copy, since its height is written anew
  const picture = new Uint8Array(given.subarray(largest.from, largest.from + largest.size))
  if (PNG.every((value, i) => picture[i] === value)) return picture
  if (picture.length < 40) return null
  const own = viewOf(picture)
  // it says twice its height: below the picture stands which of its dots are seen
  const height = own.getInt32(8, true) / 2
  own.setInt32(8, height, true)
  if (own.getUint16(14, true) === 32) onWhite(picture.subarray(own.getUint32(0, true)).subarray(0, own.getInt32(4, true) * Math.abs(height) * 4))
  return bitmapAsPng(picture)
}

/** Dots of which each says how much of it is seen: what shines through is white, and not the black that stands there. */
function onWhite(dots: Uint8Array): void {
  // an old one says 0 for all of them
  if (!dots.some((value, i) => i % 4 === 3 && value > 0)) return
  for (let at = 0; at + 3 < dots.length; at += 4) {
    const seen = dots[at + 3]! / 255
    for (let of = at; of < at + 3; of++) dots[of] = Math.round(dots[of]! * seen + 255 * (1 - seen))
  }
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12)
  viewOf(out).setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  viewOf(out).setUint32(8 + data.length, crcOf(out.subarray(4, 8 + data.length)))
  return out
}
