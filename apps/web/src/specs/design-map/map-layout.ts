/**
 * Where the boxes, the arrows and their words stand on the map of a system (MAP-2), without a browser.
 *
 * - **Columns.** The server says which column, band and row a box is in; here they get their pixels. In a column stand people, below them
 *   what runs, below that stores and systems of others. The middles of what runs are at one height in all columns. A column with
 *   more than fits the form of the picture goes on in one beside it.
 * - **Arrows** leave and reach a box at its sides, and go straight down between two that stand under each other. They bend only in the
 *   gutters between the columns, where no box is. One that passes other columns does it between two of their boxes, or above or
 *   below all. So no arrow runs through a box.
 * - **Words** of an arrow stand beside its ends or its middle, at the first place where they cover no box, no other words and no arrow.
 *   Without such a place they are left out of the picture: the list and the box itself still say them.
 */
import type { DesignMapPlace } from '@nexgile/platform-client'

export interface LayoutItem {
  id: string
  place: DesignMapPlace
  width: number
  height: number
  /** What is inside it, from its own upper left corner. */
  inside?: ReadonlyArray<{ id: string; x: number; y: number; width: number; height: number }>
}
export interface LayoutArrow {
  from: string
  to: string
  /** The room that its words take. */
  words: { width: number; height: number } | null
}
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export interface PlacedBox extends Rect {
  id: string
  column: number
}
/** A line in parts: straight ones, and bends that leave and arrive level. */
export type Point = readonly [x: number, y: number]
export interface PlacedArrow {
  from: string
  to: string
  points: readonly Point[]
  /** Where its words stand; null for none. */
  words: Rect | null
}
export interface MapLayout {
  width: number
  height: number
  boxes: PlacedBox[]
  /** What is inside a box, at its place on the map. */
  inside: PlacedBox[]
  arrows: PlacedArrow[]
}

export interface Spacing {
  margin: number
  row: number
  /** Between people and what runs, and between that and what stands below it. */
  top: number
  bottom: number
  gutter: number
}
export const ON_MAP: Spacing = { margin: 24, row: 28, top: 60, bottom: 84, gutter: 84 }
/** Of the pieces inside an open part. */
export const IN_PART: Spacing = { margin: 0, row: 14, top: 28, bottom: 28, gutter: 60 }
/** Rows of a column before it goes on beside itself, tried in this order until the picture is no wider than `WIDEST`. */
const ROWS = [6, 8, 10, 13, 16, 20, 26, 34, 50, 80] as const
export const WIDEST = 2.2
/** Between two arrows on one side of a box, and from its corners. */
const PORT_GAP = 14
const PORT_EDGE = 14
/** Between an arrow that passes a column and the boxes there, and between two such arrows. */
const PASS_PAD = 10
const LANE = 9

const bottom = (r: Rect) => r.y + r.height
const right = (r: Rect) => r.x + r.width
const middle = (r: Rect) => r.y + r.height / 2
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

interface Column {
  bands: Record<DesignMapPlace['band'], LayoutItem[]>
}

/** The columns from left to right, each with its boxes from top to bottom. */
function columnsOf(items: readonly LayoutItem[], rows: number): Column[] {
  const byColumn = [...Map.groupBy(items, (i) => i.place.column)].sort((a, b) => a[0] - b[0])
  return byColumn.flatMap(([, all]) => {
    const count = Math.max(1, Math.ceil(all.length / rows))
    const columns = Array.from({ length: count }, (): Column => ({ bands: { top: [], middle: [], bottom: [] } }))
    for (const band of ['top', 'middle', 'bottom'] as const) {
      const list = all.filter((i) => i.place.band === band).sort((a, b) => a.place.row - b.place.row)
      const each = Math.ceil(list.length / count)
      list.forEach((item, at) => columns[Math.floor(at / each)]!.bands[band].push(item))
    }
    return columns.filter((c) => c.bands.top.length + c.bands.middle.length + c.bands.bottom.length > 0)
  })
}

