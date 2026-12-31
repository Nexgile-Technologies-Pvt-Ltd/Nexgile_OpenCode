/**
 * A picture as somebody gets to see it: a person in the Console, or a model that can see. It is written anew, so nothing of the file goes along but
 * its dots: not the place where a photo was taken, not the name of the phone, and nothing that was hidden behind the picture.
 */
import { deflateSync } from 'node:zlib'
import { isHeic, photoOfHeic } from './heic.ts'
import { type Dots, dotsOfPng, PICTURE_MAX_PIXELS } from './picture.ts'
import { type InkGrid, inkGridOf } from './pieces/ink-grid.ts'
import { isTiff, pngOfTiff } from './tiff.ts'

/** A part of the picture that nobody may see. In dots of the picture as `greyOf` gives it: its middle, its size, and by how many degrees it is turned. */
export interface Cover {
  x: number
  y: number
  w: number
  h: number
}

export interface ShowOptions {
  /** The longer side has at most so many dots. */
  mostSide: number
  covers?: { of: { width: number; height: number; angle: number }; places: readonly Cover[] }
  /** By how many degrees the page is turned: it is shown upright, turned by quarters. Without it, it stays as it lies in the file. */
  turned?: number
  /** Every model that can see takes a JPEG, and not every one a WebP. */
  as?: 'webp' | 'jpeg'
  /** Says also where there is any ink. What nobody may see counts as paper. */
  ink?: true
}

export interface Shown {
  bytes: Uint8Array
  width: number
  height: number
  /** Only when somebody asked for it. */
  ink?: InkGrid
}

/** Bytes of a file that has the picture on its page `page`. */
export const showPicture = async (file: Uint8Array, page: number, options: ShowOptions): Promise<Shown> => finish(await dotsOfPicture(file, page, options.mostSide), options)

export const showDots = async (dots: Dots, options: ShowOptions): Promise<Shown> => finish(await smaller(new Bun.Image(pngOfDots(dots), { maxPixels: PICTURE_MAX_PIXELS }), options.mostSide), options)

/** The same in its colours and no larger than so many dots on its longer side, for a program that looks at it. */
export async function dotsOfPicture(file: Uint8Array, page: number, mostSide: number): Promise<Dots> {
  if (isHeic(file)) return smaller(new Bun.Image(pngOfDots(await photoOfHeic(file, PICTURE_MAX_PIXELS)), { maxPixels: PICTURE_MAX_PIXELS }), mostSide)
  if (!isTiff(file)) return smaller(new Bun.Image(file, { maxPixels: PICTURE_MAX_PIXELS }), mostSide)
  const { png, higher } = await pngOfTiff(file, page)
  const open = () => new Bun.Image(png, { maxPixels: PICTURE_MAX_PIXELS })
  if (higher === 1) return smaller(open(), mostSide)
  const { width, height } = await open().metadata()
  const scale = Math.min(1, mostSide / Math.max(width, height * higher))
  return dotsOf(open().resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * higher * scale)), { fit: 'fill' }))
}
const smaller = (picture: Bun.Image, mostSide: number): Promise<Dots> => dotsOf(picture.resize(mostSide, mostSide, { fit: 'inside', withoutEnlargement: true }))
const dotsOf = async (picture: Bun.Image): Promise<Dots> => dotsOfPng(await picture.png({ compressionLevel: 0 }).bytes())

async function finish(sized: Dots, { covers, turned = 0, as = 'webp', ink }: ShowOptions): Promise<Shown> {
  const upright = (dots: Dots): Dots => Array.from({ length: quartersOf(turned) }).reduce<Dots>((all) => turnedLeft(all), dots)
  let grid: InkGrid | null = null
  if (ink) {
    const paper = covers ? { ...sized, data: new Uint8Array(sized.data) } : sized
    for (const place of covers?.places ?? []) cover(paper, covers!.of, place, 255)
    grid = inkGridOf(upright(paper))
  }
  for (const place of covers?.places ?? []) cover(sized, covers!.of, place, 0)
  const dots = upright(sized)
  const drawn = new Bun.Image(pngOfDots(dots))
  return { bytes: await (as === 'jpeg' ? drawn.jpeg({ quality: 85 }) : drawn.webp({ quality: 82 })).bytes(), width: dots.width, height: dots.height, ...(grid && { ink: grid }) }
}

/** How often a page is turned by a quarter before somebody sees it. */
export const quartersOf = (degrees: number): number => ((Math.round(degrees / 90) % 4) + 4) % 4

/** By a quarter, against the clock. */
function turnedLeft({ data, width, height, channels }: Dots): Dots {
  const out = new Uint8Array(data.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [from, to] = [(y * width + x) * channels, ((width - 1 - x) * height + y) * channels]
      for (let i = 0; i < channels; i++) out[to + i] = data[from + i]!
    }
  }
  return { data: out, width: height, height: width, channels }
}

/** Every dot within the turned place, and a little around it, gets this shade: 0 is black. */
function cover({ data, width, height, channels }: Dots, of: { width: number; height: number; angle: number }, { x, y, w, h }: Cover, shade: number): void {
  const scale = width / of.width
  const turn = (of.angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const edge = 0.2 * h * scale + 1
  const [halfW, halfH] = [(w * scale) / 2 + edge, (h * scale) / 2 + edge]
  const reach = Math.ceil(Math.hypot(halfW, halfH))
  const [cx, cy] = [x * scale, y * scale]
  for (let row = Math.max(0, Math.floor(cy) - reach); row < Math.min(height, Math.ceil(cy) + reach); row++) {
    for (let col = Math.max(0, Math.floor(cx) - reach); col < Math.min(width, Math.ceil(cx) + reach); col++) {
      const [dx, dy] = [col + 0.5 - cx, row + 0.5 - cy]
      if (Math.abs(dx * cos + dy * sin) > halfW || Math.abs(dy * cos - dx * sin) > halfH) continue
      const at = (row * width + col) * channels
      for (let i = 0; i < channels; i++) data[at + i] = (channels === 2 && i === 1) || i === 3 ? 255 : shade
    }
  }
}

const KINDS = { 1: 0, 2: 4, 3: 2, 4: 6 } as const

/** Without a filter and hardly packed, because it is opened again at once. */
export function pngOfDots({ data, width, height, channels }: Dots): Uint8Array {
  const stride = width * channels
  const lines = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) lines.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  const head = new Uint8Array(13)
  const view = new DataView(head.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  head.set([8, KINDS[channels], 0, 0, 0], 8)
  return Buffer.concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(lines, { level: 1 })), chunk('IEND', new Uint8Array())])
}

function chunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(name), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)))
  return out
}
