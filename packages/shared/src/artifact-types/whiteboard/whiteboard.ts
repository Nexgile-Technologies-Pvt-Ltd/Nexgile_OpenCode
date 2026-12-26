/**
 * Whiteboard artifacts (Beta) (ART-50, #283): stickies, shapes, text and frames joined by edges.
 *
 * Content: `{ nodes: [{ id, kind, x, y, w, h, text, color, frame? }], edges: [{ id, from, to, label? }] }`.
 * Edges name their nodes by id, so they stay attached however the nodes move; they are drawn
 * from the nodes' boxes each time (`edgeRoute`).
 *
 * This module holds the content's checks, the auto-layout used for boards the agent makes (no
 * two nodes overlap after it), edge routing, the agent's id-targeted edits, and the debounce that
 * turns a person's editing into at most one version per 10 s. Pure and browser-safe.
 */

import { z } from 'zod'
import { mergeById, mergeValue } from '../merge-edits.ts'

// ── Content ──────────────────────────────────────────────────────────────────

export const WHITEBOARD_NODE_KINDS = ['sticky', 'shape', 'text', 'frame'] as const
export type WhiteboardNodeKind = (typeof WHITEBOARD_NODE_KINDS)[number]

/** The sticky palette (named colours; the renderer maps them to the ART-12 tokens in light and dark). */
export const WHITEBOARD_COLORS = ['yellow', 'orange', 'pink', 'purple', 'blue', 'teal', 'green', 'gray'] as const
export type WhiteboardColor = (typeof WHITEBOARD_COLORS)[number]

export const WHITEBOARD_SHAPES = ['rect', 'roundRect', 'ellipse', 'diamond'] as const

export interface WhiteboardNode {
  id: string
  kind: WhiteboardNodeKind
  x: number
  y: number
  w: number
  h: number
  text: string
  color?: WhiteboardColor
  /** A shape node's outline (default roundRect) */
  shape?: (typeof WHITEBOARD_SHAPES)[number]
  /** The frame this node sits in (a frame's id) */
  frame?: string
}

export interface WhiteboardEdge {
  id: string
  from: string
  to: string
  label?: string
}

export interface WhiteboardContent {
  /** The board's own heading, when the agent gave one (kept, not drawn). */
  title?: string
  nodes: WhiteboardNode[]
  edges: WhiteboardEdge[]
}

export const WHITEBOARD_LIMITS = { nodes: 500, edges: 1_000, text: 2_000 } as const

/** `mine`, made on `base`, put into `theirs`: by node and edge, so nobody's notes are lost. */
export function mergeWhiteboardContents(base: WhiteboardContent, mine: WhiteboardContent, theirs: WhiteboardContent): WhiteboardContent {
  const nodes = mergeById(base.nodes, mine.nodes, theirs.nodes)
  const kept = new Set(nodes.map((node) => node.id))
  const title = mergeValue(base.title, mine.title, theirs.title)
  return {
    ...(title !== undefined ? { title } : {}),
    // A frame, or an edge's end, that the other side removed
    nodes: nodes.map((node) => {
      if (node.frame === undefined || kept.has(node.frame)) return node
      const { frame: _gone, ...rest } = node
      return rest
    }),
    edges: mergeById(base.edges, mine.edges, theirs.edges).filter((edge) => kept.has(edge.from) && kept.has(edge.to)),
  }
}

/** Default sizes by kind, used when the agent leaves w/h out. */
export const WHITEBOARD_DEFAULT_SIZE: Record<WhiteboardNodeKind, { w: number; h: number }> = {
  sticky: { w: 160, h: 120 },
  shape: { w: 180, h: 80 },
  text: { w: 220, h: 48 },
  frame: { w: 480, h: 360 },
}

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'ids are letters, digits, - and _ (at most 64)')
const coord = z.number().finite().min(-100_000).max(100_000)
const size = z.number().finite().min(8).max(20_000)

const nodeSchema = z.object({
  id,
  kind: z.enum(WHITEBOARD_NODE_KINDS),
  x: coord.default(0),
  y: coord.default(0),
  w: size.optional(),
  h: size.optional(),
  text: z.string().max(WHITEBOARD_LIMITS.text).default(''),
  color: z.enum(WHITEBOARD_COLORS).optional(),
  shape: z.enum(WHITEBOARD_SHAPES).optional(),
  frame: id.optional(),
})

const edgeSchema = z.object({ id, from: id, to: id, label: z.string().max(200).optional() })

export const whiteboardContentSchema = z.object({
  title: z.string().max(200).optional(),
  nodes: z.array(nodeSchema).max(WHITEBOARD_LIMITS.nodes),
  edges: z.array(edgeSchema).max(WHITEBOARD_LIMITS.edges).default([]),
})

export type WhiteboardParseResult = { ok: true; content: WhiteboardContent; laidOut?: boolean } | { ok: false; error: string }

/** What a node's words need to know about it. */
type Worded = Pick<WhiteboardNode, 'kind' | 'text' | 'w' | 'shape'>

/** Room left and right of a node's words: more in an ellipse and a diamond, whose corners are cut away. */
export function whiteboardTextInset(node: Omit<Worded, 'text'>): number {
  if (node.kind === 'frame') return 12
  const cut = node.kind !== 'shape' ? 0 : node.shape === 'diamond' ? 1 / 4 : node.shape === 'ellipse' ? (1 - Math.SQRT1_2) / 2 : 0
  return Math.max(10, node.w * cut)
}

