/**
 * Where the boxes and the lines of a map of connections stand (LNK-2), without a browser.
 *
 * - Three fixed columns: where it comes from (knowledge, feedback), the work from the requirement to the pull request, and what proves
 *   it (tests, code). A kind never changes its column, so nothing jumps when something is linked. In a column the kinds stand in the
 *   order of the work, and each kind in the order of the answer.
 * - No box of another column stands beside the thing itself, so its lines leave it to the left and to the right.
 * - A line runs straight down inside a column, or has one bend where that way is free. Else it goes through the gutter between two columns
 *   and has two; from the first column to the last it goes between two boxes of the middle one. A line never runs through a box, and two
 *   lines that have nothing in common never lie on each other.
 */
import type { ConnectionKind } from '@nexgile/platform-client'

export const COLUMN_OF: Readonly<Record<ConnectionKind, 0 | 1 | 2>> = {
  knowledge: 0, source: 0, theme: 0, feedback: 0,
  feature: 1, spec: 1, page: 1, requirement: 1, criterion: 1, design: 1, work_item: 1, pull_request: 1,
  test: 2, code: 2,
}
/** The order in a column, from top to bottom. */
export const KIND_ORDER: readonly ConnectionKind[] = ['knowledge', 'source', 'theme', 'feedback', 'feature', 'spec', 'page', 'requirement', 'criterion', 'design', 'work_item', 'pull_request', 'test', 'code']

export const BOX_HEIGHT = 58
export const BOX_WIDTH = { min: 150, max: 230 } as const
export const MAP_MARGIN = 16
/** Between two boxes of one kind, and between two kinds. */
export const ROW_GAP = { same: 18, other: 42 } as const
/** Between two lines beside each other, and between a line and a box. */
export const LANE_PX = 6
const GUTTER_PAD = 9
/** More lines beside each other than this lie on each other: only a map with very many unfolded things gets there. */
const LANES_MAX = 30
/** In a gutter a line of the left column runs a little above the middle of its box, one of the right column a little below: two boxes at one height are told apart. */
const PORT = 5

export interface MapThing {
  id: string
  kind: ConnectionKind
}
export interface MapTie {
  from: string
  to: string
}
export interface PlacedBox extends MapThing {
  column: 0 | 1 | 2
  x: number
  y: number
  width: number
  height: number
}
export type Point = readonly [x: number, y: number]
export interface PlacedLine extends MapTie {
  points: readonly Point[]
}
export interface MapLayout {
  width: number
  height: number
  boxes: PlacedBox[]
  lines: PlacedLine[]
}

const middleY = (b: PlacedBox) => b.y + b.height / 2
const middleX = (b: PlacedBox) => b.x + b.width / 2
const bottom = (b: PlacedBox) => b.y + b.height

/** The boxes of each column, from top to bottom, without their places from left to right. */
function stack(things: readonly MapThing[], startId: string): PlacedBox[] {
  const box = (thing: MapThing, y: number): PlacedBox => ({ id: thing.id, kind: thing.kind, column: COLUMN_OF[thing.kind], x: 0, y, width: 0, height: BOX_HEIGHT })
  const columns = ([0, 1, 2] as const).map((column) =>
    things.map((thing, at) => ({ thing, at })).filter(({ thing }) => COLUMN_OF[thing.kind] === column)
      .sort((a, b) => KIND_ORDER.indexOf(a.thing.kind) - KIND_ORDER.indexOf(b.thing.kind) || a.at - b.at)
      .map(({ thing }) => thing))
  const start = things.find((thing) => thing.id === startId)
  const own = start ? COLUMN_OF[start.kind] : 1
  const row = BOX_HEIGHT + ROW_GAP.other
  const place = (column: readonly MapThing[], from: number, keepClear: PlacedBox | null): PlacedBox[] => {
    const placed: PlacedBox[] = []
    let y = from
    column.forEach((thing, i) => {
      const before = column[i - 1]
      if (before) y += BOX_HEIGHT + (before.kind === thing.kind ? ROW_GAP.same : ROW_GAP.other)
      if (keepClear && y < bottom(keepClear) + ROW_GAP.same && y + BOX_HEIGHT > keepClear.y - ROW_GAP.same) y = bottom(keepClear) + ROW_GAP.other
      placed.push(box(thing, y))
    })
    return placed
  }
  // what it comes from stands above it: the thing itself begins one row lower
  const isUnder = own === 1 && columns[0]!.length > 0 && columns[1]![0]?.id === startId
  const first = place(columns[own]!, MAP_MARGIN + (isUnder ? row : 0), null)
  const at = first.find((b) => b.id === startId) ?? null
  const besides = ([0, 1, 2] as const).filter((column) => column !== own).flatMap((column) => {
    // the first column begins at the top; what follows from the thing begins below it
    const from = column === 0 ? MAP_MARGIN : at ? Math.max(MAP_MARGIN, at.y) : MAP_MARGIN
    return place(columns[column]!, from, at)
  })
  return [...first, ...besides]
}

