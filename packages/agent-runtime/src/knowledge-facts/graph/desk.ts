/**
 * What people do with what somebody has changed in the Neo4j where the facts of a base lie (KNW-4, docs/agents/knowledge-facts.md, "What is changed over there"):
 * they take it over, or put back what stands here.
 *
 * - Taking over a node that is gone says that its facts are not right: this person refuses them, as they would on the page. So it is a person who may read
 *   their documents. What only others may read is counted for them, and waits for one of those.
 * - A new name is taken over as the name of the thing. What the documents call it stays another name.
 * - What stands in a document is never changed by a graph: such a value can only be put back.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Clock } from '../../contracts/index.ts'
import { BaseRefused } from '../../knowledge-bases/allowed.ts'
import { actorOf, madeByOf } from '../../knowledge-bases/of-version.ts'
import type { Asker } from '../../knowledge-bases/rights.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  addGraphChanges, type AreaTx, decideFacts, type DifferenceKind, differencesOf, type DifferenceRow, dropDifferences, type FactGraphRow, type FactReader, type FactRow, forgetGraphItem, getThing, type GraphItem, itemsBeside, listDifferences, listFactGraphs, readFacts, renameThing, type Store, type ThingRow,
} from '../../store/index.ts'
import { keyOf, LONGEST_NAME, looseOf } from '../names.ts'
import { FactsRefused } from '../refused.ts'
import { giveNodes } from './ours.ts'
import type { FactGraphPlaces } from './place.ts'

const LISTED = 50
/** So many are read at most to find as many that this person may see. */
const LOOKED_THROUGH = 500
const WITHIN_MS = 15_000

/** One of them, as whoever looks at it may see it. */
export interface DifferenceView {
  what: GraphItem
  id: string
  kind: DifferenceKind
  seenAt: Date
  /** The thing of a node. Null: nothing here names it any more. */
  thing: Pick<ThingRow, 'id' | 'kind' | 'name'> | null
  /** The fact of a relation. */
  fact: FactRow | null
  /** Of a node that is gone: so many facts went with it. */
  facts: number
  /** Of one that was changed: each value with what stands here and there. */
  changed: Array<{ name: string; there: string | null }>
  /** Of one that is held: what it is called there, and which relations lead to it. */
  held: { name: string | null; by: string[]; relations: number } | null
  mayTakeOver: boolean
}
export interface DifferencesView {
  differences: DifferenceView[]
  /** Others that this person may not see, among those that were looked through. */
  hidden: number
  next: { at: Date; what: GraphItem; id: string } | null
}
export type DecidedThere = 'take_over' | 'put_back'

export interface GraphDeskParts {
  store: Store
  clock: Clock
  places: Pick<FactGraphPlaces, 'of'>
  /** The base for this one, and what of it they may read, as for their other decisions about facts. */
  open(tx: AreaTx, areaId: string, asker: Asker, base: string, needs: 'search' | 'change'): Promise<{ who: FactReader; may: { change: boolean; search: boolean; set: boolean } }>
  ring(): void
}

/** What a person can change in a graph and mean by it: the name. */
const nameThere = ({ what, kind, theirs }: Pick<DifferenceRow, 'what' | 'kind' | 'theirs'>): string | null => {
  const name = what === 'thing' && kind === 'changed' && typeof theirs?.name === 'string' ? theirs.name.trim() : ''
  return name !== '' && name.length <= LONGEST_NAME && keyOf(name) !== '' ? name : null
}

export class FactGraphDesk {
  constructor(private readonly parts: GraphDeskParts) {}

  private async graphOf(tx: AreaTx, areaId: string, base: string): Promise<FactGraphRow | null> {
    const place = this.parts.places.of(areaId, base)
    return (await listFactGraphs(tx, base)).find((row) => row.place === place?.place && row.state !== 'goes' && row.state !== 'left') ?? null
  }