/** About how high a node must be to show all its words: 18 px letters in a text, 15 px in a sticky or a shape. */
function wordsHeight(node: Worded): number {
  if (!node.text || node.kind === 'frame') return 0
  const [letter, line] = node.kind === 'text' ? [9.2, 25] : [8.6, 21]
  const lines = lineCount(node.text, Math.max(1, Math.floor((node.w - 2 * whiteboardTextInset(node)) / letter)))
  // The middle of an ellipse and of a diamond is as wide as the words only for a part of the height
  const share = node.kind !== 'shape' ? 1 : node.shape === 'diamond' ? 1 / 2 : node.shape === 'ellipse' ? Math.SQRT1_2 : 1
  return Math.ceil((lines * line) / share) + 20
}

function lineCount(text: string, perLine: number): number {
  return text.split('\n').reduce((sum, line) => {
    let [rows, used] = [1, 0]
    for (const word of line.split(' ')) {
      // Chinese, Japanese and Korean letters and pictures take the room of two others
      const length = [...word].reduce((width, letter) => width + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u.test(letter) ? 2 : 1), 0)
      if (used > 0 && used + 1 + length > perLine) [rows, used] = [rows + 1, 0]
      rows += Math.max(0, Math.ceil(length / perLine) - 1)
      used += (used > 0 ? 1 : 0) + Math.min(length, perLine)
    }
    return sum + rows
  }, 0)
}

/** The node, higher when its words need it: after its text changed. */
export function withRoomForWords<T extends WhiteboardNode>(node: T): T {
  const h = wordsHeight(node)
  return h > node.h ? { ...node, h } : node
}

/** A long text gets a wider sticky or shape before it gets a tower. */
const WIDEST_DEFAULT = 400

function withSize(node: z.output<typeof nodeSchema>): WhiteboardNode {
  const fallback = WHITEBOARD_DEFAULT_SIZE[node.kind]
  const { w: givenW, h: givenH, ...rest } = node
  let w = givenW ?? fallback.w
  if (givenW === undefined && givenH === undefined && (node.kind === 'sticky' || node.kind === 'shape')) {
    while (w < WIDEST_DEFAULT && wordsHeight({ ...rest, w }) > w * 1.25) w += 40
  }
  const sized = { ...rest, w, h: givenH ?? fallback.h }
  // A text has no border that shows it goes on: it is never lower than its words, whatever somebody asked for
  return givenH === undefined || node.kind === 'text' ? withRoomForWords(sized) : sized
}

/** A sticky colour for the guide's `tone` words (good, problem, idea …); unknown tones get none. */
export const WHITEBOARD_TONES: Record<string, WhiteboardColor> = {
  good: 'green',
  positive: 'green',
  bad: 'pink',
  problem: 'pink',
  negative: 'pink',
  idea: 'yellow',
  risk: 'orange',
  warn: 'orange',
  warning: 'orange',
  question: 'blue',
  info: 'blue',
  note: 'blue',
  action: 'purple',
  neutral: 'gray',
}

/** `layout` words the guide uses, as a layout direction. */
const LAYOUT_WORDS: Record<string, LayoutDirection> = { LR: 'LR', TB: 'TB', flow: 'LR', columns: 'LR', grid: 'LR', tree: 'TB' }

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The guide's other way to write a board: `{ title, layout, items: [...] }` where frames,
 * stickies, shapes and text are items with a `type`, connectors are items too, and `tone` names
 * a colour. Returns the `{ nodes, edges }` form (unchanged when it already is one).
 */
function fromItems(data: Json): Json {
  if (!Array.isArray(data.items) || data.nodes !== undefined) return data
  const nodes: unknown[] = []
  const edges: unknown[] = []
  for (const item of data.items as unknown[]) {
    if (!isObject(item)) {
      nodes.push(item)
      continue
    }
    const { type, label, tone, text, color, ...rest } = item
    if (type === 'connector' || type === 'edge') {
      edges.push({ id: item.id, from: item.from, to: item.to, ...(label !== undefined ? { label } : {}) })
      continue
    }
    const fromTone = typeof tone === 'string' ? WHITEBOARD_TONES[tone.toLowerCase()] : undefined
    nodes.push({
      ...rest,
      kind: type,
      text: text ?? label ?? '',
      ...(color !== undefined ? { color } : fromTone ? { color: fromTone } : {}),
    })
  }
  return { ...data, nodes, edges }
}

/**
 * Parses a board (JSON text or a value) and checks ids, edge ends and frame references. A board
 * whose nodes have no position (the agent's, as the guide asks) is laid out (`autoLayout`, along
 * its `layout`), so no two nodes overlap; `laidOut` says so.
 */
