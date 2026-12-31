/** What a picture of the whole graph shows: a circle for each kind, inside those that somebody has opened their groups or things, and a line for what joins two circles. Pure. */
import { thingAt, type WholeGraph } from './graph.ts'
import { type About, type Group, GROUP_LIMITS, groupsIn, ofKind, type RankOf } from './groups.ts'

export const PICTURE_LIMITS = { /** Circles and lines. */ marks: 2_000, circles: 1_200, /** Places that somebody asks for at once. */ open: 60 } as const

export interface Circle {
  place: string
  /** The circle in which it lies. Null: it is one of a kind. */
  inside: string | null
  kind: string
  what: 'kind' | 'thing' | About['is']
  /** Of a circle for one thing: this one. Of a group: what it is around. */
  thing: number | null
  /** Of a group by names: its first and its last one. */
  names: [number, number] | null
  things: number
  /** At least one side of each is in here. */
  facts: number
  /** It has something inside that can be shown. */
  opens: boolean
  isOpen: boolean
}
export interface Line {
  /** Places. Both can be the same: the facts between the things inside of one circle. */
  from: string
  to: string
  link: string
  facts: number
}
export interface Picture {
  circles: Circle[]
  /** The strongest ones, when there is no room for all. */
  lines: Line[]
  left: { lines: number; facts: number }
  /** Some of the places that were asked for stay closed, because there would be too many circles. */
  isCrowded: boolean
  /** Where the thing is that was looked for. Null: it is not in this graph, or nobody looked for one. */
  at: string | null
}

type Own = Circle & { members: number[]; used: Set<number>; parent: number }

/** `open`: the places that are open, those that matter most first. `thing`: everything around this one is opened too, before the others. */
export async function pictureOf(graph: WholeGraph, { open, thing = null, most = PICTURE_LIMITS }: { open: readonly string[]; thing?: number | null; most?: { marks: number; circles: number } }, rankOf: RankOf): Promise<Picture> {
  const circles: Own[] = graph.kinds.flatMap((kind) => {
    const members = ofKind(graph, kind)
    return members.length === 0 ? [] : [{ place: kind, inside: null, kind, what: 'kind' as const, thing: null, names: null, things: members.length, facts: 0, opens: true, isOpen: false, members, used: new Set<number>(), parent: -1 }]
  })
  const at = new Map(circles.map((circle, index) => [circle.place, index]))
  /** The innermost circle in which each thing lies. */
  const lies = new Int32Array(graph.ids.length)
  circles.forEach(({ members }, index) => members.forEach((one) => (lies[one] = index)))
  let isCrowded = false

  const add = (circle: Omit<Own, 'isOpen' | 'facts' | 'things'>): void => {
    const index = circles.push({ ...circle, things: circle.members.length, facts: 0, isOpen: false }) - 1
    at.set(circle.place, index)
    for (const one of circle.members) lies[one] = index
  }
  const openUp = async (index: number): Promise<boolean> => {
    const circle = circles[index]!
    if (circle.isOpen) return true
    if (!circle.opens) return false
    const { place, kind, members, used } = circle
    const groups = await groupsIn(graph, members, used, rankOf)
    if (circles.length + (groups ?? members).length > most.circles) {
      isCrowded = true
      return false
    }
    circle.isOpen = true
    const inner = { inside: place, kind, parent: index }
    for (const group of groups ?? []) add({ ...inner, place: `${place}.${group.step}`, what: group.about.is, ...pointsOf(group), opens: true, members: group.things, used: group.about.is === 'around' ? new Set([...used, group.about.hub]) : used })
    if (groups === null) for (const one of members) add({ ...inner, place: `${place}.t${graph.ids[one]}`, what: 'thing', thing: one, names: null, opens: false, members: [one], used })
    return true
  }

  if (thing !== null) while (circles[lies[thing]!]!.what !== 'thing' && (await openUp(lies[thing]!))) {}
  const wanted = [...new Set(open)].slice(0, PICTURE_LIMITS.open)
  for (const place of wanted) {
    // a circle can only be open inside of an open one
    const steps = place.split('.')
    for (let to = 1; to <= steps.length; to++) {
      const index = at.get(steps.slice(0, to).join('.'))
      if (index === undefined || !(await openUp(index))) break
    }
  }

  const { lines, left } = linesOf(graph, circles, lies, Math.max(0, most.marks - circles.length))
  return { circles: circles.map(({ members: _members, used: _used, parent: _parent, ...circle }) => circle), lines, left, isCrowded, at: thing === null ? null : circles[lies[thing]!]!.place }
}

const pointsOf = ({ about }: Group): Pick<Circle, 'thing' | 'names'> => ({ thing: about.is === 'around' ? about.hub : null, names: about.is === 'names' ? [about.first, about.last] : null })

/** What joins the innermost circles, and how many facts each circle has. */
function linesOf(graph: WholeGraph, circles: Own[], lies: Int32Array, room: number): Pick<Picture, 'lines' | 'left'> {
  const { from, to, link, links } = graph
  const counted = new Int32Array(circles.length).fill(-1)
  const found = new Map<number, number>()
  for (let i = 0; i < from.length; i++) {
    const [a, b] = [lies[from[i]!]!, lies[to[i]!]!]
    for (const side of [a, b]) {
      for (let one = side; one !== -1 && counted[one] !== i; one = circles[one]!.parent) {
        counted[one] = i
        circles[one]!.facts++
      }
    }
    const key = (a * circles.length + b) * links.length + link[i]!
    found.set(key, (found.get(key) ?? 0) + 1)
  }
  const all = [...found].sort(([a, left], [b, right]) => right - left || a - b)
  return {
    lines: all.slice(0, room).map(([key, facts]) => {
      const pair = Math.floor(key / links.length)
      return { from: circles[Math.floor(pair / circles.length)]!.place, to: circles[pair % circles.length]!.place, link: links[key % links.length]!, facts }
    }),
    left: { lines: Math.max(0, all.length - room), facts: all.slice(room).reduce((sum, [, facts]) => sum + facts, 0) },
  }
}

/** Where a thing of the database stands in this graph. */
export const wantedThing = (graph: WholeGraph, id: string | null): number | null => {
  const at = id === null ? -1 : thingAt(graph, Number(id))
  return at === -1 ? null : at
}
export { GROUP_LIMITS }
