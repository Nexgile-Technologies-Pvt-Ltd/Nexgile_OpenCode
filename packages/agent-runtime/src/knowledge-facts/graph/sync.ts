/**
 * Brings what lies in a Neo4j of the customer to what stands here, a few hundred changes at a time, and looks whether somebody has changed something
 * of ours over there (KNW-4, docs/agents/knowledge-facts.md).
 *
 * - What is about to be written is written down here first, so a program that is stopped at any place leaves nothing over there that nobody knows.
 * - What was written before is looked at before it is written again. When somebody has changed it, it stays as it is until a person has decided.
 * - What does not stand here any more goes, whatever somebody has made of it: a fact lives no longer than its document.
 */
import type { Json } from '../../contracts/index.ts'
import { type GraphLine, IndexAway } from '../../search/stores/index.ts'
import { TITLE } from '../../search/stores/neo4j-ask.ts'
import { VectorProblem } from '../../search/vectors.ts'
import {
  addGraphChanges, type AreaTx, countGraphItems, differencesOf, dropDifferences, type FactGraphRow, factGraphIsCounted, type FactToWrite, factsToWrite, findForgotten, type GraphItem, type GraphItemRow, graphItemsAfter, type GraphNames, type NewDifference, nextGraphChanges, noteDifferences,
  noteGraphDone, noteGraphPlans, readGraphItems, type Store, type ThingToWrite, thingsToWrite, typesOfGraph,
} from '../../store/index.ts'
import { readerDigest } from '../../search/own-index.ts'
import { countThere, digestOfNode, digestOfRelation, type HeldThere, idHere, idsAfter, type NodeThere, putNodes, putRelations, readNodes, readRelations, type RelationThere, removeNodes, removeRelations, takeLabel } from './ours.ts'
import type { FactGraphPlace } from './place.ts'

/** Changes that go together. */
const AT_ONCE = 500
const COMPARED_AT_ONCE = 2_000
const IDS_AT_ONCE = 5_000
/** For one round of questions to the database. */
const WITHIN_MS = 30_000

export interface SyncAt {
  areaId: string
  place: FactGraphPlace
  row: FactGraphRow & { names: GraphNames }
}
export interface SyncParts {
  store: Store
  now(): Date
  /** What of a text may go to a system outside, by the rules of the area. Null: nothing. */
  mayLeave(areaId: string, value: Json): Promise<Json | null>
  /** False: another program has it now, and nothing more of this may be written down. */
  holds(tx: AreaTx, id: string): Promise<boolean>
}
/** Somebody else goes on with it. */
export class NotOurs extends Error {}

const heldBy = ({ id, values, by, relations }: HeldThere): NewDifference => ({ what: 'thing', id, kind: 'held', theirs: { name: values.name ?? null, by, relations } })
type Numbered = { what: GraphItem; id: string }
const nameOf = ({ what, id }: Numbered): string => `${what} ${id}`

/** How a fact stands over there. `withheld`: the rules of the area keep the texts here, so only numbers and the names of the kinds are there. */
const nodeOf = ({ id, kind, name, also }: ThingToWrite, names: GraphNames, base: string): NodeThere => ({ id, called: names.kinds[kind] ?? '', values: { number: Number(id), name, also, base } })
function relationOf({ id, link, from, to, words, place, byRule, decidedBy, decidedAt, readers, document }: FactToWrite, { names, key, base }: Pick<SyncAt['row'], 'names' | 'key' | 'base'>): RelationThere {
  const { address, version } = document.about as { address?: string | null; version?: unknown }
  return {
    id, called: names.links[link]!, from, to,
    values: {
      number: Number(id), words, place, document: document.title, document_name: document.name, ...(address && { address }), ...(Number.isFinite(Number(version)) && { version: Number(version) }),
      confirmed: byRule ? 'rule' : 'person', ...(decidedBy !== null && { confirmed_by: decidedBy }), ...(decidedAt !== null && { confirmed_at: decidedAt.toISOString() }), ...(readers !== null && { readers: readers.map((one) => readerDigest(key, one)).sort() }), base,
    },
  }
}
const TEXTS = ['name', 'also', 'words', 'place', 'document', 'document_name', 'address', 'confirmed_by'] as const

export class GraphSync {
  constructor(private readonly parts: SyncParts) {}

  private run<T>({ place }: SyncAt, signal: AbortSignal, work: (line: GraphLine, signal: AbortSignal) => Promise<T>, mayWrite?: true): Promise<T> {
    return place.run({ timeoutMs: WITHIN_MS, signal, ...(mayWrite && { mayWrite }) }, work)
  }
  /** Writes down what was done, unless another program has taken over in the meantime. */
  private async noted(at: SyncAt, work: (tx: AreaTx) => Promise<unknown>): Promise<void> {
    await this.parts.store.inArea(at.areaId, async (tx) => {
      if (!(await this.parts.holds(tx, at.row.id))) throw new NotOurs()
      await work(tx)
    }, 'fact_graph.noted')
  }