export function parseWhiteboardContent(input: unknown): WhiteboardParseResult {
  let data = input
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input)
    } catch (e) {
      return { ok: false, error: `not JSON: ${(e as Error).message}` }
    }
  }
  if (!isObject(data)) return { ok: false, error: 'a board is a JSON object with "nodes" and "edges"' }
  data = fromItems(data)
  const raw = data as Json
  const parsed = whiteboardContentSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    return { ok: false, error: `${issue.path.join('.') || 'content'}: ${issue.message}` }
  }
  let content: WhiteboardContent = { ...(parsed.data.title ? { title: parsed.data.title } : {}), nodes: parsed.data.nodes.map(withSize), edges: parsed.data.edges }
  const problem = checkWhiteboard(content)
  if (problem) return { ok: false, error: problem }
  const rawNodes = Array.isArray(raw.nodes) ? (raw.nodes as unknown[]) : []
  const unplaced = rawNodes.some((n) => isObject(n) && (typeof n.x !== 'number' || typeof n.y !== 'number'))
  if (unplaced && content.nodes.length > 0) {
    const direction = typeof raw.layout === 'string' ? (LAYOUT_WORDS[raw.layout] ?? 'LR') : 'LR'
    content = autoLayout(content, direction, { x: 0, y: 0 }, false)
    return { ok: true, content, laidOut: true }
  }
  return { ok: true, content }
}

/** The first thing wrong with a board's references, or undefined. */
export function checkWhiteboard(content: WhiteboardContent): string | undefined {
  const ids = new Set<string>()
  for (const node of content.nodes) {
    if (ids.has(node.id)) return `two nodes have the id "${node.id}"`
    ids.add(node.id)
  }
  const frames = new Set(content.nodes.filter((n) => n.kind === 'frame').map((n) => n.id))
  for (const node of content.nodes) {
    if (node.frame !== undefined && !frames.has(node.frame)) return `node "${node.id}" is in frame "${node.frame}", which is not a frame on the board`
    if (node.frame !== undefined && node.kind === 'frame') return `frame "${node.id}" cannot sit in another frame`
  }
  const edgeIds = new Set<string>()
  for (const edge of content.edges) {
    if (edgeIds.has(edge.id) || ids.has(edge.id)) return `the id "${edge.id}" is used twice`
    edgeIds.add(edge.id)
    if (!ids.has(edge.from)) return `edge "${edge.id}" starts at "${edge.from}", which is not a node`
    if (!ids.has(edge.to)) return `edge "${edge.id}" ends at "${edge.to}", which is not a node`
  }
  return undefined
}

export function emptyWhiteboard(): WhiteboardContent {
  return { nodes: [], edges: [] }
}

// ── Geometry ─────────────────────────────────────────────────────────────────

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap
}

/** Pairs of nodes that overlap, other than a frame and a node inside it. */
export function overlappingNodes(content: WhiteboardContent): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const nodes = content.nodes
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!
      const b = nodes[j]!
      if (a.frame === b.id || b.frame === a.id) continue
      if (boxesOverlap(a, b)) out.push([a.id, b.id])
    }
  }
  return out
}

/** The box around every node (at least 1×1), for zoom to fit, the minimap and export. */
export function whiteboardBounds(content: WhiteboardContent, padding = 0): Box {
  if (content.nodes.length === 0) return { x: 0, y: 0, w: 1, h: 1 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of content.nodes) {
    x0 = Math.min(x0, n.x)
    y0 = Math.min(y0, n.y)
    x1 = Math.max(x1, n.x + n.w)
    y1 = Math.max(y1, n.y + n.h)
  }
  return { x: x0 - padding, y: y0 - padding, w: x1 - x0 + padding * 2, h: y1 - y0 + padding * 2 }
}

/** The least scale the board opens at: a sticky's text stays readable (about 10 px and up). */
export const WHITEBOARD_READABLE_SCALE = 0.8

/**
 * The most a board is enlarged to fill its area, when it opens and by Fit. An empty board or one
 * with a single note opened at 400%: the first shape filled the area, and the next note landed
 * outside it. Zoom still goes further.
 */
export const WHITEBOARD_FIT_MAX_SCALE = 1.5

/**
 * The view a board opens with in an area of `area` px. The whole board when it fits at a readable
 * scale (`WHITEBOARD_READABLE_SCALE` or more, at most `max`), centred. A board too wide or tall for
 * that (four retro columns in a side panel fitted at 0.25, its notes unreadable, with most of the
 * area left empty) opens at the readable scale from its top-left corner instead; Fit, zoom and the
 * minimap reach the rest.
 */
export function initialWhiteboardView(bounds: Box, area: { w: number; h: number }, max = WHITEBOARD_FIT_MAX_SCALE): { scale: number; x: number; y: number } {
  const fitScale = Math.min(max, area.w / bounds.w, area.h / bounds.h)
  if (fitScale >= WHITEBOARD_READABLE_SCALE) {
    return { scale: fitScale, x: (area.w - bounds.w * fitScale) / 2 - bounds.x * fitScale, y: (area.h - bounds.h * fitScale) / 2 - bounds.y * fitScale }
  }
  const scale = Math.min(max, WHITEBOARD_READABLE_SCALE)
  const fitsAcross = bounds.w * scale <= area.w
  const fitsDown = bounds.h * scale <= area.h
  return {
    scale,
    x: fitsAcross ? (area.w - bounds.w * scale) / 2 - bounds.x * scale : -bounds.x * scale,
    y: fitsDown ? (area.h - bounds.h * scale) / 2 - bounds.y * scale : -bounds.y * scale,
  }
}

export interface Point {
  x: number
  y: number
}

/** Where the line from a box's centre towards `toward` leaves the box. */
function boxExit(box: Box, toward: Point): Point {
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const sx = dx === 0 ? Infinity : box.w / 2 / Math.abs(dx)
  const sy = dy === 0 ? Infinity : box.h / 2 / Math.abs(dy)
  const s = Math.min(sx, sy)
  return { x: cx + dx * s, y: cy + dy * s }
}

