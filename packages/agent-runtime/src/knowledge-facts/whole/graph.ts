/**
 * Every fact of a base that somebody may read, as a graph in the memory of the program (KNW-5, docs/agents/knowledge-facts.md, "The whole graph"). Things and facts
 * are numbers in long rows, so a hundred thousand of them are joined and counted in some hundredths of a second. Pure.
 */
import type { WholeRows } from '../../store/index.ts'

/** A thing is its place in these rows, and not its number in the database: `ids[thing]` is that one. */
export interface WholeGraph {
  kinds: string[]
  links: string[]
  /** Sorted, so whatever the database sends first, the same facts are the same graph. */
  ids: Float64Array
  kindOf: Uint16Array
  /** So many facts name this thing. */
  degree: Uint32Array
  /** Of each fact: its two things, its link, and its number in the database. */
  from: Uint32Array
  to: Uint32Array
  link: Uint16Array
  fact: Float64Array
  /** There are more facts than these. */
  isPart: boolean
}

export function graphFrom({ facts, things, isPart }: WholeRows): WholeGraph {
  const kinds = [...new Set(things.map(({ kind }) => kind))].sort()
  const links = [...new Set(facts.map(({ link }) => link))].sort()
  const rows = facts.map(({ link, numbers }) => ({ link: links.indexOf(link), numbers: numbers.split(' ') }))
  const count = rows.reduce((sum, { numbers }) => sum + numbers.length / 3, 0)
  // which thing a name means, and of which kind it is
  const [rootOf, kindOfRoot] = [new Map<number, number>(), new Map<number, number>()]
  for (const { kind, numbers } of things) {
    const at = kinds.indexOf(kind)
    const all = numbers.split(' ')
    for (let i = 0; i < all.length; i += 2) {
      const root = Number(all[i + 1])
      rootOf.set(Number(all[i]), root)
      kindOfRoot.set(root, at)
    }
  }
  const [froms, tos, link, fact] = [new Float64Array(count), new Float64Array(count), new Uint16Array(count), new Float64Array(count)]
  const named = new Set<number>()
  let at = 0
  for (const row of rows) {
    for (let i = 0; i < row.numbers.length; i += 3) {
      const [a, b] = [rootOf.get(Number(row.numbers[i])), rootOf.get(Number(row.numbers[i + 1]))]
      // the names were read a moment after the facts, and are never deleted while a fact has them
      if (a === undefined || b === undefined) continue
      named.add(a)
      named.add(b)
      froms[at] = a
      tos[at] = b
      link[at] = row.link
      fact[at] = Number(row.numbers[i + 2])
      at++
    }
  }
  const ids = Float64Array.from(named).sort()
  const placeOf = new Map<number, number>()
  ids.forEach((id, thing) => placeOf.set(id, thing))
  const [from, to, degree] = [new Uint32Array(at), new Uint32Array(at), new Uint32Array(ids.length)]
  for (let i = 0; i < at; i++) {
    from[i] = placeOf.get(froms[i]!)!
    to[i] = placeOf.get(tos[i]!)!
    degree[from[i]!]!++
    // two names of one thing in one fact: it is one fact about it
    if (from[i] !== to[i]) degree[to[i]!]!++
  }
  return { kinds, links, ids, kindOf: Uint16Array.from(ids, (id) => kindOfRoot.get(id)!), degree, from, to, link: link.subarray(0, at), fact: fact.subarray(0, at), isPart }
}

/** Where the thing with this number of the database stands, or -1: with these filters, or for this reader, nothing is said about it. */
export function thingAt({ ids }: Pick<WholeGraph, 'ids'>, id: number): number {
  let [low, high] = [0, ids.length - 1]
  while (low <= high) {
    const middle = (low + high) >> 1
    if (ids[middle]! < id) low = middle + 1
    else if (ids[middle]! > id) high = middle - 1
    else return middle
  }
  return -1
}

/** What stands beside each thing: the neighbours of `thing` are those from `begin[thing]` up to `begin[thing + 1]`, each with the fact that joins them. */
export interface Beside {
  begin: Uint32Array
  other: Uint32Array
  by: Uint32Array
}
const known = new WeakMap<WholeGraph, Beside>()
export function besideOf(graph: WholeGraph): Beside {
  const before = known.get(graph)
  if (before) return before
  const { from, to, ids } = graph
  const begin = new Uint32Array(ids.length + 1)
  for (let i = 0; i < from.length; i++) {
    if (from[i] === to[i]) continue
    begin[from[i]! + 1]!++
    begin[to[i]! + 1]!++
  }
  for (let thing = 0; thing < ids.length; thing++) begin[thing + 1]! += begin[thing]!
  const [next, other, by] = [begin.slice(0, -1), new Uint32Array(begin.at(-1)!), new Uint32Array(begin.at(-1)!)]
  for (let i = 0; i < from.length; i++) {
    const [a, b] = [from[i]!, to[i]!]
    if (a === b) continue
    other[next[a]!] = b
    by[next[a]!++] = i
    other[next[b]!] = a
    by[next[b]!++] = i
  }
  const beside = { begin, other, by }
  known.set(graph, beside)
  return beside
}
