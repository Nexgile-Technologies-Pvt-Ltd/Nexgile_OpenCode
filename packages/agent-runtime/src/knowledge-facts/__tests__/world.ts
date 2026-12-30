/** Knowledge bases with facts on a real PostgreSQL: what people do, and the reading of documents by a made-up model in this program. */
import type { BasesWorld } from '../../knowledge-bases/__tests__/world.ts'
import { ADA, AREA, basesWorld, EDDIE, OLGA, RULES, type AsThere } from '../../knowledge-bases/__tests__/world.ts'
import { Drafts, type DraftsParts } from '../../knowledge-bases/drafts.ts'
import { type Reply, ScriptedModel, type ScriptedModelOptions } from '../../testing/index.ts'
import { FactKeeper, type FactKeeperParts, KnowledgeFacts } from '../index.ts'
import { careful, DOCUMENTS, KINDS } from './company.ts'
import type { FactGraphDesk } from '../graph/desk.ts'
import { type FactsIn, type GraphWorld, graphWorld } from './graph-world.ts'

export * from '../../knowledge-bases/__tests__/world.ts'
export { FACT_PLACES, type FactsIn } from './graph-world.ts'

export interface FactsWorld extends BasesWorld {
  /** What the model says from now on. */
  says: { now: Reply }
  model: ScriptedModel
  facts: KnowledgeFacts
  /** Where the facts of each base lie. With one of them, whoever asks waits until everything is over there. */
  graph: GraphWorld | null
  /** What people do with what somebody has changed there. */
  there: FactGraphDesk | null
  asked: Array<Record<string, string | number>>
  reader(more?: Partial<FactKeeperParts>): FactKeeper
  /** Reads until nothing is left that can be read. */
  readFacts(): Promise<void>
  /** A base with these documents and kinds. */
  company(id: string, documents?: ReadonlyArray<{ key: string; text: string; readers?: string[] | 'all' }>, kinds?: Partial<typeof KINDS>): Promise<string>
}

export async function factsWorld({ prices, asThere, drafts: ofDrafts = {}, facts: factsIn = 'here' }: ScriptedModelOptions & { asThere?: AsThere; drafts?: Partial<DraftsParts>; facts?: FactsIn } = {}): Promise<FactsWorld> {
  const w = await basesWorld(asThere ? { asThere } : {})
  const says = { now: careful }
  const model = new ScriptedModel((request, place, signal) => says.now(request, place, signal), prices === undefined ? {} : { prices })
  const drafts = new Drafts({ store: w.t.store, clock: w.clock, models: model, roleOf: () => 'main', labelsOf: async () => [], allowed: async (_area, text) => text, ...ofDrafts })
  const isStopped = async (area: string) => w.stopped.has(area)
  const asked: FactsWorld['asked'] = []
  const log = { info: (event: string, details: Record<string, string | number>) => void w.lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void w.lines.push([event, details]) }
  const reader = (more: Partial<FactKeeperParts> = {}) => new FactKeeper({ store: w.t.store, clock: w.clock, drafts, areas: () => [AREA], isStopped, log, ...more })
  const graph = factsIn === 'here' ? null : await graphWorld(w)
  const facts = new KnowledgeFacts({ store: w.t.store, clock: w.clock, drafts, hasModel: () => true, ring: () => {}, onAsked: (_area, _base, details) => void asked.push(details), ...(graph && { graphs: graph.search }) })
  if (graph) {
    const { ask } = facts
    facts.ask = async (...one) => { await graph.settle(); return ask.apply(facts, one) }
  }
  const own = reader()
  return {
    ...w, says, model, facts, reader, asked, graph, there: graph && facts.changedThere({ places: graph.places, ring: () => {} }),
    async drop() {
      await graph?.close()
      await w.drop()
    },
    async readFacts() {
      const { signal } = new AbortController()
      await own.compareAll(AREA, signal)
      await own.readAll(AREA, signal)
    },
    async company(id, documents = DOCUMENTS, kinds = {}) {
      await w.bases.make(AREA, ADA, { id, ...RULES })
      await w.bases.change(AREA, EDDIE, id, { put: [...documents] })
      await w.read()
      const { kinds: things, links, trusted } = { ...KINDS, ...kinds }
      await facts.setMap(AREA, OLGA, id, { kinds: things, links, trusted, version: 0 })
      graph?.connect(id)
      return id
    },
  }
}