/** How far from a box an edge turns when it does not turn in the middle. */
const EDGE_STUB = 24

/** Whether the line from `p` to `q` (level or upright) runs through `box`. */
function crossesBox(p: Point, q: Point, box: Box): boolean {
  return Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.x + box.w && Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.y + box.h
}

/** How many of `boxes` a route runs through. */
function boxesCrossed(route: readonly Point[], boxes: readonly Box[]): number {
  return boxes.filter((box) => route.some((q, i) => i > 0 && crossesBox(route[i - 1]!, q, box))).length
}

/** Where an edge with one turn best makes it: in the middle, or near the box it leaves or reaches. */
type EdgeTurn = 'middle' | 'start' | 'end'

/** The ways an edge can leave the side of `from` and reach the side of `to`, the wanted turn first. */
function sideRoutes(from: Box, to: Box, turn: EdgeTurn): Point[][] {
  const right = to.x + to.w / 2 > from.x + from.w / 2
  const start = { x: right ? from.x + from.w : from.x, y: from.y + from.h / 2 }
  const end = { x: right ? to.x : to.x + to.w, y: to.y + to.h / 2 }
  if (Math.abs(start.y - end.y) < 1) return [[start, end]]
  const stub = Math.min(EDGE_STUB, Math.abs(end.x - start.x) / 2) * (right ? 1 : -1)
  const at: Record<EdgeTurn, number> = { middle: (start.x + end.x) / 2, start: start.x + stub, end: end.x - stub }
  const turns: EdgeTurn[] = ['middle', 'start', 'end']
  return [turn, ...turns.filter((other) => other !== turn)].map((where) => at[where]).map((x) => [start, { x, y: start.y }, { x, y: end.y }, end])
}

/** The same from the top or the bottom of `from`. */
function stackedRoutes(from: Box, to: Box, turn: EdgeTurn): Point[][] {
  const turned = (box: Box): Box => ({ x: box.y, y: box.x, w: box.h, h: box.w })
  return sideRoutes(turned(from), turned(to), turn).map((route) => route.map(({ x, y }) => ({ x: y, y: x })))
}

/** How far from a box a line runs that goes around it: half the room between two boxes of a layout. */
const AROUND = 24

/**
 * Ways from the top of `from` to the top of `to`, or from bottom to bottom, over or under what
 * stands between them: the boxes `inWay` alone, else every box between the two.
 */
function routesAround(from: Box, to: Box, inWay: readonly Box[], others: readonly Box[]): Point[][] {
  const [a, b] = [from.x + from.w / 2, to.x + to.w / 2]
  const between = others.filter((box) => box.x < Math.max(a, b) && box.x + box.w > Math.min(a, b))
  return [inWay, between].flatMap((boxes) => {
    const all = [from, to, ...boxes]
    const over = Math.min(...all.map((box) => box.y)) - AROUND
    const under = Math.max(...all.map((box) => box.y + box.h)) + AROUND
    return [
      [{ x: a, y: from.y }, { x: a, y: over }, { x: b, y: over }, { x: b, y: to.y }],
      [{ x: a, y: from.y + from.h }, { x: a, y: under }, { x: b, y: under }, { x: b, y: to.y + to.h }],
    ]
  })
}

/** The same left and right of the boxes between, for two that stand one above the other. */
function stackedRoutesAround(from: Box, to: Box, inWay: readonly Box[], others: readonly Box[]): Point[][] {
  const turned = (box: Box): Box => ({ x: box.y, y: box.x, w: box.h, h: box.w })
  return routesAround(turned(from), turned(to), inWay.map(turned), others.map(turned)).map((route) => route.map(({ x, y }) => ({ x: y, y: x })))
}

/**
 * The points an edge is drawn through, from the side of `from` to the side of `to`: straight
 * when the boxes line up, else one elbow at the middle (horizontal first when they sit side by
 * side, vertical first when one is above the other). When that runs through one of `others`, the
 * way through the fewest of them, or around them: a line behind a box looks like an arrow of that box. Recomputed
 * from the boxes on every draw, so an edge stays attached when a node moves.
 */
export function edgeRoute(from: Box, to: Box, others: readonly Box[] = [], turn: EdgeTurn = 'middle'): Point[] {
  const a = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
  const b = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
  const sideBySide = to.x >= from.x + from.w || from.x >= to.x + to.w
  const stacked = to.y >= from.y + from.h || from.y >= to.y + to.h
  // Overlapping boxes: a straight line between their edges.
  if (!sideBySide && !stacked) return [boxExit(from, b), boxExit(to, a)]
  const sides = sideBySide ? sideRoutes(from, to, turn) : []
  const ends = stacked ? stackedRoutes(from, to, turn) : []
  const [first, second] = !stacked || Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? [sides, ends] : [ends, sides]
  // The wanted turn reads best, whichever side the edge leaves from
  const routes = [...first.slice(0, 1), ...second.slice(0, 1), ...first.slice(1), ...second.slice(1)]
  let best = routes[0]!
  let fewest = Infinity
  for (const route of routes) {
    const crossed = boxesCrossed(route, others)
    if (crossed < fewest) [best, fewest] = [route, crossed]
    if (crossed === 0) return best
  }
  const inWay = others.filter((box) => boxesCrossed(best, [box]) > 0)
  for (const route of [...(sideBySide ? routesAround(from, to, inWay, others) : []), ...(stacked ? stackedRoutesAround(from, to, inWay, others) : [])]) {
    const crossed = boxesCrossed(route, others)
    if (crossed < fewest) [best, fewest] = [route, crossed]
    if (crossed === 0) break
  }
  return best
}