/** The boxes of the columns at their places. */
function place(columns: readonly Column[], gutters: readonly number[], spacing: Spacing): { boxes: PlacedBox[]; edges: Array<{ left: number; right: number }>; width: number; height: number } {
  const boxes: PlacedBox[] = []
  const edges: Array<{ left: number; right: number }> = []
  let x = spacing.margin
  for (const [at, { bands }] of columns.entries()) {
    const width = Math.max(...Object.values(bands).flat().map((i) => i.width))
    edges.push({ left: x, right: x + width })
    const put = (list: readonly LayoutItem[], from: number) => {
      let y = from
      for (const item of list) {
        boxes.push({ id: item.id, column: at, x: x + (width - item.width) / 2, y, width: item.width, height: item.height })
        y += item.height + spacing.row
      }
    }
    const heightOf = (list: readonly LayoutItem[]) => list.reduce((sum, i) => sum + i.height, 0) + Math.max(0, list.length - 1) * spacing.row
    const half = heightOf(bands.middle) / 2
    put(bands.top, -half - spacing.top - heightOf(bands.top))
    put(bands.middle, -half)
    put(bands.bottom, half + (bands.middle.length > 0 ? spacing.bottom : spacing.bottom / 2))
    x += width + (gutters[at] ?? 0)
  }
  const up = Math.min(0, ...boxes.map((b) => b.y))
  for (const b of boxes) b.y += spacing.margin - up
  return { boxes, edges, width: x + spacing.margin, height: Math.max(0, ...boxes.map(bottom)) + spacing.margin }
}

interface Way {
  arrow: LayoutArrow
  a: PlacedBox
  b: PlacedBox
  /** Which side of a box it leaves from and arrives at; `down` between two that stand under each other. */
  by: 'right' | 'left' | 'around' | 'down'
}

