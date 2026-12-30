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
import { createHash } from 'node:crypto'
import { Ones, pause } from '../clock/index.ts'
import type { Clock, Json } from '../contracts/index.ts'
import {
  type AreaTx,
  addOwnIndex, countOwnIndex, deleteOwnIndex, documentsAreRemoved, documentsAreWritten, documentsToRemove, documentsToWrite, getBase, holdOwnIndex, hurryOwnIndexes, letGoOwnIndexes, listOwnIndexes, listShelfModels, lockOwnIndexesOf, type OwnIndexCounts, type OwnIndexRow, ownIndexIsWhole, type PartKey, readParts, readSearchDocuments, readVectors, sayHowOwnIndexIs,
  oneWritten, setOwnIndexState, settleTroubles, sizeOfVectors, startOwnIndexAnew, stateOfOwnIndex, type Store, takeOwnIndex, type ToWrite,
} from '../store/index.ts'
import type { SearchLog } from './indexer.ts'
import { longAs, type OwnIndexPlace, type OwnIndexPlaces, readerDigest } from './own-index.ts'
import { EVERYBODY, IndexAway, ownName, type OwnPart, StoreProblem } from './stores/index.ts'
import { VectorProblem } from './vectors.ts'

export const OWN_INDEX_TROUBLES = { away: 'index.own_away', left: 'index.own_left' } as const

/** Without a bell, so often somebody looks for what is new. */
const LOOK_EVERY_MS = 10_000
/** Each document that got its vectors rings. A look goes through all documents of a base, so after one there is a rest: at least this, and four times as long as it took. */
const REST_MS = 250
const HELD_MS = 60_000
/** One request: less than the time for which a program holds an index, so that none of its requests is on its way when another one goes on. */
const REQUEST_MS = 30_000
/** A new index can take a while in the cloud of a vendor. */
const MADE_WITHIN_MS = 45_000
/** What was written is found at once, or in a moment. */
const FOUND_WITHIN_MS = 60_000
/** Some stores need hours for that. Then somebody looks once more after this time, and tells a person after a day. */
const LOOK_AGAIN_MS = 60_000
const USUAL_WITHIN_MS = 24 * 3_600_000
const PAUSE_MS = { first: 5_000, most: 600_000 }
/** One that did not work once is no news yet. */
const TOLD_AFTER = 2
/** Whoever takes an index away waits so long for the program that writes into it. It looks between two requests. */
const FREE_WITHIN_MS = 40_000
/** Read as a list from our database. That goes through all documents of the base, so it is not done for a few. */
const DOCUMENTS_AT_ONCE = 5_000
/** Whoever changes documents says so. In case one of them did not, all documents of a base are compared that often. */
const ALL_COMPARED_MS = 600_000
/** Numbers of vectors in one request, about 1.2 MB as text. */
const NUMBERS_AT_ONCE = 120_000
const REMOVED_AT_ONCE = 200
/** Of a part, when it is looked for by its own words. */
const LETTERS_ASKED = 200
/** Parts that are read from our database at once. */
const READ_AT_ONCE = 500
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
  /** `empty`: no document has a vector yet, so there is nothing to make an index for. `settles`: all is written, and the store needs hours until a search finds it. */
  state: 'empty' | 'begins' | 'fills' | 'settles' | 'ready'
  /** That it has in the store. */
  name: string | null
  since: Date | null
  problem: string | null
}

export class OwnIndexWriter {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  private bell = Promise.withResolvers<void>()
  private readonly heldMs: number
  private readonly told = new Map<string, { words: string; at: number }>()
  /** Bases whose index gave no answer to a question. */
  private readonly doubted = new Set<string>()
  /** When all documents of an index were compared with what is over there. */
  private readonly comparedAt = new Map<string, number>()
  private tookMs = 0
  /** When the last request that changes something went to a place, where only so many are allowed in a minute. */
  private readonly sentAt = new Map<string, number>()

