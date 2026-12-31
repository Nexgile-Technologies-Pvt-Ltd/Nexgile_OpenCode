/**
 * Which questions over the facts of a base are asked in a Neo4j of the customer (KNW-4), and what happens when it does not answer: our own facts are here,
 * too, so nobody waits for them. What only a graph of the customer knows is missing then, and the answer says so.
 */
import type { Clock, Json } from '../../contracts/index.ts'
import type { SearchLog } from '../../search/indexer.ts'
import { IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { VectorProblem } from '../../search/vectors.ts'
import { type FactReader, readyFactGraph, type Store } from '../../store/index.ts'
import type { FactMap } from '../map.ts'
import { type Phrase, phrasesIn } from '../names.ts'
import { type FactPath, PATH_LIMITS } from '../path.ts'
import { type Ran, walkPath } from '../walk.ts'
import { graphNames } from './names.ts'
import type { FactGraphPlace, FactGraphPlaces } from './place.ts'
import { goesThere, type JoinedMap, joinedMap, JoinedWalk, NamesThere, TooMany } from './theirs.ts'
import { Disagrees, walkThere } from './walk.ts'

/** Another program and our own database take part. */
const TOGETHER_MS = 5_000
/** One that gave no answer is left alone for so long, so that not every question waits for it. */
const LEFT_ALONE_MS = 30_000

export interface FactGraphSearchParts {
  store: Store
  clock: Pick<Clock, 'now'>
  places: Pick<FactGraphPlaces, 'of'>
  /** A person holds this connection back, or the whole area: nothing leaves over it. */
  isHeld(areaId: string, connection: string): Promise<boolean>
  /** What of a text may go to a system outside, by the rules of the area. Null: nothing. */
  mayLeave(areaId: string, value: Json, release?: string): Promise<Json | null>
  log: SearchLog
  /** It did not answer (`away`), or it said something else than what stands here. */
  onProblem?(areaId: string, base: string, what: 'away' | 'disagrees'): void
  /** Tests: less patience. */
  withinMs?: number
}
/** Why something can be missing from a graph of the customer. `away`: it did not answer. `kept`: the rules of the area keep a name here. */
export type MissingThere = 'away' | 'kept'
/** A graph of the customer that is asked together with the facts of a base. */
export interface TheirsOfBase {
  /** Such as `Neo4j, database "plant"`. */
  title: string
  kinds: FactMap['kinds']
  links: FactMap['links']
  /** Our own kinds whose things are nodes over there, too. */
  same: string[]
}
export interface Asked {
  areaId: string
  who: FactReader
  release?: string
  signal?: AbortSignal
}

export class FactGraphSearch {
  private readonly alone = new Map<string, number>()
  constructor(private readonly parts: FactGraphSearchParts) {}

  /** The kinds and links that can be asked: those of the base, and what an administrator has opened of a graph that was there. */
  mapOf(areaId: string, base: string, map: FactMap): FactMap | JoinedMap {
    const place = this.parts.places.of(areaId, base)
    return place?.reads ? joinedMap(map, place.reads, place.title) : map
  }

  /** What such a graph brings beside the kinds of the base. Null: none is asked. */
  theirsOf(areaId: string, base: string, map: FactMap): TheirsOfBase | null {
    const joined = this.mapOf(areaId, base, map)
    if (!isJoined(joined)) return null
    const isOurs = (all: ReadonlyArray<{ id: string }>) => ({ id }: { id: string }): boolean => all.some((one) => one.id === id)
    return { title: this.parts.places.of(areaId, base)!.named, kinds: joined.kinds.filter((one) => !isOurs(map.kinds)(one)), links: joined.links.filter((one) => !isOurs(map.links)(one)), same: map.kinds.flatMap(({ id }) => (joined.theirs.kinds.has(id) ? [id] : [])) }
  }

  private async mayAsk(areaId: string, place: FactGraphPlace): Promise<boolean> {
    return (this.alone.get(`${areaId} ${place.place}`) ?? 0) <= this.parts.clock.now().getTime() && !(await this.parts.isHeld(areaId, place.connection))
  }
  /** It knows of no answer, and our own facts have one. */
  saidTooLittle(areaId: string, base: string): void {
    const place = this.parts.places.of(areaId, base)
    if (place) this.failed({ areaId, who: { base } }, place, new Disagrees())
  }
  /** False: that is no failure of the database, but of ours. */
  private failed({ areaId, who, signal }: Omit<Asked, 'who'> & { who: Pick<FactReader, 'base'> }, place: FactGraphPlace, error: unknown): boolean {
    signal?.throwIfAborted()
    const { clock, log, onProblem } = this.parts
    if (error instanceof Disagrees) {
      log.warn('fact_graph_disagrees', { area: areaId, base: who.base, connection: place.connection })
      onProblem?.(areaId, who.base, 'disagrees')
      return true
    }
    if (!(error instanceof IndexAway || error instanceof StoreProblem)) return false
    this.alone.set(`${areaId} ${place.place}`, clock.now().getTime() + LEFT_ALONE_MS)
    log.warn('fact_graph_away', { area: areaId, base: who.base, connection: place.connection, code: error.code, why: error.message })
    onProblem?.(areaId, who.base, 'away')
    return true
  }

  /** A path over our own facts, where they lie over there. Null: this question has to be answered here. */
  async ours(asked: Asked, map: FactMap, path: FactPath, limit: number): Promise<Ran | null> {
    const { store, places, withinMs = PATH_LIMITS.ms } = this.parts
    const { areaId, who, signal } = asked
    const place = places.of(areaId, who.base)
    // whether a document is closed at this moment is known here, and the names of documents can be others over there
    if (!place?.keeps || (who.closed?.length ?? 0) > 0 || !(await this.mayAsk(areaId, place))) return null
    const names = graphNames(map, place.keeps)
    const row = await store.inArea(areaId, (tx) => readyFactGraph(tx, { base: who.base, place: place.place, edition: who.edition, names }), 'facts.graph')
    if (!row) return null
    try {
      return await walkPath(walkThere({ store, areaId, who, row: { ...row, names }, place, withinMs, ...(signal && { signal }) }), map, path, limit)
    } catch (error) {
      if (this.failed(asked, place, error)) return null
      throw error
    }
  }

  /** What a question names in the graph of the customer. */
  async named(asked: Asked, map: JoinedMap, question: string): Promise<{ things: Awaited<ReturnType<NamesThere['in']>>; missing: MissingThere | null }> {
    const { store, places, withinMs = TOGETHER_MS } = this.parts
    const { areaId, who, release, signal } = asked
    const place = places.of(areaId, who.base)
    if (!place || !(await this.mayAsk(areaId, place))) return { things: [], missing: 'away' }
    try {
      const may = await this.leaves(areaId, question, release)
      if (typeof may !== 'string') return { things: [], missing: 'kept' }
      const phrases: Phrase[] = phrasesIn(may)
      return { things: await new NamesThere({ store, areaId, who, map, place, mayLeave: async (value) => value, withinMs, ...(signal && { signal }) }).in(phrases), missing: may === question ? null : 'kept' }
    } catch (error) {
      if (this.failed(asked, place, error)) return { things: [], missing: 'away' }
      throw error
    }
  }
  private async leaves(areaId: string, value: Json, release?: string): Promise<Json | null> {
    try {
      return await this.parts.mayLeave(areaId, value, release)
    } catch (error) {
      // nobody can look at it now
      if (error instanceof VectorProblem) return null
      throw error
    }
  }

  /** A path that goes over that graph, too. */
  async together(asked: Asked, map: JoinedMap, path: FactPath, limit: number): Promise<{ ran: Ran | null; missing: MissingThere | null; isUndecided: boolean }> {
    const { store, places, withinMs = TOGETHER_MS } = this.parts
    const { areaId, who, release, signal } = asked
    const place = places.of(areaId, who.base)
    if (!place || !(await this.mayAsk(areaId, place))) return { ran: null, missing: 'away', isUndecided: false }
    const walk = new JoinedWalk({ store, areaId, who, map, place, mayLeave: (value) => this.leaves(areaId, value, release), withinMs, ...(signal && { signal }) })
    try {
      return { ran: await walkPath(walk, map, path, limit), missing: walk.isKept ? 'kept' : null, isUndecided: walk.isUndecided }
    } catch (error) {
      if (error instanceof TooMany) return { ran: { cannot: 'too_many', gone: 0 }, missing: null, isUndecided: false }
      if (this.failed(asked, place, error)) return { ran: null, missing: 'away', isUndecided: false }
      throw error
    }
  }
}
export const isJoined = (map: FactMap | JoinedMap): map is JoinedMap => 'theirs' in map
export { goesThere }
