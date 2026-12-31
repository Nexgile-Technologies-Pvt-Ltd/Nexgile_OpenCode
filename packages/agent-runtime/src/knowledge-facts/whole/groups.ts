/**
 * How the things of a kind are divided, so that nobody has to look at twenty thousand points: around what most of them belong to ("around Northwind lamps"), and where there is no such
 * thing, by their names ("A-100 to A-299"). A group opens into smaller ones until its things can be shown themselves. The same facts are always divided in the same way. Pure.
 *
 * A place in the graph is written as the way there: `order`, `order.h812`, `order.h812.r`, `order.h812.r.n3`. A thing is `t` with its number.
 */
import { besideOf, thingAt, type WholeGraph } from './graph.ts'

export const GROUP_LIMITS = { /** So many things are shown themselves. */ things: 200, /** So many groups has one place. */ groups: 40 } as const

export type About =
  /** What all of them belong to: a thing of the graph. */
  | { is: 'around'; hub: number }
  /** Those that belong to something smaller, or to nothing. */
  | { is: 'rest' }
  /** From this name to that one, in the order of the alphabet. */
  | { is: 'names'; first: number; last: number }
export interface Group {
  /** The last step of its place. */
  step: string
  things: number[]
  about: About
}

/** The things of a kind in the order of their names: each with its rank. */
export type RankOf = (kind: string) => Promise<(thing: number) => number>

/** What this place is divided into. Null: its things are few enough to be shown themselves. `used`: what this place and those around it are about already. */
export async function groupsIn(graph: WholeGraph, things: readonly number[], used: ReadonlySet<number>, rankOf: RankOf): Promise<Group[] | null> {
  if (things.length <= GROUP_LIMITS.things) return null
  return aroundHubs(graph, things, used) ?? byName(graph, things, rankOf)
}

/** One thing that nearly all of them belong to divides nothing. */
const NEARLY_ALL = 0.9
const MOST_TIMES = 8
function aroundHubs(graph: WholeGraph, things: readonly number[], used: ReadonlySet<number>): Group[] | null {
  const { begin, other } = besideOf(graph)
  const { degree, ids } = graph
  const without = new Set(used)
  for (let times = 0; times < MOST_TIMES; times++) {
    const groups = new Map<number, number[]>()
    const rest: number[] = []
    for (const thing of things) {
      let hub = -1
      for (let i = begin[thing]!; i < begin[thing + 1]!; i++) {
        const one = other[i]!
        if (!without.has(one) && (hub === -1 || degree[one]! > degree[hub]! || (degree[one] === degree[hub] && one < hub))) hub = one
      }
      if (hub === -1) rest.push(thing)
      else if (groups.has(hub)) groups.get(hub)!.push(thing)
      else groups.set(hub, [thing])
    }
    const sorted = [...groups].sort(([a, left], [b, right]) => right.length - left.length || a - b)
    const [largest] = sorted
    if (!largest) return null
    if (largest[1].length > things.length * NEARLY_ALL) {
      without.add(largest[0])
      continue
    }
    const own = sorted.filter(([, group]) => group.length > 1).slice(0, sorted.length + (rest.length > 0 ? 1 : 0) > GROUP_LIMITS.groups ? GROUP_LIMITS.groups - 1 : undefined)
    for (const [, group] of sorted.slice(own.length)) rest.push(...group)
    // most of them belong to something small: a chain, or pairs
    if (rest.length > things.length / 2) return null
    return [...own.map(([hub, group]): Group => ({ step: `h${ids[hub]}`, things: group, about: { is: 'around', hub } })), ...(rest.length > 0 ? [{ step: 'r', things: rest.sort((a, b) => a - b), about: { is: 'rest' } } satisfies Group] : [])]
  }
  return null
}

async function byName(graph: WholeGraph, things: readonly number[], rankOf: RankOf): Promise<Group[]> {
  const rank = await rankOf(graph.kinds[graph.kindOf[things[0]!]!]!)
  const sorted = [...things].sort((a, b) => rank(a) - rank(b) || a - b)
  const count = Math.min(GROUP_LIMITS.groups, Math.ceil(things.length / GROUP_LIMITS.things))
  return Array.from({ length: count }, (_, at) => {
    const own = sorted.slice(Math.floor((at * sorted.length) / count), Math.floor(((at + 1) * sorted.length) / count))
    return { step: `n${at + 1}`, things: own, about: { is: 'names', first: own[0]!, last: own.at(-1)! } }
  })
}

/** The things of a place, or null: there is no such place, or none any more. */
export async function thingsIn(graph: WholeGraph, place: string, rankOf: RankOf): Promise<number[] | null> {
  const [kind, ...steps] = place.split('.')
  let things = ofKind(graph, kind!)
  const used = new Set<number>()
  for (const step of steps) {
    const thing = /^t\d+$/.test(step) ? thingAt(graph, Number(step.slice(1))) : null
    const group = thing === null ? (await groupsIn(graph, things, used, rankOf))?.find((one) => one.step === step) : things.includes(thing) ? { things: [thing], about: null } : undefined
    if (!group) return null
    things = group.things
    if (group.about?.is === 'around') used.add(group.about.hub)
  }
  return things.length === 0 ? null : things
}

export function ofKind({ kinds, kindOf }: WholeGraph, kind: string): number[] {
  const at = kinds.indexOf(kind)
  const things: number[] = []
  if (at !== -1) for (let thing = 0; thing < kindOf.length; thing++) if (kindOf[thing] === at) things.push(thing)
  return things
}
