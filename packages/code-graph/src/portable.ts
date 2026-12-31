/**
 * Who uses a thing, answered from the portable form of a graph (`../host/portable.cjs`): in the process that asks, without
 * the engine and without the repository's folder. The answer is the one that `host.cjs serve` gives to `uses`.
 */
import { openPortable } from '../host/portable.cjs'
import { usesOf } from '../host/uses.cjs'
import type { UsesArguments, UsesOfThing } from './protocol.ts'

export { PORTABLE_GRAPH_VERSION } from '../host/portable.cjs'

/** What `node:sqlite` and `bun:sqlite` both have. */
export interface GraphDatabase {
  prepare(sql: string): { all(...values: Array<string | number>): unknown[]; get(...values: Array<string | number>): unknown }
}

export interface PortableGraph {
  /** `textOf`: the text of a file as it was when the graph was made; null for one that is not there. */
  usesOf(question: Omit<UsesArguments, 'hidden'>, textOf: (file: string) => string | null): UsesOfThing
}

/** Throws an error with `graphCode` `not_portable` or `other_version`. */
export function openPortableGraph(database: GraphDatabase): PortableGraph {
  const { graph, db } = openPortable(database) as { graph: object; db: object }
  return { usesOf: (question, textOf) => usesOf({ graph, db, textOf }, '', question) as UsesOfThing }
}
