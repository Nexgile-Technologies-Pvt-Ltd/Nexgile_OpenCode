/** Raw pixels as a PNG file, for a picture that a PDF holds in a way no browser and no model reads (DRD-8). */
import { crc32, deflateSync } from 'node:zlib'

/** Pixels as pdf.js unpacks them: one bit (1 is white), RGB or RGBA. */
export interface Pixels {
  width: number
  height: number
  kind: number
  data: Uint8Array | Uint8ClampedArray
}

/** A longer side is made smaller: a model is shown no more of it, and a person reads it in a dialog. */
const SIDE_MAX = 2400

const SAMPLES: Readonly<Record<number, number>> = { 2: 3, 3: 4 }

/** The average of each square of `by` × `by` pixels, as RGB on white (`gray`: one value a pixel). */
function smaller({ width, height, kind, data }: Pixels, by: number, gray: boolean): { width: number; height: number; rows: Buffer } {
  const [w, h] = [Math.max(1, Math.floor(width / by)), Math.max(1, Math.floor(height / by))]
  const values = gray ? 1 : 3
  const samples = SAMPLES[kind] ?? 0
  const rowBytes = (width + 7) >> 3
  const rows = Buffer.alloc((w * values + 1) * h)
  const sum = [0, 0, 0]
  let to = 0
  for (let y = 0; y < h; y++) {
    to++ // no filter
    for (let x = 0; x < w; x++) {
      sum.fill(0)
      let n = 0
      for (let fromY = y * by; fromY < Math.min((y + 1) * by, height); fromY++) {
        for (let fromX = x * by; fromX < Math.min((x + 1) * by, width); fromX++, n++) {
          if (gray) {
            sum[0]! += data[fromY * rowBytes + (fromX >> 3)]! & (0x80 >> (fromX & 7)) ? 255 : 0
            continue
          }
          const at = (fromY * width + fromX) * samples
          const seen = samples === 4 ? data[at + 3]! / 255 : 1
          for (let i = 0; i < 3; i++) sum[i]! += data[at + i]! * seen + 255 * (1 - seen)
        }
      }
      for (let i = 0; i < values; i++) rows[to++] = Math.round(sum[i]! / n)
    }
  }
  return { width: w, height: h, rows }
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

/** The picture as a PNG file of at most `maxBytes`, made smaller until it is; null for pixels of another kind. */
export function encodePng(pixels: Pixels, maxBytes: number): Uint8Array | null {
  const gray = pixels.kind === 1
  if ((!gray && !SAMPLES[pixels.kind]) || pixels.width < 1 || pixels.height < 1) return null
  for (let by = Math.max(1, Math.ceil(Math.max(pixels.width, pixels.height) / SIDE_MAX)); ; by++) {
    const { width, height, rows } = smaller(pixels, by, gray)
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header.set([8, gray ? 0 : 2], 8)
    const file = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())])
    if (file.length <= maxBytes || (width === 1 && height === 1)) return file
  }
}