  constructor(private readonly parts: OwnWriterParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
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
      for (const areaId of areas()) void works.run(areaId, () => this.timed(areaId, signal))
      await pause(clock, Math.min(LOOK_EVERY_MS, Math.max(REST_MS, 4 * this.tookMs)), signal).catch(() => {})
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await works.all()
    for (const areaId of areas()) await store.inArea(areaId, (tx) => letGoOwnIndexes(tx, this.holder), 'own_index.let_go').catch(() => {})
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
    const { store, places, isStopped, isHeld } = this.parts
    const here = places.all(areaId)
    const rows = await store.inArea(areaId, (tx) => listOwnIndexes(tx), 'own_index.list')
    if (here.size === 0 && rows.length === 0) return this.tell(areaId, [])
    if (!(await isStopped(areaId))) {
      await this.sort(areaId, rows, here)
      for (const [base, place] of here) if (!(await isHeld(areaId, place.connection))) await this.work(areaId, base, place, signal)
    }
    await this.tell(areaId, await store.inArea(areaId, (tx) => listOwnIndexes(tx), 'own_index.list'))
  }

  /** What was made for a place that no setting names any more can only be named to a person. When the setting comes back, it goes on where it was. */
  private async sort(areaId: string, rows: readonly OwnIndexRow[], here: ReadonlyMap<string, OwnIndexPlace>): Promise<void> {
    const { store, clock } = this.parts
    for (const { id, base, place, state, changedAt } of rows) {
      const isHere = here.get(base)?.place === place
      if (!isHere && state === 'left' && clock.now().getTime() - changedAt.getTime() > LEFT_TOLD_MS) await store.inArea(areaId, (tx) => deleteOwnIndex(tx, id), 'own_index.forget')
      else if (!isHere && state !== 'left') await store.inArea(areaId, (tx) => setOwnIndexState(tx, id, 'left', clock.now()), 'own_index.left')
      else if (isHere && state === 'left') await store.inArea(areaId, (tx) => setOwnIndexState(tx, id, 'fills', clock.now()), 'own_index.again')
    }
  }

