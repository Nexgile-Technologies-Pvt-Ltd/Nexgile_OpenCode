/**
 * Fills the indexes that knowledge bases keep for themselves in a vector store of the company (KBS-7, docs/agents/company-index.md), and keeps them
 * like our own database. Only vectors go there, with the versions in which a part is found and digests of who may read it. A text goes there only when
 * an administrator has said why, and as the rules of the area let it leave.
 *
 * - Several Runtimes with one database share the work: one of them at a time writes into an index.
 * - Stopped at any place: a part always has the same id, and what is written down here is never more than what is over there. So the next one goes on,
 *   and what is written twice is there once.
 * - A store that is away: the searches are answered here meanwhile, and it is asked again, each time after a longer pause.
 * - Nothing that somebody else has made is ever touched: an index of ours has a name that nobody else can have, and it is written down before it is made.
 */
import { Ones, pause } from '../clock/index.ts'
import type { Clock, Json } from '../contracts/index.ts'
import {
  type AreaTx,
  addOwnIndex, countOwnIndex, deleteOwnIndex, documentsAreRemoved, documentsAreWritten, documentsToRemove, documentsToWrite, getBase, holdOwnIndex, hurryOwnIndexes, letGoOwnIndexes, listOwnIndexes, listShelfModels, lockOwnIndexesOf, ownIndexIsGone, type OwnIndexCounts, type OwnIndexRow, ownIndexIsWhole, type PartKey, readParts, readSearchDocuments, sayHowOwnIndexIs,
  oneWritten, ownIndexIsMade, setOwnIndexState, settleTroubles, sizeOfVectors, startOwnIndexAnew, stateOfOwnIndex, type Store, takeOwnIndex, type ToWrite, type Written,
} from '../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import type { SearchLog } from './indexer.ts'
import { OwnFilesWay } from './own-files.ts'
import type { OwnIndexPlace, OwnIndexPlaces } from './own-index.ts'
import { OwnParts, READ_AT_ONCE } from './own-parts.ts'
import type { OwnAt, OwnTools, OwnWay } from './own-way.ts'
import { IndexAway, ownName, StoreProblem } from './stores/index.ts'
import { VectorProblem } from './vectors.ts'

export const OWN_INDEX_TROUBLES = { away: 'index.own_away', left: 'index.own_left' } as const

/** Without a bell, so often somebody looks for what is new. */
const LOOK_EVERY_MS = 10_000
/** Each document that got its vectors rings. A look goes through all documents of a base, so after one there is a rest: at least this, and four times as long as it took. */
const REST_MS = 250
const HELD_MS = 60_000
/** What was written is found at once, or in a moment. */
const FOUND_WITHIN_MS = 60_000
/** Some stores need hours for that. Then somebody looks once more after this time, and tells a person after a day. */
const LOOK_AGAIN_MS = 60_000
const USUAL_WITHIN_MS = 24 * 3_600_000
const PAUSE_MS = { first: 5_000, most: 600_000 }
/** What takes so long without a failure works again, also when hours of it are left: nobody reads any more that it does not. */
const WORKS_AGAIN_MS = 60_000
/** One that did not work once is no news yet. */
const TOLD_AFTER = 2
/** Whoever takes an index away waits so long for the program that writes into it. It looks between two requests. */
const FREE_WITHIN_MS = 40_000
/** Read as a list from our database. That goes through all documents of the base, so it is not done for a few. */
const DOCUMENTS_AT_ONCE = 5_000
/** Whoever changes documents says so. In case one of them did not, all documents of a base are compared that often. */
const ALL_COMPARED_MS = 600_000
/** Of a part, when it is looked for by its own words. */
const LETTERS_ASKED = 200
/** Whoever takes one away has come to an end by then, or their program has. */
const TAKEN_WITHIN_MS = 120_000
/** Every program knows within five seconds that a setting is gone. So long none of them begins another index in its place. */
const NOT_BEGUN_MS = 10_000
/** So long the Console says that something of ours lies somewhere, where only a person can take it away. */
const LEFT_TOLD_MS = 30 * 86_400_000
const TELL_AGAIN_MS = 600_000

