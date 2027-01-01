/**
 * The fingerprints that outside services for public code take (SCN-7): the format WFP, "winnowing fingerprint" (https://github.com/scanoss/wfp), which
 * `POST <service>/scan/direct` reads. The text of a file does not go there, nor its name: a file is a number and the end of its name.
 *
 * 30 letters and digits that follow each other, in lower case, make one number (CRC-32C), and of 64 numbers in a row the smallest is kept.
 */
import { createHash } from 'node:crypto'

const GRAM = 30
const WINDOW = 64
/** Shorter files, and those with very long lines, have no lines of numbers in the format. */
const MIN_BYTES = 256
const MAX_LINE = 1_000

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1
  return c >>> 0
})
/** The numbers that stand in a file of the format: the hash of a hash, so that they are spread evenly. */
function crcOfNumber(value: number): number {
  let c = 0xffffffff
  for (let shift = 0; shift < 32; shift += 8) c = TABLE[(c ^ (value >>> shift)) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function crcOfGram(ring: Uint8Array, start: number): number {
  let c = 0xffffffff
  for (let n = 0; n < GRAM; n++) c = TABLE[(c ^ ring[(start + n) % GRAM]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** What counts of a byte: letters in lower case and digits. As in the reference, `_`, `^` and the like are left out, and so are the letters beyond ASCII. */
const plain = (b: number): number => (b >= 48 && b <= 57) || (b >= 97 && b <= 122) ? b : b >= 65 && b <= 90 ? b + 32 : 0

/** One file. `name`: what stands for its name there, `7.ts`. */
export function wfpOf(name: string, text: string): string {
  const bytes = new TextEncoder().encode(text)
  let out = `file=${createHash('md5').update(bytes).digest('hex')},${bytes.length},${name}\n`
  const first = text.indexOf('\n')
  if (bytes.length <= MIN_BYTES || (first < 0 ? text.length : first) > MAX_LINE) return out
  const ring = new Uint8Array(GRAM)
  const window: number[] = []
  let [filled, line, lastLine, lastHash] = [0, 1, 0, -1]
  let row = ''
  for (const b of bytes) {
    if (b === 10) { line++; continue }
    const c = plain(b)
    if (!c) continue
    ring[filled % GRAM] = c
    filled++
    if (filled < GRAM) continue
    window.push(crcOfGram(ring, filled % GRAM))
    if (window.length < WINDOW) continue
    let least = window[0]!
    for (let n = 1; n < WINDOW; n++) if (window[n]! < least) least = window[n]!
    if (least !== lastHash) {
      const hex = crcOfNumber(least).toString(16).padStart(8, '0')
      if (lastLine === line) row += `,${hex}`
      else {
        if (row) out += `${row}\n`
        row = `${line}=${hex}`
      }
      lastLine = line
      lastHash = least
    }
    window.shift()
  }
  return row ? `${out}${row}\n` : out
}
