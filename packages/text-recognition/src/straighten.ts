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
/** Fewer edges than this say nothing. */
const LEAST_EDGES = 100
/** In so many parts across and down, the page says how it lies, and with fewer edges a part is silent: a spot, or the end of one word. */
const [PARTS_ACROSS, PARTS_DOWN, LEAST_IN_PART] = [4, 8, 60]
/** An edge that goes on for this part of the width is no letter: the line of a table, the frame of a stamp, the edge of the paper on a table. */
const LONG = 0.1

/** Where the paper is darker than this, on a photo, there is none: only the grain and the squares of the JPEG stand out, and those lie level. */
const NIGHT = 32

/** The lower edges of what is dark, in steps of the picture. */
interface Edges {
  xs: number[]
  ys: number[]
}

/**
 * By how many degrees the lines lie askew, 0 when there are none. It looks for the turn at which the lines and the gaps between them stand out most.
 *
 * Only the text says it, and each part of the page has one voice. The post room puts its stamp on an invoice as the hand comes down, and the long straight
 * lines of its frame stand out more than all lines of the text: by the whole page at once, the invoice was turned by the angle of the stamp.
 */
export function angleOf(picture: Grey & Partial<Pick<Even, 'light'>>): number {
  const step = Math.max(1, Math.round(Math.max(picture.width, picture.height) / 1400))
  const [across, down] = [Math.ceil(picture.width / step), Math.ceil(picture.height / step)]
  const all = edgesOf(picture, step, across, down)
  if (all.xs.length < LEAST_EDGES) return 0
  const short = withoutLong(all, across, down)
  const edges = short.xs.length < LEAST_EDGES ? all : short
  const partOf = (i: number): number => Math.floor((edges.ys[i]! * PARTS_DOWN) / down) * PARTS_ACROSS + Math.floor((edges.xs[i]! * PARTS_ACROSS) / across)
  const parts = Array.from({ length: PARTS_ACROSS * PARTS_DOWN }, (): Edges => ({ xs: [], ys: [] }))
  for (const [i, x] of edges.xs.entries()) {
    const part = parts[partOf(i)]!
    part.xs.push(x)
    part.ys.push(edges.ys[i]!)
  }
  const look = sharpnessIn(across + down)
  const turns = turnsBetween(-MOST_ANGLE, MOST_ANGLE, 0.5)
  const voices = parts.filter(({ xs }) => xs.length >= LEAST_IN_PART).map((part) => ({ part, says: voiceOf(turns.map((degrees) => look(part, degrees)), part.xs.length) }))
  const coarse = turns[highest(turns.map((_, i) => voices.reduce((sum, { says }) => sum + says[i]!, 0)))]!
  // those that say the same, together: over the whole width, a tenth of a degree is seen
  const near = turns.flatMap((degrees, i) => (Math.abs(degrees - coarse) < 1.1 ? [i] : []))
  const agreed = voices.filter(({ says }) => near.includes(highest(says))).map(({ part }) => part)
  const of = agreed.length === 0 ? edges : { xs: agreed.flatMap(({ xs }) => xs), ys: agreed.flatMap(({ ys }) => ys) }
  const finer = turnsBetween(coarse - 0.5, coarse + 0.5, 0.1)
  const fine = finer[highest(finer.map((degrees) => look(of, degrees)))]!
  return Math.abs(fine) < 0.15 ? 0 : fine
}

const turnsBetween = (from: number, to: number, by: number): number[] => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by)
const highest = (values: readonly number[]): number => values.reduce((best, value, i) => (value > values[best]! ? i : best), 0)
/** Edges without any order give twice their number at each turn. With this much more than that, a part has lines and its voice is a full one. */
const FULL_VOICE = 2
/** From 0 for a turn that is like most of them to 1 for the best one, however much stands in the part. What has no lines, such as handwriting or grain, says it quietly. */
function voiceOf(values: readonly number[], edges: number): number[] {
  const [most, mean] = [Math.max(...values), values.reduce((a, b) => a + b, 0) / values.length]
  const loud = Math.min(1, Math.max(0, most / (2 * edges) - 1) / FULL_VOICE)
  return values.map((value) => (most > mean ? loud * Math.max(0, (value - mean) / (most - mean)) : 0))
}

/** How much the lines and the gaps between them stand out when the page is turned by so many degrees. */
function sharpnessIn(size: number): (edges: Edges, degrees: number) => number {
  const rows = new Uint32Array(size * 2 + 4)
  const middle = rows.length >> 1
  return ({ xs, ys }, degrees) => {
    rows.fill(0)
    const each = Math.ceil(xs.length / MOST_DOTS)
    const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
    for (let i = 0; i < xs.length; i += each) rows[Math.round(ys[i]! * cos - xs[i]! * sin) + middle]!++
    let sum = 0
    for (let i = 1; i < rows.length; i++) sum += (rows[i]! - rows[i - 1]!) ** 2
    return sum
  }
}

/** The lower edge of a stroke: a dark dot with a light one above. A filled area counts only at its edge. */
function edgesOf({ data, width, light }: Grey & Partial<Pick<Even, 'light'>>, step: number, across: number, down: number): Edges {
  const edges: Edges = { xs: [], ys: [] }
  const isNight = (x: number, y: number): boolean => light !== undefined && light.shades[Math.floor((y * step) / light.tile) * light.across + Math.floor((x * step) / light.tile)]! < NIGHT
  for (let y = 1; y < down; y++) {
    for (let x = 0; x < across; x++) {
      const at = y * step * width + x * step
      if (data[at]! < INK && data[at - step * width]! >= INK && !isNight(x, y)) {
        edges.xs.push(x)
        edges.ys.push(y)
      }
    }
  }
  return edges
}

/** Without the edges that go on and on from one dot to the next one beside it, or beside and above or below it. */
function withoutLong({ xs, ys }: Edges, across: number, down: number): Edges {
  const most = Math.round(across * LONG)
  /** How long the edge is up to each dot, from the left or from the right. */
  const reach = (by: 1 | -1): Uint16Array => {
    const long = new Uint16Array((across + 2) * (down + 2))
    const order = xs.map((_, i) => i).sort((a, b) => (xs[a]! - xs[b]!) * by)
    for (const i of order) {
      const at = (ys[i]! + 1) * (across + 2) + xs[i]! + 1
      const before = at - by
      long[at] = 1 + Math.max(long[before]!, long[before - across - 2]!, long[before + across + 2]!)
    }
    return long
  }
  const [left, right] = [reach(1), reach(-1)]
  const kept: Edges = { xs: [], ys: [] }
  for (const [i, x] of xs.entries()) {
    const at = (ys[i]! + 1) * (across + 2) + x + 1
    if (left[at]! + right[at]! - 1 > most) continue
    kept.xs.push(x)
    kept.ys.push(ys[i]!)
  }
  return kept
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
