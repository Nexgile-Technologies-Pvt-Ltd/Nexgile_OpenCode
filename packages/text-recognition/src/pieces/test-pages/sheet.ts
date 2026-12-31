/** A sheet of paper that a program draws on: letters as outlines, lines and areas in colours. For the made-up pages of the measurement. */
import type { Colours } from '../dots.ts'
import type { Place } from '../piece.ts'
import type { Chance } from './chance.ts'
import { type Letters, lettersOf } from './letters.ts'

export type Colour = readonly [number, number, number]
/** x' = a x + c y + e, y' = b x + d y + f */
type Way = readonly [number, number, number, number, number, number]

export interface Pen {
  letters: Letters
  /** Of the em, in dots. */
  size: number
  colour: Colour
  /** How far the ink covers what is under it: 1 for print, less for a stamp. */
  cover?: number
  /** A hand does not write each letter the same. */
  hand?: Chance
  /** By how many degrees the line lies turned to the right around its beginning. */
  angle?: number
}

/** A line of an outline has at most so many dots. */
const STEP = 3

export class Sheet implements Colours {
  readonly data: Uint8Array

  constructor(readonly width: number, readonly height: number, paper: Colour = [252, 252, 250]) {
    this.data = new Uint8Array(width * height * 3)
    for (let i = 0; i < this.data.length; i++) this.data[i] = paper[i % 3]!
  }

  widthOf(text: string, { letters, size }: Pick<Pen, 'letters' | 'size'>): number {
    return [...text].reduce((sum, letter) => sum + advanceOf(letters, letter), 0) * (size / EM)
  }

  /** `x` and `y`: where the line begins, on the line on which the letters stand. The answer: where it stands now. */
  write(text: string, x: number, y: number, pen: Pen): Place {
    const { letters, size, colour, cover = 1, hand, angle = 0 } = pen
    const known = lettersOf(letters)
    const turn = (angle * Math.PI) / 180
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    const scale = size / EM
    let at = 0
    const drift = hand ? hand.between(-0.03, 0.03) : 0
    const segments: number[] = []
    let [top, bottom] = [Infinity, -Infinity]
    for (const letter of text) {
      const [, path] = known[letter] ?? known['?']!
      const [wide, tilt, up] = hand ? [hand.between(0.94, 1.07), hand.between(-3, 3), hand.between(-0.03, 0.03) * size] : [1, 0, 0]
      const own = (tilt * Math.PI) / 180
      const [k, l] = [Math.cos(own) * scale * wide, Math.sin(own) * scale * wide]
      const [ox, oy] = [at, up + at * drift]
      const way: Way = [k * cos - l * sin, k * sin + l * cos, -l * cos - k * sin, -l * sin + k * cos, x + ox * cos - oy * sin, y + ox * sin + oy * cos]
      const before = segments.length
      outline(path, way, segments)
      for (let i = before; i < segments.length; i += 4) {
        const v = (segments[i + 1]! - y) * cos - (segments[i]! - x) * sin
        top = Math.min(top, v)
        bottom = Math.max(bottom, v)
      }
      at += advanceOf(letters, letter) * scale * (hand ? hand.between(0.95, 1.05) : 1)
    }
    this.fill(segments, colour, cover)
    if (top > bottom) [top, bottom] = [-size, 0]
    const [u, v] = [at / 2, (top + bottom) / 2]
    return { x: x + u * cos - v * sin, y: y + u * sin + v * cos, w: at, h: bottom - top }
  }

  /** A drawing made of one path, with its left upper corner at this place. */
  draw(path: string, x: number, y: number, scale: number, colour: Colour): void {
    const segments: number[] = []
    outline(path, [scale, 0, 0, scale, x, y], segments)
    this.fill(segments, colour, 1)
  }