  /** The next changes. How many: with none, everything is over there. */
  async batch(at: SyncAt, signal: AbortSignal): Promise<number> {
    const { areaId, row } = at
    const { names, key, base } = row
    const links = Object.keys(names.links)
    const read = await this.parts.store.inArea(areaId, async (tx) => {
      const changes = await nextGraphChanges(tx, row.id, AT_ONCE)
      const of = (what: GraphItem): string[] => changes.flatMap((one) => (one.what === what ? [one.id] : []))
      const facts = await factsToWrite(tx, base, of('fact'), links)
      const factItems = await readGraphItems(tx, row.id, 'fact', of('fact'))
      const beside = [...new Set([...of('thing'), ...[...facts.values(), ...factItems.values()].flatMap(({ from, to }) => [from!, to!])])]
      const { rootOf, things } = await thingsToWrite(tx, base, beside, links)
      const nodes = [...new Set([...beside, ...rootOf.values()])]
      return { changes, facts, factItems, things, nodes, thingItems: await readGraphItems(tx, row.id, 'thing', nodes), known: await differencesOf(tx, row.id, 'thing', nodes) }
    }, 'fact_graph.changes')
    const { changes, facts, factItems, things, nodes, thingItems, known } = read
    if (changes.length === 0) return 0
    const forced = new Set(changes.flatMap((one) => (one.isForced ? [nameOf(one)] : [])))
    const isForced = (what: GraphItem, id: string): boolean => forced.has(`${what} ${id}`)
    const [wantedNodes, wantedRelations] = [new Map([...things].map(([id, one]) => [id, nodeOf(one, names, base)])), new Map([...facts].map(([id, one]) => [id, relationOf(one, row)]))]
    await this.asTheyMayLeave(areaId, [...wantedNodes.values(), ...wantedRelations.values()])

    // what is as it was needs nothing. A node that somebody holds counts as another one: it is named again
    const isNew = (item: GraphItemRow | undefined, digest: string): boolean => item === undefined || item.digest !== digest
    const putThings = [...wantedNodes.values()].filter((one) => isNew(thingItems.get(one.id), digestOfNode(one)) || isForced('thing', one.id) || known.get(one.id)?.kind === 'held')
    const putFacts = [...wantedRelations.values()].filter((one) => isNew(factItems.get(one.id), digestOfRelation(one)) || isForced('fact', one.id))
    const itemOf = (what: GraphItem, id: string): GraphItemRow | undefined => (what === 'thing' ? thingItems : factItems).get(id)
    const again = (what: GraphItem, all: readonly NodeThere[]): string[] => all.flatMap(({ id }) => ((itemOf(what, id)?.digest ?? '') !== '' && !isForced(what, id) ? [id] : []))
    const differences = [
      ...(await this.lookedAt(at, 'thing', again('thing', putThings).map((id) => thingItems.get(id)!), signal)), ...(await this.lookedAt(at, 'fact', again('fact', putFacts).map((id) => factItems.get(id)!), signal)),
    ].filter((one) => one.kind !== null) as NewDifference[]
    const isHeldUp = new Set(differences.map(nameOf))
    const nodesNow = putThings.filter(({ id }) => !isHeldUp.has(`thing ${id}`))
    const relationsNow = putFacts.filter(({ id }) => !isHeldUp.has(`fact ${id}`))

    // a relation cannot get another type or another end: the old one goes, and a new one comes
    const moved = relationsNow.flatMap((one) => { const item = factItems.get(one.id); return item && (item.called !== one.called || item.from !== one.from || item.to !== one.to) ? [item] : [] })
    const unsaid = [...factItems.values()].filter(({ id }) => !wantedRelations.has(id))
    await this.run(at, signal, async (line, ends) => { for (const [type, those] of Map.groupBy([...unsaid, ...moved], ({ called }) => called)) await removeRelations(line, type, key, those.map(({ id }) => id), ends) }, true)
    const plans = [
      ...nodesNow.flatMap(({ id, called }) => (thingItems.has(id) ? [] : [{ what: 'thing' as const, id, called, from: null, to: null }])),
      ...relationsNow.flatMap(({ id, called, from, to }) => (factItems.has(id) && !moved.some((one) => one.id === id) ? [] : [{ what: 'fact' as const, id, called, from, to }])),
    ]
    if (plans.length > 0) await this.noted(at, (tx) => noteGraphPlans(tx, row.id, plans))
    const unnamed = nodes.filter((id) => thingItems.has(id) && !wantedNodes.has(id))
    const { written, held } = await this.run(at, signal, async (line, ends) => {
      if (nodesNow.length > 0) await putNodes(line, names, key, nodesNow, ends)
      const before = nodesNow.flatMap((one) => { const called = thingItems.get(one.id)?.called ?? ''; return called === '' || called === one.called ? [] : [{ id: one.id, called }] })
      for (const [called, those] of Map.groupBy(before, (one) => one.called)) await takeLabel(line, names, called, key, those.map(({ id }) => id), ends)
      const written = relationsNow.length > 0 ? await putRelations(line, names, key, relationsNow, ends) : new Set<string>()
      const [away, asked] = [unnamed.filter((id) => !isForced('thing', id)), unnamed.filter((id) => isForced('thing', id))]
      await removeNodes(line, names, key, asked, { withTheirs: true }, ends)
      return { written, held: await removeNodes(line, names, key, away, { withTheirs: false }, ends) }
    }, true)
    const stays = new Set(held.map(({ id }) => id))
    // one that is not written waits for its node, which somebody has deleted over there
    const alone = relationsNow.filter(({ id }) => !written.has(id))
    const missing = alone.length === 0 ? [] : await this.missingEnds(at, alone, signal)
    await this.noted(at, async (tx) => {
      await noteGraphDone(tx, row.id, {
        written: [
          ...nodesNow.map((one): GraphItemRow => ({ what: 'thing', id: one.id, called: one.called, digest: digestOfNode(one), from: null, to: null })),
          ...relationsNow.flatMap((one): GraphItemRow[] => (written.has(one.id) ? [{ what: 'fact', id: one.id, called: one.called, digest: digestOfRelation(one), from: one.from, to: one.to }] : [])),
        ],
        removed: [...unsaid.map(({ id }) => ({ what: 'fact' as const, id })), ...unnamed.flatMap((id) => (stays.has(id) ? [] : [{ what: 'thing' as const, id }]))],
        changes: changes.flatMap(({ numbers }) => numbers),
        differences: [...differences, ...missing, ...held.map(heldBy)],
        next: [],
      }, this.parts.now())
      await factGraphIsCounted(tx, row.id, null)
    })
    return changes.length
  }