export function layoutMap(items: readonly LayoutItem[], arrows: readonly LayoutArrow[], spacing: Spacing = ON_MAP): MapLayout {
  if (items.length === 0) return { width: 0, height: 0, boxes: [], inside: [], arrows: [] }
  // the box that an end is in: the pieces of an open part are in it
  const holder = new Map(items.flatMap((i) => [[i.id, i.id] as const, ...(i.inside ?? []).map((p) => [p.id, i.id] as const)]))
  const outer = arrows.filter((a) => holder.has(a.from) && holder.has(a.to) && holder.get(a.from) !== holder.get(a.to))
  let columns = columnsOf(items, ROWS[0])
  let placed = place(columns, [], spacing)
  for (const rows of ROWS) {
    columns = columnsOf(items, rows)
    // the words need room before the column that their arrow arrives at
    const at = new Map(columns.flatMap((c, i) => Object.values(c.bands).flat().map((item) => [item.id, i] as const)))
    const gutters = columns.slice(1).map((_, g) => {
      const into = outer.filter((a) => a.words && ((at.get(holder.get(a.to)!)! === g + 1 && at.get(holder.get(a.from)!)! <= g) || (at.get(holder.get(a.to)!)! === g && at.get(holder.get(a.from)!)! > g)))
      return Math.max(spacing.gutter, ...into.map((a) => a.words!.width + 52))
    })
    placed = place(columns, gutters, spacing)
    if (placed.width / placed.height <= WIDEST || columns.length <= new Set(items.map((i) => i.place.column)).size) break
  }
  const { boxes, edges } = placed
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const inside = items.flatMap((i) => {
    const box = byId.get(i.id)!
    return (i.inside ?? []).map((p): PlacedBox => ({ id: p.id, column: box.column, x: box.x + p.x, y: box.y + p.y, width: p.width, height: p.height }))
  })
  const pieces = new Map(inside.map((p) => [p.id, p]))

  // ── which way each arrow goes ─────────────────────────────────────────────
  const isUnder = (a: PlacedBox, b: PlacedBox) => !boxes.some((o) => o !== a && o !== b && o.column === a.column && o.y > Math.min(a.y, b.y) && o.y < Math.max(a.y, b.y))
  const ways = outer.map((arrow): Way => {
    const [a, b] = [byId.get(holder.get(arrow.from)!)!, byId.get(holder.get(arrow.to)!)!]
    return { arrow, a, b, by: a.column < b.column ? 'right' : a.column > b.column ? 'left' : isUnder(a, b) ? 'down' : 'around' }
  })

  // ── where they leave and reach the sides ──────────────────────────────────
  interface End {
    way: Way
    isStart: boolean
    wants: number
    y: number
  }
  const sides = new Map<string, End[]>()
  const endsOf = new Map<Way, { start: End; end: End }>()
  for (const way of ways) {
    if (way.by === 'down') continue
    const endAt = (box: PlacedBox, id: string, other: PlacedBox, otherId: string, isStart: boolean): End => {
      const piece = pieces.get(id)
      const toward = middle(pieces.get(otherId) ?? other)
      return { way, isStart, wants: piece ? middle(piece) : clamp(toward, box.y + PORT_EDGE, bottom(box) - PORT_EDGE), y: 0 }
    }
    const { a, b, arrow, by } = way
    const [start, end] = [endAt(a, arrow.from, b, arrow.to, true), endAt(b, arrow.to, a, arrow.from, false)]
    endsOf.set(way, { start, end })
    const add = (box: PlacedBox, side: 'left' | 'right', one: End) => sides.set(`${box.id}\n${side}`, [...(sides.get(`${box.id}\n${side}`) ?? []), one])
    add(a, by === 'left' ? 'left' : 'right', start)
    add(b, by === 'right' ? 'left' : 'right', end)
  }
  for (const [key, ends] of sides) {
    const box = byId.get(key.split('\n')[0]!)!
    const [low, high] = [box.y + PORT_EDGE, bottom(box) - PORT_EDGE]
    const gap = Math.min(PORT_GAP, ends.length > 1 ? (high - low) / (ends.length - 1) : 0)
    const other = (e: End) => middle(e.isStart ? e.way.b : e.way.a)
    ends.sort((a, b) => a.wants - b.wants || other(a) - other(b))
    let y = low
    for (const e of ends) {
      e.y = Math.max(e.wants, y)
      y = e.y + gap
    }
    let top = high
    for (const e of ends.toReversed()) {
      e.y = Math.min(e.y, top)
      top = e.y - gap
    }
  }
  // two boxes beside each other with one arrow between them: it is straight
  for (const [way, { start, end }] of endsOf) {
    if (way.by === 'around' || Math.abs(way.a.column - way.b.column) !== 1) continue
    const alone = (box: PlacedBox, e: End, id: string) => !pieces.has(id) && sides.get(`${box.id}\n${(way.by === 'right') === e.isStart ? 'right' : 'left'}`)!.length === 1
    const [low, high] = [Math.max(way.a.y, way.b.y) + PORT_EDGE, Math.min(bottom(way.a), bottom(way.b)) - PORT_EDGE]
    const [freeA, freeB] = [alone(way.a, start, way.arrow.from), alone(way.b, end, way.arrow.to)]
    if (freeA && freeB && low <= high) start.y = end.y = clamp(way.a.height <= way.b.height ? middle(way.a) : middle(way.b), low, high)
    else if (freeA && start.y !== end.y && end.y >= way.a.y + PORT_EDGE && end.y <= bottom(way.a) - PORT_EDGE) start.y = end.y
    else if (freeB && start.y !== end.y && start.y >= way.b.y + PORT_EDGE && start.y <= bottom(way.b) - PORT_EDGE) end.y = start.y
  }

  // ── the lines ─────────────────────────────────────────────────────────────
  const passed: Array<{ y: number; from: number; to: number }> = []
  const spans = (column: number) => boxes.filter((b) => b.column === column).map((b) => [b.y - PASS_PAD, bottom(b) + PASS_PAD] as const)
  /** The height at which a line can pass the columns between two others, the one with the shortest way. */
  const passAt = (first: number, last: number, ya: number, yb: number): number => {
    const [from, to] = [edges[first]!.left, edges[last]!.right]
    const closed = Array.from({ length: last - first + 1 }, (_, i) => spans(first + i)).flat().sort((a, b) => a[0] - b[0])
    const isFree = (y: number) => closed.every(([low, high]) => y <= low || y >= high) && passed.every((p) => p.to <= from || p.from >= to || Math.abs(p.y - y) >= LANE - 1)
    const cost = (y: number) => Math.abs(y - ya) + Math.abs(y - yb)
    let best: number | null = null
    const look = (y: number) => {
      if ((best === null || cost(y) < cost(best)) && isFree(y)) best = y
    }
    look(ya)
    look(yb)
    look((ya + yb) / 2)
    for (const [low, high] of closed) for (let lane = 0; lane < 12; lane++) {
      look(low - lane * LANE)
      look(high + lane * LANE)
    }
    // above everything there is always room
    const top = Math.min(...boxes.map((b) => b.y)) - PASS_PAD
    for (let lane = 0; best === null; lane++) look(top - lane * LANE)
    passed.push({ y: best, from, to })
    return best
  }
  /** The other way of a pair of arrows that go down between the same two boxes. */
  const downs = Map.groupBy(ways.filter((w) => w.by === 'down'), (w) => [w.a.id, w.b.id].sort().join('\n'))
  // the short ones first: the others find their way around them
  const lines = new Map<Way, Point[]>()
  for (const way of [...ways].sort((p, q) => Math.abs(p.a.column - p.b.column) - Math.abs(q.a.column - q.b.column))) {
    const { a, b, by } = way
    if (by === 'down') {
      const pair = downs.get([a.id, b.id].sort().join('\n'))!
      const [left, end] = [Math.max(a.x, b.x), Math.min(right(a), right(b))]
      const x = (left + end) / 2 + (pair.indexOf(way) - (pair.length - 1) / 2) * PORT_GAP
      lines.set(way, a.y < b.y ? [[x, bottom(a)], [x, b.y]] : [[x, a.y], [x, bottom(b)]])
      continue
    }
    const { start, end } = endsOf.get(way)!
    const [ya, yb] = [start.y, end.y]
    if (by === 'around') {
      const out = edges[a.column]!.right
      const reach = out + Math.min(spacing.gutter / 2 - 8, 22 + Math.abs(yb - ya) * 0.06)
      lines.set(way, [[right(a), ya], [out, ya], [reach, ya], [reach, yb], [out, yb], [right(b), yb]])
      continue
    }
    const isRight = by === 'right'
    const [xa, xb] = isRight ? [right(a), b.x] : [a.x, right(b)]
    const points: Point[] = [[xa, ya]]
    const [first, last] = isRight ? [a.column + 1, b.column - 1] : [b.column + 1, a.column - 1]
    const outA = isRight ? edges[a.column]!.right : edges[a.column]!.left
    const inB = isRight ? edges[b.column]!.left : edges[b.column]!.right
    if (outA !== xa) points.push([outA, ya])
    if (first <= last) {
      const y = passAt(first, last, ya, yb)
      points.push(isRight ? [edges[first]!.left, y] : [edges[last]!.right, y], isRight ? [edges[last]!.right, y] : [edges[first]!.left, y])
    }
    if (inB !== xb) points.push([inB, yb])
    points.push([xb, yb])
    lines.set(way, points)
  }
  // what passes above everything makes the picture higher
  const top = Math.min(spacing.margin, ...[...lines.values()].flat().map(([, y]) => y))
  const down = spacing.margin - top
  if (down > 0) {
    for (const b of [...boxes, ...inside]) b.y += down
    for (const [way, points] of lines) lines.set(way, points.map(([x, y]) => [x, y + down] as const))
  }

  // ── their words ───────────────────────────────────────────────────────────
  const drawn = [...lines.values()].map((line) => {
    const points = sampled(line)
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)]
    const [x, y] = [Math.min(...xs) - 1, Math.min(...ys) - 1]
    return { points, all: { x, y, width: Math.max(...xs) + 1 - x, height: Math.max(...ys) + 1 - y } }
  })
  const words: Rect[] = []
  const room = [...boxes].map((b) => grown(b, 3))
  const isFree = (r: Rect) => r.x >= 2 && r.y >= 2 && !room.some((b) => overlaps(b, r)) && !words.some((w) => overlaps(grown(w, 3), r)) && !drawn.some(({ points, all }) => overlaps(all, r) && points.some((p, i) => i > 0 && crosses(points[i - 1]!, p, r)))
  const placedArrows = ways.map((way): PlacedArrow => {
    const { arrow } = way
    const points = lines.get(way)!
    const at = arrow.words && placesOf(points, arrow.words).find(isFree)
    if (at) words.push(at)
    return { from: arrow.from, to: arrow.to, points, words: at || null }
  })
  const all = [...lines.values()].flat()
  return {
    width: Math.max(placed.width, ...all.map(([x]) => x + spacing.margin / 2), ...words.map((w) => right(w) + spacing.margin / 2)),
    height: Math.max(placed.height + Math.max(0, down), ...all.map(([, y]) => y + spacing.margin), ...words.map((w) => bottom(w) + spacing.margin / 2)),
    boxes,
    inside,
    arrows: placedArrows,
  }
}

