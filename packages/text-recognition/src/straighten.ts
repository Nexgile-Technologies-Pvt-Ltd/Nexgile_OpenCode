/**
 * A photo or a scan is put right before it is read: the shadow over it is taken out, so that ink is black and paper is white everywhere, and it is
 * turned until its lines lie level. Every dot of the picture that is read knows its place in the picture that came.
 */
import type { Grey } from './picture.ts'

/** Of the light, one value stands for a square of so many dots. */
const TILES_ACROSS = 48

/** What has this part of the light of the paper is white, and what has that is black. The grain of a photo and the back of a thin sheet go away with it. */
const [WHITE, BLACK] = [0.94, 0.08]

/** How bright the paper is, for each square of the picture. */
interface Light {
  shades: Float32Array
  tile: number
  across: number
  down: number
}
export interface Even extends Grey {
  light: Light
}

/** The same picture as if the light had been even: every dot by how bright the paper is around it. */
export function evenLight({ data, width, height }: Grey): Even {
  const tile = Math.max(8, Math.ceil(Math.max(width, height) / TILES_ACROSS))
  const [across, down] = [Math.ceil(width / tile), Math.ceil(height / tile)]
  // the paper of a square: nine of ten dots are darker, because a letter covers less than that
  let paper = new Float32Array(across * down)
  const counts = new Uint32Array(256)
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      counts.fill(0)
      let dots = 0
      for (let y = ty * tile, yEnd = Math.min(height, y + tile); y < yEnd; y += 2) {
        for (let x = tx * tile, xEnd = Math.min(width, x + tile); x < xEnd; x += 2, dots++) counts[data[y * width + x]!]!++
      }
      let shade = 255
      for (let above = 0; shade > 0; shade--) if ((above += counts[shade]!) * 10 >= dots) break
      paper[ty * across + tx] = shade
    }
  }
  paper = smooth(paper, across, down)
  const out = new Uint8Array(width * height)
  // once for every column: for each dot it would be a gigabyte of little lists
  const columns = Array.from({ length: width }, (_, x) => between(x, tile, across))
  for (let y = 0; y < height; y++) {
    const [y0, y1, fy] = between(y, tile, down)
    for (let x = 0; x < width; x++) {
      const [x0, x1, fx] = columns[x]!
      const top = paper[y0 * across + x0]! * (1 - fx) + paper[y0 * across + x1]! * fx
      const low = paper[y1 * across + x0]! * (1 - fx) + paper[y1 * across + x1]! * fx
      const part = data[y * width + x]! / Math.max(24, top * (1 - fy) + low * fy)
      out[y * width + x] = Math.min(255, Math.max(0, ((part - BLACK) / (WHITE - BLACK)) * 255))
    }
  }
  return { data: out, width, height, light: { shades: paper, tile, across, down } }
}

/** The two middles of squares between which a dot lies, and how far it is from the first one. */
function between(at: number, tile: number, count: number): [number, number, number] {
  const place = Math.min(count - 1, Math.max(0, (at + 0.5) / tile - 0.5))
  const first = Math.floor(place)
  return [first, Math.min(count - 1, first + 1), place - first]
}

/** Each square as the middle one of itself and those around it, so that a dark picture on the page is no shadow. */
function smooth(values: Float32Array, across: number, down: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(values.length)
  const around: number[] = []
  for (let y = 0; y < down; y++) {
    for (let x = 0; x < across; x++) {
      around.length = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (y + dy >= 0 && y + dy < down && x + dx >= 0 && x + dx < across) around.push(values[(y + dy) * across + x + dx]!)
      around.sort((a, b) => a - b)
      out[y * across + x] = around[around.length >> 1]!
    }
  }
  return out
}

/** A dot this dark, after the light is even, is ink. */
const INK = 150
const MOST_ANGLE = 25
const MOST_DOTS = 60_000

/** By how many degrees the lines lie askew, 0 when there are none. It looks for the turn at which the lines and the gaps between them stand out most. */
export function angleOf({ data, width, height }: Grey): number {
  const step = Math.max(1, Math.round(Math.max(width, height) / 1400))
  const [xs, ys]: [number[], number[]] = [[], []]
  for (let y = step; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      // the lower edge of a stroke: a dark dot with a light one above. A filled area counts only at its edge
      if (data[y * width + x]! < INK && data[(y - step) * width + x]! >= INK) xs.push(x / step), ys.push(y / step)
    }
  }
  if (xs.length < 100) return 0
  const each = Math.ceil(xs.length / MOST_DOTS)
  const rows = new Uint32Array(Math.ceil((width + height) / step) * 2 + 4)
  const middle = rows.length >> 1
  const sharpness = (degrees: number): number => {
    rows.fill(0)
    const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
    for (let i = 0; i < xs.length; i += each) rows[Math.round(ys[i]! * cos - xs[i]! * sin) + middle]!++
    let sum = 0
    for (let i = 1; i < rows.length; i++) sum += (rows[i]! - rows[i - 1]!) ** 2
    return sum
  }
  const best = (from: number, to: number, by: number): number => {
    let [found, most] = [0, -1]
    for (let degrees = from; degrees <= to + by / 2; degrees += by) {
      const value = sharpness(degrees)
      if (value > most) [found, most] = [degrees, value]
    }
    return found
  }
  const coarse = best(-MOST_ANGLE, MOST_ANGLE, 0.5)
  const fine = best(coarse - 0.5, coarse + 0.5, 0.1)
  return Math.abs(fine) < 0.15 ? 0 : fine
}