/** Width of an edge's label, near enough to keep it clear of the boxes (13 px letters). */
const labelWidth = (label: string) => label.length * 6.6

/** One edge as it is drawn: its line, and the middle of its label's baseline. */
export interface DrawnEdge {
  edge: WhiteboardEdge
  points: Point[]
  label?: Point
}

/** One stretch of an edge's line: the line it lies on, and from where to where. */
interface Stretch {
  edge: WhiteboardEdge
  line: string
  start: number
  end: number
  middle: Point
}

function stretchesOf({ edge, points }: DrawnEdge): Stretch[] {
  return points.slice(1).map((q, i) => {
    const p = points[i]!
    const level = Math.abs(p.y - q.y) < 1
    const [a, b] = level ? [p.x, q.x] : [p.y, q.y]
    return { edge, line: level ? `y${Math.round(p.y)}` : `x${Math.round(p.x)}`, start: Math.min(a, b), end: Math.max(a, b), middle: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } }
  })
}

/**
 * Every edge of a board as it is drawn. Lines go around the other boxes where they can. The edges
 * that leave one box together share a trunk, so with a label they part near that box and each label
 * sits on the stretch that is its own; the same for edges that end in one box. A label covers no
 * box and no other label where its line has room for that.
 */
export function drawnEdges(content: WhiteboardContent): DrawnEdge[] {
  const byId = new Map(content.nodes.map((node) => [node.id, node]))
  const solid = content.nodes.filter((node) => node.kind !== 'frame')
  const edges = content.edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to))
  const count = (end: 'from' | 'to') => {
    const counts = new Map<string, number>()
    for (const edge of edges) counts.set(edge[end], (counts.get(edge[end]) ?? 0) + 1)
    return counts
  }
  const [leaving, arriving] = [count('from'), count('to')]
  const drawn = edges.map((edge): DrawnEdge => {
    const [from, to] = [byId.get(edge.from)!, byId.get(edge.to)!]
    const turn = !edge.label ? 'middle' : leaving.get(edge.from)! > 1 ? 'start' : arriving.get(edge.to)! > 1 ? 'end' : 'middle'
    return { edge, points: edgeRoute(from, to, solid.filter((node) => node !== from && node !== to), turn) }
  })
  const onLine = new Map<string, Stretch[]>()
  for (const stretch of drawn.flatMap(stretchesOf)) {
    const there = onLine.get(stretch.line)
    if (there) there.push(stretch)
    else onLine.set(stretch.line, [stretch])
  }
  const isShared = (stretch: Stretch) =>
    onLine.get(stretch.line)!.some((other) => other.edge !== stretch.edge && Math.min(stretch.end, other.end) - Math.max(stretch.start, other.start) > 1)
  const taken: Box[] = [...solid]
  for (const each of drawn) {
    const { label } = each.edge
    if (!label) continue
    const w = labelWidth(label)
    const at = (spot: Point): Box => ({ x: spot.x - w / 2, y: spot.y - 18, w, h: 16 })
    const byLength = stretchesOf(each).sort((p, q) => q.end - q.start - (p.end - p.start))
    const own = byLength.filter((stretch) => !isShared(stretch))
    const rest = byLength.filter((stretch) => !own.includes(stretch))
    const middle = routeMidpoint(each.points)
    const spots = [...(rest.length ? [] : [middle]), ...[...own, ...rest].map((stretch) => stretch.middle), middle]
    const spot = spots.find((candidate) => !taken.some((box) => boxesOverlap(at(candidate), box))) ?? spots[0]!
    taken.push(at(spot))
    each.label = { x: spot.x, y: spot.y - 6 }
  }
  return drawn
}

/** The middle of a route (where an edge's label sits). */
export function routeMidpoint(points: readonly Point[]): Point {
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
  let half = total / 2
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!
    const q = points[i]!
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (half <= len && len > 0) return { x: p.x + ((q.x - p.x) * half) / len, y: p.y + ((q.y - p.y) * half) / len }
    half -= len
  }
  return points[0] ?? { x: 0, y: 0 }
}

// ── Auto-layout ──────────────────────────────────────────────────────────────

export type LayoutDirection = 'LR' | 'TB'

export const LAYOUT_GAP = { node: 48, layer: 96, labelledLayer: 320, block: 120, framePad: 32, frameTitle: 40 } as const

/**
 * Which frame each node sits in: its `frame`, else (with `byPosition`, the default) the frame its
 * centre falls inside. A board with no positions yet has only its `frame` fields to go by.
 */
export function frameMembers(content: WhiteboardContent, byPosition = true): Map<string, WhiteboardNode[]> {
  const frames = content.nodes.filter((n) => n.kind === 'frame')
  const members = new Map<string, WhiteboardNode[]>(frames.map((f) => [f.id, []]))
  for (const node of content.nodes) {
    if (node.kind === 'frame') continue
    let frameId = node.frame
    if (frameId === undefined && byPosition) {
      const cx = node.x + node.w / 2
      const cy = node.y + node.h / 2
      frameId = frames.find((f) => cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h)?.id
    }
    if (frameId !== undefined) members.get(frameId)?.push(node)
  }
  return members
}

