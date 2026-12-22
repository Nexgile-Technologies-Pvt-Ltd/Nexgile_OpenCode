/**
 * The order in which a person reads the boxes of a slide (DRD-7): from top to bottom and from left to right, but what
 * stands close together stays together, so that two columns are read one after the other. The boxes are parted where the
 * widest free strip runs through them, and each half again in the same way.
 */

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Boxes may overlap by this much and still stand side by side: a text box is a little larger than its text (0.1 inch, in EMU). */
const OVERLAP = 91_440

type Side = 'x' | 'y'
const from = (box: Box, side: Side) => box[side]
const to = (box: Box, side: Side) => (side === 'x' ? box.x + box.width : box.y + box.height)

interface Cut<T> {
  gap: number
  before: T[]
  after: T[]
}

/** The widest strip across `side` that no box crosses. */
function widestCut<T extends { box: Box }>(items: T[], side: Side): Cut<T> | null {
  const sorted = [...items].sort((a, b) => from(a.box, side) - from(b.box, side))
  let best: { gap: number; at: number } | null = null
  let end = -Infinity
  sorted.forEach(({ box }, i) => {
    const gap = from(box, side) - end
    if (i > 0 && gap > -OVERLAP && (!best || gap > best.gap)) best = { gap, at: i }
    end = Math.max(end, to(box, side))
  })
  if (!best) return null
  const { gap, at } = best as { gap: number; at: number }
  return { gap, before: sorted.slice(0, at), after: sorted.slice(at) }
}

/** The pairs of two columns that are the halves of three rows or more: a narrow one, such as the numbers of an agenda, beside its points. */
function pairsOf<T extends { box: Box }>({ before, after }: Cut<T>): Array<[T, T]> | null {
  if (before.length < 3 || before.length !== after.length) return null
  const byTop = (items: T[]) => [...items].sort((a, b) => a.box.y - b.box.y)
  const right = byTop(after)
  const pairs = byTop(before).map((item, i): [T, T] => [item, right[i]!])
  const isRow = ([{ box: a }, { box: b }]: [T, T]) => a.width * 2 <= b.width && Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= Math.max(a.height, b.height) / 2
  return pairs.every(isRow) ? pairs : null
}

/** The part of the smaller box that lies beside the other one. */
const shared = (a: Box, b: Box, side: Side) => (Math.min(to(a, side), to(b, side)) - Math.max(from(a, side), from(b, side))) / Math.max(1, Math.min(to(a, side) - from(a, side), to(b, side) - from(b, side)))

/** Boxes that lie over one another: row by row, a row being what stands beside the highest box. */
function byRows<T extends { box: Box }>(items: T[]): T[] {
  const out: T[] = []
  let left = [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  while (left.length > 0) {
    const highest = left[0]!
    const isBeside = (item: T) => item === highest || (shared(item.box, highest.box, 'y') >= 0.5 && shared(item.box, highest.box, 'x') < 0.5)
    out.push(...left.filter(isBeside).sort((a, b) => a.box.x - b.box.x))
    left = left.filter((item) => !isBeside(item))
  }
  return out
}

export function inReadingOrder<T extends { box: Box }>(items: readonly T[]): T[] {
  const out: T[] = []
  const open: T[][] = [[...items]]
  for (let part = open.pop(); part; part = open.pop()) {
    const rows = part.length > 1 ? widestCut(part, 'y') : null
    const columns = part.length > 1 ? widestCut(part, 'x') : null
    const pairs = columns && pairsOf(columns)
    const cut = columns && (!rows || columns.gap > rows.gap) ? columns : rows
    if (pairs) out.push(...pairs.flat())
    else if (cut) open.push(cut.after, cut.before)
    else out.push(...byRows(part))
  }
  return out
}
