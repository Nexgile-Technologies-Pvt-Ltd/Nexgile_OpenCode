/** Graphs for the tests, out of facts such as `['pump:P-20', 'built_into', 'unit:U-1']`. */
import type { WholeRows } from '../../../store/index.ts'
import { graphFrom, type WholeGraph } from '../graph.ts'
import type { RankOf } from '../groups.ts'

export type Said = readonly [from: string, link: string, to: string]
export interface Made {
  graph: WholeGraph
  /** The place of a thing in the graph, by its name. */
  at(name: string): number
  id(name: string): number
  nameOf(thing: number): string
  rankOf: RankOf
}
/** `same`: other names of a thing. `turned`: the database sends its rows the other way round. */
export function made(facts: readonly Said[], { same = {}, turned = false, isPart = false }: { same?: Record<string, string>; turned?: boolean; isPart?: boolean } = {}): Made {
  const numbers = new Map<string, number>()
  for (const [from, , to] of facts) for (const name of [from, to]) if (!numbers.has(name)) numbers.set(name, numbers.size + 1)
  for (const name of Object.keys(same)) if (!numbers.has(name)) numbers.set(name, numbers.size + 1)
  const inOrder = <T>(all: T[]): T[] => (turned ? all.toReversed() : all)
  const byLink = Map.groupBy(facts.map(([from, link, to], at) => ({ link, numbers: `${numbers.get(from)} ${numbers.get(to)} ${at + 1}` })), ({ link }) => link)
  const byKind = Map.groupBy([...numbers].map(([name, id]) => ({ kind: name.split(':')[0]!, numbers: `${id} ${numbers.get(same[name] ?? name)}` })), ({ kind }) => kind)
  const rows: WholeRows = {
    facts: inOrder([...byLink].map(([link, those]) => ({ link, state: 'approved', numbers: inOrder(those).map((one) => one.numbers).join(' ') }))),
    things: inOrder([...byKind].map(([kind, those]) => ({ kind, numbers: inOrder(those).map((one) => one.numbers).join(' ') }))),
    isPart,
  }
  const graph = graphFrom(rows)
  const names = new Map([...numbers].map(([name, id]) => [id, name]))
  const nameOf = (thing: number): string => names.get(graph.ids[thing]!)!
  return {
    graph, nameOf,
    at: (name) => graph.ids.indexOf(numbers.get(name)!),
    id: (name) => numbers.get(name)!,
    rankOf: async () => {
      const sorted = Array.from(graph.ids, (_, thing) => thing).sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1))
      const ranks = new Map(sorted.map((thing, rank) => [thing, rank]))
      return (thing) => ranks.get(thing)!
    },
  }
}
export const times = <T>(count: number, one: (n: number) => T): T[] => Array.from({ length: count }, (_, at) => one(at + 1))
export const three = (n: number): string => String(n).padStart(5, '0')
