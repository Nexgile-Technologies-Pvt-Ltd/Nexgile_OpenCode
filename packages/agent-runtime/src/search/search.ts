/**
 * One search in the documents of a shelf (#1994): by their words, by their meaning, or by both, which joins the two lists by the places in them.
 *
 * It never gets worse than the search by words. Whatever is missing for the meaning, a model, its vectors, or its answer in time, leaves the
 * words, and `without` says what it was. Who may see which document is decided by whoever asks, before this is asked and after.
 */
import { pause } from '../clock/index.ts'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import {
  type AreaTx, documentsWithDigest, type FoundDocumentRow, listShelfModels, type NearPart, nearestParts, type PartKey, type Reader, readParts, readSearchDocuments, type ShelfKind, type ShelfModelRow, sizeOfEdition, type Store, StoreError, takeShelf, vectorSupport,
} from '../store/index.ts'
import { codesOf, hasCode, saysSomething } from './codes.ts'
import { type FoundBy, joinByRank } from './join.ts'
import type { VectorModels } from './models.ts'
import { OneByOne } from './one-by-one.ts'
import { type VectorModel, VectorProblem } from './vectors.ts'
import { type ByWords, findByWords, firstOfEach, type PartHit } from './words.ts'

/** Parts of each list before they are joined. */
const NEAREST = 50
/**
 * A part with fewer of the telling words of the question is found by them only when nothing else is: "customer" alone stands in half of the documents
 * of a shop. With the 60 questions of #944, any share from 0.4 to 1 finds as many answers, and without one six fewer.
 */
const ENOUGH_WORDS = 0.5
/** A question that has no vector by then is answered by its words. */
const QUESTION_WITHIN_MS = 5_000
const LATE_IS_AWAY = 3
const QUESTIONS_KEPT = 200
/** pgvector may come to a database while the program runs, and go. */
const LOOK_EVERY_MS = 60_000

export interface SearchQuestion {
  areaId: string
  shelf: { kind: ShelfKind; owner: string }
  /** Of the shelf. Without it, the first one, which is the only one of a release. */
  edition?: number
  /** Who asks: only what they may read is found, and nothing says that there is more. Without it, everything on the shelf. */
  reader?: Reader
  question: string
  by: SearchWay
  /** Parts in the answer. */
  limit: number
  signal?: AbortSignal
}

export interface FoundPart extends PartKey {
  of: FoundDocumentRow
  /** Other documents of this shelf with the same parts. */
  alsoIn: FoundDocumentRow[]
  place: string
  text: string
  by: FoundBy
  /** Its places in the two lists, from 1. */
  inWords: number | null
  inMeaning: number | null
  /** How much it says the same as the question, up to 1. Null: it was found by words alone. */
  likeness: number | null
  score: number
}

/**
 * Why nothing was compared by meaning: nobody named a model, the vectors of the shelf are still being made, the model does not answer, or not in
 * time, the rules of the area keep this question from it, it gave nothing for this question, or the question has nothing but codes and numbers.
 */
export type WithoutMeaning = 'no_model' | 'not_ready' | 'away' | 'late' | 'kept' | 'no_vector' | 'only_codes'

export interface SearchAnswer {
  /** The best one first. */
  parts: FoundPart[]
  /** Whether others fit, too. */
  more: boolean
  counts: Record<FoundBy, number>
  /** Null: the meaning was compared, or nobody asked for it. */
  without: WithoutMeaning | null
  /** Whose vectors were compared. */
  model: string | null
  ms: number
}

/** The index of the documents that came with a release. Null: there is none for them, or not yet, and whoever asks compares the words itself. */
export interface ReleaseIndex {
  ask(question: Omit<SearchQuestion, 'shelf' | 'edition'> & { /** Its digest. */ release: string }): Promise<SearchAnswer | null>
}

export interface DocumentSearchParts {
  store: Store
  clock: Clock
  models: VectorModels
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing of it. */
  forVendor(areaId: string, text: string, model: VectorModel): Promise<string | null>
  /** Hears why a search went without the meaning, for the log. Never a word of the question. */
  onWithout?(areaId: string, why: WithoutMeaning, details: string): void
  /** Tests: as if pgvector was not there. */
  neverPgvector?: boolean
  /** Tests: less patience with a model. */
  questionWithinMs?: number
}

interface MeaningHit extends PartKey {
  likeness: number
}

interface Where {
  edition: number
  reader: Reader
}

type Size = Awaited<ReturnType<typeof sizeOfEdition>>
const SIZES_KEPT = 500

export class DocumentSearch {
  private readonly oneByOne = new OneByOne()
  private readonly questions = new Map<string, Float32Array>()
  /** How often in a row the model of an area came too late. */
  private readonly late = new Map<string, number>()
  private looked: { at: number; isReady: boolean } | null = null
  /** An edition never changes, and to count a large one takes longer than to search in it. */
  private readonly sizes = new Map<string, Size>()

  constructor(private readonly parts: DocumentSearchParts) {}

