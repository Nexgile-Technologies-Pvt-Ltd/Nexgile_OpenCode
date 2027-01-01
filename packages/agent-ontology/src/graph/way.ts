/** The way from one box to another one over what joins them, and the boxes that stand alone (GRF-5). Pure. */
import type { Folded } from './fold.ts'
import type { Graph, GraphBox, GraphLine } from './graph.ts'

export interface Way {
  /** From the first to the last one: one more than there are lines. */
  boxes: GraphBox[]
  /** Each joins the box before it with the next one. It may point either way. */
  lines: GraphLine[]
}
/** Of two ways that are as long the one is taken that says more: links that are decided on, then proposals, and only then what merely speaks about something. */
const penaltyOf = ({ kind, state, entry }: GraphLine): number => (kind === 'link' ? (state === 'approved' && !entry?.leaving ? 0 : 1) : kind === 'part' ? 2 : 3)

/** The way with the fewest steps. Null: nothing joins them, or one of them is not there. The same graph gives the same way. */
export function wayBetween({ boxes, lines }: Graph, from: string, to: string): Way | null {
  const there = new Map(boxes.map((box) => [box.key, box]))
  if (!there.has(from) || !there.has(to)) return null
  const at = new Map<string, GraphLine[]>()
  for (const line of lines) {
    if (line.from === line.to) continue
    for (const end of [line.from, line.to]) {
      const own = at.get(end)
      if (own) own.push(line)
      else at.set(end, [line])
    }
  }
  const came = new Map<string, { penalty: number; over: GraphLine | null; from: string }>([[from, { penalty: 0, over: null, from }]])
  for (let front = [from]; front.length > 0 && !came.has(to); ) {
    const next = new Map<string, { penalty: number; over: GraphLine; from: string }>()
    for (const key of front) {
      for (const line of at.get(key) ?? []) {
        const other = line.from === key ? line.to : line.from
        if (came.has(other)) continue
        const penalty = came.get(key)!.penalty + penaltyOf(line)
        if (penalty < (next.get(other)?.penalty ?? Infinity)) next.set(other, { penalty, over: line, from: key })
      }
    }
    for (const [key, one] of next) came.set(key, one)
    front = [...next.keys()]
  }
  if (!came.has(to)) return null
  const way: Way = { boxes: [there.get(to)!], lines: [] }
  for (let step = came.get(to)!; step.over !== null; step = came.get(step.from)!) {
    way.lines.unshift(step.over)
    way.boxes.unshift(there.get(step.from)!)
  }
  return way
}

/** The keys of a way in a picture in which some groups are folded: of its boxes, or of the groups that they are in, and of the lines between them. */
export function wayIn({ groups, lines }: Folded, way: Way): Set<string> {
  const inside = new Map(groups.flatMap(({ key, isFolded, boxes }) => (isFolded ? boxes.map((box) => [box.key, key] as const) : [])))
  const seen = way.boxes.map(({ key }) => inside.get(key) ?? key)
  const keys = new Set(seen)
  way.lines.forEach(({ key, from, to }, i) => {
    const [a, b] = [seen[i]!, seen[i + 1]!]
    if (!inside.has(from) && !inside.has(to)) keys.add(key)
    else if (a !== b) for (const line of lines) if ((line.from === a && line.to === b) || (line.from === b && line.to === a)) keys.add(line.key)
  })
  return keys
}

/**
 * What stands alone: a thing or an object that no link joins with another one, and a number, a word or something else that speaks about nothing. That a word speaks
 * about a thing does not join the thing with anything.
 */
export function aloneIn({ boxes, lines }: Graph): Set<string> {
  const isJoined = new Set<string>()
  for (const { kind, from, to } of lines) {
    if (from === to) continue
    // a part belongs to its thing, and the thing may still stand alone
    if (kind !== 'part') isJoined.add(from)
    if (kind !== 'about') isJoined.add(to)
  }
  return new Set(boxes.flatMap(({ key }) => (isJoined.has(key) ? [] : [key])))
}