/** The pieces of lines that are drawn already, to see that a new one does not lie on one of another box. */
class Drawn {
  private readonly pieces: { isFlat: boolean; at: number; from: number; to: number; ends: ReadonlySet<string> }[] = []
  /** Whether nothing of a line between other boxes lies there. */
  isFree(points: readonly Point[], tie: MapTie): boolean {
    return pairs(points).every(([a, b]) => {
      const isFlat = a[1] === b[1]
      const [at, from, to] = isFlat ? [a[1], Math.min(a[0], b[0]), Math.max(a[0], b[0])] : [a[0], Math.min(a[1], b[1]), Math.max(a[1], b[1])]
      return this.pieces.every((p) => p.isFlat !== isFlat || Math.abs(p.at - at) >= 2 || p.to <= from || p.from >= to || p.ends.has(tie.from) || p.ends.has(tie.to))
    })
  }
  add(points: readonly Point[], tie: MapTie): void {
    for (const [a, b] of pairs(points)) {
      const isFlat = a[1] === b[1]
      this.pieces.push(isFlat ? { isFlat, at: a[1], from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]), ends: new Set([tie.from, tie.to]) } : { isFlat, at: a[0], from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]), ends: new Set([tie.from, tie.to]) })
    }
  }
}

export const pairs = (points: readonly Point[]): [Point, Point][] => points.slice(1).map((point, i) => [points[i]!, point])

/** Whether a line passes through a box, its two ends left out. */
export function hits(points: readonly Point[], boxes: readonly PlacedBox[], tie: MapTie): boolean {
  return boxes.some((b) => {
    const isEnd = b.id === tie.from || b.id === tie.to
    return pairs(points).some(([p, q]) => {
      const [left, right] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])]
      const [top, low] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])]
      return isEnd ? right > b.x && left < b.x + b.width && low > b.y && top < bottom(b) : right >= b.x - 2 && left <= b.x + b.width + 2 && low >= b.y - 2 && top <= bottom(b) + 2
    })
  })
}

interface Way {
  tie: MapTie
  a: PlacedBox
  b: PlacedBox
}

/** Lines beside each other in a gutter: all lines of one box share one, those of two boxes only where they do not meet. */
function lanesOf(ways: readonly { hub: string; from: number; to: number }[]): Map<string, number> {
  const spans = new Map<string, { hub: string; from: number; to: number }>()
  for (const way of ways) {
    const known = spans.get(way.hub)
    spans.set(way.hub, known ? { hub: way.hub, from: Math.min(known.from, way.from), to: Math.max(known.to, way.to) } : { ...way })
  }
  const lanes: number[] = []
  const result = new Map<string, number>()
  for (const span of [...spans.values()].sort((x, y) => x.from - y.from || x.to - y.to)) {
    let lane = lanes.findIndex((end) => end < span.from - 2)
    if (lane === -1) lane = lanes.length
    lanes[lane] = Math.max(lanes[lane] ?? 0, span.to)
    result.set(span.hub, lane)
  }
  return result
}

/** The heights at which a line can cross the middle column, the nearest to `wanted` first. */
function crossing(column: readonly PlacedBox[], wanted: number): number {
  const sorted = [...column].sort((x, y) => x.y - y.y)
  const isFree = (y: number) => sorted.every((b) => y < b.y - 4 || y > bottom(b) + 4)
  if (isFree(wanted)) return wanted
  const gaps = sorted.flatMap((b, i) => {
    const next = sorted[i + 1]
    return next ? [(bottom(b) + next.y) / 2] : [bottom(b) + ROW_GAP.same / 2]
  })
  if (sorted[0]) gaps.push(Math.max(4, sorted[0].y - ROW_GAP.same / 2))
  return gaps.filter(isFree).sort((x, y) => Math.abs(x - wanted) - Math.abs(y - wanted))[0] ?? wanted
}

