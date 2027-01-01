/**
 * Letters that look alike: a printed "e" is the same one each time, one written by hand never is. For each shape of the page, how much it is like the one
 * that is most like it.
 */
import { heightOf, type Shape, widthOf } from './shapes.ts'

const LEAST_DOTS = 24
/** A shape is held against so many of its size. */
const MOST_OTHERS = 40

/** 0 to 1 for each shape that is large enough to say it; -1 for the others. `isTold`: only these are asked for. */
export function likenesses(shapes: readonly Shape[], ids: Int32Array, width: number, isTold: (shape: Shape) => boolean, letters: { least: number; most: number }): Float32Array {
  const out = new Float32Array(shapes.length).fill(-1)
  const isLetter = (shape: Shape) => shape.dots >= LEAST_DOTS && heightOf(shape) >= letters.least && heightOf(shape) <= letters.most && widthOf(shape) <= letters.most * 1.6
  const bySize = new Map<number, number[]>()
  const sizeOf = (w: number, h: number) => w * 4096 + h
  for (const [i, shape] of shapes.entries()) {
    if (!isLetter(shape)) continue
    const size = sizeOf(widthOf(shape), heightOf(shape))
    const same = bySize.get(size)
    if (same) same.push(i)
    else bySize.set(size, [i])
  }
  for (const [i, shape] of shapes.entries()) {
    if (!isLetter(shape) || !isTold(shape)) continue
    let [best, left] = [0, MOST_OTHERS]
    search: for (const [dw, dh] of NEAR) {
      for (const other of bySize.get(sizeOf(widthOf(shape) + dw, heightOf(shape) + dh)) ?? []) {
        if (other === i) continue
        best = Math.max(best, likeness(shape, i + 1, shapes[other]!, other + 1, ids, width))
        if (best > 0.92 || --left <= 0) break search
      }
    }
    out[i] = best
  }
  return out
}
const NEAR: ReadonlyArray<readonly [number, number]> = [0, 1, -1, 2, -2].flatMap((a) => [0, 1, -1, 2, -2].map((b) => [a, b] as const)).sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]))

/** The dots that both have, of the dots that one of them has, with one laid on the other as it fits best. */
function likeness(a: Shape, idA: number, b: Shape, idB: number, ids: Int32Array, width: number): number {
  let best = 0
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    let both = 0
    for (let y = 0; y < heightOf(a); y++) {
      const other = b.top + y + dy
      if (other < b.top || other >= b.bottom) continue
      const [rowA, rowB] = [(a.top + y) * width + a.left, other * width + b.left + dx]
      for (let x = Math.max(0, -dx); x < widthOf(a) && x + dx < widthOf(b); x++) if (ids[rowA + x] === idA && ids[rowB + x] === idB) both++
    }
    best = Math.max(best, both / (a.dots + b.dots - both))
  }
  return best
}