// ── lines ───────────────────────────────────────────────────────────────────

const round = (n: number) => Math.round(n * 10) / 10

/** The line as SVG draws it: straight where two points are level or below each other, else a bend that leaves and arrives level. */
export function pathOf(points: readonly Point[]): string {
  return points
    .map(([x, y], i) => {
      if (i === 0) return `M${round(x)} ${round(y)}`
      const [px, py] = points[i - 1]!
      if (px === x || py === y) return isTurn(points, i) ? '' : `L${round(x)} ${round(y)}`
      const half = (px + x) / 2
      return `C${round(half)} ${round(py)} ${round(half)} ${round(y)} ${round(x)} ${round(y)}`
    })
    .join('') + around(points)
}
/** The three pieces around the outside of a column are one bow. */
const isAround = (points: readonly Point[]): boolean => points.length === 6 && points[2]![0] === points[3]![0]
const isTurn = (points: readonly Point[], i: number): boolean => isAround(points) && i >= 2
function around(points: readonly Point[]): string {
  if (!isAround(points)) return ''
  const [, a, out, , b, end] = points as [Point, Point, Point, Point, Point, Point]
  // the bow reaches three quarters of the way to its two handles
  const handle = a[0] + (out[0] - a[0]) / 0.75
  return `C${round(handle)} ${round(a[1])} ${round(handle)} ${round(b[1])} ${round(b[0])} ${round(b[1])}L${round(end[0])} ${round(end[1])}`
}

