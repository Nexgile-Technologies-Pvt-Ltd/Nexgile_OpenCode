/**
 * What is drawn of the company map, and where (GRF-1). It knows boxes, lines and groups, and nothing of entries: whoever shows the map gives
 * the words in the language of the reader. Pure.
 */
import type { Edges, Point } from '../stage/camera.ts'
import { arrange, BOX, CELL, type Place } from './arrange.ts'
import type { IconName } from './icons.ts'

/** `draft`: nobody has approved it yet, so its border is broken. `outdated`: it was approved and does not hold any more. */
export type MapState = 'plain' | 'draft' | 'outdated'
export interface MapBox {
  key: string
  icon: IconName
  title: string
  /** The line below it: where it stands, or what it is. */
  under: string
  state: MapState
  /** What is in it, for whoever comes closer. */
  rows?: readonly string[]
  /** It stands for so many others: a folded group. */
  holds?: number
  /** The person who looks at it has changed it, and nobody else sees that yet. */
  isMine?: boolean
  /** Which of the colours of `MapLook.hues` it has at its side, such as that of its area. The colour says nothing that no word says. */
  hue?: number
}
export interface MapLine {
  key: string
  from: string
  to: string
  /** What stands on it. */
  word?: string
  state: MapState
  /** Thin and without an end: a number, a word or a part. */
  isQuiet?: boolean
  nth: number
  of: number
  /** It stands for so many lines, and is as strong. */
  count?: number
}
/** Boxes that stand together, in a frame with a name. */
export interface MapGroup {
  key: string
  title: string
  /** Beside its name: how many are in it. */
  note?: string
  boxes: readonly string[]
  hue?: number
}
/** What is said of many at once, in the language of the reader. */
export interface ManyWords {
  /** "and 41 more" */
  more(count: number): string
  /** "41 links" */
  lines(count: number): string
}
export interface MapInput {
  boxes: readonly MapBox[]
  lines: readonly MapLine[]
  /** Left out or empty: no frames. Every box that is in none stands by itself. */
  groups?: readonly MapGroup[]
  /** Where the boxes stood before: the middle of each, in a group counted from a corner of its own. Of a group (`x`): the how manieth it is, so that no group jumps when one becomes larger. */
  places?: ReadonlyMap<string, Place>
  wide?: number
  words?: ManyWords
  /** Where lines end at a box, counted from its middle, when they do not go to the middle (`near.ts`). */
  gates?: ReadonlyMap<string, Point>
}

export interface SceneBox extends MapBox, Point {
  width: number
  height: number
  /** So high may it become when somebody comes closer: then it still touches no other one. */
  most: number
  /** How many lines end at it. */
  lines: number
  group: string | null
  /** From where its place is counted: `places` has what is left without it. */
  from: Point
  gate?: Point
}
export interface SceneLine extends MapLine {
  a: SceneBox
  b: SceneBox
}
export interface SceneGroup extends MapGroup {
  left: number
  top: number
  width: number
  height: number
}
export interface Scene {
  boxes: SceneBox[]
  lines: SceneLine[]
  groups: SceneGroup[]
  /** Around everything. */
  edges: Edges
  box: ReadonlyMap<string, SceneBox>
  /** The places as they are to be kept: `MapInput.places` with everything that is new. */
  places: Map<string, Place>
  words?: ManyWords | undefined
  /** Each box stands for many others: somebody looks at it from far away (`far.ts`). */
  isFar?: boolean
}

/** What a box may grow to, and what stays free between two of them then. */
const MOST = 96
const FREE = 14
/** Inside the frame of a group, and its name above. */
export const PAD = 36
const NAME = 34
export const BETWEEN = 72
/** A group with one box in a row still has room for its name. */
const LEAST = 336
/** A box without a group, and a folded group, have as much room as the boxes in a group. */
const ALONE = { width: CELL.width - BETWEEN, height: CELL.height - BETWEEN }
/** What is free above the boxes of a group, for its name. */
export const ABOVE = PAD + NAME
/** With more boxes than this a picture is large: each group is put together quickly, and from far away only a part of it is drawn (`far.ts`). */
export const LARGE = 1_000
/** So many ways to put groups in rows are tried. */
const WAYS = 24

