/** The ink of a page as shapes: what hangs together, how much it fills its box, and of which colour it is. */
import { type Colours, INK_BELOW, inkOf, type Paper, paperOf } from '../dots.ts'

export interface Box {
  left: number
  top: number
  /** The first dot that is not in it any more. */
  right: number
  bottom: number
}
export interface Shape extends Box {
  /** Dots of ink. */
  dots: number
  /** One of its dots. */
  at: number
}

export interface Ink {
  width: number
  height: number
  /** 1: ink. */
  mask: Uint8Array
  /** 1: ink of a colour, such as that of a pen or a stamp. Black, grey and paper are 0. */
  coloured: Uint8Array
  /** What part of the page is coloured ink. */
  share: number
  paper: Paper
}

/** A colour is as far from grey as this part of its brightest value. */
const COLOURED_FROM = 0.24
/** Less coloured ink than this on a page is the noise of a camera. */
export const LEAST_COLOUR = 0.0002

export function inkOfPage(picture: Colours): Ink {
  const { data, width, height } = picture
  const paper = paperOf(picture)
  const shade = inkOf(picture, paper)
  const mask = new Uint8Array(width * height)
  const coloured = new Uint8Array(width * height)
  let count = 0
  for (let i = 0; i < mask.length; i++) {
    if (shade[i]! >= INK_BELOW) continue
    mask[i] = 1
    const [r, g, b] = [data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!]
    const most = Math.max(r, g, b)
    if (most > 40 && (most - Math.min(r, g, b)) / most > COLOURED_FROM) {
      coloured[i] = 1
      count++
    }
  }
  return { width, height, mask, coloured, share: count / mask.length, paper }
}

/**
 * What hangs together is of one ink: the pale edge of blue writing is blue, and a coloured dot of a camera in a black letter is black. Where two inks
 * cross, each dot stays what it is.
 */
export function settleColours(ink: Ink, shapes: readonly Shape[], ids: Int32Array): void {
  const { mask, coloured } = ink
  const counts = new Uint32Array(shapes.length + 1)
  for (let i = 0; i < mask.length; i++) if (coloured[i] === 1) counts[ids[i]!]!++
  const all = new Uint32Array(shapes.length + 1)
  for (let i = 0; i < mask.length; i++) all[ids[i]!]!++
  let count = 0
  for (let i = 0; i < mask.length; i++) {
    const id = ids[i]!
    if (id === 0) continue
    const share = counts[id]! / all[id]!
    if (share > 0.8) coloured[i] = 1
    else if (share < 0.12) coloured[i] = 0
    count += coloured[i]!
  }
  ink.share = count / mask.length
}

/** The parts of the page with ink on them, from the left edge of the ink to the right one: what is empty need not be looked at. */
export function bandsOf(mask: Uint8Array, width: number, height: number): Box[] {
  const GAP = 56
  const MORE = 28
  const bands: Box[] = []
  let last = -Infinity
  for (let y = 0; y < height; y++) {
    let [from, to, count] = [width, 0, 0]
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 0) continue
      count++
      if (x < from) from = x
      to = x
    }
    if (count < 3) continue
    const band = bands.at(-1)
    if (band && y - last <= GAP) {
      band.left = Math.min(band.left, from)
      band.right = Math.max(band.right, to + 1)
      band.bottom = y + 1
    } else bands.push({ left: from, right: to + 1, top: y, bottom: y + 1 })
    last = y
  }
  return bands
    .filter((band) => heightOf(band) >= 6)
    .map(({ left, top, right, bottom }) => ({ left: Math.max(0, left - MORE), top: Math.max(0, top - MORE), right: Math.min(width, right + MORE), bottom: Math.min(height, bottom + MORE) }))
}