/** Points on the line, close enough to say what it covers. */
export function sampled(points: readonly Point[]): Point[] {
  const out: Point[] = [points[0]!]
  const bend = ([ax, ay]: Point, [bx, by]: Point, handle: number, other: number) => {
    for (let s = 1; s <= 12; s++) {
      const t = s / 12
      const u = 1 - t
      out.push([u ** 3 * ax + 3 * u * u * t * handle + 3 * u * t * t * other + t ** 3 * bx, u ** 3 * ay + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * by])
    }
  }
  if (isAround(points)) {
    const [, a, reach, , b, end] = points as [Point, Point, Point, Point, Point, Point]
    const handle = a[0] + (reach[0] - a[0]) / 0.75
    out.push(a)
    bend(a, b, handle, handle)
    out.push(end)
    return out
  }
  points.forEach((p, i) => {
    if (i === 0) return
    const q = points[i - 1]!
    if (q[0] === p[0] || q[1] === p[1]) out.push(p)
    else bend(q, p, (q[0] + p[0]) / 2, (q[0] + p[0]) / 2)
  })
  return out
}

/** The head of an arrow at the end of its line. */
export function headOf(points: readonly Point[], size = 9): string {
  const [x, y] = points.at(-1)!
  const [px, py] = points.findLast((p) => p[0] !== x || p[1] !== y)!
  const wide = size * 0.55
  if (px === x) {
    const back = py < y ? -size : size
    return `M${round(x)} ${round(y)}l${-round(wide)} ${back}h${round(2 * wide)}z`
  }
  const back = px < x ? -size : size
  return `M${round(x)} ${round(y)}l${back} ${-round(wide)}v${round(2 * wide)}z`
}

/** Where the words of a line could stand, the best place first. */
function placesOf(points: readonly Point[], { width, height }: { width: number; height: number }): Rect[] {
  const [start, end] = [points[0]!, points.at(-1)!]
  const before = points.at(-2)!
  const at = (x: number, y: number): Rect => ({ x, y, width, height })
  if (points.length === 2 && start[0] === end[0]) {
    const y = (start[1] + end[1]) / 2 - height / 2
    return [at(start[0] + 8, y), at(start[0] - 8 - width, y)]
  }
  const out: Rect[] = []
  const beside = (x: number, y: number) => out.push(at(x, y - height - 4), at(x, y + 4))
  if (points.length === 2 && start[1] === end[1]) beside((start[0] + end[0]) / 2 - width / 2, start[1])
  // before the head, and after the start
  const back = before[0] < end[0] || isAround(points)
  beside(isAround(points) ? end[0] + 14 : back ? end[0] - 14 - width : end[0] + 14, end[1])
  const next = points[1]!
  beside(next[0] >= start[0] ? start[0] + 8 : start[0] - 8 - width, start[1])
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1]!, points[i]!]
    if (p[1] === q[1] && Math.abs(p[0] - q[0]) > width) beside((p[0] + q[0]) / 2 - width / 2, p[1])
  }
  // anywhere along it, from the middle outward
  const along = sampled(points)
  const mid = (along.length - 1) / 2
  for (const [x, y] of along.toSorted((a, b) => Math.abs(along.indexOf(a) - mid) - Math.abs(along.indexOf(b) - mid))) {
    beside(x - width / 2, y)
    out.push(at(x + 7, y - height / 2), at(x - 7 - width, y - height / 2))
  }
  return out
}

export const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by })
export const overlaps = (a: Rect, b: Rect): boolean => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a)
/** Whether a straight piece touches a box. */
export function crosses([ax, ay]: Point, [bx, by]: Point, r: Rect): boolean {
  let [from, to] = [0, 1]
  for (const [start, delta, low, high] of [[ax, bx - ax, r.x, right(r)], [ay, by - ay, r.y, bottom(r)]] as const) {
    if (delta === 0) {
      if (start <= low || start >= high) return false
      continue
    }
    const [p, q] = [(low - start) / delta, (high - start) / delta]
    from = Math.max(from, Math.min(p, q))
    to = Math.min(to, Math.max(p, q))
  }
  return from < to
}
