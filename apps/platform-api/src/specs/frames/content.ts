/**
 * DSI-5 (#1099): what a frame in Figma shows, out of the JSON of `GET /v1/files/:key/nodes`, and how two versions of it
 * differ. Pure: nothing here calls anything.
 *
 * - **Kept** is what a person sees: each visible part with its words, the component it is, that component's states and
 *   properties, a digest of its look, and its place in the part it lies in. Hidden parts, the layers' own order, comments
 *   and notes for developers are not kept, so a change of them is none.
 * - **The frame's place on the page is not kept**, so moving it changes nothing. A part that moved or grew by up to
 *   `NEAR_PX` is where it was; the comparison is always with the version that a requirement rests on, so many small steps
 *   add up.
 * - A part is found again by its id in Figma. One that was deleted and drawn again the same way is the same part, and a
 *   layer that only groups others is no part of its own.
 * - Figma does not send the outline of a drawn shape, so a new drawing of an icon in the same size and colour is not seen.
 */
import { FIGMA_LIMITS, type FrameDifference, type FrameDifferenceKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'

/** A few pixels: a part that moved less stands where it stood. */
export const NEAR_PX = 4
/** Parts of one frame; what comes after them is left out (`cut`). */
export const PARTS_MAX = 4_000
const TEXT_MAX = 2_000
const NAME_MAX = 200
const PROPS_MAX = 30
const DEPTH_MAX = 60

export interface FramePart {
  /** Its id in Figma. */
  id: string
  /** The part it lies in, by its place in the list; -1 for the frame itself, which is the first. */
  in: number
  kind: 'text' | 'component' | 'picture' | 'part'
  name: string
  text?: string
  component?: string
  props?: Record<string, string>
  /** A digest of colours, lines, letters and effects; empty for a layer that only holds others. */
  look: string
  /** Left, top, width and height, from the corner of the part it lies in. */
  box: [number, number, number, number]
}

export interface FrameContent {
  name: string
  /** Figma's word: `FRAME`, `COMPONENT`, `COMPONENT_SET`, `INSTANCE`, `SECTION`, `GROUP`. */
  type: string
  parts: FramePart[]
  cut: boolean
}

type Json = Record<string, unknown>
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const listOf = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isJson) : [])
const numberOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const cut = (text: string, max: number) => (text.length <= max ? text : Array.from(text).slice(0, max).join(''))
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? cut(v.replace(/[\p{Cc}\s]+/gu, ' ').trim(), max) : '')

/** What can be named as a source: not a page, a line or a word. */
const FRAMES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION', 'GROUP'])
export const isFrame = (node: unknown): boolean => isJson(node) && typeof node.type === 'string' && FRAMES.has(node.type)
/** A designer marked it ready for development, or it is built already. */
export const isReady = (node: unknown): boolean => isJson(node) && isJson(node.devStatus) && (node.devStatus.type === 'READY_FOR_DEV' || node.devStatus.type === 'COMPLETED')

const LOOK = ['strokeWeight', 'individualStrokeWeights', 'strokeDashes', 'cornerRadius', 'rectangleCornerRadii', 'rotation', 'blendMode', 'styleOverrideTable'] as const
const LETTERS = ['fontFamily', 'fontPostScriptName', 'fontWeight', 'fontSize', 'italic', 'textAlignHorizontal', 'textDecoration', 'textCase', 'letterSpacing', 'lineHeightPx'] as const
const visible = (paint: Json) => paint.visible !== false && paint.opacity !== 0

/** The same look gives the same text: numbers to three places, keys in order. */
function steady(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 1000) / 1000
  if (Array.isArray(value)) return value.map(steady)
  if (!isJson(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((k) => k !== 'boundVariables')
      .sort()
      .map((k) => [k, steady(value[k])]),
  )
}

function lookOf(node: Json): string {
  const seen: Json = {}
  for (const key of ['fills', 'strokes', 'effects'] as const) {
    const shown = listOf(node[key]).filter(visible)
    if (shown.length > 0) seen[key] = shown
  }
  for (const key of LOOK) if (node[key] !== undefined) seen[key] = node[key]
  // a line's width without a line, and the usual way to blend, show nothing
  if (!seen.strokes) for (const key of ['strokeWeight', 'individualStrokeWeights', 'strokeDashes'] as const) delete seen[key]
  if (seen.blendMode === 'PASS_THROUGH' || seen.blendMode === 'NORMAL') delete seen.blendMode
  if (!seen.rotation) delete seen.rotation
  if (!seen.fills && !seen.strokes) for (const key of ['cornerRadius', 'rectangleCornerRadii'] as const) delete seen[key]
  if (isJson(seen.styleOverrideTable) && Object.keys(seen.styleOverrideTable).length === 0) delete seen.styleOverrideTable
  if (typeof node.opacity === 'number' && node.opacity !== 1) seen.opacity = node.opacity
  if (node.type === 'TEXT' && isJson(node.style)) for (const key of LETTERS) if (node.style[key] !== undefined) seen[key] = node.style[key]
  return Object.keys(seen).length === 0 ? '' : new Bun.CryptoHasher('sha256').update(JSON.stringify(steady(seen))).digest('hex').slice(0, 16)
}