  /** As the rules of the area let the texts leave. Of what they keep here, nothing but numbers goes. */
  private async asTheyMayLeave(areaId: string, all: readonly NodeThere[]): Promise<void> {
    const textsOf = ({ values }: NodeThere): Record<string, Json> => Object.fromEntries(TEXTS.flatMap((name) => (values[name] === undefined ? [] : [[name, values[name] as Json]])))
    const put = (one: NodeThere, texts: Record<string, Json> | null): void => {
      for (const name of TEXTS) if (one.values[name] !== undefined) one.values[name] = texts?.[name] ?? null
    }
    if (all.length === 0) return
    try {
      const may = (await this.parts.mayLeave(areaId, all.map(textsOf))) as Array<Record<string, Json>> | null
      // something among them may not leave, so each one is asked about by itself
      for (const [at, one] of all.entries()) put(one, may === null ? ((await this.parts.mayLeave(areaId, textsOf(one))) as Record<string, Json> | null) : may[at]!)
    } catch (error) {
      // whoever has to look at it is away, so it waits as for a database that is away
      throw error instanceof VectorProblem ? new IndexAway(error.code, error.message, true) : error
    }
  }

  /** Whether they are over there as they were written. `kind`: null when they are. */
  private async lookedAt(at: SyncAt, what: GraphItem, items: readonly GraphItemRow[], signal: AbortSignal): Promise<Array<Omit<NewDifference, 'kind'> & { kind: NewDifference['kind'] | null }>> {
    if (items.length === 0) return []
    const { names, key } = at.row
    const there = new Map<string, NodeThere>()
    await this.run(at, signal, async (line, ends) => {
      if (what === 'thing') for (const [id, one] of await readNodes(line, names, key, items.map(({ id }) => id), items.flatMap(({ called }) => (called === '' ? [] : [called])), ends)) there.set(id, one)
      else for (const [type, those] of Map.groupBy(items, ({ called }) => called)) for (const [id, one] of await readRelations(line, type, key, those.map(({ id }) => id), ends)) there.set(id, one)
    })
    return items.map(({ id, digest }) => {
      const one = there.get(id)
      if (!one) return { what, id, kind: 'gone', theirs: null }
      const isSame = (what === 'thing' ? digestOfNode(one) : digestOfRelation(one as RelationThere)) === digest
      const { readers: _, ...values } = one.values
      return { what, id, kind: isSame ? null : 'changed', theirs: isSame ? null : { ...values, called: one.called } }
    })
  }
  private async missingEnds(at: SyncAt, relations: readonly RelationThere[], signal: AbortSignal): Promise<NewDifference[]> {
    const ends = [...new Set(relations.flatMap(({ from, to }) => [from, to]))]
    const there = await this.run(at, signal, (line, over) => readNodes(line, at.row.names, at.row.key, ends, [], over))
    return ends.flatMap((id) => (there.has(id) ? [] : [{ what: 'thing' as const, id, kind: 'gone' as const, theirs: null }]))
  }