  /** Null: there is no such shelf (yet). */
  async ask({ areaId, shelf: { kind, owner }, edition = 1, reader = null, question, by, limit, signal }: SearchQuestion): Promise<SearchAnswer | null> {
    const begun = performance.now()
    const { store } = this.parts
    const shelf = await store.inArea(areaId, async (tx) => {
      const row = await takeShelf(tx, kind, owner)
      return row && { ...row, models: await listShelfModels(tx, row.id), size: await this.sizeOf(tx, row.id, edition) }
    }, 'search.shelf')
    if (!shelf) return null
    const where = { edition, reader }

    const wantsWords = by !== 'meaning'
    const [words, meaning] = await Promise.all([
      wantsWords ? this.byWords(areaId, shelf, where, question, signal) : null,
      by === 'words' ? null : this.byMeaning(areaId, shelf, where, question, signal),
    ])
    const without = meaning && 'without' in meaning ? meaning.without : null
    // whoever asked for the meaning alone gets the words when it cannot be had: nothing at all would say that there is nothing
    const found = words ?? (without === null ? { parts: [], more: false } : await this.byWords(areaId, shelf, where, question, signal))
    const near = meaning && 'near' in meaning ? meaning.near : []
    const { parts, more } = await store.inArea(areaId, (tx) => this.joined(tx, { shelf: shelf.id, ...where, question, limit, words: found, near }), 'search.join')
    signal?.throwIfAborted()
    const counts = { words: 0, meaning: 0, both: 0 }
    for (const one of parts) counts[one.by]++
    return { parts, more, counts, without, model: meaning && 'near' in meaning ? meaning.model : null, ms: performance.now() - begun }
  }

  private async sizeOf(tx: AreaTx, shelf: string, edition: number): Promise<Size> {
    const key = `${shelf} ${edition}`
    const known = this.sizes.get(key)
    if (known) return known
    const size = await sizeOfEdition(tx, shelf, edition)
    // an empty one may be one that is still to come
    if (size.documents > 0) this.sizes.set(key, size)
    if (this.sizes.size > SIZES_KEPT) this.sizes.delete(this.sizes.keys().next().value!)
    return size
  }

  private byWords(areaId: string, shelf: { id: string; size: { parts: number; words: number } }, where: Where, question: string, signal?: AbortSignal): Promise<ByWords> {
    return this.parts.store.inArea(areaId, (tx) => findByWords(tx, { shelf: shelf.id, ...where, question, most: NEAREST, size: shelf.size, ...(signal && { signal }) }), 'search.words')
  }

  private async byMeaning(areaId: string, shelf: { id: string; models: readonly ShelfModelRow[]; size: { parts: number } }, where: Where, question: string, signal?: AbortSignal): Promise<{ near: MeaningHit[]; model: string } | { without: WithoutMeaning }> {
    if (!saysSomething(question)) return { without: 'only_codes' }
    const model = this.modelFor(areaId, shelf.models)
    if (typeof model === 'string') return this.without(areaId, model, '')
    const asked = await this.vectorOf(areaId, model, question, signal)
    if ('without' in asked) return this.without(areaId, asked.without, asked.why)
    const { vector } = asked
    const what = { shelf: shelf.id, ...where, model: model.name, vector, most: NEAREST, parts: shelf.size.parts }
    const near = await this.nearest(areaId, what, signal)
    return { near: near.filter(({ likeness }) => likeness >= (model.least ?? -1)), model: model.name }
  }

  private without(areaId: string, without: WithoutMeaning, details: string): { without: WithoutMeaning } {
    this.parts.onWithout?.(areaId, without, details)
    return { without }
  }

  /** The model of the settings once it has read the whole shelf, and until then the one that has. */
  private modelFor(areaId: string, there: readonly ShelfModelRow[]): VectorModel | 'no_model' | 'not_ready' {
    const { models } = this.parts
    const wanted = models.of(areaId)
    if (!wanted) return 'no_model'
    const ready = there.filter(({ readyAt }) => readyAt !== null)
    if (ready.some(({ model }) => model === wanted.model.name)) return wanted.model
    for (const { model, uses } of ready.reverse()) {
      const before = models.again(areaId, model, uses)
      if (before) return before
    }
    return 'not_ready'
  }

