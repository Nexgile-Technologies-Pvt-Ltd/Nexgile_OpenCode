/** One thing with what goes with it, for a screen on which the whole map is too small to be pressed (GRF-4). Made of the same graph as the picture. Pure. */
import { type Graph, type GraphBox, graphKey, type GraphLine } from '@nexgile/agent-ontology/graph'
import { collator } from '../../format'
import { nameOf } from './words'

export interface Neighbour {
  box: GraphBox
  /** What people call links: each has a word, and is an entry of its own. */
  links: GraphLine[]
}
export interface Around {
  middle: GraphBox
  /** What leads to it. */
  above: Neighbour[]
  /** What it leads to, and then the numbers and words that speak about it. */
  below: Neighbour[]
  /** Links from the middle to itself. */
  loops: GraphLine[]
}

const ORDER: Partial<Record<GraphBox['kind'], number>> = { thing: 0, object: 0, number: 1, word: 2 }

export function aroundOf({ boxes, lines }: Graph, middle: string): Around | null {
  const own = new Map(boxes.map((box) => [box.key, box]))
  const box = own.get(middle)
  if (!box) return null
  const others = new Map<string, Neighbour & { leadsHere: boolean }>()
  const loops: GraphLine[] = []
  for (const line of lines) {
    const [from, to] = [line.from === middle, line.to === middle]
    if (!from && !to) continue
    if (from && to) { if (line.kind === 'link') loops.push(line); continue }
    const key = from ? line.to : line.from
    const other = own.get(key)
    if (!other) continue
    const one = others.get(key) ?? others.set(key, { box: other, links: [], leadsHere: false }).get(key)!
    if (line.kind !== 'link') continue
    one.links.push(line)
    if (to) one.leadsHere = true
  }
  const { compare } = collator(undefined, { numeric: true, sensitivity: 'base' })
  const all = [...others.values()].sort((a, b) => Number(b.links.length > 0) - Number(a.links.length > 0) || (ORDER[a.box.kind] ?? 3) - (ORDER[b.box.kind] ?? 3) || compare(nameOf(a.box.entry), nameOf(b.box.entry)))
  const plain = ({ box: one, links }: Neighbour): Neighbour => ({ box: one, links })
  return { middle: box, above: all.filter(({ leadsHere }) => leadsHere).map(plain), below: all.filter(({ leadsHere }) => !leadsHere).map(plain), loops }
}

/** Which one stands in the middle: what is open, else what stood there last, else what most hangs on. Of a link: the end at which somebody is already. */
export function middleOf(graph: Graph, open: string | null, last: string | null): string | null {
  const has = (key: string | null | undefined): key is string => key != null && graph.boxes.some((box) => box.key === key)
  const line = open === null ? undefined : graph.lines.find(({ key, entry }) => key === open && entry !== undefined)
  if (line) return last === line.to ? line.to : line.from
  const box = open === null ? undefined : graph.boxes.find(({ key, parts }) => key === open || parts.some((part) => graphKey(part) === open))
  if (box) return box.key
  if (has(last)) return last
  const counts = new Map<string, number>()
  for (const { from, to, kind } of graph.lines) for (const key of new Set([from, to])) counts.set(key, (counts.get(key) ?? 0) + (kind === 'link' ? 2 : 1))
  return graph.boxes.reduce<GraphBox | null>((best, one) => (best === null || (counts.get(one.key) ?? 0) > (counts.get(best.key) ?? 0) ? one : best), null)?.key ?? null
}