interface Placed {
  id: string
  x: number
  y: number
  w: number
  h: number
}

/**
 * Layered layout of `nodes` joined by `edges` (a Sugiyama-style pass): layers by longest path
 * from the sources (cycles broken at the edges found going back), order inside a layer by the
 * mean place of each node's neighbours in the layer before (a few sweeps), then layers placed
 * along `direction` with nodes centred across it. Positions are relative to (0, 0).
 */
function layeredLayout(nodes: readonly WhiteboardNode[], edges: readonly WhiteboardEdge[], direction: LayoutDirection): Placed[] {
  const ids = new Set(nodes.map((n) => n.id))
  const local = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const e of local) out.get(e.from)!.push(e.to)

  // Break cycles: drop edges that reach a node still on the DFS stack.
  const state = new Map<string, 0 | 1 | 2>()
  const forward = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  const visit = (id: string) => {
    state.set(id, 1)
    for (const next of out.get(id)!) {
      const s = state.get(next) ?? 0
      if (s === 1) continue
      forward.get(id)!.push(next)
      if (s === 0) visit(next)
    }
    state.set(id, 2)
  }
  for (const n of nodes) if (!state.get(n.id)) visit(n.id)

  // Longest-path layers.
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]))
  for (const targets of forward.values()) for (const t of targets) indegree.set(t, indegree.get(t)! + 1)
  const layer = new Map<string, number>()
  const queue = nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id)
  for (const id of queue) layer.set(id, 0)
  while (queue.length > 0) {
    const id = queue.shift()!
    for (const t of forward.get(id)!) {
      layer.set(t, Math.max(layer.get(t) ?? 0, layer.get(id)! + 1))
      indegree.set(t, indegree.get(t)! - 1)
      if (indegree.get(t) === 0) queue.push(t)
    }
  }
  const layers: string[][] = []
  for (const n of nodes) {
    const l = layer.get(n.id) ?? 0
    ;(layers[l] ??= []).push(n.id)
  }

  // Order by barycentre of predecessors, then of successors, a few sweeps.
  const preds = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const [from, targets] of forward) for (const t of targets) preds.get(t)!.push(from)
  const position = new Map<string, number>()
  layers.forEach((l) => l.forEach((id, i) => position.set(id, i)))
  for (let sweep = 0; sweep < 4; sweep++) {
    const down = sweep % 2 === 0
    const order = down ? layers.keys() : [...layers.keys()].reverse()
    for (const li of order) {
      const l = layers[li]
      if (!l) continue
      const neighbours = (id: string) => (down ? preds.get(id)! : forward.get(id)!)
      const bary = (id: string) => {
        const ns = neighbours(id)
        return ns.length === 0 ? position.get(id)! : ns.reduce((s, n) => s + position.get(n)!, 0) / ns.length
      }
      l.sort((a, b) => bary(a) - bary(b) || position.get(a)! - position.get(b)!)
      l.forEach((id, i) => position.set(id, i))
    }
  }

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const along = (n: WhiteboardNode) => (direction === 'LR' ? n.w : n.h)
  const across = (n: WhiteboardNode) => (direction === 'LR' ? n.h : n.w)
  const layerDepth = layers.map((l) => Math.max(0, ...(l ?? []).map((id) => along(byId.get(id)!))))
  const layerSpan = layers.map((l) => (l ?? []).reduce((s, id) => s + across(byId.get(id)!), 0) + LAYOUT_GAP.node * Math.max((l ?? []).length - 1, 0))
  const widest = Math.max(0, ...layerSpan)
  // From left to right a label lies along its edge: the columns stand far enough apart for it
  const gapAfter = layers.map(() => LAYOUT_GAP.layer as number)
  if (direction === 'LR') {
    for (const e of local) {
      const first = Math.min(layer.get(e.from) ?? 0, layer.get(e.to) ?? 0)
      if (e.label) gapAfter[first] = Math.max(gapAfter[first]!, Math.min(labelWidth(e.label) + EDGE_STUB * 3, LAYOUT_GAP.labelledLayer))
    }
  }
  const placed: Placed[] = []
  let offset = 0
  layers.forEach((l, li) => {
    if (!l) return
    let cursor = (widest - layerSpan[li]!) / 2
    for (const id of l) {
      const n = byId.get(id)!
      const a = offset + (layerDepth[li]! - along(n)) / 2
      placed.push(direction === 'LR' ? { id, x: a, y: cursor, w: n.w, h: n.h } : { id, x: cursor, y: a, w: n.w, h: n.h })
      cursor += across(n) + LAYOUT_GAP.node
    }
    offset += layerDepth[li]! + gapAfter[li]!
  })
  return placed
}

/** Nodes with no edges among them, in rows of about √n, in reading order. */
function gridLayout(nodes: readonly WhiteboardNode[], columns?: number): Placed[] {
  const cols = columns ?? Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  const colW = Math.max(0, ...nodes.map((n) => n.w))
  const placed: Placed[] = []
  let y = 0
  for (let i = 0; i < nodes.length; i += cols) {
    const row = nodes.slice(i, i + cols)
    const rowH = Math.max(0, ...row.map((n) => n.h))
    row.forEach((n, j) => placed.push({ id: n.id, x: j * (colW + LAYOUT_GAP.node), y, w: n.w, h: n.h }))
    y += rowH + LAYOUT_GAP.node
  }
  return placed
}

