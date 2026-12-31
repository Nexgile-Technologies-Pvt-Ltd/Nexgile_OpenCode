/** What somebody should look at in a graph, because it is probably not right (KNW-5). Pure. */
import type { WholeRows } from '../../store/index.ts'
import { type FactLink, singleSides } from '../map.ts'
import type { WholeGraph } from './graph.ts'

export interface Contradiction {
  thing: number
  link: string
  /** On which side of the link it stands. There can be only one thing on the other side. */
  side: 'from' | 'to'
  /** So many things stand there. */
  others: number
}
/** Things of which the documents name several, where the link says that there is only one. Those with the most first. */
export function contradictionsIn(graph: WholeGraph, links: readonly FactLink[]): Contradiction[] {
  const found: Contradiction[] = []
  for (const link of links) {
    const at = graph.links.indexOf(link.id)
    if (at === -1) continue
    for (const side of singleSides(link)) {
      const [own, far] = side === 'from' ? [graph.from, graph.to] : [graph.to, graph.from]
      const others = new Map<number, Set<number>>()
      for (let i = 0; i < own.length; i++) {
        if (graph.link[i] !== at) continue
        const known = others.get(own[i]!)
        if (known) known.add(far[i]!)
        else others.set(own[i]!, new Set([far[i]!]))
      }
      for (const [thing, those] of others) if (those.size > 1) found.push({ thing, link: link.id, side, others: those.size })
    }
  }
  return found.sort((a, b) => b.others - a.others || a.thing - b.thing || (a.link < b.link ? -1 : 1))
}

/** Kinds with one thing alone: often a word that belongs to another kind. */
export function singleKinds(graph: WholeGraph): Array<{ kind: string; thing: number }> {
  const first = new Map<number, number>()
  const more = new Set<number>()
  graph.kindOf.forEach((kind, thing) => (first.has(kind) ? more.add(kind) : first.set(kind, thing)))
  return [...first].filter(([kind]) => !more.has(kind)).map(([kind, thing]) => ({ kind: graph.kinds[kind]!, thing })).sort((a, b) => (a.kind < b.kind ? -1 : 1))
}

export type WhyAlone = 'waits' | 'gone' | 'refused'
export interface Alone {
  /** The number of the thing in the database. */
  id: number
  /** What a person can do most about: a fact that waits, one that its document does not say any more, or one that somebody has refused. */
  why: WhyAlone
  /** The newest of these facts. */
  fact: number
}
const ORDER: readonly WhyAlone[] = ['waits', 'gone', 'refused']
const WHY: Partial<Record<string, WhyAlone>> = { draft: 'waits', gone: 'gone', refused: 'refused' }
/** Things that a document names, and that belong to nothing: no approved fact says anything about them. `others`: the facts that are not approved. */
export function aloneIn(graph: WholeGraph, others: WholeRows): Alone[] {
  const isTold = new Set(graph.ids)
  const rootOf = new Map<number, number>()
  for (const { numbers } of others.things) {
    const all = numbers.split(' ')
    for (let i = 0; i < all.length; i += 2) rootOf.set(Number(all[i]), Number(all[i + 1]))
  }
  const found = new Map<number, Alone>()
  for (const { state, numbers } of others.facts) {
    const why = WHY[state]
    if (!why) continue
    const all = numbers.split(' ')
    for (let i = 0; i < all.length; i += 3) {
      const fact = Number(all[i + 2])
      for (const name of [all[i], all[i + 1]]) {
        const id = rootOf.get(Number(name))
        if (id === undefined || isTold.has(id)) continue
        const before = found.get(id)
        const isBetter = !before || ORDER.indexOf(why) < ORDER.indexOf(before.why) || (why === before.why && fact > before.fact)
        if (isBetter) found.set(id, { id, why, fact })
      }
    }
  }
  return [...found.values()].sort((a, b) => ORDER.indexOf(a.why) - ORDER.indexOf(b.why) || a.id - b.id)
}