export interface OwnWriterParts {
  store: Store
  clock: Clock
  places: OwnIndexPlaces
  /** The areas in which knowledge bases are switched on. */
  areas(): readonly string[]
  /** Somebody has stopped the area, or everything. */
  isStopped(areaId: string): Promise<boolean>
  /** A person holds this connection back. */
  isHeld(areaId: string, connection: string): Promise<boolean>
  /** A document of the base has a class that may not lie there (GRD-3), and nobody holds the connection back. Then what lies there of the base is taken away, and nothing more is written. */
  mayNotLie?(areaId: string, connection: string): Promise<boolean>
  /** What of a text may go to a system outside, by the rules of the area. Null: nothing. */
  mayLeave(areaId: string, value: Json): Promise<Json | null>
  log: SearchLog
  /** Tests. */
  heldMs?: number
}

/** It took what was written, and a search has not found it. `isUsual`: that takes so long there. */
class NotFoundYet extends IndexAway {
  constructor(
    readonly isUsual: boolean,
    message: string,
  ) {
    super('not_found_yet', message, true)
  }
}

/** How far the index of a base is, for people. */
export interface OwnIndexNow extends OwnIndexCounts {
  /** `empty`: no document has a vector yet, so there is nothing to make an index for. `settles`: all is written, and the store needs hours until a search finds it. `classed`: a document has a class that may not lie there. */
  state: 'empty' | 'begins' | 'fills' | 'settles' | 'ready' | 'classed'
  /** That it has in the store. */
  name: string | null
  since: Date | null
  problem: string | null
}

export class OwnIndexWriter {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  private readonly heldMs: number
  private readonly told = new Map<string, { words: string; at: number }>()
  /** Bases whose index gave no answer to a question. */
  private readonly doubted = new Set<string>()
  /** When all documents of an index were compared with what is over there. */
  private readonly comparedAt = new Map<string, number>()
  private tookMs = 0
  /** Since when this program is at an index. */
  private readonly atItSince = new Map<string, number>()
  /** When the last request that changes something went to a place, where only so many are allowed in a minute. */
  private readonly sentAt = new Map<string, number>()
  private readonly byParts: OwnWay
  private readonly byFiles: OwnWay

  constructor(private readonly parts: OwnWriterParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
    const { store, clock, log } = parts
    this.where = whereWaits(parts, 'own_index.where', ['ownIndexes'])
    const tools: OwnTools = {
      store, clock, mayGoOn: (at, signal) => this.mayGoOn(at, signal), waitFor: (place, perMinute) => this.waitFor(place, perMinute), textsOf: (areaId, keys) => this.textsOf(areaId, keys), areWritten: (at, documents) => this.areWritten(at, documents),
      areRemoved: ({ areaId, row }, documents) => store.inArea(areaId, (tx) => documentsAreRemoved(tx, row.id, documents.map(({ document }) => document)), 'own_index.removed'),
    }
    this.byParts = new OwnParts(tools)
    this.byFiles = new OwnFilesWay({ ...tools, stays: ({ areaId, row }, document) => log.warn('own_index_document_stays', { area: areaId, base: row.base, document }) })
  }
  /** How things are done at this place. */
  private wayOf({ files }: OwnIndexPlace): OwnWay {
    return files ? this.byFiles : this.byParts
  }

  /** There are new vectors, or somebody has connected something: look now. */
  ring(): void {
    this.bell.resolve()
  }