export const NOTHING: Scene = { boxes: [], lines: [], groups: [], edges: { left: 0, top: 0, right: 0, bottom: 0 }, box: new Map(), places: new Map() }

export function sceneOf({ boxes, lines, groups = [], places = new Map(), wide = 1.6, words, gates }: MapInput): Scene {
  if (boxes.length === 0) return NOTHING
  const own = new Map(boxes.map((box) => [box.key, box]))
  const grouped = new Map(groups.flatMap(({ key, boxes: inside }) => inside.flatMap((box) => (own.has(box) ? [[box, key] as const] : []))))
  const joins = lines.filter(({ from, to }) => from !== to && own.has(from) && own.has(to)).map(({ from, to, isQuiet }) => ({ from, to, weight: isQuiet ? 1.5 : 1 }))
  const kept = new Map<string, Place>()
  const spots = new Map<string, Place>()
  const origins = new Map<string, Point>()
  const frames: SceneGroup[] = []
  const isLarge = boxes.length > LARGE
  if (groups.length === 0) {
    for (const [key, place] of arrange([...own.keys()], joins, { kept: of(own.keys(), places), wide, isLarge })) {
      kept.set(key, place)
      spots.set(key, place)
    }
  } else {
    const blocks: Block[] = groups.flatMap((group): Block[] => {
      const inside = group.boxes.filter((box) => own.has(box))
      if (inside.length === 0) return []
      const here = new Set(inside)
      const local = arrange(inside, joins.filter(({ from, to }) => here.has(from) && here.has(to)), { kept: of(inside, places), wide, isLarge })
      for (const [key, place] of local) kept.set(key, place)
      const { left, top, right, bottom } = around([...local.values()])
      const more = Math.max(LEAST - (right - left + 2 * PAD), 0)
      return [{ key: group.key, group, local, left: left - PAD - more / 2, top: top - PAD - NAME, width: right - left + 2 * PAD + more, height: bottom - top + 2 * PAD + NAME }]
    })
    const alone = boxes.filter(({ key }) => !grouped.has(key)).map(({ key }): Block => ({ key, group: null, local: new Map([[key, { x: 0, y: 0 }]]), left: -ALONE.width / 2, top: -ALONE.height / 2, ...ALONE }))
    packed([...blocks, ...alone], joins, grouped, places, wide).forEach(({ block, x, y }, nth) => {
      kept.set(block.key, { x: nth, y: 0 })
      for (const [key, spot] of block.local) {
        spots.set(key, { x: spot.x - block.left + x, y: spot.y - block.top + y })
        origins.set(key, { x: x - block.left, y: y - block.top })
      }
      if (block.group) frames.push({ ...block.group, left: x, top: y, width: block.width, height: block.height })
    })
  }
  const ends = new Map<string, number>()
  for (const { from, to } of joins) for (const key of [from, to]) ends.set(key, (ends.get(key) ?? 0) + 1)
  const placed = boxes.map((box): SceneBox => ({ ...box, ...spots.get(box.key)!, width: BOX.width, height: BOX.height, most: MOST, lines: ends.get(box.key) ?? 0, group: grouped.get(box.key) ?? null, from: origins.get(box.key) ?? { x: 0, y: 0 }, ...(gates?.has(box.key) && { gate: gates.get(box.key)! }) }))
  grown(placed)
  const box = new Map(placed.map((one) => [one.key, one]))
  const edges = around(placed)
  for (const { left, top, width, height } of frames) Object.assign(edges, { left: Math.min(edges.left, left), top: Math.min(edges.top, top), right: Math.max(edges.right, left + width), bottom: Math.max(edges.bottom, top + height) })
  return { boxes: placed, lines: lines.flatMap((line) => (box.has(line.from) && box.has(line.to) ? [{ ...line, a: box.get(line.from)!, b: box.get(line.to)! }] : [])), groups: frames, edges, box, places: kept, words }
}

const of = (keys: Iterable<string>, places: ReadonlyMap<string, Place>): Map<string, Place> => new Map([...keys].flatMap((key) => (places.has(key) ? [[key, places.get(key)!] as const] : [])))
function around(spots: readonly Place[]): Edges {
  const edges = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const { x, y } of spots) {
    edges.left = Math.min(edges.left, x - BOX.width / 2)
    edges.right = Math.max(edges.right, x + BOX.width / 2)
    edges.top = Math.min(edges.top, y - BOX.height / 2)
    edges.bottom = Math.max(edges.bottom, y + BOX.height / 2)
  }
  return edges
}