/** `State=Error, Size=L`: how Figma names a variant. */
function variantOf(name: string): Record<string, string> | null {
  const pairs = name.split(',').map((p) => /^\s*([^=]{1,100})=(.{1,200})$/.exec(p))
  return pairs.length > 0 && pairs.every(Boolean) ? Object.fromEntries(pairs.slice(0, PROPS_MAX).map((p) => [clean(p![1], 100), clean(p![2], NAME_MAX)])) : null
}

/** The names that Figma sends beside the nodes: of a component, or of the set it is a variant of. */
export interface FrameNames {
  components?: unknown
  componentSets?: unknown
}

function componentOf(node: Json, names: FrameNames, ownSet: string | null): Pick<FramePart, 'component' | 'props'> {
  if (node.type === 'COMPONENT') {
    const variant = variantOf(clean(node.name, 1000))
    return { component: (variant && ownSet) || clean(node.name, NAME_MAX), ...(variant ? { props: variant } : {}) }
  }
  if (node.type !== 'INSTANCE') return {}
  const components = isJson(names.components) ? names.components : {}
  const sets = isJson(names.componentSets) ? names.componentSets : {}
  const nameOf = (id: unknown): string => {
    const component = typeof id === 'string' && isJson(components[id]) ? (components[id] as Json) : null
    if (!component) return ''
    const set = typeof component.componentSetId === 'string' && isJson(sets[component.componentSetId]) ? (sets[component.componentSetId] as Json) : null
    return clean(set?.name ?? component.name, NAME_MAX)
  }
  const props: Record<string, string> = {}
  for (const [key, value] of Object.entries(isJson(node.componentProperties) ? node.componentProperties : {}).slice(0, PROPS_MAX)) {
    // the words are the text part's own
    if (!isJson(value) || value.type === 'TEXT') continue
    const said = value.type === 'INSTANCE_SWAP' ? nameOf(value.value) : String(value.value)
    if (said) props[clean(key.replace(/#[\d:;]+$/, ''), 100)] = clean(said, NAME_MAX)
  }
  return { component: nameOf(node.componentId) || clean(node.name, NAME_MAX), ...(Object.keys(props).length > 0 ? { props } : {}) }
}

const boxOf = (node: Json): [number, number, number, number] | null => (isJson(node.absoluteBoundingBox) ? [numberOf(node.absoluteBoundingBox.x), numberOf(node.absoluteBoundingBox.y), numberOf(node.absoluteBoundingBox.width), numberOf(node.absoluteBoundingBox.height)] : null)
const pixel = (n: number) => Math.round(n * 10) / 10

/** What the frame `node` shows. `names`: of the same answer. */
export function frameContentOf(node: unknown, names: FrameNames = {}): FrameContent {
  if (!isJson(node)) throw new TypeError('frames: not a node')
  const parts: FramePart[] = []
  let isCut = false
  const add = (n: Json, parent: number, corner: readonly [number, number], set: string | null, depth: number): void => {
    if (parent !== -1 && n.visible === false) return
    if (parts.length >= PARTS_MAX || depth > DEPTH_MAX) {
      isCut = true
      return
    }
    const box = boxOf(n) ?? [corner[0], corner[1], 0, 0]
    const text = n.type === 'TEXT' ? clean(typeof n.characters === 'string' ? redactSecretsInText(n.characters) : '', TEXT_MAX) : ''
    const pictured = listOf(n.fills).some((f) => f.type === 'IMAGE' && visible(f))
    const component = componentOf(n, names, set)
    const at = parts.length
    parts.push({
      id: clean(n.id, NAME_MAX),
      in: parent,
      kind: n.type === 'TEXT' ? 'text' : component.component ? 'component' : pictured ? 'picture' : 'part',
      name: clean(n.name, NAME_MAX),
      ...(text ? { text } : {}),
      ...component,
      look: lookOf(n),
      box: parent === -1 ? [0, 0, pixel(box[2]), pixel(box[3])] : [pixel(box[0] - corner[0]), pixel(box[1] - corner[1]), pixel(box[2]), pixel(box[3])],
    })
    const own = n.type === 'COMPONENT_SET' ? clean(n.name, NAME_MAX) : null
    for (const child of listOf(n.children)) add(child, at, [box[0], box[1]], own, depth + 1)
  }
  add(node, -1, [0, 0], null, 0)
  return { name: clean(node.name, FIGMA_LIMITS.nameChars) || 'Frame', type: clean(node.type, 40), parts, cut: isCut }
}

export const sizeOf = (content: FrameContent): { width: number; height: number } => ({ width: Math.round(content.parts[0]?.box[2] ?? 0), height: Math.round(content.parts[0]?.box[3] ?? 0) })

// ── the comparison ───────────────────────────────────────────────────────────

const sameProps = (a: FramePart, b: FramePart) => JSON.stringify(a.props ?? {}) === JSON.stringify(b.props ?? {})
const near = (a: number, b: number) => Math.abs(a - b) <= NEAR_PX
const propsText = (of: Record<string, string> | undefined, keys: readonly string[]) => cut(keys.map((k) => `${k}: ${of?.[k] ?? '–'}`).join(', '), FIGMA_LIMITS.differenceChars)

/** The parts of a version, with what the comparison asks of them. */
class Side {
  readonly inside: number[][]
  /** From the corner of the frame. */
  readonly corner: Array<[number, number]> = []

  constructor(readonly parts: readonly FramePart[]) {
    this.inside = parts.map(() => [])
    parts.forEach((p, i) => {
      if (p.in >= 0) this.inside[p.in]!.push(i)
      const at = p.in >= 0 ? this.corner[p.in]! : [0, 0]
      this.corner.push([at[0]! + p.box[0], at[1]! + p.box[1]])
    })
  }

  /** The words in a part, in the order of its layers. */
  words(i: number): string {
    const out: string[] = []
    const add = (at: number) => {
      if (this.parts[at]!.text) out.push(this.parts[at]!.text!)
      if (out.length < 20) this.inside[at]!.forEach(add)
    }
    add(i)
    return cut(out.join(' · '), FIGMA_LIMITS.differenceChars)
  }

  label(i: number): string {
    const p = this.parts[i]!
    return cut(p.kind === 'text' && p.text ? p.text : p.name || p.component || 'Layer', NAME_MAX)
  }
}

/** What makes two parts of different ids the same drawing. */
const drawingOf = (p: FramePart) => JSON.stringify([p.kind, p.text ?? '', p.component ?? '', p.props ?? {}, p.look, Math.round(p.box[2] / NEAR_PX), Math.round(p.box[3] / NEAR_PX)])

/** Which part of `before` each part of `after` is. */
function pairsOf(before: Side, after: Side): Map<number, number> {
  const pairs = new Map<number, number>([[0, 0]])
  const byId = new Map(before.parts.map((p, i) => [p.id, i]))
  const left = new Set(before.parts.keys())
  left.delete(0)
  after.parts.forEach((p, i) => {
    const was = i === 0 ? undefined : byId.get(p.id)
    if (was === undefined || !left.has(was) || before.parts[was]!.kind !== p.kind) return
    pairs.set(i, was)
    left.delete(was)
  })
  const drawings = new Map<string, number[]>()
  for (const i of left) drawings.set(drawingOf(before.parts[i]!), [...(drawings.get(drawingOf(before.parts[i]!)) ?? []), i])
  after.parts.forEach((p, i) => {
    if (pairs.has(i)) return
    const same = drawings.get(drawingOf(p))
    if (!same?.length) return
    // of several equal ones the one that stood closest
    const distance = (was: number) => Math.abs(before.corner[was]![0] - after.corner[i]![0]) + Math.abs(before.corner[was]![1] - after.corner[i]![1])
    const was = same.reduce((best, w) => (distance(w) < distance(best) ? w : best))
    same.splice(same.indexOf(was), 1)
    pairs.set(i, was)
  })
  return pairs
}

/** The parts of one side that the other has not: the outermost ones, each once. */
function alone(side: Side, isPaired: (i: number) => boolean, isLeftOut: (i: number) => boolean): number[] {
  const holds: boolean[] = side.parts.map((_, i) => isPaired(i))
  for (let i = side.parts.length - 1; i > 0; i--) if (holds[i]) holds[side.parts[i]!.in] = true
  const out: number[] = []
  const look = (i: number) => {
    if (isLeftOut(i)) return
    const p = side.parts[i]!
    // a layer that only holds others is told for what is new in it, or as one when all of it is
    if (!isPaired(i) && (p.look !== '' || p.kind !== 'part' || !holds[i])) {
      if (p.look !== '' || p.kind !== 'part' || side.inside[i]!.length > 0) out.push(i)
      if (!holds[i]) return
    }
    side.inside[i]!.forEach(look)
  }
  side.inside[0]?.forEach(look)
  return out
}

/** Everything a person would see differently, the most telling first; empty when the two show the same. */
export function frameDifferences(was: FrameContent, now: FrameContent): FrameDifference[] {
  const [before, after] = [new Side(was.parts), new Side(now.parts)]
  const pairs = pairsOf(before, after)
  const found: Record<FrameDifferenceKind, FrameDifference[]> = { text: [], state: [], component: [], added: [], removed: [], look: [], size: [], place: [] }
  const add = (what: FrameDifferenceKind, part: string, from: string | null, to: string | null) => found[what].push({ what, part, before: from, after: to })
  // what a component looks like in another state is said by the state
  const replaced = { before: new Set<number>(), after: new Set<number>() }
  after.parts.forEach((p, i) => {
    const w = pairs.get(i)
    const inside = replaced.after.has(p.in)
    if (inside) replaced.after.add(i)
    if (w === undefined) return
    const b = before.parts[w]!
    if ((b.text ?? '') !== (p.text ?? '')) add('text', after.label(i), cut(b.text ?? '', FIGMA_LIMITS.differenceChars), cut(p.text ?? '', FIGMA_LIMITS.differenceChars))
    if (inside) return
    if ((b.component ?? '') !== (p.component ?? '')) {
      add('component', after.label(i), b.component ?? null, p.component ?? null)
      replaced.after.add(i)
      replaced.before.add(w)
    } else if (!sameProps(b, p)) {
      const keys = [...new Set([...Object.keys(b.props ?? {}), ...Object.keys(p.props ?? {})])].filter((k) => b.props?.[k] !== p.props?.[k])
      add('state', after.label(i), propsText(b.props, keys), propsText(p.props, keys))
      replaced.after.add(i)
      replaced.before.add(w)
    }
    if (replaced.after.has(i)) return
    if (b.look !== p.look) add('look', after.label(i), null, null)
    // a layer that only holds others is as large as they are
    const holds = p.look === '' && p.kind === 'part' && i !== 0
    if (!holds && (b.text ?? '') === (p.text ?? '') && (!near(b.box[2], p.box[2]) || !near(b.box[3], p.box[3]))) {
      const [x, y] = [b, p].map((q) => `${Math.round(q.box[2])} × ${Math.round(q.box[3])}`)
      add('size', after.label(i), x!, y!)
    }
    if (i === 0 || holds) return
    const together = pairs.get(p.in) === b.in
    const moved = together ? !near(b.box[0], p.box[0]) || !near(b.box[1], p.box[1]) : !near(before.corner[w]![0], after.corner[i]![0]) || !near(before.corner[w]![1], after.corner[i]![1])
    if (moved) add('place', after.label(i), null, null)
  })
  before.parts.forEach((p, i) => {
    if (replaced.before.has(p.in)) replaced.before.add(i)
  })
  const paired = new Set(pairs.values())
  for (const i of alone(after, (n) => pairs.has(n), (n) => replaced.after.has(n))) add('added', after.label(i), null, after.words(i) || null)
  for (const i of alone(before, (n) => paired.has(n), (n) => replaced.before.has(n))) add('removed', before.label(i), before.words(i) || null, null)
  return [...found.text, ...found.state, ...found.component, ...found.added, ...found.removed, ...found.look, ...found.size, ...found.place]
}

// ── in words ─────────────────────────────────────────────────────────────────

/** The names that Figma gives a layer by itself say nothing. */
const BY_ITSELF = /^(?:frame|group|rectangle|ellipse|vector|line|auto layout|container|layer|union|subtract|star|polygon|section)\s*\d*$/i

/** The frame as text: its words, components with their states, and named parts, indented as they lie in each other. */
export function frameOutline(content: FrameContent, maxChars: number): { text: string; cut: boolean } {
  const side = new Side(content.parts)
  const lines: string[] = []
  let length = 0
  let isCut = content.cut
  const line = (depth: number, text: string): void => {
    const one = `${'  '.repeat(Math.min(depth, 12))}- ${text}`
    if (length + one.length + 1 > maxChars) {
      isCut = true
      return
    }
    lines.push(one)
    length += one.length + 1
  }
  const tell = (i: number, depth: number): void => {
    const p = content.parts[i]!
    if (p.kind === 'text') {
      if (p.text) line(depth, JSON.stringify(p.text))
      return
    }
    const props = Object.entries(p.props ?? {})
    const states = props.length > 0 ? ` (${props.map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''
    const name = p.name && !BY_ITSELF.test(p.name) && p.name !== p.component ? p.name : ''
    const said = p.kind === 'component' ? `${name ? `${name}, ` : ''}component ${p.component}${states}` : p.kind === 'picture' ? `picture${name ? ` ${name}` : ''}` : side.words(i) ? name : ''
    if (said) line(depth, said)
    side.inside[i]!.forEach((c) => tell(c, said ? depth + 1 : depth))
  }
  side.inside[0]?.forEach((i) => tell(i, 0))
  return { text: lines.join('\n'), cut: isCut }
}
