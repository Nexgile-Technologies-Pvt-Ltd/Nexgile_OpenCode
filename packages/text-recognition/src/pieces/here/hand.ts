/** Whether a line was written by hand. */
import type { Line } from './lines.ts'
import { type Box, holds, type Ink, middleOf, type Shape } from './shapes.ts'

/** What the first reading is sure of: it was made for print, and reads next to no handwriting for sure. */
export function agreedPart(line: Line, known: ReadonlyArray<Box & { text: string }>): number {
  const near = known.filter((word) => (word.top + word.bottom) / 2 > line.top && (word.top + word.bottom) / 2 < line.bottom && word.right > line.left && word.left < line.right)
  const left = near.map(({ text }) => plain(text))
  let [agreed, all] = [0, 0]
  for (const { text } of line.words) {
    const word = plain(text)
    if (word === '') continue
    all += word.length
    const at = left.indexOf(word)
    if (at >= 0) {
      left.splice(at, 1)
      agreed += word.length
    }
  }
  return all === 0 ? 1 : agreed / all
}
const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** How unevenly the letters stand: 0 for print. The lowest ink of each narrow strip of the line, and how it goes up and down. */
export function unevenness(line: Line, { mask, width, height }: Ink): number {
  const { x, y, w, h, angle } = line.cut
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const rows: number[] = []
  const tops: number[] = []
  const step = Math.max(2, h * 0.12)
  for (let u = -w / 2 + step; u < w / 2 - step; u += step) {
    let [low, top] = [-1, -1]
    for (let v = h / 2; v > -h / 2; v--) {
      const [px, py] = [Math.round(x + u * cos - v * sin), Math.round(y + u * sin + v * cos)]
      if (px < 0 || py < 0 || px >= width || py >= height || mask[py * width + px] === 0) continue
      if (low < 0) low = v
      top = v
    }
    if (low >= 0 && low !== -1) {
      rows.push(low)
      tops.push(top)
    }
  }
  if (rows.length < 6) return 0
  const usual = middleOf(rows)
  // print stands on its line: next to half of the strips end within a dot or two of it
  const onLine = rows.filter((row) => Math.abs(row - usual) <= Math.max(1.5, h * 0.04)).length / rows.length
  return 1 - onLine
}

/** How much the letters of the line are like others of the page. Null: too few of them stand alone. */
export function likenessOf(line: Line, shapes: readonly Shape[], alike: Float32Array): number | null {
  const found: number[] = []
  for (const [i, shape] of shapes.entries()) if (alike[i]! >= 0 && holds(line, (shape.left + shape.right) / 2, (shape.top + shape.bottom) / 2)) found.push(alike[i]!)
  return found.length < 3 ? null : middleOf(found)
}

/**
 * What speaks for a hand, each with its weight. They were fitted on 100 delivery notes that are drawn as those of the measurement, with other words and
 * numbers (`testPage(201)` to `testPage(300)`): 1,638 of 1,652 printed lines came out right, and 189 of 201 written ones.
 */
const WEIGHTS = { always: 0.35, agreed: -1.56, uneven: 1.77, coloured: 2.2, askew: 0.28, alike: -4.03, unsure: -0.73, hand: 1.83 }
/** A line of which too few letters stand alone says nothing about them. */
const USUALLY_ALIKE = 0.7
/** Of a number with three digits, the model cannot say much: many print it as others write. */
const LONG_LINE = 8
const MOST_HAND = 6

export function handOf(line: Line, known: ReadonlyArray<Box & { text: string }>, ink: Ink, shapes: readonly Shape[], alike: Float32Array): boolean {
  const hand = Math.max(-MOST_HAND, Math.min(MOST_HAND, line.hand)) * Math.min(1, line.text.length / LONG_LINE)
  const sum = WEIGHTS.always + WEIGHTS.agreed * agreedPart(line, known) + WEIGHTS.uneven * unevenness(line, ink) + (line.isColoured ? WEIGHTS.coloured : 0) +
    WEIGHTS.askew * Math.min(3, Math.abs(line.cut.angle)) + WEIGHTS.alike * (likenessOf(line, shapes, alike) ?? USUALLY_ALIKE) + WEIGHTS.unsure * (1 - line.certainty) * 10 + WEIGHTS.hand * hand
  return sum > 0
}

/** Somebody has crossed it out: a straight stroke goes through it from one end to the other. Joined letters never lie on one straight line. */
export function isCrossedOut(line: Line, { mask, width, height }: Ink): boolean {
  const { x, y, w, h, angle } = line.cut
  if (w < h * 1.2) return false
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  const isInk = (u: number, v: number): boolean => {
    const [px, py] = [Math.round(x + u * cos - v * sin), Math.round(y + u * sin + v * cos)]
    return px >= 0 && py >= 0 && px < width && py < height && mask[py * width + px] === 1
  }
  const [from, to] = [-w * 0.42, w * 0.42]
  const count = Math.round(w)
  for (let left = -0.3; left <= 0.3; left += 0.04) {
    for (let right = -0.3; right <= 0.3; right += 0.04) {
      let there = 0
      for (let i = 0; i <= count; i++) {
        const part = i / count
        const v = (left + (right - left) * part) * h
        if (isInk(from + (to - from) * part, v) || isInk(from + (to - from) * part, v + 1)) there++
        // most lines are given up early
        else if (i - there > count * 0.06) break
      }
      if (there > count * 0.94) return true
    }
  }
  return false
}