/** The same picture with only the ink of a colour, or without it. The edge of a letter is less coloured than its middle, so what touches goes along. */
export function onlyColour(picture: Colours, { coloured, mask, width, height, paper }: Ink, keep: boolean): Colours {
  const near = wider(coloured, width, height, 2)
  const data = picture.data.slice()
  for (let i = 0; i < near.length; i++) {
    const isBlack = mask[i] === 1 && coloured[i] === 0 && (keep || !isPale(picture.data, i))
    if (keep ? near[i] === 1 && !isBlack : near[i] === 0 || isBlack) continue
    // black over a coloured letter: the letter goes on under it
    const under = keep && isBlack ? betweenColour(coloured, width, i) : -1
    if (under >= 0) {
      for (let c = 0; c < 3; c++) data[i * 3 + c] = picture.data[under * 3 + c]!
      continue
    }
    // paper as it is there, and not white: white on grey paper can be read
    const of = (Math.floor(Math.floor(i / width) / paper.square) * paper.cols + Math.floor((i % width) / paper.square)) * 3
    for (let c = 0; c < 3; c++) data[i * 3 + c] = paper.shades[of + c]!
  }
  return { data, width, height }
}
/** A coloured dot near this one, when there is one on both sides of it. */
function betweenColour(coloured: Uint8Array, width: number, i: number): number {
  const REACH = 7
  for (const step of [width, 1]) {
    let [before, behind] = [-1, -1]
    for (let k = 1; k <= REACH; k++) {
      if (before < 0 && coloured[i - k * step] === 1) before = i - k * step
      if (behind < 0 && coloured[i + k * step] === 1) behind = i + k * step
    }
    if (before >= 0 && behind >= 0) return before
  }
  return -1
}
/** Of black ink beside a colour, the middle stays. */
const isPale = (data: Uint8Array, i: number): boolean => Math.max(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!) > 110

/** Each dot of ink makes the dots around it ink. */
export function wider(mask: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const rows = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    let last = -Infinity
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 1) last = x
      if (x - last <= by) rows[y * width + x] = 1
    }
    last = Infinity
    for (let x = width - 1; x >= 0; x--) {
      if (mask[y * width + x] === 1) last = x
      if (last - x <= by) rows[y * width + x] = 1
    }
  }
  const out = new Uint8Array(mask.length)
  for (let x = 0; x < width; x++) {
    let last = -Infinity
    for (let y = 0; y < height; y++) {
      if (rows[y * width + x] === 1) last = y
      if (y - last <= by) out[y * width + x] = 1
    }
    last = Infinity
    for (let y = height - 1; y >= 0; y--) {
      if (rows[y * width + x] === 1) last = y
      if (last - y <= by) out[y * width + x] = 1
    }
  }
  return out
}

/** What hangs together, also over a corner. `ids` says of each dot to which shape it belongs, from 1. */
export function shapesIn(mask: Uint8Array, width: number, height: number, least = 6): { shapes: Shape[]; ids: Int32Array } {
  const ids = new Int32Array(mask.length)
  const shapes: Shape[] = []
  const stack: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || ids[start] !== 0) continue
    const id = shapes.length + 1
    const shape: Shape = { left: width, top: height, right: 0, bottom: 0, dots: 0, at: start }
    ids[start] = id
    stack.push(start)
    while (stack.length > 0) {
      const at = stack.pop()!
      const x = at % width
      const y = (at - x) / width
      shape.dots++
      if (x < shape.left) shape.left = x
      if (x >= shape.right) shape.right = x + 1
      if (y < shape.top) shape.top = y
      if (y >= shape.bottom) shape.bottom = y + 1
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx
          if (mask[next] === 1 && ids[next] === 0) {
            ids[next] = id
            stack.push(next)
          }
        }
      }
    }
    // small ones keep their number, so that a number always finds its shape
    shapes.push(shape)
  }
  return { shapes: least <= 1 ? shapes : shapes.map((shape) => (shape.dots < least ? { ...shape, dots: 0 } : shape)), ids }
}

export const widthOf = ({ left, right }: Box): number => right - left
export const heightOf = ({ top, bottom }: Box): number => bottom - top
export const holds = (box: Box, x: number, y: number, more = 0): boolean => x >= box.left - more && x < box.right + more && y >= box.top - more && y < box.bottom + more
/** Which part of the first box lies in the second one. */
export function partIn(a: Box, b: Box): number {
  const [w, h] = [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)]
  return w <= 0 || h <= 0 ? 0 : (w * h) / Math.max(1, widthOf(a) * heightOf(a))
}
/** The upright box around several. */
export const around = (boxes: readonly Box[]): Box => ({
  left: Math.min(...boxes.map(({ left }) => left)), top: Math.min(...boxes.map(({ top }) => top)), right: Math.max(...boxes.map(({ right }) => right)), bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
})
/** Dots of ink in a part of the page. */
export function dotsIn(mask: Uint8Array, width: number, height: number, box: Box): number {
  let count = 0
  for (let y = Math.max(0, Math.floor(box.top)); y < Math.min(height, box.bottom); y++) for (let x = Math.max(0, Math.floor(box.left)); x < Math.min(width, box.right); x++) count += mask[y * width + x]!
  return count
}
export const middleOf = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}