  line(places: ReadonlyArray<readonly [number, number]>, width: number, colour: Colour, cover = 1): void {
    const segments: number[] = []
    for (let i = 1; i < places.length; i++) {
      const [[ax, ay], [bx, by]] = [places[i - 1]!, places[i]!]
      const long = Math.hypot(bx - ax, by - ay) || 1
      const [nx, ny] = [((ay - by) / long) * (width / 2), ((bx - ax) / long) * (width / 2)]
      // a little longer at each end, so that a corner has no gap
      const [ex, ey] = [((bx - ax) / long) * (width / 3), ((by - ay) / long) * (width / 3)]
      const corners = [[ax - ex + nx, ay - ey + ny], [ax - ex - nx, ay - ey - ny], [bx + ex - nx, by + ey - ny], [bx + ex + nx, by + ey + ny]] as const
      const part: number[] = []
      for (const [k, [cx, cy]] of corners.entries()) part.push(cx, cy, ...corners[(k + 1) % 4]!)
      if (i % 40 === 0 || i === places.length - 1) {
        this.fill([...segments, ...part], colour, cover)
        segments.length = 0
      } else segments.push(...part)
    }
  }

  area(places: ReadonlyArray<readonly [number, number]>, colour: Colour, cover = 1): void {
    this.fill(places.flatMap((place, i) => [...place, ...places[(i + 1) % places.length]!]), colour, cover)
  }

  box(x: number, y: number, w: number, h: number, colour: Colour, cover = 1): void {
    this.area([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], colour, cover)
  }

  frame(x: number, y: number, w: number, h: number, width: number, colour: Colour, { angle = 0, cover = 1, round = 0 }: { angle?: number; cover?: number; round?: number } = {}): void {
    const turn = (angle * Math.PI) / 180
    const [cx, cy] = [x + w / 2, y + h / 2]
    const corners: Array<[number, number]> = []
    for (const [sx, sy, from] of [[1, -1, -90], [1, 1, 0], [-1, 1, 90], [-1, -1, 180]] as const) {
      for (const step of round === 0 ? [0] : [0, 1, 2, 3, 4]) {
        const a = ((from + (step / 4) * 90) * Math.PI) / 180
        corners.push([sx * (w / 2 - round) + (round === 0 ? 0 : Math.cos(a) * round), sy * (h / 2 - round) + (round === 0 ? 0 : Math.sin(a) * round)])
      }
    }
    const turned = [...corners, corners[0]!, corners[1]!].map(([u, v]): [number, number] => [cx + u * Math.cos(turn) - v * Math.sin(turn), cy + u * Math.sin(turn) + v * Math.cos(turn)])
    this.line(turned, width, colour, cover)
  }

  ring(x: number, y: number, radius: number, width: number, colour: Colour, cover = 1): void {
    this.line(Array.from({ length: 73 }, (_, i): [number, number] => [x + radius * Math.cos((i * Math.PI) / 36), y + radius * Math.sin((i * Math.PI) / 36)]), width, colour, cover)
  }

  /** `segments`: from x, y to x, y, one after another. How much of a dot the outline covers is how much of the colour it gets. */
  private fill(segments: readonly number[], colour: Colour, cover: number): void {
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity]
    for (let i = 0; i < segments.length; i += 2) {
      left = Math.min(left, segments[i]!)
      right = Math.max(right, segments[i]!)
      top = Math.min(top, segments[i + 1]!)
      bottom = Math.max(bottom, segments[i + 1]!)
    }
    const [x0, y0] = [Math.floor(left) - 1, Math.floor(top) - 1]
    const [w, h] = [Math.ceil(right) - x0 + 3, Math.ceil(bottom) - y0 + 2]
    if (!(w > 0 && h > 0) || w > 20_000 || h > 20_000) return
    const sums = new Float32Array(w * h)
    for (let i = 0; i < segments.length; i += 4) edge(sums, w, segments[i]! - x0, segments[i + 1]! - y0, segments[i + 2]! - x0, segments[i + 3]! - y0)
    for (let row = Math.max(0, -y0); row < h && row + y0 < this.height; row++) {
      let sum = 0
      for (let col = 0; col < w; col++) {
        sum += sums[row * w + col]!
        const px = col + x0
        const part = Math.min(1, Math.abs(sum)) * cover
        if (part < 0.004 || px < 0 || px >= this.width) continue
        const at = ((row + y0) * this.width + px) * 3
        // ink takes light away from what is under it, as in the world
        for (let c = 0; c < 3; c++) this.data[at + c] = this.data[at + c]! * (1 - part) + (cover < 1 ? (this.data[at + c]! * colour[c]!) / 255 : colour[c]!) * part
      }
    }
  }
}

