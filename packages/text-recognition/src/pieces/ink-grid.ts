/**
 * Where anything stands on a picture, in squares (BLD-4). A model that sees, or a service, says what stands at which place of a page: at a place where
 * there is no ink, it has made it up.
 */
import type { Dots } from '../picture.ts'
import { coloursOf, INK_BELOW, inkOf, paperOf } from './dots.ts'

export interface InkGrid {
  /** So many dots of the picture are a side of a square. */
  square: number
  cols: number
  rows: number
  /** One bit for each square, row by row, in base64. */
  bits: string
}

const SQUARE = 8
/** Fewer dots of ink than this in a square are dust, or the noise of a camera. */
const LEAST_DOTS = 3

export function inkGridOf(dots: Dots): InkGrid {
  const picture = coloursOf(dots)
  const shade = inkOf(picture, paperOf(picture))
  const { width, height } = picture
  const [cols, rows] = [Math.ceil(width / SQUARE), Math.ceil(height / SQUARE)]
  const counts = new Uint8Array(cols * rows)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (shade[y * width + x]! < INK_BELOW) counts[Math.floor(y / SQUARE) * cols + Math.floor(x / SQUARE)]!++
  const bits = new Uint8Array(Math.ceil(counts.length / 8))
  for (const [i, count] of counts.entries()) if (count >= LEAST_DOTS) bits[i >> 3]! |= 1 << (i & 7)
  return { square: SQUARE, cols, rows, bits: Buffer.from(bits).toString('base64') }
}

/** In how many squares of this part of the picture there is ink. */
export function inkIn({ square, cols, rows, bits }: InkGrid): (box: { left: number; top: number; right: number; bottom: number }) => number {
  const known = new Uint8Array(Buffer.from(bits, 'base64'))
  return ({ left, top, right, bottom }) => {
    let count = 0
    for (let row = Math.max(0, Math.floor(top / square)); row < Math.min(rows, Math.ceil(bottom / square)); row++) {
      for (let col = Math.max(0, Math.floor(left / square)); col < Math.min(cols, Math.ceil(right / square)); col++) {
        const at = row * cols + col
        count += (known[at >> 3]! >> (at & 7)) & 1
      }
    }
    return count
  }
}
