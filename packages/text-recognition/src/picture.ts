/**
 * A picture as grey dots. Bun opens JPEG, PNG, WebP, GIF and BMP itself, and `tiff.ts` and `heic.ts` the others. A file comes from people, so this runs
 * only in a process of its own that has no secret.
 */
import { inflateSync } from 'node:zlib'
import { greyOfHeic, isHeic } from './heic.ts'
import { isTiff, pagesOfTiff, pngOfTiff } from './tiff.ts'

/** One byte a dot, 0 is black. */
export interface Grey {
  data: Uint8Array
  width: number
  height: number
}

/** Dots in a row, from the left above. */
export interface Dots {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
  /** Bytes of a dot: grey, grey and how clear it is, colours, colours and how clear it is. */
  channels: 1 | 2 | 3 | 4
}

/** A larger one is not opened: as dots in four colours it would fill the memory of the process. */
export const PICTURE_MAX_PIXELS = 80_000_000

/** A larger picture is made smaller at once, or its dots alone would take 1.4 GB. An A3 page at 350 dots an inch still stays as it is. */
const MOST_DOTS = 25_000_000

/** The kinds of pictures that are opened here, by their media types. */
export const PICTURE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff', 'image/heic']

/** Only a TIFF can have more than one. */
export const pagesOfPicture = (file: Uint8Array): number => (isTiff(file) ? pagesOfTiff(file).length : 1)

/** Bun takes no picture as dots out of its decoder, but it writes a PNG without packing it. A photo that says which way up it was taken comes that way. */
export async function greyOf(file: Uint8Array, page = 1): Promise<Grey> {
  const scaleOf = (width: number, height: number): number => Math.min(1, Math.sqrt(MOST_DOTS / (width * height)))
  if (isHeic(file)) return greyOfHeic(file, PICTURE_MAX_PIXELS, scaleOf)
  const { png, higher } = isTiff(file) ? await pngOfTiff(file, page) : { png: file, higher: 1 }
  const open = () => new Bun.Image(png, { maxPixels: PICTURE_MAX_PIXELS })
  const { width, height } = await open().metadata()
  const scale = scaleOf(width, height * higher)
  const [w, h] = [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale * higher))]
  const picture = higher !== 1 ? open().resize(w, h, { fit: 'fill' }) : scale < 1 ? open().resize(Math.max(w, h), Math.max(w, h), { fit: 'inside' }) : open()
  return greyOfPng(await picture.png({ compressionLevel: 0 }).bytes())
}

const CHANNELS: Readonly<Record<number, Dots['channels']>> = { 0: 1, 2: 3, 4: 2, 6: 4 }

/** Of a PNG with 8 bits a channel and without a palette, which is what Bun writes. A clear dot is paper. */
export function greyOfPng(png: Uint8Array): Grey {
  const { data: dots, width, height, channels } = dotsOfPng(png)
  const data = new Uint8Array(width * height)
  for (let i = 0, at = 0; i < data.length; i++, at += channels) {
    const shade = channels < 3 ? dots[at]! : (dots[at]! * 77 + dots[at + 1]! * 151 + dots[at + 2]! * 28) >> 8
    const clear = channels === 4 ? dots[at + 3]! : channels === 2 ? dots[at + 1]! : 255
    data[i] = clear === 255 ? shade : (shade * clear + 255 * (255 - clear)) / 255
  }
  return { data, width, height }
}

/** The dots of such a PNG as they are. */
export function dotsOfPng(png: Uint8Array): Dots {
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
  let before = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const line = lines.subarray(start + 1, start + 1 + stride)
    unfilter(lines[start]!, line, before, channels)
    before = line
  }
  // the lines move together over the byte before each of them that names its filter
  for (let y = 0; y < height; y++) lines.copyWithin(y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1))
  return { data: lines.subarray(0, height * stride), width, height, channels }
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