  async differences(areaId: string, asker: Asker, base: string, after: DifferencesView['next'] = null): Promise<DifferencesView> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { who, may } = await this.parts.open(tx, areaId, asker, base, 'search')
      const graph = await this.graphOf(tx, areaId, base)
      if (!graph) return { differences: [], hidden: 0, next: null }
      const differences: DifferenceView[] = []
      let [hidden, last]: [number, DifferencesView['next']] = [0, after]
      for (let seen = 0; seen < LOOKED_THROUGH; ) {
        const rows = await listDifferences(tx, graph.id, { after: last, limit: LISTED })
        for (const row of rows) {
          const view = await this.seen(tx, who, graph, row, may.set)
          // the page is full, and only now it is sure that another one comes: it is the first of the next page
          if (view && differences.length === LISTED) return { differences, hidden, next: last }
          view ? differences.push(view) : hidden++
          last = { at: row.seenAt, what: row.what, id: row.id }
        }
        if (rows.length < LISTED) return { differences, hidden, next: null }
        seen += rows.length
      }
      return { differences, hidden, next: last }
    }, 'fact_graph.list_differences')
  }

  /** Null: it says something that only a document says which this person may not read. */
  private async seen(tx: AreaTx, who: FactReader, graph: FactGraphRow, { what, id, kind, theirs, seenAt }: DifferenceRow, isAdmin: boolean): Promise<DifferenceView | null> {
    const thing = what === 'thing' ? await getThing(tx, who, id) : null
    const fact = what === 'fact' ? ((await readFacts(tx, who, [id]))[0] ?? null) : null
    // what nothing here names any more is known only to whoever made the graph
    if (thing === null && fact === null && !(kind === 'held' && isAdmin)) return null
    const isTheirs = thing !== null || fact !== null || isAdmin
    return {
      what, id, kind, seenAt, thing: thing && { id: thing.id, kind: thing.kind, name: thing.name }, fact, facts: what === 'thing' && kind === 'gone' ? (await itemsBeside(tx, graph.id, [id])).length : 0,
      changed: kind === 'changed' && isTheirs ? Object.entries(changedValues(thing, fact, theirs ?? {}, graph)).map(([name, there]) => ({ name, there })) : [],
      held: kind === 'held' ? { name: typeof theirs?.name === 'string' ? theirs.name : null, by: (theirs?.by ?? []) as string[], relations: Number(theirs?.relations ?? 0) } : null,
      mayTakeOver: kind === 'gone' || kind === 'held' || nameThere({ what, kind, theirs }) !== null,
    }
  }

  /** `kind`: as this person has seen it. How many were settled; with the rest somebody else was faster, or only another one may do it. */
  async decide(areaId: string, asker: Asker, base: string, those: ReadonlyArray<{ what: GraphItem; id: string; kind: DifferenceKind }>, does: DecidedThere): Promise<{ settled: number }> {
    const { store, clock, places, ring } = this.parts
    if (asker.kind !== 'person') throw new FactsRefused('person_only', 'Only a person says what becomes of something that was changed over there.')
    const { given, settled } = await store.inArea(areaId, async (tx) => {
      const { who, may } = await this.parts.open(tx, areaId, asker, base, 'change')
      if (!may.search) throw new BaseRefused('not_allowed', 'Whoever decides about a fact has to read its document, and may read in this knowledge base.')
      const graph = await this.graphOf(tx, areaId, base)
      if (!graph) throw new FactsRefused('changed', 'The facts of this base do not lie over there any more.')
      const known = { thing: await differencesOf(tx, graph.id, 'thing', those.flatMap((one) => (one.what === 'thing' ? [one.id] : []))), fact: await differencesOf(tx, graph.id, 'fact', those.flatMap((one) => (one.what === 'fact' ? [one.id] : []))) }
      const given: string[] = []
      const over: Record<GraphItem, string[]> = { thing: [], fact: [] }
      let [settled, facts] = [0, 0]
      const at = clock.now()
      for (const { what, id, kind } of those) {
        const row = known[what].get(id)
        if (row?.kind !== kind || !(await this.seen(tx, who, graph, row, may.set))) continue
        // whoever deletes a node takes its relations along
        const beside = what === 'thing' && kind === 'gone' ? await itemsBeside(tx, graph.id, [id]) : []
        if (does === 'take_over' && kind === 'gone') {
          const refused = await decideFacts(tx, who, what === 'fact' ? [id] : beside, { was: 'approved', is: 'refused', by: asker.id }, at)
          if (refused.length === 0) continue
          facts += refused.length
        } else if (does === 'take_over' && kind === 'held') {
          // it is over when the database has heard of it
          settled++
          given.push(id)
          continue
        } else if (does === 'take_over') {
          const name = nameThere(row)
          if (name === null) continue
          const said = await renameThing(tx, base, id, { name, key: keyOf(name), loose: looseOf(name) }, asker.id, at)
          if (said === 'taken') throw new FactsRefused('changed', 'Another thing of this base has this name already. Say on the page whether the two are the same, or put back the name that stands here.')
          if (said === 'gone') continue
        }
        // as it stands here now. What only others may read and is still right comes back, with its node
        await addGraphChanges(tx, graph.id, [{ what, id, isForced: true }, ...beside.map((fact) => ({ what: 'fact' as const, id: fact, isForced: true }))])
        settled++
        over[what].push(id)
        over.fact.push(...beside)
      }
      // nobody has to see one that is decided once more, until the database has heard of it: what waits to be written there keeps every question here
      for (const what of ['thing', 'fact'] as const) await dropDifferences(tx, graph.id, what, over[what])
      if (settled > 0) await addAreaEvent(tx, clock, { type: does === 'take_over' ? 'base.graph_taken_over' : 'base.graph_put_back', v: 1, actor: actorOf(madeByOf(asker)), details: { base, count: settled, facts } })
      return { given: given.length > 0 ? { graph, ids: given } : null, settled }
    }, 'fact_graph.decide')
    if (given) {
      const { graph, ids } = given
      if (graph.names) await places.of(areaId, base)!.run({ timeoutMs: WITHIN_MS, mayWrite: true }, (line, signal) => giveNodes(line, graph.names!, graph.key, ids, signal))
      await store.inArea(areaId, (tx) => forgetGraphItem(tx, graph.id, 'thing', ids), 'fact_graph.given')
    }
    if (settled > 0) ring()
    return { settled }
  }
}

/** What of it is another value there than here. The names of properties are those that the graph has. */
function changedValues(thing: ThingRow | null, fact: FactRow | null, theirs: Record<string, unknown>, graph: FactGraphRow): Record<string, string | null> {
  const here: Record<string, unknown> = thing ? { name: thing.name, called: graph.names?.kinds[thing.kind] ?? '' } : fact ? { words: fact.words, place: fact.place, document: fact.document.title, document_name: fact.document.name, called: graph.names?.links[fact.link] } : {}
  return Object.fromEntries(Object.entries(here).flatMap(([name, value]) => (theirs[name] === value ? [] : [[name, theirs[name] === undefined || theirs[name] === null ? null : startOf(String(theirs[name]), 500)]])))
}