/** How high each box may become: two that stand one above the other share the room between them. */
function grown(boxes: readonly SceneBox[]): void {
  const sorted = [...boxes].sort((a, b) => a.y - b.y)
  sorted.forEach((box, i) => {
    for (let j = i + 1; j < sorted.length && sorted[j]!.y - box.y < MOST + FREE; j++) {
      const other = sorted[j]!
      if (Math.abs(other.x - box.x) >= (box.width + other.width) / 2) continue
      const most = Math.max(other.y - box.y - FREE, BOX.height)
      box.most = Math.min(box.most, most)
      other.most = Math.min(other.most, most)
    }
  })
}

interface Block {
  key: string
  group: MapGroup | null
  local: Map<string, Place>
  left: number
  top: number
  width: number
  height: number
}
/** Groups in rows, those that were there before in their order. The others: the largest first, then always the one that has the most lines to those that stand already. */
function packed(blocks: readonly Block[], joins: readonly { from: string; to: string }[], grouped: ReadonlyMap<string, string>, places: ReadonlyMap<string, Place>, wide: number): Array<{ block: Block; x: number; y: number }> {
  const owner = (box: string): string => grouped.get(box) ?? box
  const between = new Map<string, Map<string, number>>()
  for (const { from, to } of joins) {
    const [a, b] = [owner(from), owner(to)]
    if (a === b) continue
    for (const [one, other] of [[a, b], [b, a]] as const) {
      const others = between.get(one) ?? new Map<string, number>()
      others.set(other, (others.get(other) ?? 0) + 1)
      between.set(one, others)
    }
  }
  const waiting = [...blocks].sort((a, b) => b.width * b.height - a.width * a.height || (a.key < b.key ? -1 : 1))
  const pull = new Map<string, number>()
  const order: Block[] = []
  const before = waiting.filter(({ key }) => places.has(key)).sort((a, b) => places.get(a.key)!.x - places.get(b.key)!.x)
  while (waiting.length > 0) {
    let next = before.length > 0 ? waiting.indexOf(before.shift()!) : 0
    if (!places.has(waiting[next]!.key)) waiting.forEach(({ key }, i) => {
      if ((pull.get(key) ?? 0) > (pull.get(waiting[next]!.key) ?? 0)) next = i
    })
    const [block] = waiting.splice(next, 1)
    order.push(block!)
    for (const [other, count] of between.get(block!.key) ?? []) pull.set(other, (pull.get(other) ?? 0) + count)
  }
  // the rows may be as long as it takes for the whole to have the form of the page: then it is seen from the nearest
  const [least, all] = [Math.max(...order.map(({ width }) => width)), order.reduce((sum, { width }) => sum + width + BETWEEN, 0)]
  let best: { spots: Spot[]; high: number } | null = null
  for (let way = 0; way <= WAYS; way++) {
    const spots = inRows(order, least + ((all - least) * way) / WAYS)
    const high = Math.max(...spots.map(({ block, x }) => (x + block.width) / wide), ...spots.map(({ block, y }) => y + block.height))
    if (!best || high < best.high - 1) best = { spots, high }
  }
  return best!.spots
}
interface Spot { block: Block; x: number; y: number }
function inRows(order: readonly Block[], most: number): Spot[] {
  // what fits below another one in the same row goes there, so that a small group beside a large one leaves no hole
  let [row, x, y, high] = [[] as Array<{ x: number; width: number; used: number }>, 0, 0, 0]
  return order.map((block) => {
    const column = row.find(({ width, used }) => block.width <= width && used + BETWEEN + block.height <= high)
    if (column) {
      const at = { block, x: column.x, y: y + column.used + BETWEEN }
      column.used += BETWEEN + block.height
      return at
    }
    if (x > 0 && x + block.width > most) [row, x, y, high] = [[], 0, y + high + BETWEEN, 0]
    const at = { block, x, y }
    row.push({ x, width: block.width, used: block.height })
    x += block.width + BETWEEN
    high = Math.max(high, block.height)
    return at
  })
}
