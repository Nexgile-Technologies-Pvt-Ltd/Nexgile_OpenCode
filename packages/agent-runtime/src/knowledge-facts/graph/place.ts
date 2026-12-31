/** Where the facts of a knowledge base lie, or what else is asked together with them, when that is a Neo4j of the customer (KNW-4). */
import type { GraphKeeps, GraphReads } from './said.ts'
import type { GraphLine } from '../../search/stores/index.ts'

export interface AskedGraph {
  timeoutMs: number
  signal?: AbortSignal
  /** Without it nothing is changed over there, whatever `work` asks for. */
  mayWrite?: true
}
export interface FactGraphPlace {
  /** The connection of the area that says it. */
  connection: string
  /** Of the program, for sentences: "Neo4j". */
  title: string
  /** Beside a fact that stands there: "Neo4j, database "plant"". */
  named: string
  /** The database and its address, for a person who has to look there. */
  whose: string
  /** Another one after a change of the address. */
  place: string
  /** Null: the facts of the base lie only here. */
  keeps: GraphKeeps | null
  /** Null: nothing of a graph of the customer is asked. */
  reads: GraphReads | null
  /** Rejects with an `IndexAway` or a `StoreProblem`. */
  run<T>(around: AskedGraph, work: (line: GraphLine, signal: AbortSignal) => Promise<T>): Promise<T>
}
export interface FactGraphPlaces {
  /** Null: this base has none. */
  of(areaId: string, base: string): FactGraphPlace | null
  /** All of an area, by the base. */
  all(areaId: string): ReadonlyMap<string, FactGraphPlace>
}
