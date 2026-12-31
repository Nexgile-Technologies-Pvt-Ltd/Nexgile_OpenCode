/**
 * Goes over the links of a checked path, from the thing that is asked about to what stands at the end, and back again, so that each answer has its
 * facts (docs/agents/knowledge-facts.md, "Asking the facts"). Where the facts lie makes no difference to an answer: in our own database (`walkHere`), in
 * a Neo4j of the customer (`graph/walk.ts`), or partly in a graph that the customer had already (`graph/theirs.ts`).
 */
import {
  type AreaTx, endAfter, type FactReader, type FactRow, namesOfThings, otherFacts, readFacts, stepBack, stepForward,
} from '../store/index.ts'
import { type FactMap, linkOf, singleSides } from './map.ts'
import { type FactPath, type NamedThing, PATH_LIMITS, type PathStep } from './path.ts'

const MOST_CONTRADICTING = 50

/** What an administrator lets people see of a node or a relation, by the name that it has there. */
export type Shown = Record<string, string>
export interface FactOnTheWay extends Omit<FactRow, 'document' | 'foundAt'> {
  /** Null: it stands in no document, but in a graph of the customer. */
  document: FactRow['document'] | null
  /** Null for the same reason: it is looked up there each time. */
  foundAt: Date | null
  /** Where such a graph is, and what it says beside the fact. */
  graph?: { title: string; from: Shown; to: Shown; link: Shown }
  /** Which link of the path it is, from 1. Null: it lies on no way, and says something that cannot be true beside one that does. */
  step: number | null
  contradicts: boolean
}
export interface RanPath {
  /** What stands at the end, by name, each with the facts that lead there. */
  answers: Array<{ thing: NamedThing; way: string[] }>
  facts: FactOnTheWay[]
  gone: number
  count: number
}
export type Ran = RanPath | { cannot: 'nothing' | 'too_many' | 'too_long'; gone: number }

/** How somebody goes over the links of a path, wherever the facts lie. */
export interface Walk {
  /** From the start over each step, what was reached after it. It ends early when nothing is there, or too much. */
  there(steps: readonly PathStep[], start: string, most: number): Promise<{ reached: string[][]; gone: number; isLate: boolean }>
  /** The names of what stands at the end, in the order in which a person reads them. */
  names(things: readonly string[], limit: number): Promise<Array<{ id: string; kind: string; name: string }>>
  /** For each of these things the facts that lead there, from the start on: `reached` says what lies before each step. One that nothing leads to any more is left out. */
  back(steps: readonly PathStep[], reached: readonly string[][], things: readonly string[]): Promise<Map<string, string[]>>
  /** These facts, in this order, and which others cannot be true beside them. */
  facts(ids: readonly string[], map: Pick<FactMap, 'links'>): Promise<{ facts: AnyFact[]; others: Set<string>; beside: FactRow[] }>
}
/** One of ours, or a relation of a graph of the customer (`graph/theirs.ts`). */
export type AnyFact = Omit<FactOnTheWay, 'step' | 'contradicts'>

/** Goes over the links of a checked path, one after the other, and back again from what was found, so that each answer has its facts. */
export async function walkPath(walk: Walk, map: Pick<FactMap, 'kinds' | 'links'>, { start, steps, answer, end }: FactPath, limit: number): Promise<Ran> {
  const { reached, gone, isLate } = await walk.there(steps, start.id, PATH_LIMITS.onTheWay)
  const last = reached.at(-1)!
  if (last.length > PATH_LIMITS.onTheWay) return { cannot: 'too_many', gone }
  if (last.length === 0) return { cannot: 'nothing', gone }
  if (isLate) return { cannot: 'too_long', gone }
  // whoever asks what else is in the same unit does not mean the part that they have named
  const found = last.filter((id) => (end ? id === end.id : id !== start.id))
  if (found.length === 0) return { cannot: 'nothing', gone }
  const named = await walk.names(found, limit)
  // somebody can have taken a fact back in this moment
  const ways = await walk.back(steps, [[start.id], ...reached.slice(0, -1)], named.map(({ id }) => id))
  const stepOf = new Map<string, number>()
  for (const way of ways.values()) for (const [index, fact] of way.entries()) stepOf.set(fact, Math.min(index + 1, stepOf.get(fact) ?? Infinity))
  const order = [...stepOf].sort(([, a], [, b]) => a - b).map(([id]) => id)
  const { facts: onTheWay, others, beside } = await walk.facts(order, map)
  const facts: FactOnTheWay[] = [
    ...onTheWay.map((fact) => ({ ...fact, step: stepOf.get(fact.id)!, contradicts: others.has(fact.id) })),
    ...beside.map((fact) => ({ ...fact, step: null, contradicts: true })),
  ]
  const answers = named.flatMap((thing) => (ways.has(thing.id) ? [{ thing: { ...thing, kind: answer }, way: ways.get(thing.id)! }] : []))
  return answers.length === 0 ? { cannot: 'nothing', gone } : { answers, facts, gone, count: found.length - (named.length - answers.length) }
}

