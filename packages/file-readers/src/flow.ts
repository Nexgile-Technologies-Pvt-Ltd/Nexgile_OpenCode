/**
 * What the lines of a drawing say about its boxes (DRD-8), as text: `Check order -> [over 1,000] -> Manager approves`.
 * It is read from the file alone, without a model:
 *
 * - A line leads from box to box where the file says so. An end that only lies at a box counts as well, because many
 *   people draw an arrow without fastening it.
 * - The words of a line are its own, or a small text box beside it, which is how PowerPoint and Word label a line.
 * - A box without words has those of the text boxes in it, or of the one right below it, as the icon of a system has.
 * - A line without an arrowhead reads `A -- B`, one with two `A <-> B`. An arrow that ends nowhere says so. A line
 *   without an arrowhead that does not lead from one box to another is a mere stroke, such as the one under a title.
 */
import type { Box } from './pptx-order.ts'

/** Lengths are in inches, whatever the format counts in. */
export interface Point {
  x: number
  y: number
}
export interface FlowBox {
  id: string
  words: string
  /** What it is, for a box without words, such as `router`. */
  kind?: string
  /** Null when the file does not say where it stands. */
  box: Box | null
  /** Whether its words can be those of a line beside it. */
  isLabel?: boolean
}
export interface FlowEnd {
  /** The box it is fastened to. */
  boxId: string | null
  at: Point | null
  arrow: boolean
}
export interface FlowLine {
  start: FlowEnd
  end: FlowEnd
  words: string
  /** Its corners. */
  path: Point[]
  /** A thick arrow that is a shape itself: it counts only between two boxes, from which it may keep a distance. */
  isShape?: boolean
}
export interface Flow {
  boxes: FlowBox[]
  lines: FlowLine[]
}

/** How far a line may end from a box and still belong to it. */
const REACH = 0.12
const SHAPE_REACH = 0.4
/** How far from its line a label may stand, and how long it may be. */
const LABEL_REACH = 0.16
const LABEL_MAX_CHARS = 60
const MAX_WORDS_CHARS = 120
/** Above this many pairs of a line and a box, such as a map with a shape for each town, only fastened ends count. */
const MAX_PAIRS = 4_000_000
const NO_END = '(a line without an end)'

/**
 * The lines of a label as one line: a few short ones are one name that somebody broke to fit its box, others are parted
 * by ` / `.
 */
export function labelLine(lines: readonly string[]): string {
  const words = lines.map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line !== '')
  return words.join(words.length <= 4 && words.every((line) => line.length <= 24) ? ' ' : ' / ')
}

/** What the two ends of a line in an entity diagram say: `exactly one to zero or more`. */
export const howManyToHowMany = (ends: readonly string[]): string => ends.filter((end) => end !== '').join(' to ')

const area = (box: Box) => box.width * box.height
const middle = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
/** How far a point lies outside of a box; 0 in it. */
const outside = (p: Point, box: Box) => Math.hypot(Math.max(box.x - p.x, 0, p.x - box.x - box.width), Math.max(box.y - p.y, 0, p.y - box.y - box.height))
const contains = (outer: Box, inner: Box) => outside(middle(inner), outer) === 0 && area(outer) > area(inner)

/** How far a line passes from a box; 0 when it runs through it. Infinity when it is far away. */
function distance(path: Point[], box: Box): number {
  const [xs, ys] = [path.map((p) => p.x), path.map((p) => p.y)]
  if (Math.max(...xs) < box.x - LABEL_REACH || Math.min(...xs) > box.x + box.width + LABEL_REACH || Math.max(...ys) < box.y - LABEL_REACH || Math.min(...ys) > box.y + box.height + LABEL_REACH) return Infinity
  let least = Infinity
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!]
    // points along the line are near enough for a label
    const steps = Math.min(200, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05) || 1)
    for (let s = 0; s <= steps; s++) least = Math.min(least, outside({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps }, box))
  }
  return least
}

interface Link {
  from: FlowBox | null
  to: FlowBox | null
  words: string
  arrow: '->' | '<->' | '--'
}

