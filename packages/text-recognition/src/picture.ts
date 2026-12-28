/**
 * A picture as grey dots, and as a smaller one for a model that can see. What Bun decodes itself (JPEG, PNG, WebP, GIF, BMP) needs no package.
 * A file comes from people, so this runs only in a process of its own that has no secret.
 */
import { inflateSync } from 'node:zlib'

/** One byte a dot, 0 is black. */
export interface Grey {
  data: Uint8Array
  width: number
  height: number
}

/** A larger one is not opened: as dots in four colours it would fill the memory of the process. */
export const PICTURE_MAX_PIXELS = 80_000_000

/** Bun takes no picture as dots out of its decoder, but it writes a PNG without packing it. */
export async function greyOf(file: Uint8Array): Promise<Grey> {
  return greyOfPng(await new Bun.Image(file, { maxPixels: PICTURE_MAX_PIXELS }).png({ compressionLevel: 0 }).bytes())
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 }

/** Of a PNG with 8 bits a channel and without a palette, which is what Bun writes. A clear dot is paper. */
export function greyOfPng(png: Uint8Array): Grey {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const [width, height] = [view.getUint32(16), view.getUint32(20)]
  const channels = CHANNELS[png[25]!]
  if (png[24] !== 8 || channels === undefined || png[28] !== 0) throw new Error('a PNG of another kind')
  const packed: Uint8Array[] = []
  for (let at = 8; at + 12 <= png.byteLength; ) {
    const length = view.getUint32(at)
    if (view.getUint32(at + 4) === 0x49444154) packed.push(png.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const lines = inflateSync(Buffer.concat(packed))
  const stride = width * channels
  const data = new Uint8Array(width * height)
  let before = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const line = lines.subarray(start + 1, start + 1 + stride)
    unfilter(lines[start]!, line, before, channels)
    for (let x = 0, at = 0; x < width; x++, at += channels) {
      const shade = channels < 3 ? line[at]! : (line[at]! * 77 + line[at + 1]! * 151 + line[at + 2]! * 28) >> 8
      const clear = channels === 4 ? line[at + 3]! : channels === 2 ? line[at + 1]! : 255
      data[y * width + x] = clear === 255 ? shade : (shade * clear + 255 * (255 - clear)) / 255
    }
    before = line
  }
  return { data, width, height }
}

/** The five filters of PNG (RFC 2083, 6). */
function unfilter(kind: number, line: Uint8Array, before: Uint8Array, channels: number): void {
  if (kind === 0) return
  for (let i = 0; i < line.length; i++) {
    const left = i >= channels ? line[i - channels]! : 0
    const up = before[i]!
    if (kind === 1) line[i]! += left
    else if (kind === 2) line[i]! += up
    else if (kind === 3) line[i]! += (left + up) >> 1
    else {
      const corner = i >= channels ? before[i - channels]! : 0
      const [toLeft, toUp, toCorner] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)]
      line[i]! += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
    }
  }
}