/** Over the facts in our own database. All of it takes two seconds at the most. */
export function walkHere(tx: AreaTx, who: FactReader): Walk {
  const until = performance.now() + PATH_LIMITS.ms
  const inTime = async <T>(work: () => Promise<T>): Promise<T> => {
    await endAfter(tx, until - performance.now())
    return work()
  }
  return {
    async there(steps, start, most) {
      const reached: string[][] = []
      let gone = 0
      for (const step of steps) {
        const next = await inTime(() => stepForward(tx, who, step, reached.at(-1) ?? [start], most))
        gone += next.gone
        reached.push(next.reached)
        if (next.reached.length === 0 || next.reached.length > most) break
        if (performance.now() >= until) return { reached, gone, isLate: true }
      }
      return { reached, gone, isLate: false }
    },
    names: (things, limit) => inTime(() => namesOfThings(tx, things, limit)),
    async back(steps, reached, things) {
      const ways = new Map(things.map((id) => [id, { at: id, way: [] as string[] }]))
      for (let index = steps.length - 1; index >= 0; index--) {
        const rows = new Map((await inTime(() => stepBack(tx, who, steps[index]!, [...new Set([...ways.values()].map(({ at }) => at))], reached[index]!))).map((row) => [row.there, row]))
        for (const [id, one] of ways) {
          const row = rows.get(one.at)
          if (!row) ways.delete(id)
          else {
            one.way.unshift(row.fact)
            one.at = row.here
          }
        }
      }
      return new Map([...ways].map(([id, { way }]) => [id, way]))
    },
    facts: (ids, map) => inTime(() => factsHere(tx, who, map, ids)),
  }
}
export async function factsHere(tx: AreaTx, who: FactReader, map: Pick<FactMap, 'links'>, ids: readonly string[]): Promise<{ facts: FactRow[]; others: Set<string>; beside: FactRow[] }> {
  const facts = await readFacts(tx, who, ids)
  const others = await contradicting(tx, who, map, facts)
  const known = new Set(ids)
  return { facts, others, beside: await readFacts(tx, who, [...others].filter((id) => !known.has(id)).slice(0, MOST_CONTRADICTING)) }
}
export const runPath = (tx: AreaTx, who: FactReader, map: Pick<FactMap, 'kinds' | 'links'>, path: FactPath, limit: number): Promise<Ran> => walkPath(walkHere(tx, who), map, path, limit)

/** Every fact that cannot be true beside one of these: the link says that there is only one, and the documents name several. These themselves, too. */
export async function contradicting(tx: AreaTx, who: FactReader, map: Pick<FactMap, 'links'>, facts: readonly FactRow[]): Promise<Set<string>> {
  const all = new Set<string>()
  for (const [id, those] of Map.groupBy(facts, ({ link }) => link)) {
    const link = linkOf(map, id)
    for (const side of link ? singleSides(link) : []) {
      for (const group of await otherFacts(tx, who, { link: id, side, things: [...new Set(those.map((fact) => fact[side].id))], limit: PATH_LIMITS.answers })) {
        for (const fact of group.facts) all.add(fact)
        // `otherFacts` names one fact for each other thing: another document can say the same as one of them
        for (const fact of those) if (fact[side].id === group.thing) all.add(fact.id)
      }
    }
  }
  return all
}
