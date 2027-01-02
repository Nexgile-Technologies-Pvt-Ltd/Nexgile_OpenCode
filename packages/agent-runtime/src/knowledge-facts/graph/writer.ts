/**
 * Keeps the facts of a knowledge base in a Neo4j of the customer (KNW-4, docs/agents/knowledge-facts.md, "In a Neo4j of your own"): begins there, writes
 * what changes, looks whether somebody has changed something of ours, and takes everything away again.
 *
 * - Several Runtimes with one database share the work: one of them at a time writes into a graph.
 * - Which document says what stays here. So a database that is away, half filled or changed by somebody costs no answer: until it says the same as our
 *   own facts again, the questions are answered here (`walk.ts`).
 * - `sync.ts` says what is written, and how a program that is stopped in the middle goes on.
 */
import { Ones, pause } from '../../clock/index.ts'
import type { Clock, Json } from '../../contracts/index.ts'
import type { SearchLog } from '../../search/indexer.ts'
import { type GraphLine, IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { check } from '../../search/stores/neo4j-ask.ts'
import {
  addFactGraph, countDifferences, countFactsToLie, countGraphChanges, countGraphItems, deleteFactGraph, factGraphIsCounted, factGraphIsGone, type FactGraphRow, type FactGraphState, getBase, getFactGraph, getFactMap, type GraphNames, holdFactGraph, hurryFactGraphs, letGoFactGraphs, listFactGraphs, lockFactGraphsOf,
  nameFactGraph, sayHowFactGraphIs, setFactGraphState, settleTroubles, type Store, type TakenBy, takeFactGraph, typesOfGraph,
} from '../../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../../waiting/index.ts'
import { mapFrom } from '../reader.ts'
import { graphNames, sameNames } from './names.ts'
import { beginAgain, dropAll, dropRules, makeRules, relabel } from './ours.ts'
import type { FactGraphPlace, FactGraphPlaces } from './place.ts'
import { changedThere, GraphSync, NotOurs, type SyncAt } from './sync.ts'

export const FACT_GRAPH_TROUBLES = { away: 'facts.graph_away', left: 'facts.graph_left', changed: 'facts.graph_changed' } as const

/** Without a bell, so often somebody looks for what is new. */
const LOOK_EVERY_MS = 5_000
const REST_MS = 250
const HELD_MS = 60_000
/** For one question to the database. */
const WITHIN_MS = 30_000
const PAUSE_MS = { first: 5_000, most: 600_000 }
const TOLD_AFTER = 2
/** How many of ours are there is asked this often: whoever deletes one is noticed. */
const COUNT_EVERY_MS = 30_000
/** And each of them is looked at this often, but never in more than a sixtieth of the time. */
const COMPARE = { every: 600_000, rest: 60 } as const
/** Every program knows within five seconds that a setting is gone. So long none of them begins again in its place. */
const NOT_BEGUN_MS = 10_000
/** So long the Console says that something of ours lies somewhere, where only a person can take it away. */
const LEFT_TOLD_MS = 30 * 86_400_000
const TELL_AGAIN_MS = 600_000

export interface FactGraphWriterParts {
  store: Store
  clock: Clock
  places: FactGraphPlaces
  /** The areas in which facts are switched on. */
  areas(): readonly string[]
  isStopped(areaId: string): Promise<boolean>
  /** A person holds this connection back. */
  isHeld(areaId: string, connection: string): Promise<boolean>
  /** A document of the base has a class that may not lie there (GRD-3), and nobody holds the connection back. Then its facts are taken away there. */
  mayNotLie?(areaId: string, connection: string): Promise<boolean>
  /** What of a text may go to a system outside, by the rules of the area. Null: nothing. */
  mayLeave(areaId: string, value: Json): Promise<Json | null>
  /** Nothing of ours is over there any more: the change of the setting, for which this person has waited. */
  taken(areaId: string, graph: { base: string; connection: string }, by: TakenBy): Promise<void>
  log: SearchLog
  /** Tests. */
  heldMs?: number
  countEveryMs?: number
}

/** How far the graph of a base is, for people. */
export interface FactGraphNow {
  /** `empty`: no link is approved yet, so there is nothing to write. `classed`: a document has a class that may not lie there. */
  state: 'empty' | 'classed' | Exclude<FactGraphState, 'left'>
  since: Date | null
  /** What lies over there, and what is to lie there. */
  facts: number
  things: number
  wanted: number
  /** Things and facts that have changed here and are not over there yet. */
  waiting: number
  differences: number
  problem: string | null
  comparedAt: Date | null
}

export class FactGraphWriter {
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  private readonly heldMs: number
  private readonly sync: GraphSync
  private readonly told = new Map<string, { words: string; at: number }>()
  /** Graphs that have answered something else than what stands here. */
  private readonly doubted = new Set<string>()
  private readonly countedAt = new Map<string, number>()
  /** When each of them may be compared one by one again. */
  private readonly nextCompare = new Map<string, number>()

  constructor(private readonly parts: FactGraphWriterParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    const { store, clock, mayLeave } = parts
    this.where = whereWaits(parts, 'fact_graph.where', ['factGraphs'])
    this.sync = new GraphSync({ store, now: () => clock.now(), mayLeave: (areaId, value) => mayLeave(areaId, value), holds: async (tx, id) => (await holdFactGraph(tx, id, this.holder, this.until())) !== null })
  }
  private until(): Date {
    return new Date(this.parts.clock.now().getTime() + this.heldMs)
  }

  /** Something has changed: look now. */
  ring(): void {
    this.bell.resolve()
  }
  /** It said something else than what stands here, so every one of ours is looked at. */
  doubt(areaId: string, base: string): void {
    this.doubted.add(`${areaId} ${base}`)
    this.ring()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      // a base that keeps a graph is looked at each time: its facts can have changed
      for (const areaId of await this.where.among(areas(), (one) => this.parts.places.all(one).size > 0)) void works.run(areaId, () => this.round(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal)))
      await pause(clock, REST_MS, signal).catch(() => {})
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoFactGraphs(tx, this.holder), 'fact_graph.let_go'))
  }
  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('fact_graph_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** All the work that is there for an area now. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, places, isStopped, isHeld, mayNotLie } = this.parts
    const here = places.all(areaId)
    const list = (): Promise<FactGraphRow[]> => store.inArea(areaId, (tx) => listFactGraphs(tx), 'fact_graph.list')
    const rows = await list()
    if (here.size === 0 && rows.length === 0) return this.tell(areaId, [], new Map())
    if (!(await isStopped(areaId))) {
      const closed = new Set<string>()
      for (const [base, place] of here) if (await mayNotLie?.(areaId, place.connection)) closed.add(base)
      await this.sort(areaId, rows, here, closed)
      for (const [base, place] of here) if (closed.has(base) || !(await isHeld(areaId, place.connection))) await this.work(areaId, base, place, signal, closed.has(base))
    }
    const now = await list()
    const changed = await store.inArea(areaId, async (tx) => new Map(await Promise.all(now.map(async ({ id }) => [id, await countDifferences(tx, id)] as const))), 'fact_graph.differences')
    await this.tell(areaId, now, changed)
  }

  /** What lies where no setting leads any more can only be named to a person. When the setting comes back, it goes on where it was. */
  private async sort(areaId: string, rows: readonly FactGraphRow[], here: ReadonlyMap<string, FactGraphPlace>, closed: ReadonlySet<string>): Promise<void> {
    const { store, clock } = this.parts
    const set = (id: string, state: FactGraphState): Promise<void> => store.inArea(areaId, (tx) => setFactGraphState(tx, id, state, clock.now()), `fact_graph.${state}`)
    for (const { id, base, place, state, changedAt, taken } of rows) {
      const its = here.get(base)
      const isHere = its?.place === place
      const isOld = clock.now().getTime() - changedAt.getTime()
      if (taken?.isGone) {
        // the setting is changed. Or somebody has said the same thing once more, and then it is made anew
        if (!isHere || its?.keeps === null || isOld > NOT_BEGUN_MS) await store.inArea(areaId, (tx) => deleteFactGraph(tx, id), 'fact_graph.forget')
      } else if (!isHere) {
        if (state !== 'left') await set(id, 'left')
        else if (isOld > LEFT_TOLD_MS) await store.inArea(areaId, (tx) => deleteFactGraph(tx, id), 'fact_graph.forget')
      } else if (its?.keeps === null || closed.has(base)) {
        if (state !== 'goes') await set(id, 'goes')
      } else if (state === 'left' || (state === 'goes' && taken === null)) await set(id, 'begins')
    }
  }

  private async work(areaId: string, base: string, place: FactGraphPlace, signal: AbortSignal, isClosed: boolean): Promise<void> {
    const { store } = this.parts
    const { rows, map, isThere } = await store.inArea(areaId, async (tx) => ({ rows: (await listFactGraphs(tx, base)).filter((row) => row.place === place.place && !row.taken?.isGone), map: mapFrom(await getFactMap(tx, base)), isThere: (await getBase(tx, base)) !== null }), 'fact_graph.look')
    const [now] = rows
    // the base has gone, and with it all that it knew
    if (now && !isThere && now.state !== 'goes') await store.inArea(areaId, (tx) => setFactGraphState(tx, now.id, 'goes', this.parts.clock.now()), 'fact_graph.goes')
    if (now && (now.state === 'goes' || !isThere)) return this.held(areaId, place, now.id, signal, (row, ends) => this.drop(areaId, place, row, ends))
    if (place.keeps === null || isClosed || !isThere || (map.links.length === 0 && !now)) return
    const names = graphNames(map, place.keeps)
    const id = now?.id ?? (await this.begin(areaId, base, place))
    if (id !== null) await this.held(areaId, place, id, signal, (row, ends) => this.fill(areaId, place, row, names, ends))
  }

  /** Written down first. Null: another program has just begun. */
  private async begin(areaId: string, base: string, place: FactGraphPlace): Promise<string | null> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      await lockFactGraphsOf(tx, base)
      if ((await listFactGraphs(tx, base)).some((row) => row.place === place.place)) return null
      const id = Bun.randomUUIDv7()
      await addFactGraph(tx, { id, base, connection: place.connection, place: place.place, whose: place.whose, key: `nx${id.replaceAll('-', '').slice(-20)}` }, clock.now())
      return id
    }, 'fact_graph.begin')
  }

  /** Works on a graph as long as no other program does, and writes down how it went. */
  private async held(areaId: string, place: FactGraphPlace, id: string, outer: AbortSignal, work: (row: FactGraphRow, signal: AbortSignal) => Promise<void>): Promise<void> {
    const { store, clock, log } = this.parts
    const row = await this.had.take(areaId, store.inArea(areaId, (tx) => takeFactGraph(tx, id, { holder: this.holder, at: clock.now(), until: this.until() }), 'fact_graph.take'))
    if (!row) return
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    let isOurs = true
    const holding = (async () => {
      for (;;) {
        await pause(clock, this.heldMs / 4, signal)
        isOurs = (await store.inArea(areaId, (tx) => holdFactGraph(tx, id, this.holder, this.until()), 'fact_graph.hold')) !== null
        if (!isOurs) over.abort()
      }
    })().catch(() => {})
    try {
      await work(row, signal)
      await store.inArea(areaId, (tx) => sayHowFactGraphIs(tx, id, null), 'fact_graph.works')
    } catch (err) {
      if (outer.aborted || !isOurs || err instanceof NotOurs) return
      if (!(err instanceof IndexAway || err instanceof StoreProblem)) throw err
      const wait = Math.min(PAUSE_MS.most, PAUSE_MS.first * 2 ** Math.min(row.failures, 10))
      log.warn('fact_graph_waits', { area: areaId, base: row.base, connection: place.connection, code: err.code, why: err.message, again_in_ms: wait })
      await store.inArea(areaId, (tx) => sayHowFactGraphIs(tx, id, { problem: err.message, nextAt: new Date(clock.now().getTime() + wait) }), 'fact_graph.waits')
    } finally {
      over.abort()
      await holding
      await store.inArea(areaId, (tx) => letGoFactGraphs(tx, this.holder, id), 'fact_graph.let_go').catch(() => {})
    }
  }
  /** False: somebody has pressed Stop, or takes this one away. */
  private async mayGoOn(areaId: string, place: FactGraphPlace, id: string, signal: AbortSignal): Promise<boolean> {
    const { store, isStopped, isHeld } = this.parts
    signal.throwIfAborted()
    if ((await isStopped(areaId)) || (await isHeld(areaId, place.connection))) return false
    const state = (await store.inArea(areaId, (tx) => getFactGraph(tx, id), 'fact_graph.state'))?.state
    return state !== undefined && state !== 'goes' && state !== 'left'
  }

  private write<T>(place: FactGraphPlace, signal: AbortSignal, work: (line: GraphLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    return place.run({ timeoutMs: 4 * WITHIN_MS, signal, mayWrite: true }, work)
  }

  private async fill(areaId: string, place: FactGraphPlace, now: FactGraphRow, names: GraphNames, signal: AbortSignal): Promise<void> {
    const { store, clock, log, countEveryMs = COUNT_EVERY_MS } = this.parts
    const begun = performance.now()
    const load = async (): Promise<FactGraphRow> => (await store.inArea(areaId, (tx) => getFactGraph(tx, now.id), 'fact_graph.get')) ?? now
    let row = now
    const mayGoOn = (): Promise<boolean> => this.mayGoOn(areaId, place, row.id, signal)
    if (row.state === 'begins' || !sameNames(row.names, names)) {
      // it has begun before, and nothing is written down of it: the database came back from a backup
      const isUnknown = row.state === 'begins' && (await store.inArea(areaId, (tx) => countGraphItems(tx, row.id), 'fact_graph.known')).things === 0
      const isDone = await this.write(place, signal, async (line, ends) => {
        await check(line, ends)
        await makeRules(line, names, ends)
        if (isUnknown) return beginAgain(line, names, row.key, ends, mayGoOn)
        if (row.names) await relabel(line, row.names, names, row.key, ends)
        return true
      })
      if (!isDone) return
      await store.inArea(areaId, (tx) => nameFactGraph(tx, row, names, clock.now()), 'fact_graph.named')
      row = await load()
      if (row.state !== 'fills') return
      log.info('fact_graph_begun', { area: areaId, base: row.base, kinds: Object.keys(names.kinds).length, links: Object.keys(names.links).length })
    }
    const at: SyncAt = { areaId, place, row: { ...row, names } }
    let written = 0
    for (;;) {
      if (!(await mayGoOn())) return
      const some = await this.sync.batch(at, signal)
      if (some === 0) break
      written += some
    }
    const doubt = `${areaId} ${row.base}`
    const ms = (): number => clock.now().getTime()
    const isDoubted = this.doubted.has(doubt)
    const isFirst = row.state === 'fills'
    if (isFirst || isDoubted || written > 0 || ms() - (this.countedAt.get(row.id) ?? 0) >= countEveryMs) {
      const count = await this.sync.count(at, signal)
      this.countedAt.set(row.id, ms())
      const known = await load()
      const isAsBefore = known.nodes === count.nodes && known.relations === count.relations
      if ((!count.isRight && !isAsBefore) || isDoubted || ms() >= (this.nextCompare.get(row.id) ?? (known.comparedAt?.getTime() ?? 0) + COMPARE.every)) {
        const from = performance.now()
        const compared = await this.sync.compare(at, signal, mayGoOn)
        if (compared === null) return
        this.nextCompare.set(row.id, ms() + Math.max(COMPARE.every, COMPARE.rest * (performance.now() - from)))
        if (compared.found + compared.forgotten + compared.unknown > 0) log.warn('fact_graph_differs', { area: areaId, base: row.base, ...compared })
        const after = await this.sync.count(at, signal)
        await store.inArea(areaId, (tx) => factGraphIsCounted(tx, row.id, after, clock.now()), 'fact_graph.compared')
      } else await store.inArea(areaId, (tx) => factGraphIsCounted(tx, row.id, count), 'fact_graph.counted')
      this.doubted.delete(doubt)
    }
    if (isFirst) {
      const others = await store.inArea(areaId, (tx) => listFactGraphs(tx), 'fact_graph.list')
      await this.write(place, signal, (line, ends) => dropRules(line, [names, ...others.flatMap((one) => (one.place === place.place && one.names && one.id !== row.id ? [one.names] : []))], ends))
      await store.inArea(areaId, (tx) => setFactGraphState(tx, row.id, 'ready', clock.now()), 'fact_graph.ready')
    }
    if (written > 0) log.info('fact_graph_written', { area: areaId, base: row.base, changes: written, ms: Math.round(performance.now() - begun) })
  }

  /** Everything of ours goes. A node to which something of the customer leads becomes theirs. */
  private async drop(areaId: string, place: FactGraphPlace, row: FactGraphRow, signal: AbortSignal): Promise<void> {
    const { store, clock, log, isStopped, isHeld, mayNotLie, taken } = this.parts
    const mayGoOn = async (): Promise<boolean> => { signal.throwIfAborted(); return !((await isStopped(areaId)) || ((await isHeld(areaId, place.connection)) && !(await mayNotLie?.(areaId, place.connection)))) }
    const { types, others } = await store.inArea(areaId, async (tx) => ({ types: await typesOfGraph(tx, row.id), others: await listFactGraphs(tx) }), 'fact_graph.types')
    if (row.names) {
      const { names } = row
      const left = await this.write(place, signal, async (line, ends) => {
        const stays = await dropAll(line, names, types, row.key, ends, mayGoOn)
        if (stays !== null) await dropRules(line, others.flatMap((one) => (one.place === row.place && one.names && one.id !== row.id && !one.taken?.isGone ? [one.names] : [])), ends)
        return stays
      })
      if (left === null) return
      log.info('fact_graph_dropped', { area: areaId, base: row.base, given_away: left })
    }
    if (row.taken) {
      await taken(areaId, { base: row.base, connection: row.connection }, row.taken)
      await store.inArea(areaId, (tx) => factGraphIsGone(tx, row.id, clock.now()), 'fact_graph.dropped')
    } else await store.inArea(areaId, (tx) => deleteFactGraph(tx, row.id), 'fact_graph.dropped')
  }

  /** How far the graph of a base is. Null: its facts lie only here. */
  async now(areaId: string, base: string): Promise<FactGraphNow | null> {
    const place = this.parts.places.of(areaId, base)
    const isClosed = place?.keeps != null && ((await this.parts.mayNotLie?.(areaId, place.connection)) ?? false)
    return this.parts.store.inArea(areaId, async (tx) => {
      const row = (await listFactGraphs(tx, base)).find((one) => one.place === place?.place && !one.taken?.isGone)
      // what lay there stays until the graph answers
      if (isClosed) return { state: 'classed' as const, since: row?.changedAt ?? null, facts: 0, things: 0, wanted: 0, waiting: 0, differences: 0, problem: row?.problem ?? null, comparedAt: null }
      if (!row || row.state === 'left') {
        if (!place?.keeps) return null
        const links = mapFrom(await getFactMap(tx, base)).links.map(({ id }) => id)
        return { state: links.length === 0 ? ('empty' as const) : ('begins' as const), since: null, facts: 0, things: 0, wanted: await countFactsToLie(tx, base, links), waiting: 0, differences: 0, problem: null, comparedAt: null }
      }
      const { things, facts } = await countGraphItems(tx, row.id)
      const links = mapFrom(await getFactMap(tx, base)).links.map(({ id }) => id)
      return { state: row.state, since: row.changedAt, facts, things, wanted: await countFactsToLie(tx, base, links), waiting: await countGraphChanges(tx, row.id), differences: await countDifferences(tx, row.id), problem: row.problem, comparedAt: row.comparedAt }
    }, 'fact_graph.now')
  }

  /** Somebody saves a place or a secret: whatever waits for its time is tried now. */
  async hurry(areaId: string, base: string): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => hurryFactGraphs(tx, base), 'fact_graph.hurry')
    this.ring()
  }

  /** From now on the questions are answered here, and what lies over there goes. With the last node, `taken` changes the setting. False: nothing lies there. */
  async takeAway(areaId: string, base: string, by: TakenBy): Promise<boolean> {
    const { store, clock, places } = this.parts
    const place = places.of(areaId, base)
    const isThere = await store.inArea(areaId, async (tx) => {
      await lockFactGraphsOf(tx, base)
      const row = (await listFactGraphs(tx, base)).find((one) => one.place === place?.place && !one.taken?.isGone && one.state !== 'left')
      if (row) await setFactGraphState(tx, row.id, 'goes', clock.now(), by)
      return row !== undefined
    }, 'fact_graph.take_away')
    if (isThere) this.ring()
    return isThere
  }

  /** What an operator has to know: the Console shows it under Problems, and it goes away by itself. */
  private async tell(areaId: string, rows: readonly FactGraphRow[], differences: ReadonlyMap<string, number>): Promise<void> {
    const { store, clock } = this.parts
    const now = {
      [FACT_GRAPH_TROUBLES.away]: rows.filter(({ failures, state }) => failures >= TOLD_AFTER && state !== 'left').map(({ base, connection, problem }) => ({ about: { base, connection }, message: `The facts of the knowledge base "${base}" cannot be written into their graph. ${problem ?? ''} Until they can, the Runtime answers questions from its own database. It tries again by itself.` })),
      [FACT_GRAPH_TROUBLES.changed]: rows.flatMap(({ id, base, state }) => ((differences.get(id) ?? 0) > 0 && state !== 'left' && state !== 'goes' ? [{ about: { base }, message: `${changedThere(differences.get(id)!)} The knowledge base "${base}" shows them: take each one over, or put it back. Until then, the Runtime answers questions from its own database.` }] : [])),
      [FACT_GRAPH_TROUBLES.left]: rows.filter(({ state }) => state === 'left').map(({ base, key, whose, names }) => ({ about: { base, graph: key }, message: `The facts of the knowledge base "${base}" still lie in ${whose}, and the Runtime has no connection to it any more. Nobody asks them there. Delete the nodes with the label "${names?.all ?? ''}" whose "id" begins with "${key}".` })),
    }
    const words = JSON.stringify(now)
    const at = clock.now()
    const told = this.told.get(areaId)
    if (told?.words === words && at.getTime() - told.at < TELL_AGAIN_MS) return
    await store.inArea(areaId, async (tx) => {
      for (const [code, all] of Object.entries(now)) await settleTroubles(tx, code, all, at, { firstWordsStay: code === FACT_GRAPH_TROUBLES.away })
    }, 'fact_graph.troubles')
    this.told.set(areaId, { words, at: at.getTime() })
  }
}