  /** A search got nothing from the index of this base. Somebody has to find out why, also when nothing has to be written. */
  notAnswering(areaId: string, base: string): void {
    this.doubted.add(`${areaId} ${base}`)
    this.ring()
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      // a base with an index of its own is looked at each time: its documents can have changed
      for (const areaId of await this.where.among(areas(), this.parts.places.isIn)) void works.run(areaId, () => this.timed(areaId, signal))
      await pause(clock, Math.min(LOOK_EVERY_MS, Math.max(REST_MS, 4 * this.tookMs)), signal).catch(() => {})
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoOwnIndexes(tx, this.holder), 'own_index.let_go'))
  }
  private async timed(areaId: string, signal: AbortSignal): Promise<void> {
    const begun = performance.now()
    await this.round(areaId, signal).catch((err: unknown) => this.said(areaId, err, signal))
    this.tookMs = performance.now() - begun
  }
  private said(areaId: string, err: unknown, signal: AbortSignal): void {
    if (!signal.aborted) this.parts.log.warn('own_index_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
  }

  /** All the work that is there for an area now. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, places, isStopped, isHeld, mayNotLie } = this.parts
    const here = places.all(areaId)
    const rows = await store.inArea(areaId, (tx) => listOwnIndexes(tx), 'own_index.list')
    if (here.size === 0 && rows.length === 0) return this.tell(areaId, [])
    if (!(await isStopped(areaId))) {
      await this.sort(areaId, rows, here)
      for (const [base, place] of here) {
        const isClosed = (await mayNotLie?.(areaId, place.connection)) ?? false
        if (isClosed || !(await isHeld(areaId, place.connection))) await this.work(areaId, base, place, signal, isClosed)
      }
    }
    await this.tell(areaId, await store.inArea(areaId, (tx) => listOwnIndexes(tx), 'own_index.list'))
  }

  /** What was made for a place that no setting names any more can only be named to a person. When the setting comes back, it goes on where it was. */
  private async sort(areaId: string, rows: readonly OwnIndexRow[], here: ReadonlyMap<string, OwnIndexPlace>): Promise<void> {
    const { store, clock } = this.parts
    for (const { id, base, place, state, changedAt, isGone } of rows) {
      const isHere = here.get(base)?.place === place
      if (isGone) {
        // the setting has gone with it. Or it is there again, or still, and then its index is to be made anew
        if (!isHere || clock.now().getTime() - changedAt.getTime() > NOT_BEGUN_MS) await store.inArea(areaId, (tx) => deleteOwnIndex(tx, id), 'own_index.forget')
        continue
      }
      if (!isHere && state === 'left' && clock.now().getTime() - changedAt.getTime() > LEFT_TOLD_MS) await store.inArea(areaId, (tx) => deleteOwnIndex(tx, id), 'own_index.forget')
      else if (!isHere && state !== 'left') await store.inArea(areaId, (tx) => setOwnIndexState(tx, id, 'left', clock.now()), 'own_index.left')
      else if (isHere && state === 'left') await store.inArea(areaId, (tx) => setOwnIndexState(tx, id, 'fills', clock.now()), 'own_index.again')
    }
  }

  /** One index for each model whose vectors the base has: usually one, and two while the vectors of another model are made. None when nothing of it may lie there. */
  private async work(areaId: string, base: string, place: OwnIndexPlace, signal: AbortSignal, isClosed: boolean): Promise<void> {
    const { store, clock } = this.parts
    const { rows, wanted, latest } = await store.inArea(areaId, async (tx) => {
      const its = (await listOwnIndexes(tx, base)).filter((row) => row.place === place.place)
      const { shelf = null, latest: newest = 0 } = (await getBase(tx, base)) ?? {}
      return { rows: its, latest: newest, wanted: shelf === null || isClosed ? [] : (await listShelfModels(tx, shelf)).map(({ model }) => ({ shelf, model })) }
    }, 'own_index.look')
    const isFor = ({ shelf, model }: { shelf: string; model: string }) => (row: OwnIndexRow) => row.shelf === shelf && row.model === model && row.texts === place.texts
    for (const one of rows) if (!wanted.some((its) => isFor(its)(one)) && one.state !== 'goes') await store.inArea(areaId, (tx) => setOwnIndexState(tx, one.id, 'goes', clock.now()), 'own_index.goes')
    for (const one of await store.inArea(areaId, (tx) => listOwnIndexes(tx, base), 'own_index.list')) {
      if (one.place !== place.place || one.state !== 'goes') continue
      if (!wanted.some((its) => isFor(its)(one))) await this.held(areaId, place, one.id, signal, async (row, ends) => { if (!row.isGone) await this.drop(areaId, place, row, ends) })
      // the base needs it, so it is a person who takes it away, and with it the setting. When their program has ended on the way, the base keeps it
      else if (!one.isGone && clock.now().getTime() - one.changedAt.getTime() > TAKEN_WITHIN_MS) await store.inArea(areaId, (tx) => setOwnIndexState(tx, one.id, 'fills', clock.now()), 'own_index.stays')
    }
    for (const its of wanted) {
      const there = rows.find(isFor(its))
      if (there?.state === 'goes') continue
      if (there && this.isDone(areaId, there, latest)) continue
      const id = there?.id ?? (await this.begin(areaId, base, place, its))
      if (id !== null) await this.held(areaId, place, id, signal, (row, ends) => this.fill(areaId, place, row, ends))
    }
  }

  private isDone(areaId: string, { id, base, state, wholeTo }: OwnIndexRow, latest: number): boolean {
    return state === 'ready' && wholeTo >= latest && !this.doubted.has(`${areaId} ${base}`) && this.parts.clock.now().getTime() - (this.comparedAt.get(id) ?? 0) < ALL_COMPARED_MS
  }

  /** Written down first. Null: no document has a vector yet, or another program has just begun. */
  private async begin(areaId: string, base: string, place: OwnIndexPlace, { shelf, model }: { shelf: string; model: string }): Promise<string | null> {
    const { store, clock } = this.parts
    return this.had.take(areaId, store.inArea(areaId, async (tx) => {
      await lockOwnIndexesOf(tx, base)
      if ((await listOwnIndexes(tx, base)).some((row) => row.place === place.place && row.shelf === shelf && row.model === model && row.texts === place.texts)) return null
      const size = await sizeOfVectors(tx, { shelf, model })
      if (size === null) return null
      const at = clock.now()
      const id = Bun.randomUUIDv7()
      const name = ownName(place, { area: areaId, base, chance: chance() })
      await addOwnIndex(tx, { id, base, shelf, connection: place.connection, place: place.place, whose: place.whose, name, model, size, texts: place.texts }, { holder: this.holder, at, until: new Date(at.getTime() + this.heldMs) })
      return id
    }, 'own_index.begin'))
  }

  /** Works on an index as long as no other program does, and writes down how it went. */
  private async held(areaId: string, place: OwnIndexPlace, id: string, outer: AbortSignal, work: (row: OwnIndexRow, signal: AbortSignal) => Promise<void>): Promise<void> {
    const { store, clock, log } = this.parts
    const until = () => new Date(clock.now().getTime() + this.heldMs)
    const row = await this.had.take(areaId, store.inArea(areaId, (tx) => takeOwnIndex(tx, id, { holder: this.holder, at: clock.now(), until: until() }), 'own_index.take'))
    if (!row) return
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    let isOurs = true
    this.atItSince.set(id, clock.now().getTime())
    const holding = (async () => {
      for (;;) {
        await pause(clock, this.heldMs / 4, signal)
        isOurs = await store.inArea(areaId, (tx) => holdOwnIndex(tx, id, this.holder, until()), 'own_index.hold')
        if (!isOurs) over.abort()
      }
    })().catch(() => {})
    try {
      await work(row, signal)
      await store.inArea(areaId, (tx) => sayHowOwnIndexIs(tx, id, null), 'own_index.works')
    } catch (err) {
      if (outer.aborted || !isOurs) return
      if (!(err instanceof IndexAway || err instanceof StoreProblem)) throw err
      const isUsual = err instanceof NotFoundYet && err.isUsual
      const wait = isUsual ? LOOK_AGAIN_MS : Math.min(PAUSE_MS.most, PAUSE_MS.first * 2 ** Math.min(row.failures, 10))
      log.warn('own_index_waits', { area: areaId, base: row.base, connection: place.connection, code: err.code, why: err.message, again_in_ms: wait })
      await store.inArea(areaId, async (tx) => {
        await sayHowOwnIndexIs(tx, id, { problem: err.message, nextAt: new Date(clock.now().getTime() + wait), isUsual })
        // somebody has deleted it over there. It is made once more, and until it is whole again nobody asks it
        if (err.code === 'no_index' && row.state !== 'begins') await startOwnIndexAnew(tx, id, clock.now())
      }, 'own_index.waits')
    } finally {
      over.abort()
      this.atItSince.delete(id)
      await holding
      await store.inArea(areaId, (tx) => letGoOwnIndexes(tx, this.holder, id), 'own_index.let_go').catch(() => {})
    }
  }
  private async drop(areaId: string, place: OwnIndexPlace, row: OwnIndexRow, signal: AbortSignal, { isTaken = false } = {}): Promise<void> {
    const { id, base, name } = row
    await this.wayOf(place).drop({ areaId, place, row }, signal)
    await this.parts.store.inArea(areaId, (tx) => (isTaken ? ownIndexIsGone(tx, id, this.parts.clock.now()) : deleteOwnIndex(tx, id)), 'own_index.dropped')
    this.comparedAt.delete(id)
    this.parts.log.info('own_index_dropped', { area: areaId, base, name })
  }

  private async fill(areaId: string, place: OwnIndexPlace, now: OwnIndexRow, signal: AbortSignal): Promise<void> {
    const { store, clock, log } = this.parts
    const way = this.wayOf(place)
    const begun = performance.now()
    let row = now
    if (row.state === 'begins') {
      row = { ...row, there: await way.make({ areaId, place, row }, signal) }
      await store.inArea(areaId, (tx) => ownIndexIsMade(tx, row.id, row.there, clock.now()), 'own_index.made')
      log.info('own_index_made', { area: areaId, base: row.base, name: row.name, size: row.size })
    }
    const at = { areaId, place, row }
    await way.compare?.(at, signal)
    let written = 0
    for (;;) {
      const documents = await store.inArea(areaId, (tx) => documentsToWrite(tx, row, DOCUMENTS_AT_ONCE), 'own_index.to_write')
      if (documents.length === 0) break
      for (const some of inPieces(documents)) {
        // nobody who has pressed Stop waits until a hundred thousand documents are over there
        if (!(await way.write(at, some, signal))) return
        written += some.length
      }
    }
    for (;;) {
      const gone = await store.inArea(areaId, (tx) => documentsToRemove(tx, row, DOCUMENTS_AT_ONCE), 'own_index.to_remove')
      if (gone.length === 0) break
      if (!(await way.remove(at, gone, signal))) return
    }
    const doubt = `${areaId} ${row.base}`
    const isDoubted = this.doubted.has(doubt)
    const found = row.state !== 'ready' || isDoubted ? await this.isFound(at, signal) : { is: true, takesLong: false }
    if (!found.is) {
      // it was found before, so somebody has taken it out over there
      if (row.state === 'ready') await store.inArea(areaId, (tx) => startOwnIndexAnew(tx, row.id, clock.now()), 'own_index.anew')
      const isUsual = found.takesLong && row.state !== 'ready' && clock.now().getTime() - row.changedAt.getTime() < USUAL_WITHIN_MS
      throw new NotFoundYet(isUsual, row.state === 'ready' ? `${place.title} does not find the vectors of this knowledge base any more. They are written once more.` : `${place.title} took the vectors of this knowledge base, and does not find them yet.${found.takesLong ? ' That can take some hours there.' : ''}`)
    }
    await store.inArea(areaId, async (tx) => {
      await ownIndexIsWhole(tx, row)
      // documents whose vectors are still being made are compared here meanwhile, as those of the next version are
      if (row.state !== 'ready') await setOwnIndexState(tx, row.id, 'ready', clock.now())
    }, 'own_index.whole')
    this.comparedAt.set(row.id, clock.now().getTime())
    if (isDoubted) this.doubted.delete(doubt)
    if (written > 0) log.info('own_index_written', { area: areaId, base: row.base, documents: written, ms: Math.round(performance.now() - begun) })
  }

  /** False: somebody has pressed Stop, or takes this index away. */
  private async mayGoOn({ areaId, place, row }: OwnAt, signal: AbortSignal): Promise<boolean> {
    const { store, isStopped, isHeld } = this.parts
    signal.throwIfAborted()
    if ((await isStopped(areaId)) || (await isHeld(areaId, place.connection))) return false
    return !['goes', null].includes(await store.inArea(areaId, (tx) => stateOfOwnIndex(tx, row.id), 'own_index.state'))
  }

  private async areWritten({ areaId, row }: OwnAt, documents: readonly Written[]): Promise<void> {
    const now = this.parts.clock.now().getTime()
    const worksAgain = row.problem !== null && now - (this.atItSince.get(row.id) ?? now) > WORKS_AGAIN_MS
    await this.parts.store.inArea(areaId, async (tx) => {
      // another program can have it by now, and then it writes these once more
      if (!(await holdOwnIndex(tx, row.id, this.holder, new Date(now + this.heldMs)))) return
      await documentsAreWritten(tx, row.id, documents)
      if (worksAgain) await sayHowOwnIndexIs(tx, row.id, null)
    }, 'own_index.written')
  }

  /** So long the next request to this place has to wait. Zero: it goes now, and is counted. */
  private waitFor({ place }: OwnIndexPlace, perMinute: number | undefined): number {
    if (perMinute === undefined) return 0
    const now = this.parts.clock.now().getTime()
    const wait = (this.sentAt.get(place) ?? 0) + Math.ceil(60_000 / perMinute) - now
    if (wait > 0) return wait
    this.sentAt.set(place, now)
    return 0
  }

  /** The texts of these parts and the names of their documents, as the rules of the area let them leave. One that may not is found by its vector alone. */
  private async textsOf(areaId: string, keys: readonly PartKey[]): Promise<Map<string, { text: string; title: string }>> {
    const { store, mayLeave } = this.parts
    const { parts, titles } = await store.inArea(areaId, async (tx) => ({ parts: await readParts(tx, keys), titles: new Map((await readSearchDocuments(tx, [...new Set(keys.map(({ document }) => document))])).map(({ id, title }) => [id, title])) }), 'own_index.texts')
    const all = parts.map(({ document, number, text }) => ({ key: `${document}#${number}`, text, title: titles.get(document) ?? '' }))
    try {
      const may = (await mayLeave(areaId, all.map(({ text, title }) => ({ text, title })))) as Array<{ text: string; title: string }> | null
      if (may !== null) return new Map(may.map((one, at) => [all[at]!.key, one]))
      // something among them may not leave, so each one is asked about by itself
      const alone = new Map<string, { text: string; title: string }>()
      for (const { key, ...one } of all) {
        const its = (await mayLeave(areaId, one)) as { text: string; title: string } | null
        if (its !== null) alone.set(key, its)
      }
      return alone
    } catch (error) {
      // whoever has to look at it is away, so it waits as for a store that is away
      throw error instanceof VectorProblem ? new IndexAway(error.code, error.message, true) : error
    }
  }

  /** Whether a search finds something that was written. A store can need a moment for that. */
  private async isFound(at: OwnAt, signal: AbortSignal): Promise<{ is: boolean; takesLong: boolean }> {
    const { store, clock } = this.parts
    const { areaId, place, row } = at
    const one = await store.inArea(areaId, (tx) => oneWritten(tx, row), 'own_index.any')
    // all that it has is gone again
    if (one === null) return { is: true, takesLong: false }
    const words = row.texts ? ((await this.parts.mayLeave(areaId, one.text.slice(0, LETTERS_ASKED).toWellFormed()).catch(() => null)) ?? '') as string : ''
    const until = clock.now().getTime() + FOUND_WITHIN_MS
    for (let wait = 200; ; wait = Math.min(5_000, wait * 2)) {
      const found = await this.wayOf(place).finds(at, { ...one, words }, signal)
      if (found.is || clock.now().getTime() > until) return found
      await pause(clock, wait, signal)
    }
  }

  /** How far the index of a base is. Null: its vectors are only here. */
  async now(areaId: string, base: string): Promise<OwnIndexNow | null> {
    const place = this.parts.places.of(areaId, base)
    if (!place) return null
    const isClosed = (await this.parts.mayNotLie?.(areaId, place.connection)) ?? false
    return this.parts.store.inArea(areaId, async (tx) => {
      if (isClosed) {
        // what lay there stays until the store answers
        const left = (await listOwnIndexes(tx, base)).find((row) => row.place === place.place && !row.isGone)
        return { state: 'classed' as const, name: left?.name ?? null, since: left?.changedAt ?? null, problem: left?.problem ?? null, documents: 0, parts: 0, waiting: 0 }
      }
      const its = (await listOwnIndexes(tx, base)).filter((row) => row.place === place.place && row.texts === place.texts && row.state !== 'goes' && row.state !== 'left')
      // while there are two, the older one is the one that answers
      const row = its.find(({ state }) => state === 'ready') ?? its.at(-1)
      // with vectors, the next look begins it: it is not there only because somebody has just saved the place
      if (!row) return { state: (await this.hasVectors(tx, base)) ? ('begins' as const) : ('empty' as const), name: null, since: null, problem: null, documents: 0, parts: 0, waiting: 0 }
      const count = await countOwnIndex(tx, row)
      // all is there, and the store needs its time until a search finds it
      const settles = row.state === 'fills' && row.problem !== null && row.failures === 0 && count.waiting === 0
      return { state: settles ? ('settles' as const) : (row.state as 'begins' | 'fills' | 'ready'), name: row.name, since: row.changedAt, problem: settles ? null : row.problem, ...count }
    }, 'own_index.now')
  }

  private async hasVectors(tx: AreaTx, base: string): Promise<boolean> {
    const shelf = (await getBase(tx, base))?.shelf ?? null
    if (shelf === null) return false
    for (const { model } of await listShelfModels(tx, shelf)) if ((await sizeOfVectors(tx, { shelf, model })) !== null) return true
    return false
  }

  /** Somebody saves a place, or a search got no answer from it: whatever waits for its time is tried now. */
  async hurry(areaId: string, base: string): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => hurryOwnIndexes(tx, base), 'own_index.hurry')
    this.ring()
  }

  /** Takes away what the base has over there, before its setting goes. Rejects when the store does not do it: then a person says whether it stays. */
  async takeAway(areaId: string, base: string, signal: AbortSignal): Promise<{ dropped: number }> {
    const { store, clock, places, isHeld } = this.parts
    const place = places.of(areaId, base)
    if (!place) return { dropped: 0 }
    if (await isHeld(areaId, place.connection)) throw new IndexAway('stopped', `A person holds the connection "${place.connection}" back, so nothing leaves over it.`, false)
    const rows = await store.inArea(areaId, async (tx) => {
      // nobody begins one at the same moment
      await lockOwnIndexesOf(tx, base)
      const its = (await listOwnIndexes(tx, base)).filter((row) => row.place === place.place && !row.isGone)
      for (const { id } of its) await setOwnIndexState(tx, id, 'goes', clock.now())
      return its
    }, 'own_index.goes')
    try {
      for (const { id } of rows) await this.dropWhenFree(areaId, place, id, signal)
    } catch (error) {
      // the base keeps it, and what it has over there is looked through once more
      await store.inArea(areaId, async (tx) => {
        const ours = new Set(rows.map(({ id }) => id))
        for (const { id, state, isGone } of await listOwnIndexes(tx, base)) if (ours.has(id) && state === 'goes' && !isGone) await setOwnIndexState(tx, id, 'fills', clock.now())
      }, 'own_index.stays')
      throw error
    }
    return { dropped: rows.length }
  }

  private async dropWhenFree(areaId: string, place: OwnIndexPlace, id: string, signal: AbortSignal): Promise<void> {
    const { store, clock } = this.parts
    // not as the program that writes: that one can be this one, and has to come to an end first
    const holder = Bun.randomUUIDv7()
    const until = clock.now().getTime() + FREE_WITHIN_MS
    for (;;) {
      const at = clock.now()
      const row = await store.inArea(areaId, async (tx) => ((await stateOfOwnIndex(tx, id)) === null ? 'gone' : takeOwnIndex(tx, id, { holder, at, until: new Date(at.getTime() + this.heldMs) })), 'own_index.take')
      if (row === 'gone') return
      if (row !== null) {
        try {
          // somebody else can have taken it away while this one waited
          return row.isGone ? undefined : await this.drop(areaId, place, row, signal, { isTaken: true })
        } finally {
          await store.inArea(areaId, (tx) => letGoOwnIndexes(tx, holder, id), 'own_index.let_go')
        }
      }
      if (at.getTime() > until) throw new IndexAway('busy', 'Another program still writes into this index. Try again in a minute.', true)
      await pause(clock, 250, signal)
    }
  }

  /** What an operator has to know: the Console shows it under Problems, and it goes away by itself. */
  private async tell(areaId: string, rows: readonly OwnIndexRow[]): Promise<void> {
    const { store, clock } = this.parts
    const now = {
      [OWN_INDEX_TROUBLES.away]: rows.filter(({ failures, state }) => failures >= TOLD_AFTER && state !== 'left').map(({ base, connection, problem }) => ({ about: { base, connection }, message: `The knowledge base "${base}" cannot write into its index. ${problem ?? ''} Until it does, it is searched in the database of the Runtime. The Runtime tries again by itself.` })),
      [OWN_INDEX_TROUBLES.left]: rows.filter(({ state }) => state === 'left').map(({ base, name, whose }) => ({ about: { base, index: name }, message: `The Runtime made the index "${name}" in ${whose} for the knowledge base "${base}", and has no connection to it any more. Nobody searches in it. Delete it there.` })),
    }
    const words = JSON.stringify(now)
    const at = clock.now()
    const told = this.told.get(areaId)
    if (told?.words === words && at.getTime() - told.at < TELL_AGAIN_MS) return
    await store.inArea(areaId, async (tx) => {
      for (const [code, all] of Object.entries(now)) await settleTroubles(tx, code, all, at, { firstWordsStay: code === OWN_INDEX_TROUBLES.away })
    }, 'own_index.troubles')
    this.told.set(areaId, { words, at: at.getTime() })
  }
}

/** Ten letters and digits that nobody can guess. */
const chance = (): string => BigInt(`0x${Bun.randomUUIDv7().replaceAll('-', '').slice(-16)}`).toString(36).slice(-10).padStart(10, '0')

/** Documents until there are about as many parts as are read at once. A long one stands alone. */
function* inPieces(documents: readonly ToWrite[]): Generator<ToWrite[]> {
  let piece: ToWrite[] = []
  let parts = 0
  for (const one of documents) {
    if (piece.length > 0 && parts + one.parts > READ_AT_ONCE) {
      yield piece
      ;[piece, parts] = [[], 0]
    }
    piece.push(one)
    parts += one.parts
  }
  if (piece.length > 0) yield piece
}