/** `things` holds each box once, the start among them; a tie to a box that is not there is left out. `width` is what the map has. */
export function layoutMap({ things, ties, start, width }: { things: readonly MapThing[]; ties: readonly MapTie[]; start: string; width: number }): MapLayout {
  const boxes = stack(things, start)
  const byId = new Map(boxes.map((b) => [b.id, b]))
  const seen = new Set<string>()
  const ways: Way[] = ties.flatMap((tie) => {
    const [a, b] = [byId.get(tie.from), byId.get(tie.to)]
    const pair = [tie.from, tie.to].sort().join('\n')
    if (!a || !b || a === b || seen.has(pair)) return []
    seen.add(pair)
    return [{ tie, a, b }]
  })
  const columns = ([0, 1, 2] as const).map((column) => boxes.filter((b) => b.column === column))
  const isBeside = (a: PlacedBox, b: PlacedBox) => a.column === b.column && columns[a.column]!.every((c) => c === a || c === b || c.y < Math.min(a.y, b.y) || c.y > Math.max(a.y, b.y))

  // which gutter each line needs, and beside how many others: the columns are as far apart as that takes
  const degree = new Map<string, number>()
  for (const { a, b } of ways) for (const id of [a.id, b.id]) degree.set(id, (degree.get(id) ?? 0) + (id === start ? 1000 : 1))
  const hubOf = (a: PlacedBox, b: PlacedBox) => ((degree.get(a.id) ?? 0) >= (degree.get(b.id) ?? 0) ? a.id : b.id)
  const cross = new Map<Way, number>()
  const inGutter: { hub: string; from: number; to: number }[][] = [[], [], []]
  for (const way of ways) {
    const { a, b } = way
    const [left, right] = a.column <= b.column ? [a, b] : [b, a]
    if (left.column === right.column) {
      if (!isBeside(a, b)) inGutter[left.column]!.push({ hub: hubOf(a, b), from: Math.min(middleY(a), middleY(b)) - PORT, to: Math.max(middleY(a), middleY(b)) - PORT })
      continue
    }
    const [out, into] = [middleY(left) - PORT, middleY(right) + PORT]
    if (right.column - left.column === 1) {
      inGutter[left.column]!.push({ hub: hubOf(a, b), from: Math.min(out, into), to: Math.max(out, into) })
      continue
    }
    const at = crossing(columns[1]!, out)
    cross.set(way, at)
    inGutter[0]!.push({ hub: left.id, from: Math.min(out, at), to: Math.max(out, at) })
    inGutter[1]!.push({ hub: right.id, from: Math.min(at, into), to: Math.max(at, into) })
  }
  const lanes = inGutter.map(lanesOf)
  const laneCount = lanes.map((lane) => Math.min(LANES_MAX, Math.max(0, ...[...lane.values()].map((n) => n + 1))))
  const gutters = laneCount.map((count, i) => (i === 2 && count === 0 ? 0 : GUTTER_PAD * 2 + Math.max(0, count - 1) * LANE_PX))
  const boxWidth = Math.floor(Math.min(BOX_WIDTH.max, Math.max(BOX_WIDTH.min, (width - 2 * MAP_MARGIN - gutters[0]! - gutters[1]! - gutters[2]!) / 3)))
  const lefts = [MAP_MARGIN, MAP_MARGIN + boxWidth + gutters[0]!, MAP_MARGIN + 2 * boxWidth + gutters[0]! + gutters[1]!]
  for (const b of boxes) Object.assign(b, { x: lefts[b.column], width: boxWidth })
  const laneX = (gutter: number, hub: string) => lefts[gutter]! + boxWidth + GUTTER_PAD + ((lanes[gutter]!.get(hub) ?? 0) % LANES_MAX) * LANE_PX

  const drawn = new Drawn()
  const lines = new Map<Way, readonly Point[]>()
  const keep = (way: Way, points: readonly Point[]) => {
    drawn.add(points, way.tie)
    lines.set(way, points)
  }
  // the ways with no bend first, then those with one, then the rest: a short way is not given up for a long one
  for (const way of ways) {
    const { a, b } = way
    if (isBeside(a, b)) {
      const [upper, lower] = a.y < b.y ? [a, b] : [b, a]
      keep(way, [[middleX(upper), bottom(upper)], [middleX(lower), lower.y]])
    }
  }
  const nearest = (way: Way) => Math.abs(middleY(way.a) - middleY(way.b))
  for (const way of ways.filter((w) => !lines.has(w) && Math.abs(w.a.column - w.b.column) === 1).sort((x, y) => nearest(x) - nearest(y))) {
    const { a, b } = way
    if (middleY(a) === middleY(b)) {
      const [left, right] = a.column < b.column ? [a, b] : [b, a]
      const points: Point[] = [[left.x + boxWidth, middleY(a)], [right.x, middleY(a)]]
      if (drawn.isFree(points, way.tie)) keep(way, points)
      continue
    }
    // out of the side of one, and into the other from above or below; first out of the thing itself
    for (const [side, end] of a.id === start || b.id !== start ? [[a, b], [b, a]] as const : [[b, a], [a, b]] as const) {
      const [y, x] = [middleY(side), middleX(end)]
      const points: Point[] = [[side.column < end.column ? side.x + boxWidth : side.x, y], [x, y], [x, y < end.y ? end.y : bottom(end)]]
      if (y > end.y && y < bottom(end)) continue
      if (hits(points, boxes, way.tie) || !drawn.isFree(points, way.tie)) continue
      keep(way, points)
      break
    }
  }
  for (const way of ways) {
    if (lines.has(way)) continue
    const { a, b } = way
    const hub = hubOf(a, b)
    const [left, right] = a.column <= b.column ? [a, b] : [b, a]
    if (left.column === right.column) {
      const [side, x] = [left.x + boxWidth, laneX(left.column, hub)]
      const [from, to] = a.y < b.y ? [a, b] : [b, a]
      keep(way, [[side, middleY(from) - PORT], [x, middleY(from) - PORT], [x, middleY(to) - PORT], [side, middleY(to) - PORT]])
      continue
    }
    const [out, into] = [middleY(left) - PORT, middleY(right) + PORT]
    const at = cross.get(way)
    if (at === undefined) {
      const x = laneX(left.column, hub)
      keep(way, [[left.x + boxWidth, out], [x, out], [x, into], [right.x, into]])
      continue
    }
    const [first, second] = [laneX(0, left.id), laneX(1, right.id)]
    keep(way, [[left.x + boxWidth, out], [first, out], [first, at], [second, at], [second, into], [right.x, into]])
  }
  return {
    width: lefts[2]! + boxWidth + gutters[2]! + MAP_MARGIN,
    height: Math.max(0, ...boxes.map(bottom), ...[...lines.values()].flatMap((points) => points.map(([, y]) => y))) + MAP_MARGIN,
    boxes: boxes.sort((x, y) => x.column - y.column || x.y - y.y),
    lines: ways.map((way) => ({ ...way.tie, points: lines.get(way)! })),
  }
}

