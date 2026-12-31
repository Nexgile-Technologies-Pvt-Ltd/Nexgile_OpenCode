/** Boxes and circles in which somebody puts a mark, with the words beside them. */
import type { Line } from './lines.ts'
import { type Box, heightOf, type Ink, type Shape, widthOf } from './shapes.ts'

export interface Tick {
  box: Box
  isOn: boolean
  line: Line
  certainty: number
}

/** Inside of an empty one there is next to no ink. */
const MARK_FROM = 0.055

export function ticksIn(ink: Ink, shapes: readonly Shape[], ids: Int32Array, lines: readonly Line[], size: number): Tick[] {
  const found: Tick[] = []
  for (const [i, shape] of shapes.entries()) {
    const [w, h] = [widthOf(shape), heightOf(shape)]
    if (shape.dots === 0 || w < size * 0.45 || h < size * 0.45 || w > size * 2.8 || h > size * 2.8 || w / h > 2 || h / w > 2) continue
    // a square of a colour, as beside the names of a chart
    if (shape.dots > 0.88 * w * h) continue
    const box = squareIn(ink, ids, i + 1, shape) ?? ringIn(ink, ids, i + 1, shape)
    if (!box) continue
    const side = widthOf(box)
    const middle = (box.top + box.bottom) / 2
    const beside = lines.filter((line) => !within(line, shape) && Math.abs((line.top + line.bottom) / 2 - middle) < size * 0.7)
    const right = beside.filter((line) => line.left >= box.right - side * 0.5 && line.left - box.right < side * 3.5).sort((a, b) => a.left - b.left)[0]
    const line = right ?? beside.filter((one) => one.right <= box.left + side * 0.5 && box.left - one.right < side * 3).sort((a, b) => b.right - a.right)[0]
    if (!line) continue
    const mark = inkInside(ink, box)
    found.push({ box, isOn: mark > MARK_FROM, line, certainty: mark > MARK_FROM * 0.6 && mark < MARK_FROM * 1.8 ? 60 : 96 })
  }
  return found
}
const within = (line: Box, shape: Box): boolean => line.left > shape.left - 6 && line.right < shape.right + 6

function inkInside({ mask, width }: Ink, box: Box): number {
  const edge = Math.max(4, widthOf(box) * 0.2)
  let [dots, all] = [0, 0]
  for (let y = Math.round(box.top + edge); y < box.bottom - edge; y++) for (let x = Math.round(box.left + edge); x < box.right - edge; x++, all++) dots += mask[y * width + x]!
  return all === 0 ? 0 : dots / all
}

/** Four sides of ink. A mark can reach over them, so they are looked for inside of the shape. */
function squareIn({ width }: Ink, ids: Int32Array, id: number, shape: Shape): Box | null {
  const [w, h] = [widthOf(shape), heightOf(shape)]
  const runs = (count: number, long: number, isInk: (line: number, at: number) => boolean) => Array.from({ length: count }, (_, line) => {
    let [best, from, start, gap] = [0, 0, -1, 0]
    for (let at = 0; at < long; at++) {
      if (isInk(line, at)) {
        if (start < 0) start = at
        gap = 0
        if (at - start + 1 > best) [best, from] = [at - start + 1, start]
      } else if (++gap > 2) start = -1
    }
    return { line, long: best, from }
  })
  const rows = runs(h, w, (y, x) => ids[(y + shape.top) * width + x + shape.left] === id || ids[(Math.min(h - 1, y + 1) + shape.top) * width + x + shape.left] === id)
  const columns = runs(w, h, (x, y) => ids[(y + shape.top) * width + x + shape.left] === id || ids[(y + shape.top) * width + Math.min(w - 1, x + 1) + shape.left] === id)
  const least = Math.min(w, h) * 0.55
  const [across, down] = [rows.filter(({ long }) => long >= least), columns.filter(({ long }) => long >= least)]
  if (across.length < 2 || down.length < 2) return null
  const [top, bottom, left, right] = [across[0]!, across.at(-1)!, down[0]!, down.at(-1)!]
  const [wide, high] = [right.line - left.line + 1, bottom.line - top.line + 1]
  if (wide < 10 || high < 10 || Math.abs(wide / high - 1) > 0.28) return null
  // each side is as long as the square, and between the two there is room
  if ([top, bottom].some(({ long }) => long < wide * 0.8) || [left, right].some(({ long }) => long < high * 0.8)) return null
  if (across.length > high * 0.6 || down.length > wide * 0.6) return null
  return { left: shape.left + left.line, right: shape.left + right.line + 1, top: shape.top + top.line, bottom: shape.top + bottom.line + 1 }
}

/** A circle that is closed nearly everywhere. */
function ringIn({ width }: Ink, ids: Int32Array, id: number, shape: Shape): Box | null {
  const [w, h] = [widthOf(shape), heightOf(shape)]
  const at = (x: number, y: number): boolean => ids[Math.round(y) * width + Math.round(x)] === id
  let best: { share: number; box: Box } | null = null
  for (let radius = Math.min(w, h) / 2 - 1; radius > Math.min(w, h) * 0.3 && radius >= 7; radius -= 1.5) {
    for (const cy of [shape.top + radius + 1, (shape.top + shape.bottom) / 2, shape.bottom - radius - 1]) {
      for (const cx of [shape.left + radius + 1, (shape.left + shape.right) / 2, shape.right - radius - 1]) {
        let count = 0
        for (let i = 0; i < 40; i++) {
          const [x, y] = [Math.cos((i * Math.PI) / 20), Math.sin((i * Math.PI) / 20)]
          if ([0, -1.5, 1.5, -3].some((more) => at(cx + x * (radius + more), cy + y * (radius + more)))) count++
        }
        if (count / 40 > (best?.share ?? 0.9)) best = { share: count / 40, box: { left: cx - radius, right: cx + radius, top: cy - radius, bottom: cy + radius } }
      }
    }
  }
  // an "o" is a ring too: a circle for a mark is larger than a letter and hollow in its middle, or has a mark
  return best?.box ?? null
}