function extentOf(placed: readonly Placed[]): { w: number; h: number } {
  if (placed.length === 0) return { w: 0, h: 0 }
  return { w: Math.max(...placed.map((p) => p.x + p.w)), h: Math.max(...placed.map((p) => p.y + p.h)) }
}

/** Layout of a group: layered when its nodes have edges among them, then the rest in a grid below or beside. */
function groupLayout(nodes: readonly WhiteboardNode[], edges: readonly WhiteboardEdge[], direction: LayoutDirection, gridColumns?: number): Placed[] {
  const ids = new Set(nodes.map((n) => n.id))
  const linked = new Set<string>()
  for (const e of edges) {
    if (ids.has(e.from) && ids.has(e.to) && e.from !== e.to) {
      linked.add(e.from)
      linked.add(e.to)
    }
  }
  const graph = layeredLayout(nodes.filter((n) => linked.has(n.id)), edges, direction)
  const loose = gridLayout(nodes.filter((n) => !linked.has(n.id)), gridColumns)
  if (graph.length === 0) return loose
  const { w, h } = extentOf(graph)
  const shift = direction === 'LR' ? { x: 0, y: h + LAYOUT_GAP.block } : { x: w + LAYOUT_GAP.block, y: 0 }
  return [...graph, ...loose.map((p) => ({ ...p, x: p.x + shift.x, y: p.y + shift.y }))]
}

/**
 * Lays a board out for reading: nodes outside frames as a layered graph along `direction`
 * (left to right, or top down), and each frame fitted around its own nodes, the frames side by
 * side after the graph. No two nodes overlap afterwards (a frame and its own nodes excepted).
 * Node sizes, texts and ids are kept; only x and y change (and a frame's size).
 */
export function autoLayout(content: WhiteboardContent, direction: LayoutDirection = 'LR', origin: Point = { x: 0, y: 0 }, byPosition = true): WhiteboardContent {
  const members = frameMembers(content, byPosition)
  const inFrame = new Set([...members.values()].flat().map((n) => n.id))
  const free = content.nodes.filter((n) => n.kind !== 'frame' && !inFrame.has(n.id))
  const frames = content.nodes.filter((n) => n.kind === 'frame')
  const position = new Map<string, Box>()

  let cursor = 0
  const advance = (extent: { w: number; h: number }) => {
    cursor += (direction === 'LR' ? extent.w : extent.h) + LAYOUT_GAP.block
  }
  const at = () => (direction === 'LR' ? { x: origin.x + cursor, y: origin.y } : { x: origin.x, y: origin.y + cursor })

  if (free.length > 0) {
    const placed = groupLayout(free, content.edges, direction)
    const base = at()
    for (const p of placed) position.set(p.id, { x: base.x + p.x, y: base.y + p.y, w: p.w, h: p.h })
    advance(extentOf(placed))
  }

  for (const frame of frames) {
    const inside = members.get(frame.id) ?? []
    // Stickies in a frame read as columns of about three.
    const placed = groupLayout(inside, content.edges, direction, inside.length > 4 ? 2 : 1)
    const inner = extentOf(placed)
    const w = Math.max(frame.w, inner.w + LAYOUT_GAP.framePad * 2)
    const h = Math.max(inside.length > 0 ? 0 : frame.h, inner.h + LAYOUT_GAP.framePad + LAYOUT_GAP.frameTitle)
    const base = at()
    position.set(frame.id, { x: base.x, y: base.y, w, h: Math.max(h, LAYOUT_GAP.frameTitle + LAYOUT_GAP.framePad) })
    for (const p of placed) {
      position.set(p.id, { x: base.x + LAYOUT_GAP.framePad + p.x, y: base.y + LAYOUT_GAP.frameTitle + p.y, w: p.w, h: p.h })
    }
    advance({ w, h })
  }

  return {
    ...content,
    nodes: content.nodes.map((n) => {
      const box = position.get(n.id)
      if (!box) return n
      const moved = { ...n, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) }
      // Record membership so a later layout keeps the node in its frame.
      if (n.kind !== 'frame' && n.frame === undefined) {
        const frameId = [...members].find(([, list]) => list.some((m) => m.id === n.id))?.[0]
        if (frameId) moved.frame = frameId
      }
      return moved
    }),
    edges: content.edges,
  }
}

// ── Agent edits ──────────────────────────────────────────────────────────────

/** A node's fields to change: only those given (no defaults, or a colour change would reset the text and place). */
const nodePatch = z.object({
  kind: z.enum(WHITEBOARD_NODE_KINDS).optional(),
  x: coord.optional(),
  y: coord.optional(),
  w: size.optional(),
  h: size.optional(),
  text: z.string().max(WHITEBOARD_LIMITS.text).optional(),
  color: z.enum(WHITEBOARD_COLORS).optional(),
  shape: z.enum(WHITEBOARD_SHAPES).optional(),
  frame: id.optional(),
})

export const whiteboardEditSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_node'), node: nodeSchema }),
  z.object({ op: z.literal('update_node'), id, set: nodePatch }),
  z.object({ op: z.literal('remove_node'), id }),
  z.object({ op: z.literal('add_edge'), edge: edgeSchema }),
  z.object({ op: z.literal('update_edge'), id, set: edgeSchema.partial().omit({ id: true }) }),
  z.object({ op: z.literal('remove_edge'), id }),
  z.object({ op: z.literal('layout'), direction: z.enum(['LR', 'TB']).default('LR') }),
])
export type WhiteboardEdit = z.input<typeof whiteboardEditSchema>