/** The line as the path of an SVG, its bends a little round. */
export function linePath(points: readonly Point[], radius = 5): string {
  return points
    .map((point, i) => {
      const [before, after] = [points[i - 1], points[i + 1]]
      if (!before) return `M${point[0]} ${point[1]}`
      if (!after) return `L${point[0]} ${point[1]}`
      const cut = (to: Point): Point => {
        const [dx, dy] = [to[0] - point[0], to[1] - point[1]]
        const length = Math.hypot(dx, dy)
        const by = length === 0 ? 0 : Math.min(radius, length / 2) / length
        return [point[0] + dx * by, point[1] + dy * by]
      }
      const [from, to] = [cut(before), cut(after)]
      return `L${from[0]} ${from[1]}Q${point[0]} ${point[1]} ${to[0]} ${to[1]}`
    })
    .join('')
}

// ── the keys ────────────────────────────────────────────────────────────────

export type MapKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'
export const isMapKey = (key: string): key is MapKey => ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)

/**
 * The box that an arrow key leads to: up and down through the column, left and right along a line of this box to the next column, or, when
 * no line goes there, to the box that stands nearest. So every box can be reached. Null at the edge.
 */
export function nextBox(layout: Pick<MapLayout, 'boxes' | 'lines'>, from: string, key: MapKey): string | null {
  const at = layout.boxes.find((b) => b.id === from)
  if (!at) return layout.boxes[0]?.id ?? null
  const column = layout.boxes.filter((b) => b.column === at.column)
  const i = column.indexOf(at)
  if (key === 'Home') return column[0] === at ? null : column[0]!.id
  if (key === 'End') return column.at(-1) === at ? null : column.at(-1)!.id
  if (key === 'ArrowUp' || key === 'ArrowDown') return column[i + (key === 'ArrowUp' ? -1 : 1)]?.id ?? null
  const isLeft = key === 'ArrowLeft'
  const that = layout.boxes.filter((b) => (isLeft ? b.column < at.column : b.column > at.column))
  if (that.length === 0) return null
  const tied = new Set(layout.lines.flatMap((l) => (l.from === from ? [l.to] : l.to === from ? [l.from] : [])))
  const along = that.filter((b) => tied.has(b.id))
  const next = isLeft ? Math.max(...that.map((b) => b.column)) : Math.min(...that.map((b) => b.column))
  const choices = along.length > 0 ? along : that.filter((b) => b.column === next)
  return choices.reduce((best, b) => (Math.abs(b.y - at.y) < Math.abs(best.y - at.y) ? b : best)).id
}