const EM = 500
const advanceOf = (letters: Letters, letter: string): number => (lettersOf(letters)[letter] ?? lettersOf(letters)['?'])![0]

/** Adds how much of each dot lies to the right of this edge. */
function edge(sums: Float32Array, width: number, ax: number, ay: number, bx: number, by: number): void {
  if (ay === by) return
  const sign = ay < by ? 1 : -1
  if (sign < 0) [ax, ay, bx, by] = [bx, by, ax, ay]
  const slope = (bx - ax) / (by - ay)
  let x = ax
  for (let row = Math.floor(ay); row < by; row++) {
    const high = Math.min(row + 1, by) - Math.max(row, ay)
    const next = x + slope * high
    const part = sign * high
    const [from, to] = x < next ? [x, next] : [next, x]
    const [first, last] = [Math.floor(from), Math.ceil(to)]
    const at = row * width
    if (last <= first + 1) {
      const middle = (x + next) / 2 - first
      sums[at + first]! += part * (1 - middle)
      sums[at + first + 1]! += part * middle
    } else {
      const s = 1 / (to - from)
      const begin = 1 - (from - first)
      const a0 = 0.5 * s * begin * begin
      const end = to - last + 1
      const am = 0.5 * s * end * end
      sums[at + first]! += part * a0
      if (last === first + 2) sums[at + first + 1]! += part * (1 - a0 - am)
      else {
        const a1 = s * (1.5 - (from - first))
        sums[at + first + 1]! += part * (a1 - a0)
        for (let i = first + 2; i < last - 1; i++) sums[at + i]! += part * s
        const a2 = a1 + (last - first - 3) * s
        sums[at + last - 1]! += part * (1 - a2 - am)
      }
      sums[at + last]! += part * am
    }
    x = next
  }
}

/** The path of a letter as straight lines, each with its two ends. */
function outline(path: string, [a, b, c, d, e, f]: Way, into: number[]): void {
  let [x, y, sx, sy] = [0, 0, 0, 0]
  const to = (px: number, py: number) => {
    into.push(x, y, px, py)
    x = px
    y = py
  }
  for (const [, kind, numbers] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const n = numbers === '' ? [] : numbers!.split(' ').map(Number)
    const at = (i: number): [number, number] => [a * n[i]! + c * n[i + 1]! + e, b * n[i]! + d * n[i + 1]! + f]
    if (kind === 'M') {
      if (x !== sx || y !== sy) to(sx, sy)
      ;[x, y] = at(0)
      ;[sx, sy] = [x, y]
    } else if (kind === 'L') to(...at(0))
    else if (kind === 'Z') {
      if (x !== sx || y !== sy) to(sx, sy)
    } else {
      const [p1, p2, p3] = kind === 'Q' ? [at(0), at(0), at(2)] : [at(0), at(2), at(4)]
      const [x0, y0] = [x, y]
      const steps = Math.max(1, Math.ceil((Math.hypot(p1[0] - x0, p1[1] - y0) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) / STEP))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const u = 1 - t
        if (kind === 'Q') to(u * u * x0 + 2 * u * t * p1[0] + t * t * p3[0], u * u * y0 + 2 * u * t * p1[1] + t * t * p3[1])
        else to(u ** 3 * x0 + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0], u ** 3 * y0 + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1])
      }
    }
  }
  if (x !== sx || y !== sy) to(sx, sy)
}
