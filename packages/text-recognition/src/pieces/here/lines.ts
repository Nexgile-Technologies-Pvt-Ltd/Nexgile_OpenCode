/** A line of text on the page that lies level, with what is needed to say to which piece it belongs. */
import type { Cut } from '../dots.ts'
import type { LineRead } from './nets.ts'
import type { Box } from './shapes.ts'

export interface Line extends LineRead, Box {
  cut: Cut
  /** In ink of a colour, on a page that has some. */
  isColoured: boolean
  /** Printed, and not written by hand. */
  isPrint: boolean
  /** What the model for hands says: more than 0 is a hand. */
  hand: number
}

export function boxOf({ x, y, w, h, angle }: Cut): Box {
  const turn = (angle * Math.PI) / 180
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))]
  const [halfW, halfH] = [(w * cos + h * sin) / 2, (w * sin + h * cos) / 2]
  return { left: x - halfW, right: x + halfW, top: y - halfH, bottom: y + halfH }
}
export const lineAt = (cut: Cut, read: LineRead, isColoured: boolean, hand: number): Line => ({ ...read, ...boxOf(cut), cut, isColoured, isPrint: !isColoured, hand })
export const placeOfBox = ({ left, top, right, bottom }: Box): { x: number; y: number; w: number; h: number } => ({ x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top })

/** In the order in which a person reads them: from above, and beside each other from the left. */
export function inOrder<T extends Box>(lines: readonly T[]): T[] {
  const left = [...lines].sort((a, b) => a.top + a.bottom - b.top - b.bottom)
  const rows: T[][] = []
  for (const line of left) {
    const row = rows.at(-1)
    const [middle, height] = [(line.top + line.bottom) / 2, line.bottom - line.top]
    const of = row?.at(-1)
    if (of && Math.abs((of.top + of.bottom) / 2 - middle) < Math.min(height, of.bottom - of.top) * 0.5) row!.push(line)
    else rows.push([line])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.left - b.left))
}