export type WhiteboardEditResult = { ok: true; content: WhiteboardContent; changed: string[] } | { ok: false; error: string }

/**
 * Applies the agent's edits in order, each naming nodes and edges by id. Removing a node removes
 * its edges and takes its nodes out of it when it is a frame. Any edit that fails refuses all.
 */
export function applyWhiteboardEdits(content: WhiteboardContent, edits: readonly WhiteboardEdit[]): WhiteboardEditResult {
  let nodes = content.nodes.slice()
  let edges = content.edges.slice()
  const changed = new Set<string>()
  for (const raw of edits) {
    const parsed = whiteboardEditSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message }
    const edit = parsed.data
    switch (edit.op) {
      case 'add_node':
        nodes.push(withSize(edit.node))
        changed.add(edit.node.id)
        break
      case 'update_node': {
        const i = nodes.findIndex((n) => n.id === edit.id)
        if (i < 0) return { ok: false, error: `no node "${edit.id}"` }
        const next = { ...nodes[i]!, ...Object.fromEntries(Object.entries(edit.set).filter(([, v]) => v !== undefined)) }
        nodes[i] = edit.set.text !== undefined && edit.set.h === undefined ? withRoomForWords(next) : next
        changed.add(edit.id)
        break
      }
      case 'remove_node': {
        if (!nodes.some((n) => n.id === edit.id)) return { ok: false, error: `no node "${edit.id}"` }
        nodes = nodes.filter((n) => n.id !== edit.id).map((n) => (n.frame === edit.id ? { ...n, frame: undefined } : n))
        edges = edges.filter((e) => {
          const gone = e.from === edit.id || e.to === edit.id
          if (gone) changed.add(e.id)
          return !gone
        })
        changed.add(edit.id)
        break
      }
      case 'add_edge':
        edges.push(edit.edge)
        changed.add(edit.edge.id)
        break
      case 'update_edge': {
        const i = edges.findIndex((e) => e.id === edit.id)
        if (i < 0) return { ok: false, error: `no edge "${edit.id}"` }
        edges[i] = { ...edges[i]!, ...Object.fromEntries(Object.entries(edit.set).filter(([, v]) => v !== undefined)) }
        changed.add(edit.id)
        break
      }
      case 'remove_edge':
        if (!edges.some((e) => e.id === edit.id)) return { ok: false, error: `no edge "${edit.id}"` }
        edges = edges.filter((e) => e.id !== edit.id)
        changed.add(edit.id)
        break
      case 'layout': {
        const laid = autoLayout({ nodes, edges }, edit.direction)
        nodes = laid.nodes
        changed.add('layout')
        break
      }
    }
  }
  const next = { ...content, nodes, edges }
  const problem = checkWhiteboard(next)
  return problem ? { ok: false, error: problem } : { ok: true, content: next, changed: [...changed] }
}

/** The board as the agent reads it: nodes by frame with their ids and texts, then the edges. */
export function describeWhiteboardForAgent(content: WhiteboardContent): string {
  const members = frameMembers(content)
  const inFrame = new Set([...members.values()].flat().map((n) => n.id))
  const line = (n: WhiteboardNode) => `- ${n.id} ${n.kind}${n.color ? ` ${n.color}` : ''} at (${Math.round(n.x)}, ${Math.round(n.y)}) ${Math.round(n.w)}×${Math.round(n.h)}: ${JSON.stringify(n.text)}`
  const lines = [`Whiteboard: ${content.nodes.length} nodes, ${content.edges.length} edges.`]
  for (const frame of content.nodes.filter((n) => n.kind === 'frame')) {
    lines.push(line(frame))
    for (const n of members.get(frame.id) ?? []) lines.push(`  ${line(n)}`)
  }
  for (const n of content.nodes) if (n.kind !== 'frame' && !inFrame.has(n.id)) lines.push(line(n))
  for (const e of content.edges) lines.push(`- edge ${e.id}: ${e.from} → ${e.to}${e.label ? ` ${JSON.stringify(e.label)}` : ''}`)
  return lines.join('\n')
}

// ── Saving a person's edits ──────────────────────────────────────────────────

export interface VersionDebouncerOptions<T> {
  /** At most one save per this many ms of editing (10 s for boards) */
  wait: number
  save: (value: T) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/**
 * Turns a stream of edits into versions: the first edit opens a window of `wait` ms, and when it
 * closes the latest content is saved once. `flush` saves at once (blur, closing the viewer,
 * before an agent update); `cancel` drops what is pending.
 */
export function createVersionDebouncer<T>({ wait, save, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }: VersionDebouncerOptions<T>) {
  let pending: { value: T } | null = null
  let handle: unknown = null
  const fire = () => {
    handle = null
    if (!pending) return
    const { value } = pending
    pending = null
    save(value)
  }
  return {
    edit(value: T) {
      pending = { value }
      if (handle === null) handle = setTimer(fire, wait)
    },
    flush() {
      if (handle !== null) clearTimer(handle)
      fire()
    },
    cancel() {
      if (handle !== null) clearTimer(handle)
      handle = null
      pending = null
    },
    get pending() {
      return pending !== null
    },
  }
}