  /** So many of ours are there, and so many should be. */
  async count(at: SyncAt, signal: AbortSignal): Promise<{ nodes: number; relations: number; isRight: boolean }> {
    const there = await this.run(at, signal, (line, ends) => countThere(line, at.row.names, at.row.key, ends))
    const { things, facts } = await this.parts.store.inArea(at.areaId, (tx) => countGraphItems(tx, at.row.id), 'fact_graph.count')
    return { ...there, isRight: there.nodes === things && there.relations === facts }
  }

  /** Each of them is looked at one by one. How many differ, how many changes nobody had written down, and how many bore our key and nobody here knew them. Null: not all of them were looked at. */
  async compare(at: SyncAt, signal: AbortSignal, mayGoOn: () => Promise<boolean>): Promise<{ found: number; forgotten: number; unknown: number } | null> {
    const { areaId, row } = at
    let found = 0
    for (const what of ['thing', 'fact'] as const) {
      for (let after = '0'; ; ) {
        if (!(await mayGoOn())) return null
        const { items, known } = await this.parts.store.inArea(areaId, async (tx) => {
          const items = await graphItemsAfter(tx, row.id, what, after, COMPARED_AT_ONCE)
          return { items, known: await differencesOf(tx, row.id, what, items.map(({ id }) => id)) }
        }, 'fact_graph.compare')
        if (items.length === 0) break
        after = items.at(-1)!.id
        // without a digest nobody knows whether it was written. And one that is held can have been let go
        const next = items.filter(({ id, digest }) => digest === '' || known.get(id)?.kind === 'held')
        const looked = await this.lookedAt(at, what, items.filter(({ digest }) => digest !== ''), signal)
        const differ = looked.filter((one) => one.kind !== null) as NewDifference[]
        found += differ.length
        const right = looked.flatMap(({ id, kind }) => (kind === null && known.has(id) && known.get(id)!.kind !== 'held' ? [id] : []))
        if (next.length + differ.length + right.length > 0) await this.noted(at, async (tx) => {
          await noteDifferences(tx, row.id, differ, this.parts.now())
          await dropDifferences(tx, row.id, what, right)
          // what was left out because of it is written now
          await addGraphChanges(tx, row.id, [...next.map(({ id }) => ({ what, id })), ...right.map((id) => ({ what, id }))])
        })
      }
    }
    const unknown = await this.removeUnknown(at, signal)
    const forgotten = await this.parts.store.inArea(areaId, (tx) => findForgotten(tx, row, Object.keys(row.names.links)), 'fact_graph.forgotten')
    return { found, forgotten, unknown }
  }

  /** What bears our key and nobody here knows: a program was stopped at a bad moment, or somebody has put it there. */
  private async removeUnknown(at: SyncAt, signal: AbortSignal): Promise<number> {
    let count = 0
    const { areaId, row } = at
    const { store } = this.parts
    const types = await store.inArea(areaId, (tx) => typesOfGraph(tx, row.id), 'fact_graph.types')
    for (const type of [...new Set([...Object.values(row.names.links), ...types]), null]) {
      const what = type === null ? 'thing' : 'fact'
      for (let after = ''; ; ) {
        const ids = await this.run(at, signal, (line, ends) => idsAfter(line, row.names, type, row.key, after, IDS_AT_ONCE, ends))
        if (ids.length === 0) break
        after = ids.at(-1)!
        const numbers = ids.flatMap((id) => idHere(row.key, id) ?? [])
        const known = await store.inArea(areaId, (tx) => readGraphItems(tx, row.id, what, numbers), 'fact_graph.known')
        const strange = numbers.filter((id) => !known.has(id) || (type !== null && known.get(id)!.called !== type))
        if (strange.length === 0) continue
        count += strange.length
        const held = await this.run(at, signal, async (line, ends) => (type === null ? removeNodes(line, row.names, row.key, strange, { withTheirs: false }, ends) : (await removeRelations(line, type, row.key, strange, ends), [])), true)
        // the customer has hung something on it: a person says whose it is, as of any other one that is not named here any more
        if (held.length > 0) await this.noted(at, async (tx) => {
          await noteGraphPlans(tx, row.id, held.map(({ id }) => ({ what: 'thing' as const, id, called: '', from: null, to: null })))
          await noteDifferences(tx, row.id, held.map(heldBy), this.parts.now())
        })
      }
    }
    return count
  }
}

export const changedThere = (count: number): string => `${count === 1 ? 'One node or relation' : `${count} nodes and relations`} that the Runtime has written ${count === 1 ? 'was' : 'were'} changed in ${TITLE}.`
