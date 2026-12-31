/**
 * The facts of the bases of a test in a Neo4j: a made-up one, or the real one that `NEXGILE_FACTS_NEO4J` names (`bolt://neo4j:word@127.0.0.1:7687`), with
 * a prefix of its own for each world, so that nothing of another test is touched.
 */
import { startNeo4j } from '../../../../../infra/dev/fake-indexes/index.ts'
import { type FactGraphSettings, FactGraphLines, graphPlace } from '../../connectors/fact-graph/index.ts'
import type { Json } from '../../contracts/index.ts'
import { type GraphLine, IndexAway } from '../../search/stores/index.ts'
import type { Store } from '../../store/index.ts'
import { FactGraphSearch, type FactGraphSearchParts } from '../graph/search.ts'
import type { FactGraphPlace, FactGraphPlaces } from '../graph/place.ts'
import { FactGraphWriter, type FactGraphWriterParts } from '../graph/writer.ts'
import { AREA, type BasesWorld } from '../../knowledge-bases/__tests__/world.ts'

export const REAL = process.env.NEXGILE_FACTS_NEO4J
export type FactsIn = 'here' | 'in Neo4j'
export const FACT_PLACES: FactsIn[] = ['here', 'in Neo4j']

export interface GraphWorld {
  settings: Map<string, FactGraphSettings>
  /** A person holds the connection of the bases back. */
  held: { is: boolean }
  /** Whoever has waited until everything was taken away. */
  taken: Array<{ base: string; connection: string }>
  /** What did not say the same as our own facts, or gave no answer. */
  problems: Array<'away' | 'disagrees'>
  /** So many questions got their answer over there. */
  answered: { count: number }
  leaves: { now(value: Json): Json | null }
  /** The line breaks at this change, counted from now: before the database has heard of it, or after it has made it. Each one happens once. */
  breaks: { at: number | null; isAfter: boolean; seen: number }
  prefix: string
  places: FactGraphPlaces
  search: FactGraphSearch
  writer(more?: Partial<FactGraphWriterParts>): FactGraphWriter
  place(base: string): FactGraphPlace | null
  /** The facts of this base lie there from now on. */
  connect(base: string, more?: Partial<FactGraphSettings>): void
  /** Until nothing is left to do. */
  settle(rounds?: number): Promise<void>
  /** As somebody who sits in front of the database. */
  sees(text: string, values?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>
  fake: Awaited<ReturnType<typeof startNeo4j>> | null
  close(): Promise<void>
}

export async function graphWorld(w: Pick<BasesWorld, 't' | 'clock' | 'stopped' | 'lines'> & { t: { store: Store } }, more: Partial<FactGraphSearchParts> = {}): Promise<GraphWorld> {
  const fake = REAL === undefined ? await startNeo4j({ user: 'writer' }) : null
  const url = new URL(fake?.url ?? REAL!)
  const [user, password] = [decodeURIComponent(url.username), decodeURIComponent(url.password)]
  const settings = new Map<string, FactGraphSettings>()
  const prefix = `T${Bun.randomUUIDv7().slice(-8)}_`
  const lines = new FactGraphLines({ connectionOf: async (_area, name) => { const its = [...settings.values()].find(({ base }) => `facts-${base}` === name); return its ? { settings: its, secret: password } : null } })
  const [held, answered, taken, problems, leaves, breaks]: [GraphWorld['held'], GraphWorld['answered'], GraphWorld['taken'], GraphWorld['problems'], GraphWorld['leaves'], GraphWorld['breaks']] = [{ is: false }, { count: 0 }, [], [], { now: (value) => value }, { at: null, isAfter: false, seen: 0 }]
  const breaking = (line: GraphLine): GraphLine => ({
    async rows(text, values, signal, writes) {
      const isIt = writes && ++breaks.seen === breaks.at
      if (isIt && !breaks.isAfter) throw new IndexAway('cut', 'The line broke.', true)
      const found = await line.rows(text, values, signal, writes)
      if (isIt) throw new IndexAway('cut', 'The line broke.', true)
      return found
    },
  })
  const placeOf = (its: FactGraphSettings): FactGraphPlace => graphPlace(`facts-${its.base}`, its, (around, work) => lines.with({ areaId: AREA, connection: `facts-${its.base}`, ...around }, (line, signal) => work(breaking(line), signal)))
  const places = {
    of: (_area: string, base: string) => { const its = settings.get(base); return its ? placeOf(its) : null },
    all: () => new Map([...settings].map(([base, its]) => [base, placeOf(its)])),
  }
  const say = (event: string, details: Record<string, string | number>): void => void w.lines.push([event, details])
  const parts = { store: w.t.store, clock: w.clock, places, isHeld: async () => held.is, mayLeave: async (_area: string, value: Json) => leaves.now(value), log: { info: say, warn: say } }
  const search = new FactGraphSearch({ ...parts, onProblem: (_area, _base, what) => void problems.push(what), ...more })
  const ours = search.ours.bind(search)
  search.ours = async (...asked) => { const got = await ours(...asked); if (got !== null) answered.count++; return got }
  const writer = (others: Partial<FactGraphWriterParts> = {}): FactGraphWriter =>
    new FactGraphWriter({ ...parts, areas: () => [AREA], isStopped: async (area) => w.stopped.has(area), taken: async (_area, graph) => { taken.push(graph); settings.delete(graph.base) }, countEveryMs: 0, ...others })
  const own = writer()
  const common = { store: 'neo4j' as const, host: url.hostname, port: Number(url.port), database: 'neo4j', user, tls: 'off' as const }
  const run = <T>(work: (line: GraphLine, signal: AbortSignal) => Promise<T>): Promise<T> => {
    settings.set('*', { ...common, base: '*' })
    return lines.with({ areaId: AREA, connection: 'facts-*', timeoutMs: 30_000, mayWrite: true }, work).finally(() => settings.delete('*'))
  }
  const sees: GraphWorld['sees'] = (text, values = {}) => run((line, signal) => line.rows(text, values, signal, true))
  return {
    settings, held, taken, problems, answered, leaves, breaks, prefix, places, search, writer, fake, sees,
    place: (base) => places.of(AREA, base),
    connect: (base, others = {}) => void settings.set(base, { ...common, base, keeps: { prefix }, ...others }),
    async settle(rounds = 3) {
      const { signal } = new AbortController()
      for (let n = 0; n < rounds; n++) await own.round(AREA, signal)
    },
    async close() {
      if (fake === null) {
        await sees('MATCH (n) WHERE any(one IN labels(n) WHERE one CONTAINS $prefix) DETACH DELETE n', { prefix })
        for (const { name } of await sees('SHOW CONSTRAINTS YIELD name, labelsOrTypes WHERE any(one IN labelsOrTypes WHERE one CONTAINS $prefix)', { prefix })) await sees(`DROP CONSTRAINT \`${String(name)}\` IF EXISTS`)
      }
      lines.close()
      await fake?.close()
    },
  }
}
