/**
 * The picture of the workspace's screen (MCH-7): the X server keeps its pixels in a file (`Xvfb -fbdir`, an X window dump
 * whose pixels follow a header), which only the runner reads. Taking a picture asks nothing of the server, so a program
 * that hangs on the screen never holds it up. The mouse pointer is in it.
 */
import { closeSync, openSync, readSync } from 'node:fs'
import sharp from 'sharp'
import type { XRect } from './x11.ts'

/** What of a dump's header is read: its own length, the most the screen can be, a row's bytes, and the colours between. */
const HEADER_BYTES = 100
const COLOUR_BYTES = 12

export interface ScreenPixels {
  /** Red, green, blue, 255 for each pixel. */
  rgba: Buffer
  width: number
  height: number
}

export class ScreenPicture {
  private readonly file: number
  private readonly start: number
  private readonly rowBytes: number
  readonly maxWidth: number
  readonly maxHeight: number
  private readonly rows: Buffer
  private before: Buffer
  private beforeSize = ''

  constructor(path: string) {
    this.file = openSync(path, 'r')
    const head = Buffer.alloc(HEADER_BYTES)
    readSync(this.file, head, 0, HEADER_BYTES, 0)
    const field = (index: number) => head.readUInt32BE(index * 4)
    this.maxWidth = field(4)
    this.maxHeight = field(5)
    this.rowBytes = field(12)
    this.start = field(0) + field(19) * COLOUR_BYTES
    if (field(1) !== 7 || field(11) !== 32 || this.rowBytes < this.maxWidth * 4 || this.maxWidth > 8192 || this.maxHeight > 8192) {
      closeSync(this.file)
      throw new Error('The screen\'s picture has a form this runner does not read.')
    }
    this.rows = Buffer.allocUnsafeSlow(this.rowBytes * this.maxHeight)
    this.before = Buffer.allocUnsafeSlow(this.rows.length)
  }

  close(): void {
    closeSync(this.file)
  }

  private read(height: number): Buffer {
    const rows = this.rows.subarray(0, this.rowBytes * height)
    let read = 0
    while (read < rows.length) {
      const got = readSync(this.file, rows, read, rows.length - read, this.start + read)
      if (got === 0) throw new Error('The screen\'s picture ended early.')
      read += got
    }
    return rows
  }

  private pixels(rows: Buffer, area: XRect): ScreenPixels {
    const { x, y, width, height } = area
    const rgba = Buffer.allocUnsafeSlow(width * height * 4)
    const from = new Uint32Array(rows.buffer, rows.byteOffset, rows.length / 4)
    const to = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height)
    const across = this.rowBytes / 4
    for (let row = 0, out = 0; row < height; row++) {
      let at = (y + row) * across + x
      for (let column = 0; column < width; column++, at++, out++) {
        const pixel = from[at]! // blue, green, red
        to[out] = 0xff000000 | (pixel & 0xff00) | ((pixel >>> 16) & 0xff) | ((pixel & 0xff) << 16)
      }
    }
    return { rgba, width, height }
  }

  /** The screen of `size` now; with `onlyChanged`, null when it is what the last call with it returned. */
  take(size: { width: number; height: number }, onlyChanged = false): ScreenPixels | null {
    const width = Math.min(size.width, this.maxWidth)
    const height = Math.min(size.height, this.maxHeight)
    const rows = this.read(height)
    if (onlyChanged) {
      const key = `${width}x${height}`
      if (this.beforeSize === key && rows.equals(this.before.subarray(0, rows.length))) return null
      rows.copy(this.before)
      this.beforeSize = key
    }
    return this.pixels(rows, { x: 0, y: 0, width, height })
  }

  /** The next `take` with `onlyChanged` returns the screen even when nothing changed. */
  forget(): void {
    this.beforeSize = ''
  }
}

/** The pixels as a JPEG that fits `box`. */
export function jpegOf(pixels: ScreenPixels, box: { maxWidth: number; maxHeight: number; quality: number }): Promise<Buffer> {
  return sharp(pixels.rgba, { raw: { width: pixels.width, height: pixels.height, channels: 4 } })
    .resize({ width: box.maxWidth, height: box.maxHeight, fit: 'inside', withoutEnlargement: true, kernel: 'mitchell' })
    .jpeg({ quality: box.quality, chromaSubsampling: '4:4:4' })
    .toBuffer()
}

/** The part `area` of the pixels as a PNG of `size` (the area's own by default). */
export async function pngOf(pixels: ScreenPixels, size?: { width: number; height: number }): Promise<Buffer> {
  let image = sharp(pixels.rgba, { raw: { width: pixels.width, height: pixels.height, channels: 4 } }).removeAlpha()
  if (size && (size.width !== pixels.width || size.height !== pixels.height)) image = image.resize(size.width, size.height, { fit: 'fill' })
  return image.png({ compressionLevel: 4 }).toBuffer()
}

/** `area` of the pixels; what of it lies outside them is black. */
export function cropped(pixels: ScreenPixels, area: XRect): ScreenPixels {
  const rgba = Buffer.alloc(area.width * area.height * 4)
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255
  const left = Math.max(0, area.x)
  const right = Math.min(pixels.width, area.x + area.width)
  if (right > left) {
    for (let row = Math.max(0, area.y); row < Math.min(pixels.height, area.y + area.height); row++) {
      pixels.rgba.copy(rgba, ((row - area.y) * area.width + (left - area.x)) * 4, (row * pixels.width + left) * 4, (row * pixels.width + right) * 4)
    }
  }
  return { rgba, width: area.width, height: area.height }
}