export class FlowReader {
  readonly #byId: Map<string, FlowBox>
  readonly #ends: Array<{ line: FlowLine; start: FlowBox | null; end: FlowBox | null }>
  readonly #attached = new Set<FlowBox>()
  readonly #names: Map<FlowBox, { words: string; from: FlowBox[] }>
  readonly #isLarge: boolean

  constructor(private readonly flow: Flow) {
    this.#byId = new Map(flow.boxes.map((box) => [box.id, box]))
    this.#isLarge = flow.boxes.length * flow.lines.length > MAX_PAIRS
    this.#ends = flow.lines.map((line) => {
      const [start, end] = [this.#fastened(line.start), this.#fastened(line.end)]
      return { line, start: start ?? this.#touched(line, line.start, end), end: end ?? this.#touched(line, line.end, start) }
    })
    for (const { start, end } of this.#ends) for (const box of [start, end]) if (box) this.#attached.add(box)
    this.#names = new Map([...this.#attached].map((box) => {
      const from = this.#named(box)
      return [box, { words: from.map(({ words }) => words).join(' / '), from }]
    }))
  }

  #fastened = (end: FlowEnd): FlowBox | null => (end.boxId === null ? null : (this.#byId.get(end.boxId) ?? null))

  /** The smallest box at the end of a line; one that holds the whole line is behind it, such as a lane. */
  #touched(line: FlowLine, { at }: FlowEnd, other: FlowBox | null): FlowBox | null {
    if (!at || this.#isLarge) return null
    const far = line.start.at === at ? line.end.at : line.start.at
    const reach = line.isShape ? SHAPE_REACH : REACH
    let found: FlowBox | null = null
    for (const box of this.flow.boxes) {
      if (!box.box || box === other || outside(at, box.box) > reach || (far && outside(far, box.box) === 0)) continue
      if (!found || this.#isNearer(at, box, found)) found = box
    }
    return found
  }

  #isNearer(at: Point, a: FlowBox, b: FlowBox): boolean {
    const [inA, inB] = [outside(at, a.box!), outside(at, b.box!)]
    return inA === 0 && inB === 0 ? area(a.box!) < area(b.box!) : inA < inB
  }

  /** The box or the boxes that say what a box at a line is: itself, those in it, or the one right below it. */
  #named(box: FlowBox): FlowBox[] {
    if (box.words !== '' || !box.box || this.#isLarge) return [box]
    const at = box.box
    const free = this.flow.boxes.filter((other) => other !== box && other.box && other.words !== '' && !this.#attached.has(other))
    const inIt = free.filter((other) => contains(at, other.box!))
    if (inIt.length > 0) return inIt.length > 3 ? [] : inIt
    return free.filter(({ box: other }) => other!.y >= at.y + at.height - REACH && other!.y <= at.y + at.height + LABEL_REACH && Math.abs(middle(other!).x - middle(at).x) <= at.width / 2).slice(0, 1)
  }
  #wordsOf = (box: FlowBox): string => this.#names.get(box)?.words ?? ''

  /** The labels of the lines: each small text box that belongs to nothing else, at the line it stands nearest to. */
  #labels(): Map<FlowLine, string[]> {
    const labels = new Map<FlowLine, string[]>()
    if (this.#isLarge) return labels
    const used = new Set([...this.#names.values()].flatMap(({ from }) => from))
    const holders = [...this.#attached].flatMap(({ box }) => (box ? [box] : []))
    const lines = this.#ends.filter(({ start, end }) => start || end).map(({ line }) => line)
    for (const box of this.flow.boxes) {
      if (box.isLabel === false || !box.box || box.words === '' || box.words.length > LABEL_MAX_CHARS || this.#attached.has(box) || used.has(box)) continue
      const at = box.box
      if (holders.some((holder) => contains(at, holder))) continue
      let nearest: { line: FlowLine; far: number } | null = null
      for (const line of lines) {
        if (line.words !== '' || line.isShape) continue
        const far = distance(line.path, box.box)
        // of two lines through the same box, the one that passes its middle
        const exact = far + distance(line.path, { ...middle(box.box), width: 0, height: 0 }) / 100
        if (far <= LABEL_REACH && (!nearest || exact < nearest.far)) nearest = { line, far: exact }
      }
      if (nearest) labels.set(nearest.line, [...(labels.get(nearest.line) ?? []), box.words])
    }
    return labels
  }

  /** The lines as text, in the order of the process where there is one; empty for a drawing without any. */
  steps(): string[] {
    const labels = this.#labels()
    const links = this.#ends.flatMap(({ line, start, end }): Link[] => {
      const words = line.words || (labels.get(line) ?? []).join(' / ')
      const [back, on] = [line.start.arrow, line.end.arrow]
      const isWhole = start && end
      const isFastened = this.#fastened(line.start) ?? this.#fastened(line.end)
      if (line.isShape ? !isWhole : !isFastened && !line.words && (isWhole ? start === end : !back && !on)) return []
      if (isWhole && !words && !this.#wordsOf(start) && !this.#wordsOf(end)) return []
      const arrow = back && on ? '<->' : back || on ? '->' : '--'
      return [back && !on ? { from: end, to: start, words, arrow } : { from: start, to: end, words, arrow }]
    })
    const names = this.#numbered(links)
    const name = (box: FlowBox | null) => (box ? names.get(box)! : NO_END)
    const lost = links.filter(({ from, to, words }) => !from && !to && !words)
    const steps = inFlowOrder(links.filter((link) => !lost.includes(link))).map(({ from, to, words, arrow }) => [name(from), ...(words ? [`[${words}]`] : []), name(to)].join(` ${arrow} `))
    return [...steps, ...(lost.length > 0 ? [`${lost.length === 1 ? 'An arrow that touches' : `${lost.length} arrows that touch`} no box ${NO_END}`] : [])]
  }

  /** The name of each box at a line; boxes with the same words are numbered. */
  #numbered(links: Link[]): Map<FlowBox, string> {
    const boxes = [...new Set(links.flatMap(({ from, to }) => [from, to]))].filter((box) => box !== null).sort(byPlace)
    const words = new Map(boxes.map((box) => [box, short(this.#wordsOf(box)) || `(${box.kind || 'a box'} without words)`]))
    const count = Map.groupBy(boxes, (box) => words.get(box)!)
    return new Map(boxes.map((box) => {
      const same = count.get(words.get(box)!)!
      return [box, same.length > 1 ? `${words.get(box)} (${same.indexOf(box) + 1})` : words.get(box)!]
    }))
  }
}

/** The steps of a drawing as a list under a line that says what they are; '' without any. The words are the file's, on one line each. */
export function flowMarkdown(heading: string, flow: Flow): string {
  const steps = new FlowReader(flow).steps()
  return steps.length > 0 ? `${heading}\n\n${steps.map((step) => `- ${step.replace(/^(\d+(?=[.)]\s)|(?=[#>*+-]\s))/, '$1\\')}`).join('\n')}` : ''
}

const short = (words: string) => (words.length > MAX_WORDS_CHARS ? `${words.slice(0, MAX_WORDS_CHARS).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : words)
const byPlace = (a: FlowBox, b: FlowBox) => (a.box?.y ?? 0) - (b.box?.y ?? 0) || (a.box?.x ?? 0) - (b.box?.x ?? 0)

/** From the boxes that nothing leads to along the arrows, so that a process reads from its start. */
function inFlowOrder(links: Link[]): Link[] {
  const from = Map.groupBy(links, (link) => link.from)
  const reached = new Set(links.flatMap(({ from: a, to }) => (to && a !== to ? [to] : [])))
  const boxes = [...from.keys()].filter((box) => box !== null).sort(byPlace)
  const out: Link[] = [...(from.get(null) ?? [])]
  const seen = new Set<FlowBox>()
  for (const first of [...boxes.filter((box) => !reached.has(box)), ...boxes]) {
    const open = [first]
    for (let at = open.pop(); at; at = open.pop()) {
      if (seen.has(at)) continue
      seen.add(at)
      const next = [...(from.get(at) ?? [])].sort((a, b) => (a.to && b.to ? byPlace(a.to, b.to) : 0))
      out.push(...next)
      open.push(...next.flatMap(({ to }) => (to ? [to] : [])).reverse())
    }
  }
  return out
}
