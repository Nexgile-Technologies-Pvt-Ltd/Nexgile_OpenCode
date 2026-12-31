/** What the kinds of a knowledge base are called in a Neo4j of the customer (KNW-4, docs/agents/knowledge-facts.md). Pure. */
import type { GraphKeeps } from './said.ts'
import type { GraphNames } from '../../store/index.ts'
import type { FactMap } from '../map.ts'

/** Every node of ours is one of these, whatever kind it is of. */
const EVERY = 'Thing'
/** A name between strokes can have every sign, and one without spaces is written without them. */
const oneWord = (title: string): string => title.trim().replace(/\s+/gu, '_')

/** Two titles can make the same name, or the one that every node has. Then the id of the kind stands behind it, which nobody else has. */
function each(all: ReadonlyArray<{ id: string; title: string }>, chosen: Readonly<Record<string, string>>, make: (title: string) => string, taken: readonly string[]): Record<string, string> {
  const wanted = all.map(({ id, title }) => ({ id, name: make(chosen[id] ?? oneWord(title)) }))
  const count = Map.groupBy(wanted, ({ name }) => name)
  return Object.fromEntries(wanted.map(({ id, name }) => [id, count.get(name)!.length > 1 || taken.includes(name) ? `${name}_${id}` : name]))
}

export function graphNames({ kinds, links }: Pick<FactMap, 'kinds' | 'links'>, { prefix, names = {} }: GraphKeeps): GraphNames {
  const every = `${prefix}${EVERY}`
  // as the makers of the database write them: Part, IS_BUILT_INTO
  const types = links.map(({ id, title }) => ({ id, title: title.toUpperCase() }))
  return { all: every, kinds: each(kinds, names.kinds ?? {}, (name) => prefix + name, [every]), links: each(types, names.links ?? {}, (name) => prefix + name, []) }
}

/** What stands before each of our names, by the label that every node of ours has. */
export const prefixOf = (every: string): string => (every.endsWith(EVERY) ? every.slice(0, -EVERY.length) : '')

/** Whether nothing has to be called otherwise. The order says nothing. */
export const sameNames = (a: GraphNames | null, b: GraphNames): boolean => a !== null && Bun.deepEquals(a, b)