  /** One index for each model whose vectors the base has: usually one, and two while the vectors of another model are made. */
  private async work(areaId: string, base: string, place: OwnIndexPlace, signal: AbortSignal): Promise<void> {
    const { store, clock } = this.parts
    const { rows, wanted, latest } = await store.inArea(areaId, async (tx) => {
      const its = (await listOwnIndexes(tx, base)).filter((row) => row.place === place.place)
      const { shelf = null, latest: newest = 0 } = (await getBase(tx, base)) ?? {}
      return { rows: its, latest: newest, wanted: shelf === null ? [] : (await listShelfModels(tx, shelf)).map(({ model }) => ({ shelf, model })) }
    }, 'own_index.look')
    const isFor = ({ shelf, model }: { shelf: string; model: string }) => (row: OwnIndexRow) => row.shelf === shelf && row.model === model && row.texts === place.texts && row.state !== 'goes'
    for (const one of rows) if (!wanted.some((its) => isFor(its)(one)) && one.state !== 'goes') await store.inArea(areaId, (tx) => setOwnIndexState(tx, one.id, 'goes', clock.now()), 'own_index.goes')
    for (const one of await store.inArea(areaId, (tx) => listOwnIndexes(tx, base), 'own_index.list')) {
      if (one.place === place.place && one.state === 'goes') await this.held(areaId, place, one.id, signal, (row, ends) => this.drop(areaId, place, row, ends))
    }
    for (const its of wanted) {
      const there = rows.find(isFor(its))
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
    return store.inArea(areaId, async (tx) => {
      await lockOwnIndexesOf(tx, base)
      if ((await listOwnIndexes(tx, base)).some((row) => row.place === place.place && row.shelf === shelf && row.model === model && row.texts === place.texts && row.state !== 'goes')) return null
      const size = await sizeOfVectors(tx, { shelf, model })
      if (size === null) return null
      const at = clock.now()
      const id = Bun.randomUUIDv7()
      const name = ownName(place, { area: areaId, base, chance: chance() })
      await addOwnIndex(tx, { id, base, shelf, connection: place.connection, place: place.place, whose: place.whose, name, model, size, texts: place.texts }, { holder: this.holder, at, until: new Date(at.getTime() + this.heldMs) })
      return id
    }, 'own_index.begin')
  }

  /** Works on an index as long as no other program does, and writes down how it went. */
  private async held(areaId: string, place: OwnIndexPlace, id: string, outer: AbortSignal, work: (row: OwnIndexRow, signal: AbortSignal) => Promise<void>): Promise<void> {
    const { store, clock, log } = this.parts
    const until = () => new Date(clock.now().getTime() + this.heldMs)
    const row = await store.inArea(areaId, (tx) => takeOwnIndex(tx, id, { holder: this.holder, at: clock.now(), until: until() }), 'own_index.take')
    if (!row) return
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    let isOurs = true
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
      await holding
      await store.inArea(areaId, (tx) => letGoOwnIndexes(tx, this.holder, id), 'own_index.let_go').catch(() => {})
    }
  }
  private async drop(areaId: string, place: OwnIndexPlace, { id, base, name }: OwnIndexRow, signal: AbortSignal): Promise<void> {
    await place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, (own, line, ends) => own.drop(line, name, ends))
    await this.parts.store.inArea(areaId, (tx) => deleteOwnIndex(tx, id), 'own_index.dropped')
    this.comparedAt.delete(id)
    this.parts.log.info('own_index_dropped', { area: areaId, base, name })
  }

  private async fill(areaId: string, place: OwnIndexPlace, row: OwnIndexRow, signal: AbortSignal): Promise<void> {
    const { store, clock, log } = this.parts
    const begun = performance.now()
    if (row.state === 'begins') {
      // nobody but this Runtime can have made one with this name, so one that is there already is the one that was begun before a stop
      await place.run({ timeoutMs: MADE_WITHIN_MS, signal, mayWrite: true }, (own, line, ends) => own.make(line, row.name, row.size, ends, true, row.texts))
      await store.inArea(areaId, (tx) => setOwnIndexState(tx, row.id, 'fills', clock.now()), 'own_index.made')
      log.info('own_index_made', { area: areaId, base: row.base, name: row.name, size: row.size })
    }
    let written = 0
    for (;;) {
      const documents = await store.inArea(areaId, (tx) => documentsToWrite(tx, row, DOCUMENTS_AT_ONCE), 'own_index.to_write')
      if (documents.length === 0) break
      for (const some of inPieces(documents)) {
        // nobody who has pressed Stop waits until a hundred thousand documents are over there
        if (!(await this.mayGoOn(areaId, place, row, signal))) return
        written += await this.write(areaId, place, row, some, signal)
      }
    }
    for (;;) {
      const gone = await store.inArea(areaId, (tx) => documentsToRemove(tx, row, DOCUMENTS_AT_ONCE), 'own_index.to_remove')
      if (gone.length === 0) break
      const ids = gone.flatMap(({ document, numbers }) => numbers.map((number) => partId(row.id, document, number)))
      for (let from = 0; from < ids.length; from += REMOVED_AT_ONCE) {
        if (!(await this.mayGoOn(areaId, place, row, signal))) return
        await place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, (own, line, ends) => own.remove(line, row.name, ids.slice(from, from + REMOVED_AT_ONCE), ends))
      }
      await store.inArea(areaId, (tx) => documentsAreRemoved(tx, row.id, gone.map(({ document }) => document)), 'own_index.removed')
    }
    const doubt = `${areaId} ${row.base}`
    const isDoubted = this.doubted.has(doubt)
    const found = row.state !== 'ready' || isDoubted ? await this.isFound(areaId, place, row, signal) : { is: true, takesLong: false }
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
  private async mayGoOn(areaId: string, place: OwnIndexPlace, { id }: OwnIndexRow, signal: AbortSignal): Promise<boolean> {
    const { store, isStopped, isHeld } = this.parts
    signal.throwIfAborted()
    if ((await isStopped(areaId)) || (await isHeld(areaId, place.connection))) return false
    return !['goes', null].includes(await store.inArea(areaId, (tx) => stateOfOwnIndex(tx, id), 'own_index.state'))
  }

  /** These documents with all their parts, and then the word that they are there. */
  private async write(areaId: string, place: OwnIndexPlace, row: OwnIndexRow, documents: readonly ToWrite[], signal: AbortSignal): Promise<number> {
    const { store, clock } = this.parts
    const about = new Map(documents.map((one) => [one.document, one]))
    const numbers = new Map<string, number[]>(documents.map(({ document }) => [document, []]))
    let after: PartKey | null = null
    for (;;) {
      signal.throwIfAborted()
      const rows: Array<PartKey & { embedding: Float32Array }> = await store.inArea(areaId, (tx) => readVectors(tx, [...about.keys()], row.model, after, READ_AT_ONCE), 'own_index.vectors')
      const texts = row.texts ? await this.textsOf(areaId, rows) : null
      const parts = rows.map(({ document, number, embedding }): OwnPart => {
        const { since, until, readers } = about.get(document)!
        return { id: partId(row.id, document, number), document, number, vector: longAs(embedding, row.size), since, until, readers: readers === null ? [EVERYBODY] : readers.map((one) => readerDigest(row.id, one)), ...texts?.get(`${document}#${number}`) }
      })
      if (parts.length > 0) {
        let from = 0
        let later = 0
        while (from < parts.length) {
          if (later > 0) await pause(clock, later, signal)
          // one request for each run where they have to be counted, so that the time of waiting is not the time of the store
          later = await place.run({ timeoutMs: REQUEST_MS, signal, mayWrite: true }, async (own, line, ends) => {
            const most = Math.max(1, Math.min(own.atOnce, Math.floor(NUMBERS_AT_ONCE / row.size)))
            const wait = this.waitFor(place, own.perMinute)
            if (wait > 0) return wait
            do {
              // a part whose text may not leave, and whose vector is too long there, stays here. The searches compare its document themselves
              const its = parts.slice(from, from + most)
              const here = row.texts && row.size > (own.longest ?? Infinity) ? its.filter(({ text }) => text === undefined) : []
              const there = its.filter((one) => !here.includes(one))
              if (there.length > 0) await own.put(line, row.name, there, ends)
              // it can have gone there under other rules
              if (here.length > 0) await own.remove(line, row.name, here.map(({ id }) => id), ends)
              for (const { document, number } of there) numbers.get(document)!.push(number)
              from += most
            } while (from < parts.length && own.perMinute === undefined)
            return 0
          })
        }
      }
      if (rows.length < READ_AT_ONCE) break
      after = rows.at(-1)!
    }
    await store.inArea(areaId, async (tx) => {
      // another program can have it by now, and then it writes these once more
      if (await holdOwnIndex(tx, row.id, this.holder, new Date(this.parts.clock.now().getTime() + this.heldMs))) await documentsAreWritten(tx, row.id, documents.map((one) => ({ ...one, numbers: numbers.get(one.document)! })))
    }, 'own_index.written')
    return documents.length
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
  private async isFound(areaId: string, place: OwnIndexPlace, row: OwnIndexRow, signal: AbortSignal): Promise<{ is: boolean; takesLong: boolean }> {
    const { store, clock } = this.parts
    const one = await store.inArea(areaId, (tx) => oneWritten(tx, row), 'own_index.any')
    // all that it has is gone again
    if (one === null) return { is: true, takesLong: false }
    const words = row.texts ? ((await this.parts.mayLeave(areaId, one.text.slice(0, LETTERS_ASKED).toWellFormed()).catch(() => null)) ?? '') as string : ''
    const until = clock.now().getTime() + FOUND_WITHIN_MS
    for (let wait = 200; ; wait = Math.min(5_000, wait * 2)) {
      const { near, takesLong } = await place.run({ timeoutMs: REQUEST_MS, signal }, async (own, line, ends) => ({ near: await own.near(line, row.name, { vector: longAs(one.vector, row.size), ...(words !== '' && { question: words }), most: 5, version: one.version, readers: null, documents: null, signal: ends }), takesLong: own.takesLong === true }))
      if (near.length > 0) return { is: true, takesLong }
      if (clock.now().getTime() > until) return { is: false, takesLong }
      await pause(clock, wait, signal)
    }
  }

  /** How far the index of a base is. Null: its vectors are only here. */
  async now(areaId: string, base: string): Promise<OwnIndexNow | null> {
    const place = this.parts.places.of(areaId, base)
    if (!place) return null
    return this.parts.store.inArea(areaId, async (tx) => {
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
      const its = (await listOwnIndexes(tx, base)).filter((row) => row.place === place.place)
      for (const { id } of its) await setOwnIndexState(tx, id, 'goes', clock.now())
      return its
    }, 'own_index.goes')
    try {
      for (const { id } of rows) await this.dropWhenFree(areaId, place, id, signal)
    } catch (error) {
      // the base keeps it, and what it has over there is looked through once more
      await store.inArea(areaId, async (tx) => {
        for (const { id } of rows) if ((await stateOfOwnIndex(tx, id)) === 'goes') await setOwnIndexState(tx, id, 'fills', clock.now())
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
          return await this.drop(areaId, place, row, signal)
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

/** A UUID that is always the same for the same part, and never the one of another index. */
export function partId(index: string, document: string, number: number): string {
  const hex = createHash('sha256').update(`${index}/${document}/${number}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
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
