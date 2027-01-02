/**
 * Keeps the index up to date (#1994): a shelf for each release that is searched by meaning, and the vectors of every part on every shelf, made by
 * the model that the settings of the area name.
 *
 * Several Runtimes with one database share the work, document by document. What one of them holds is given to nobody else until it says nothing any
 * more, and what it has made is written down batch by batch: after a stop at any place, the next one goes on behind the last batch.
 */
import { OF_NO_CASE, withTextsOf } from '../classes/index.ts'
import { Ones, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import {
  addShelfModel, addVectors, copyVectors, deleteOldVectors, endSearchWork, giveUpSearchWork, holdSearchWork, letGoSearchWork, listShelfModels, listShelfStates, listShelves, missingIndexOf, partsWithoutVector, type SearchWork, setModelUses, settleTroubles, type ShelfState, type Store, takeSearchWork, takeShelf,
} from '../store/index.ts'
import { HeldIn, type WhereWaits, whereWaits } from '../waiting/index.ts'
import type { VectorModels } from './models.ts'
import { passageVectors } from './passages.ts'
import { type ShelvedDocument, Shelves } from './shelves.ts'
import { type VectorModel, VectorProblem } from './vectors.ts'

/** Without a bell, so often somebody looks for what another Runtime has installed, or has left behind. */
const LOOK_EVERY_MS = 15_000
const HELD_MS = 60_000
const HOLD_EVERY_MS = 15_000
/** The pauses after a model that did not answer: each is twice as long as the one before. */
const PAUSE_MS = { first: 5_000, most: 600_000 }
const OLD_AT_ONCE = 5_000
/** What the Console shows is written again after this time, when somebody else has taken it away. */
const TELL_AGAIN_MS = 600_000

export const SEARCH_TROUBLES = { noModel: 'search.no_model', away: 'search.model_away', leftOut: 'search.left_out', slow: 'search.no_pgvector', noIndex: 'search.no_index' } as const

/** Above so many parts on one shelf, a search without pgvector takes longer than somebody wants to wait. */
export const MANY_PARTS = 50_000

/** A release whose documents are searched by meaning. */
export interface SearchedRelease {
  digest: string
  /** Such as "refund 1.4.0", for the log. */
  name: string
  /** Null: its files cannot be read now. */
  documents(signal: AbortSignal): Promise<Iterable<ShelvedDocument> | null>
}

export interface SearchIndexerParts {
  store: Store
  clock: Clock
  models: VectorModels
  /** The areas in which the search by meaning is switched on. */
  areas(): readonly string[]
  releases(areaId: string): Promise<SearchedRelease[]>
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing of it. */
  forVendor(areaId: string, text: string, model: VectorModel): Promise<string | null>
  /** Somebody has stopped the area, or everything: then no text of it is read. */
  isStopped(areaId: string): Promise<boolean>
  /** Whether PostgreSQL finds the nearest vectors itself. */
  hasPgvector(areaId: string): Promise<boolean>
  log: SearchLog
  /** Areas without documents to search: nothing is read for them here, and only whether their model answers again is asked. Without it, all have some. */
  hasDocuments?(areaId: string): boolean
  /** The vectors of this base are compared in a store of the company, and not in the database. */
  isElsewhere?(areaId: string, base: string): boolean
  /** Hears what a vendor counted. */
  onTokens?(areaId: string, model: string, tokens: number): void
  /** A document of this area has its vectors now. */
  onVectors?(areaId: string): void
  /** The model of this area answers again. */
  onAnswers?(areaId: string): void
}

export interface SearchLog {
  info(event: string, details: Record<string, string | number>): void
  warn(event: string, details: Record<string, string | number>): void
}

interface Pause {
  until: number
  times: number
  /** What to do about it. */
  message: string
}

export class SearchIndexer {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private readonly shelves: Shelves
  private bell = Promise.withResolvers<void>()
  private readonly where: WhereWaits
  /** Areas whose model did not answer. */
  private readonly paused = new Map<string, Pause>()
  private readonly told = new Map<string, { words: string; at: number }>()

  constructor(private readonly parts: SearchIndexerParts) {
    this.shelves = new Shelves(parts)
    this.where = whereWaits(parts, 'search.where', ['searchWork'])
  }

  /** There is a new release, a new document, or there are other settings: look now, in this area or in all of them. No list says that a shelf is new. */
  ring(areaId?: string): void {
    if (areaId === undefined) this.paused.clear()
    else this.paused.delete(areaId)
    this.where.lookAgain(areaId)
    this.bell.resolve()
  }

  /** The model gave no vector for a question. From then on the Console shows it, and the model is asked until it answers. */
  notAnswering(areaId: string, message: string): void {
    if (this.paused.has(areaId)) return
    this.paused.set(areaId, { until: this.parts.clock.now().getTime() + PAUSE_MS.first, times: 1, message })
    this.bell.resolve()
  }

  /** Whether the model of this area did not answer, and nobody should ask it for more than a question until it does. */
  isPaused(areaId: string): boolean {
    return this.paused.has(areaId)
  }

  private hasDocuments(areaId: string): boolean {
    return this.parts.hasDocuments?.(areaId) ?? true
  }

  /** Goes on until the signal ends it, and gives back what it held. */
  async run(signal: AbortSignal): Promise<void> {
    const { areas, clock, store } = this.parts
    // a large area does not keep the others waiting, and neither does the work on a large release the look for the next one
    const looks = new Ones(signal)
    const works = new Ones(signal)
    while (!signal.aborted) {
      this.bell = Promise.withResolvers()
      for (const areaId of await this.where.among(areas(), (one) => this.paused.has(one))) void looks.run(areaId, () => this.said(areaId, signal, () => this.look(areaId, signal))).then(() => works.run(areaId, () => this.said(areaId, signal, () => this.work(areaId, signal))))
      const over = new AbortController()
      await Promise.race([this.bell.promise, pause(clock, LOOK_EVERY_MS, AbortSignal.any([signal, over.signal])).catch(() => {})])
      over.abort()
    }
    await looks.all()
    await works.all()
    await this.had.letGo((areaId) => store.inArea(areaId, (tx) => letGoSearchWork(tx, this.holder), 'search.let_go'))
  }

  private async said(areaId: string, signal: AbortSignal, work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (err) {
      if (!signal.aborted) this.parts.log.warn('search_index_failed', { area: areaId, problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })
    }
  }

  /** One look at an area, and all the work that is there for it. */
  async round(areaId: string, signal: AbortSignal): Promise<void> {
    await this.look(areaId, signal)
    await this.work(areaId, signal)
  }

  /** The shelves that there have to be, and the model with which each of them is read. */
  private async look(areaId: string, signal: AbortSignal): Promise<void> {
    if (!this.hasDocuments(areaId)) return this.tell(areaId)
    const { store, clock, models, releases, log } = this.parts
    const wanted = await releases(areaId)
    const there = await store.inArea(areaId, (tx) => listShelves(tx, 'release'), 'search.shelves')
    const digests = new Set(wanted.map(({ digest }) => digest))
    for (const { id, owner } of there) if (!digests.has(owner)) await this.shelves.remove(areaId, id)
    const has = new Set(there.map(({ owner }) => owner))
    for (const release of wanted) {
      if (has.has(release.digest)) continue
      signal.throwIfAborted()
      const documents = await release.documents(signal)
      if (documents && (await this.shelves.fill(areaId, 'release', release.digest, documents, signal))) log.info('search_shelf_filled', { area: areaId, release: release.name })
    }
    const model = models.of(areaId)
    if (!model) return this.tell(areaId)
    await store.inArea(areaId, async (tx) => {
      await setModelUses(tx, model.model.name, model.uses)
      for (const kind of ['release', 'base'] as const) for (const { id } of await listShelves(tx, kind)) await addShelfModel(tx, id, { model: model.model.name, uses: model.uses }, clock.now())
    }, 'search.models')
  }

  private async work(areaId: string, signal: AbortSignal): Promise<void> {
    await this.readAll(areaId, signal)
    if (signal.aborted) return
    if (this.hasDocuments(areaId)) await this.clean(areaId)
    await this.tell(areaId)
  }

  /** Until there is nothing left to do, or the model does not answer. */
  private async readAll(areaId: string, outer: AbortSignal): Promise<void> {
    const { store, clock, models, isStopped } = this.parts
    const model = models.of(areaId)?.model
    const paused = this.paused.get(areaId)
    if (!model || (paused?.until ?? 0) > clock.now().getTime()) return
    // nobody asks a model that did not answer while the area is stopped, so nobody knows yet that it answers again
    if (paused && (await isStopped(areaId))) return
    if (paused) {
      // there may be nothing to read, and still somebody wants to know that it answers again
      try {
        // with the time in it, so that nobody answers it from memory
        const question = `Is anybody there at ${clock.now().toISOString()}?`
        const text = model.isHere ? question : await withTextsOf(OF_NO_CASE, () => this.parts.forVendor(areaId, question, model))
        if (text !== null) await model.question(text, outer)
      } catch (err) {
        if (outer.aborted) return
        if (!(err instanceof VectorProblem)) throw err
        return this.wait(areaId, model, err)
      }
    }
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    const calls = new Slots(model.sideBySide)
    const next = async (): Promise<void> => {
      while (!signal.aborted && !(await isStopped(areaId))) {
        const now = clock.now()
        const work = await this.had.take(areaId, store.inArea(areaId, (tx) => takeSearchWork(tx, model.name, this.holder, now, new Date(now.getTime() + HELD_MS)), 'search.take'))
        if (!work) return
        await this.readDocument(areaId, model, work, calls, signal, over)
      }
    }
    // several documents at once, because most of them have few parts. What ends one of them ends all, and nobody goes on behind the back of the next round
    const ends = await Promise.allSettled(
      Array.from({ length: this.hasDocuments(areaId) ? Math.max(2, model.sideBySide) : 0 }, () =>
        next().catch((err: unknown) => {
          over.abort()
          throw err
        }),
      ),
    )
    if (outer.aborted) return
    const problems = ends.flatMap((end) => (end.status === 'rejected' && !isEnd(end.reason, over.signal) ? [end.reason as unknown] : []))
    const problem = problems.find((one) => one instanceof VectorProblem)
    if (!problem) {
      if (problems.length > 0) throw problems[0]
      if (this.paused.delete(areaId)) this.parts.onAnswers?.(areaId)
      return
    }
    this.wait(areaId, model, problem)
  }

  private wait(areaId: string, model: VectorModel, problem: VectorProblem): void {
    const { clock } = this.parts
    const before = this.paused.get(areaId)
    const times = (before?.times ?? 0) + 1
    const wait = problem.retryAfterMs ?? Math.min(PAUSE_MS.most, PAUSE_MS.first * 2 ** (times - 1))
    this.paused.set(areaId, { until: clock.now().getTime() + wait, times, message: problem.message })
    // a stop can last for days, and its person knows of it
    if (problem.code === 'stopped' && before?.message === problem.message) return
    this.parts.log.warn('search_model_away', { area: areaId, model: model.name, code: problem.code, why: problem.message, again_in_ms: wait })
  }

  private async readDocument(areaId: string, model: VectorModel, work: SearchWork, calls: Slots, outer: AbortSignal, round: AbortController): Promise<void> {
    const { store, clock, log, isStopped } = this.parts
    const over = new AbortController()
    const signal = AbortSignal.any([outer, over.signal])
    const hold = (until = new Date(clock.now().getTime() + HELD_MS)) => store.inArea(areaId, (tx) => holdSearchWork(tx, work, this.holder, until), 'search.hold')
    const letGo = async () => void (await hold(clock.now()).catch(() => {}))
    const holding = (async () => {
      for (;;) {
        await pause(clock, HOLD_EVERY_MS, signal)
        if (!(await hold())) over.abort()
      }
    })().catch(() => {})
    const begun = performance.now()
    let isOurs = true
    try {
      const copied = await store.inArea(areaId, (tx) => copyVectors(tx, work), 'search.copy')
      const batch = async (parts: readonly PartToRead[]): Promise<{ made: number; refused: number }> => {
        const { vectors, refused } = await this.vectorsOf(areaId, model, work, parts, signal)
        // the document can be gone, or another program has it by now
        isOurs = await store.inArea(areaId, async (tx) => {
          if (!(await holdSearchWork(tx, work, this.holder, new Date(clock.now().getTime() + HELD_MS)))) return false
          await addVectors(tx, work, vectors)
          return true
        }, 'search.vectors').catch((err: unknown) => {
          // the database is away: what waits for its place asks the model for nothing now, because nobody could write that down either
          round.abort()
          throw err
        })
        if (!isOurs) over.abort()
        return { made: vectors.length, refused }
      }
      const done = { made: 0, refused: 0 }
      for (let after = 0; ; ) {
        const parts = await store.inArea(areaId, (tx) => partsWithoutVector(tx, work, after, model.atOnce * model.sideBySide), 'search.parts')
        if (parts.length === 0) break
        // a long document does not go on for minutes after somebody pressed Stop. What it has is kept, and it goes on there
        if (await isStopped(areaId)) return await letGo()
        const batches = Array.from({ length: Math.ceil(parts.length / model.atOnce) }, (_, i) => parts.slice(i * model.atOnce, (i + 1) * model.atOnce))
        const ends = await Promise.allSettled(batches.map((one) => calls.take(signal, () => batch(one))))
        for (const end of ends) {
          if (end.status === 'rejected') throw end.reason
          done.made += end.value.made
          done.refused += end.value.refused
        }
        after = parts.at(-1)!.number
      }
      await store.inArea(areaId, (tx) => (done.refused > 0 ? giveUpSearchWork(tx, work, this.holder, clock.now()) : endSearchWork(tx, work, this.holder, clock.now())), 'search.end')
      this.parts.onVectors?.(areaId)
      log.info('search_document_read', { area: areaId, document: work.document, parts: work.parts, copied, ...done, ms: Math.round(performance.now() - begun) })
    } catch (err) {
      if (isOurs) await letGo()
      // it was taken away from this program, which goes on with another one
      if (isOurs || outer.aborted) throw err
    } finally {
      over.abort()
      await holding
    }
  }

  /** `refused`: parts that the model does not take, however often it is asked. They are found by their words. */
  private async vectorsOf(areaId: string, model: VectorModel, { title, class: ofClass }: Pick<SearchWork, 'title' | 'class'>, parts: readonly PartToRead[], signal: AbortSignal): Promise<{ vectors: Array<{ number: number; vector: Float32Array }>; refused: number }> {
    const texts = parts.map(({ place, text }) => ({ heading: [title, place].filter((one) => one !== '').join('\n'), text }))
    const { vectors, refused } = await withTextsOf({ ...OF_NO_CASE, ...(ofClass && { ofClass }) }, () => passageVectors(this.parts, areaId, model, texts, signal))
    return { vectors: parts.flatMap(({ number }, i) => (vectors[i] ? [{ number, vector: vectors[i] }] : [])), refused }
  }

  /** The vectors of a model that nobody asks any more, a few at a time. */
  private async clean(areaId: string): Promise<void> {
    const { store, models } = this.parts
    const model = models.of(areaId)?.model
    if (!model) return
    while ((await store.inArea(areaId, (tx) => deleteOldVectors(tx, model.name, OLD_AT_ONCE), 'search.old_vectors')) > 0);
  }

  /** What an operator has to know: the Console shows it under Problems, and it goes away by itself. */
  private async tell(areaId: string): Promise<void> {
    const { store, clock, models } = this.parts
    const { states, hasShelves } = !this.hasDocuments(areaId) ? { states: [], hasShelves: false } : await store.inArea(areaId, async (tx) => ({ states: await listShelfStates(tx), hasShelves: (await listShelves(tx, 'release')).length + (await listShelves(tx, 'base')).length > 0 }), 'search.states')
    const model = models.of(areaId)
    const paused = this.paused.get(areaId)
    const largest = Math.max(0, ...states.map(({ parts }) => parts))
    const isSlow = largest > 0 && !(await this.parts.hasPgvector(areaId))
    const unindexed = isSlow || largest <= MANY_PARTS ? [] : await this.withoutIndex(areaId, states)
    const now: Record<string, Array<{ about: Record<string, string>; message: string }>> = {
      [SEARCH_TROUBLES.noModel]:
        hasShelves && !model
          ? [{ about: { role: 'embedding' }, message: 'Agents of this area search in documents by meaning, and the settings name no model for that. Until they do, only words are compared. Write a model for the role "embedding" to the models of this area: docs/agents/search.md.' }]
          : [],
      [SEARCH_TROUBLES.away]:
        model && paused ? [{ about: { model: model.model.name }, message: `The model for the search by meaning gives no vectors. ${paused.message} Until it does, questions are compared by their words alone, and new documents wait. The Runtime asks it again by itself.` }] : [],
      [SEARCH_TROUBLES.leftOut]: states
        .filter(({ gaveUp }) => gaveUp > 0)
        .map(({ gaveUp, kind, owner, model: name }) => ({ about: { model: name, [kind]: owner }, message: `The model for the search by meaning did not take all parts of ${gaveUp === 1 ? 'one document' : `${gaveUp} documents`}, so those parts are found by their words alone.` })),
      [SEARCH_TROUBLES.slow]: isSlow
        ? [{ about: { extension: 'pgvector' }, message: `The database has no pgvector 0.8 or later, so the Runtime compares a question with each part itself. That is exact, and quick enough for up to ${MANY_PARTS.toLocaleString('en-US')} parts in one package or knowledge base. docs/agents/search.md says how to install it.` }]
        : [],
      // it says the same as long as it lasts: how far a build is stands on the page of the base, and in the log of whoever builds
      [SEARCH_TROUBLES.noIndex]: unindexed.map(({ kind, owner }) => ({ about: { [kind]: owner }, message: `The database has no index yet for the search by meaning in ${kind === 'base' ? 'this knowledge base' : 'the documents of this release'}, which has more than ${MANY_PARTS.toLocaleString('en-US')} parts. Until it has one, each question is compared with all of them: that takes seconds, and when it takes too long, only words are compared. A Runtime that has the login of the owner of the tables builds the index by itself. Otherwise "migrate --indexes" does: docs/agents/search.md#an-index-over-many-parts.` })),
    }
    // another Runtime may know of something that is wrong on its own machine: whoever has nothing new to say leaves that alone
    const words = JSON.stringify(now)
    const told = this.told.get(areaId)
    const at = clock.now()
    if (told?.words === words && at.getTime() - told.at < TELL_AGAIN_MS) return
    await store.inArea(areaId, async (tx) => {
      for (const [code, all] of Object.entries(now)) await settleTroubles(tx, code, all, at, { firstWordsStay: code === SEARCH_TROUBLES.away })
    }, 'search.troubles')
    this.told.set(areaId, { words, at: at.getTime() })
  }

  /** The large shelves for which the database still lacks the index. */
  private async withoutIndex(areaId: string, states: readonly ShelfState[]): Promise<ShelfState[]> {
    const large = new Map(states.filter(({ kind, owner, parts, readyAt }) => readyAt !== null && parts > MANY_PARTS && !(kind === 'base' && this.parts.isElsewhere?.(areaId, owner))).map((one) => [one.shelf, one]))
    if (large.size === 0) return []
    return this.parts.store.inArea(areaId, async (tx) => {
      const lacking: ShelfState[] = []
      for (const [shelf, state] of large) if (await missingIndexOf(tx, shelf)) lacking.push(state)
      return lacking
    }, 'search.indexes')
  }

  /** How far each shelf of the area is. */
  states(areaId: string): Promise<ShelfState[]> {
    return this.parts.store.inArea(areaId, (tx) => listShelfStates(tx), 'search.states')
  }

  /** Waits until this release can be asked by meaning, but no longer than `mostMs`, and not for a model that does not answer. */
  async untilReady(areaId: string, digest: string, mostMs: number, signal?: AbortSignal): Promise<boolean> {
    const { store, clock, models } = this.parts
    if (!models.of(areaId)) return false
    const until = clock.now().getTime() + mostMs
    this.ring(areaId)
    for (;;) {
      const isReady = await store.inArea(areaId, async (tx) => {
        const shelf = await takeShelf(tx, 'release', digest)
        return shelf !== null && (await listShelfModels(tx, shelf.id)).some(({ readyAt }) => readyAt !== null)
      }, 'search.ready')
      if (isReady) return true
      if (clock.now().getTime() >= until || this.paused.has(areaId)) return false
      await pause(clock, 200, signal)
    }
  }
}

interface PartToRead {
  number: number
  place: string
  text: string
}

/** Whether this is only the word that others have stopped, too. */
const isEnd = (err: unknown, signal: AbortSignal): boolean => signal.aborted && (err === signal.reason || (err instanceof Error && err.name === 'AbortError'))

/** So many calls of the model at the same time, over all documents. */
class Slots {
  private readonly waiting: Array<() => void> = []
  constructor(private free: number) {}

  async take<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free--
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      signal.throwIfAborted()
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.free++
    }
  }
}