/** A part of the level picture, in the dots of the picture that came. */
export interface Frame {
  x: number
  y: number
  w: number
  h: number
}

/** The whole picture as it is when it was turned by so many degrees: its corners stand out, so it is larger. */
export function wholeFrame({ width, height }: Grey, degrees: number): Frame {
  const [sin, cos] = [Math.abs(Math.sin((degrees * Math.PI) / 180)), Math.abs(Math.cos((degrees * Math.PI) / 180))]
  return { x: 0, y: 0, w: width * cos + height * sin, h: width * sin + height * cos }
}

export type Way = (x: number, y: number) => [number, number]

/** From a place in the level picture to the one in the picture that came, and the other way round. */
export function waysOf(picture: Grey, degrees: number): { back: Way; there: Way } {
  const { width, height } = picture
  const { w, h } = wholeFrame(picture, degrees)
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
  return {
    back: (x, y) => [(x - w / 2) * cos - (y - h / 2) * sin + width / 2, (x - w / 2) * sin + (y - h / 2) * cos + height / 2],
    there: (x, y) => [(x - width / 2) * cos + (y - height / 2) * sin + w / 2, (y - height / 2) * cos - (x - width / 2) * sin + h / 2],
  }
}

/** A part of the picture, turned by so many degrees and made larger by `scale`, with white where nothing was. */
export function turned(picture: Grey, degrees: number, scale: number, frame = wholeFrame(picture, degrees)): Grey {
  const { data, width, height } = picture
  const [w, h] = [Math.max(1, Math.round(frame.w * scale)), Math.max(1, Math.round(frame.h * scale))]
  if (degrees === 0 && scale === 1 && w === width && h === height) return picture
  const out = new Uint8Array(w * h).fill(255)
  const { back } = waysOf(picture, degrees)
  const [stepX, stepY] = [Math.cos((degrees * Math.PI) / 180) / scale, Math.sin((degrees * Math.PI) / 180) / scale]
  for (let y = 0; y < h; y++) {
    let [px, py] = back(frame.x + 0.5 / scale, frame.y + (y + 0.5) / scale)
    px -= 0.5
    py -= 0.5
    for (let x = 0; x < w; x++, px += stepX, py += stepY) {
      const [x0, y0] = [Math.floor(px), Math.floor(py)]
      if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) continue
      const [fx, fy, at] = [px - x0, py - y0, y0 * width + x0]
      out[y * w + x] = (data[at]! * (1 - fx) + data[at + 1]! * fx) * (1 - fy) + (data[at + width]! * (1 - fx) + data[at + width + 1]! * fx) * fy
    }
  }
  return { data: out, width: w, height: h }
}

/** From one square of the paper to the next, the light changes by less than this part. At the edge of the paper it changes by more. */
const EDGE = 0.2
/** An area with less than this part of the letters is the table: its pattern looks like a few letters. */
const LEAST_LETTERS = 0.1

/**
 * The sheet on which the words stand, in the level picture: what lies around it on a photo makes the reading slow and wrong. From the squares with
 * words it goes on as long as the light changes slowly.
 */
export function sheetAround(picture: Even, degrees: number, words: readonly (Frame & { text: string })[]): Frame {
  const whole = wholeFrame(picture, degrees)
  const { shades, tile, across, down } = picture.light
  const { back, there } = waysOf(picture, degrees)
  const letters = new Map<number, number>()
  for (const { x, y, w, h, text } of words) {
    const [px, py] = back(x + w / 2, y + h / 2)
    const at = Math.min(down - 1, Math.max(0, Math.floor(py / tile))) * across + Math.min(across - 1, Math.max(0, Math.floor(px / tile)))
    letters.set(at, (letters.get(at) ?? 0) + text.length)
  }
  const seen = new Uint8Array(shades.length)
  const areas = [...letters.keys()].map((start) => {
    const area = { squares: [] as number[], letters: 0 }
    const next: number[] = []
    const take = (at: number): void => {
      if (seen[at] === 1) return
      seen[at] = 1
      next.push(at)
    }
    take(start)
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      area.squares.push(at)
      area.letters += letters.get(at) ?? 0
      const near = (isInside: boolean, other: number): void => {
        if (isInside && Math.abs(shades[other]! - shades[at!]!) <= EDGE * Math.max(shades[other]!, shades[at!]!)) take(other)
      }
      near(at % across > 0, at - 1)
      near(at % across < across - 1, at + 1)
      near(at >= across, at - across)
      near(at + across < shades.length, at + across)
    }
    return area
  })
  const all = areas.reduce((sum, area) => sum + area.letters, 0)
  let [left, top, right, bottom] = [whole.w, whole.h, 0, 0]
  for (const at of areas.filter((area) => area.letters >= LEAST_LETTERS * all).flatMap(({ squares }) => squares)) {
    // the middle of the square: half of one at the edge is the edge itself
    const [x, y] = there(((at % across) + 0.5) * tile, (Math.floor(at / across) + 0.5) * tile)
    ;[left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)]
  }
  const isWhole = right - left > 0.93 * whole.w && bottom - top > 0.93 * whole.h
  return right <= left || bottom <= top || isWhole ? whole : { x: left, y: top, w: right - left, h: bottom - top }
}