  private async vectorOf(areaId: string, model: VectorModel, question: string, signal?: AbortSignal): Promise<{ vector: Float32Array } | { without: 'away' | 'late' | 'kept' | 'no_vector'; why: string }> {
    let text: string | null = question
    try {
      if (!model.isHere) text = await this.parts.forVendor(areaId, question, model)
    } catch (err) {
      if (!(err instanceof VectorProblem)) throw err
      return { without: 'away', why: err.message }
    }
    if (text === null) return { without: 'kept', why: '' }
    const key = `${model.name} ${text}`
    const known = this.questions.get(key)
    if (known) {
      this.questions.delete(key)
      this.questions.set(key, known)
      return { vector: known }
    }
    const { questionWithinMs: within = QUESTION_WITHIN_MS } = this.parts
    const over = new AbortController()
    const late = pause(this.parts.clock, within, over.signal).then(() => 'late' as const, () => 'late' as const)
    const asked = model.question(text, over.signal).then(
      (vector) => {
        // one that comes too late is there for the next time
        if (vector) this.questions.set(key, vector)
        if (this.questions.size > QUESTIONS_KEPT) this.questions.delete(this.questions.keys().next().value!)
        return vector ? { vector } : ({ without: 'no_vector', why: '' } as const)
      },
      // a question that it does not take says nothing about the next one
      (err: unknown) => (err instanceof VectorProblem ? { without: err.code === 'bad_request' ? ('no_vector' as const) : ('away' as const), why: err.message } : { without: 'away' as const, why: 'The model did not answer.' }),
    )
    const stopped = signal ? new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason as Error) : signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))) : null
    try {
      const got = await Promise.race([asked, late, ...(stopped ? [stopped] : [])])
      if (got !== 'late') {
        this.late.delete(areaId)
        return got
      }
      const times = (this.late.get(areaId) ?? 0) + 1
      this.late.set(areaId, times)
      // one can be late on a busy machine. One that always is, is not there, and then somebody has to look at it
      return { without: times < LATE_IS_AWAY ? 'late' : 'away', why: `The model gave no vector within ${within / 1000} seconds.` }
    } finally {
      // a model over the network need not go on for nobody; the one on this machine comes to its end, and its vector is kept
      over.abort()
    }
  }

  private async nearest(areaId: string, what: Parameters<typeof nearestParts>[1] & { vector: Float32Array }, signal?: AbortSignal): Promise<NearPart[]> {
    const { store } = this.parts
    if (await this.hasPgvector(areaId)) {
      try {
        return await store.inArea(areaId, (tx) => nearestParts(tx, what), 'search.near')
      } catch (err) {
        // somebody has taken the extension out of the database since the last look
        if (!(err instanceof StoreError) || (await this.hasPgvector(areaId, true))) throw err
      }
    }
    return store.inArea(areaId, (tx) => this.oneByOne.nearest(tx, { ...what, ...(signal && { signal }) }), 'search.one_by_one')
  }

  /** Whether PostgreSQL finds the nearest vectors itself. */
  async hasPgvector(areaId: string, again = false): Promise<boolean> {
    if (this.parts.neverPgvector) return false
    const now = performance.now()
    if (again || !this.looked || now - this.looked.at > LOOK_EVERY_MS) {
      this.looked = { at: now, isReady: (await this.parts.store.inArea(areaId, (tx) => vectorSupport(tx), 'search.support')).state === 'ready' }
    }
    return this.looked.isReady
  }

  private async joined(tx: AreaTx, { shelf, edition, reader, question, limit, words, near }: Where & { shelf: string; question: string; limit: number; words: ByWords; near: readonly MeaningHit[] }): Promise<Pick<SearchAnswer, 'parts' | 'more'>> {
    const known = new Map(words.parts.map((hit) => [keyOf(hit), hit]))
    const missing = near.filter((hit) => !known.has(keyOf(hit)))
    const documents = new Map(words.parts.map(({ of }) => [of.id, of]))
    for (const one of await readSearchDocuments(tx, missing.map(({ document }) => document).filter((id) => !documents.has(id)))) documents.set(one.id, one)
    for (const part of await readParts(tx, missing)) known.set(keyOf(part), { ...part, of: documents.get(part.document)!, share: 0 })

    // of two documents with the same parts, one stands for both, whichever list has found which of them
    const first = new Map(firstOfEach([...documents.values()].sort((a, b) => (a.name < b.name ? -1 : 1))).map((one) => [one.digest, one]))
    const likeness = new Map<string, number>()
    const nearest: PartHit[] = []
    for (const hit of near) {
      const part = known.get(keyOf(hit))
      // a document can be deleted between two questions to the database
      if (!part) continue
      const key = sameText(part)
      if (likeness.has(key)) continue
      likeness.set(key, hit.likeness)
      nearest.push({ ...part, share: 0, of: first.get(part.of.digest)!, document: first.get(part.of.digest)!.id })
    }
    const codes = codesOf(question)
    const joined = joinByRank<PartHit>({ words: words.parts, meaning: nearest, keyOf: sameText, isFaint: ({ share }) => share < ENOUGH_WORDS, isFirst: ({ of, place, text }) => hasCode(`${of.title}\n${place}\n${text}`, codes) })
    const shown = joined.slice(0, limit)
    const others = await documentsWithDigest(tx, { shelf, edition, reader, digests: shown.map(({ hit }) => hit.of.digest) })
    return {
      more: joined.length > limit || words.more,
      parts: shown.map(({ hit, by, inWords, inMeaning, score }) => ({
        document: hit.document, number: hit.number, of: hit.of, place: hit.place, text: hit.text, by, inWords, inMeaning, score, likeness: likeness.get(sameText(hit)) ?? null,
        alsoIn: others.filter(({ id, digest }) => digest === hit.of.digest && id !== hit.of.id).sort((a, b) => (a.name < b.name ? -1 : 1)),
      })),
    }
  }
}

const keyOf = ({ document, number }: PartKey): string => `${document}#${number}`
const sameText = ({ of, number }: PartHit): string => `${of.digest}#${number}`
