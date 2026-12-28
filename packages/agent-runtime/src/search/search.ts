/**
 * One search in the documents of a shelf (#1994): by their words, by their meaning, or by both, which joins the two lists by the places in them.
 *
 * It never gets worse than the search by words. Whatever is missing for the meaning, a model, its vectors, or its answer in time, leaves the
 * words, and `without` says what it was. Who may see which document is decided by whoever asks, before this is asked and after.
 *
 * With `how`, the settings of a knowledge base (KBS-4), each part gets a score from 0 to 1, and these put them in order: `order.ts`. Without it, the
 * order is the one of the two lists, as it was before there were any.
 */
import { pause } from '../clock/index.ts'
import { type FixedCondition, Finder, wordsOf } from '@nexgile/agent-spec/documents'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock, Json } from '../contracts/index.ts'
import {
  type AreaTx, documentsWithDigest, type FoundDocumentRow, listShelfModels, type NearPart, nearestParts, type PartKey, type Reader, readParts, readSearchDocuments, type ShelfKind, type ShelfModelRow, sizeOfEdition, type Store, StoreError, takeShelf, vectorsOfParts, vectorSupport,
} from '../store/index.ts'
import { codesOf, hasCode, saysSomething } from './codes.ts'
import { type FoundBy, type Joined, joinByRank } from './join.ts'
import type { VectorModels } from './models.ts'
import { OneByOne } from './one-by-one.ts'
import { notTwice, samenessOf, scoreOf, UNKNOWN_SCALE, withSecondOrder } from './order.ts'
import { pieceFor } from './sorting.ts'
import { ofLengthOne, type VectorModel, VectorProblem } from './vectors.ts'
import { type ByWords, findByWords, firstOfEach, type PartHit } from './words.ts'

/** Parts of each list before they are joined. */
const NEAREST = 50
/**
 * A part with fewer of the telling words of the question is found by them only when nothing else is: "customer" alone stands in half of the documents
 * of a shop. With the 60 questions of #944, any share from 0.4 to 1 finds as many answers, and without one six fewer.
 */
const ENOUGH_WORDS = 0.5
/** So long whoever tries it waits for the model that sorts: on this machine it is in the memory after some seconds. */
const TRY_WITHIN_MS = 10_000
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
  /** The digest of the release whose run asks: what the package keeps from its models does not go to those of the search either. */
  forRelease?: string
  question: string
  by: SearchWay
  /** Parts in the answer. */
  limit: number
  /** Only documents whose fields fit all of these. Nothing says that there are others. */
  where?: readonly FixedCondition[]
  how?: HowToOrder
  /** An answer that somebody has made up for this question: what is like it and like the question is found by meaning. Its words are not looked for. */
  draft?: string | null
  /** Somebody tries it, and waits until the model that sorts has come into the memory. An agent does not. */
  isTry?: boolean
  signal?: AbortSignal
}

/** For whom a text goes to a model. */
type Asker = Pick<SearchQuestion, 'areaId' | 'forRelease'>

/** The part of the settings of a base that says in which order what was found comes, and what of it. */
export interface HowToOrder {
  /** What the meaning counts beside the words, from 0 to 1. Only for `both`. */
  meaning: number
  /** A part with a lower score is not in the answer, and is named in `under`. */
  least: number
  /** What says the same as a better part comes behind what says something else. */
  once: boolean
  /** A second model reads the best ones again. */
  sort: boolean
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
  /** With `how`: how well it fits, from 0 to 1. Without it, a number that says nothing but the order. */
  score: number
}

/**
 * Why nothing was compared by meaning: nobody named a model, the vectors of the shelf are still being made, the model does not answer, or not in
 * time, the rules of the area keep this question from it, it gave nothing for this question, or the question has nothing but codes and numbers.
 */
export type WithoutMeaning = 'no_model' | 'not_ready' | 'away' | 'late' | 'kept' | 'no_vector' | 'only_codes'

/** Why the first order holds although a second model was asked for: there is none, it does not answer, or not in time, or the rules of the area keep this from it. */
export type NotSorted = 'no_model' | 'away' | 'late' | 'kept'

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
  /** With `how`: the best of those that fit less than the lowest score, and how many there are of all that were looked at. */
  under: FoundPart[]
  underCount: number
  /** With `once`: those that would be in the answer, and make room for others because a better part says the same. */
  alike: FoundPart[]
  /** Who has read the best ones again. Null: nobody. */
  sortedBy: string | null
  /** Null: they were read again, or nobody asked for it. */
  notSorted: NotSorted | null
  /** Its meaning was compared together with a draft. */
  drafted: boolean
  ms: number
  /** So long the model took for the vectors that this search did not have to ask for, because it had them already. The first question with these words waits so much longer. */
  savedMs: number
}

/** The index of the documents that came with a release. Null: there is none for them, or not yet, and whoever asks compares the words itself. */
export interface ReleaseIndex {
  ask(question: Omit<SearchQuestion, 'shelf' | 'edition'> & { /** Its digest. */ release: string }): Promise<SearchAnswer | null>
}

export interface DocumentSearchParts {
  store: Store
  clock: Clock
  models: VectorModels
  /** What of a text, or of several together, may go to a model over the network, by the rules of the area, and of the package whose run asks. Null: nothing of it. */
  forVendor<T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'name' | 'labels' | 'called'>, release?: string): Promise<T | null>
  /** Hears why a search went without the meaning, for the log. Never a word of the question. */
  onWithout?(areaId: string, why: WithoutMeaning, details: string): void
  onNotSorted?(areaId: string, why: NotSorted, details: string): void
  /** Tests: as if pgvector was not there. */
  neverPgvector?: boolean
  /** Tests: less patience with a model. */
  questionWithinMs?: number
  sortingWithinMs?: number
}

interface MeaningHit extends PartKey {
  likeness: number
}
interface Compared {
  near: MeaningHit[]
  model: VectorModel
  /** Of what was asked. */
  vector: Float32Array
  drafted: boolean
  savedMs: number
}

/** What was found by words and by meaning, before the two are one list. */
interface Lists extends Where {
  shelf: string
  question: string
  words: ByWords
  near: readonly MeaningHit[]
}
/** One part of them. */
type Found = Joined<PartHit> & { likeness: number | null }

interface Where {
  edition: number
  reader: Reader
  where: readonly FixedCondition[]
}

/** Of those below the lowest score, so many are named. */
const MOST_UNDER = 20

type Size = Awaited<ReturnType<typeof sizeOfEdition>>
const SIZES_KEPT = 500

export class DocumentSearch {
  private readonly oneByOne = new OneByOne()
  private readonly questions = new Map<string, { vector: Float32Array; ms: number }>()
  /** How often in a row the model of an area came too late. */
  private readonly late = new Map<string, number>()
  private looked: { at: number; isReady: boolean } | null = null
  /** An edition never changes, and to count a large one takes longer than to search in it. */
  private readonly sizes = new Map<string, Size>()

  constructor(private readonly parts: DocumentSearchParts) {}

  /** Null: there is no such shelf (yet). */
  async ask({ areaId, shelf: { kind, owner }, edition = 1, reader = null, question, by, limit, where: fits = [], how, draft = null, isTry = false, forRelease, signal }: SearchQuestion): Promise<SearchAnswer | null> {
    const begun = performance.now()
    const { store } = this.parts
    const shelf = await store.inArea(areaId, async (tx) => {
      const row = await takeShelf(tx, kind, owner)
      return row && { ...row, models: await listShelfModels(tx, row.id), size: await this.sizeOf(tx, row.id, edition) }
    }, 'search.shelf')
    if (!shelf) return null
    const where = { edition, reader, where: fits }

    const wantsWords = by !== 'meaning'
    const [words, meaning] = await Promise.all([
      wantsWords ? this.byWords(areaId, shelf, where, question, signal) : null,
      by === 'words' ? null : this.byMeaning({ areaId, forRelease }, shelf, where, question, draft, signal),
    ])
    const without = meaning && 'without' in meaning ? meaning.without : null
    // whoever asked for the meaning alone gets the words when it cannot be had: nothing at all would say that there is nothing
    const found = words ?? (without === null ? { parts: [], more: false } : await this.byWords(areaId, shelf, where, question, signal))
    const compared = meaning && 'near' in meaning ? meaning : null
    const lists = { shelf: shelf.id, ...where, question, words: found, near: compared?.near ?? [] }
    const answer = how
      ? await this.ordered(areaId, lists, { ...how, limit, by, compared, isTry, forRelease, signal })
      : { ...(await store.inArea(areaId, (tx) => this.joined(tx, lists, limit), 'search.join')), under: [], underCount: 0, alike: [], sortedBy: null, notSorted: null }
    signal?.throwIfAborted()
    const counts = { words: 0, meaning: 0, both: 0 }
    for (const one of answer.parts) counts[one.by]++
    return { ...answer, counts, without, model: compared?.model.name ?? null, drafted: compared?.drafted ?? false, ms: performance.now() - begun, savedMs: compared?.savedMs ?? 0 }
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

  private async byMeaning({ areaId, forRelease }: Asker, shelf: { id: string; models: readonly ShelfModelRow[]; size: { parts: number } }, where: Where, question: string, draft: string | null, signal?: AbortSignal): Promise<Compared | { without: WithoutMeaning }> {
    if (!saysSomething(question)) return { without: 'only_codes' }
    const model = this.modelFor(areaId, shelf.models)
    if (typeof model === 'string') return this.without(areaId, model, '')
    const asked = await this.vectorOf({ areaId, forRelease }, model, question, signal)
    if ('without' in asked) return this.without(areaId, asked.without, asked.why)
    const drafted = draft === null ? null : await this.vectorOf({ areaId, forRelease }, model, draft, signal)
    // the draft can be wrong in what it says, so the question counts as much as it does
    const between = drafted && 'vector' in drafted ? ofLengthOne(asked.vector.map((n, i) => n + drafted.vector[i]!)) : null
    const vector = between ?? asked.vector
    const what = { shelf: shelf.id, ...where, model: model.name, vector, most: NEAREST, parts: shelf.size.parts }
    const near = await this.nearest(areaId, what, signal)
    return { near: near.filter(({ likeness }) => likeness >= (model.least ?? -1)), model, vector, drafted: between !== null, savedMs: asked.savedMs + (drafted && 'vector' in drafted ? drafted.savedMs : 0) }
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

  private async vectorOf({ areaId, forRelease }: Asker, model: VectorModel, question: string, signal?: AbortSignal): Promise<{ vector: Float32Array; savedMs: number } | { without: 'away' | 'late' | 'kept' | 'no_vector'; why: string }> {
    let text: string | null = question
    try {
      if (!model.isHere) text = await this.parts.forVendor(areaId, question, model, forRelease)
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
      return { vector: known.vector, savedMs: known.ms }
    }
    const { questionWithinMs: within = QUESTION_WITHIN_MS } = this.parts
    const begun = performance.now()
    const over = new AbortController()
    const late = pause(this.parts.clock, within, over.signal).then(() => 'late' as const, () => 'late' as const)
    const asked = model.question(text, over.signal).then(
      (vector) => {
        // one that comes too late is there for the next time
        if (vector) this.questions.set(key, { vector, ms: performance.now() - begun })
        if (this.questions.size > QUESTIONS_KEPT) this.questions.delete(this.questions.keys().next().value!)
        return vector ? { vector, savedMs: 0 } : ({ without: 'no_vector', why: '' } as const)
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

  /** The two lists with the texts of both. Of two documents with the same parts, one stands for both, whichever list has found which of them. */
  private async both(tx: AreaTx, { question, words, near }: Lists): Promise<{ words: PartHit[]; meaning: PartHit[]; likeness: ReadonlyMap<string, number>; isFirst(hit: PartHit): boolean }> {
    const known = new Map(words.parts.map((hit) => [keyOf(hit), hit]))
    const missing = near.filter((hit) => !known.has(keyOf(hit)))
    const documents = new Map(words.parts.map(({ of }) => [of.id, of]))
    for (const one of await readSearchDocuments(tx, missing.map(({ document }) => document).filter((id) => !documents.has(id)))) documents.set(one.id, one)
    for (const part of await readParts(tx, missing)) known.set(keyOf(part), { ...part, of: documents.get(part.document)!, share: 0, weighed: 0 })

    const first = new Map(firstOfEach([...documents.values()].sort((a, b) => (a.name < b.name ? -1 : 1))).map((one) => [one.digest, one]))
    const likeness = new Map<string, number>()
    const meaning: PartHit[] = []
    for (const hit of near) {
      const part = known.get(keyOf(hit))
      // a document can be deleted between two questions to the database
      if (!part) continue
      const key = sameText(part)
      if (likeness.has(key)) continue
      likeness.set(key, hit.likeness)
      meaning.push({ ...part, share: 0, weighed: 0, of: first.get(part.of.digest)!, document: first.get(part.of.digest)!.id })
    }
    const codes = codesOf(question)
    return { words: words.parts, meaning, likeness, isFirst: ({ of, place, text }) => hasCode(`${of.title}\n${place}\n${text}`, codes) }
  }

  private async joined(tx: AreaTx, lists: Lists, limit: number): Promise<Pick<SearchAnswer, 'parts' | 'more'>> {
    const { words, meaning, likeness, isFirst } = await this.both(tx, lists)
    const joined = joinByRank<PartHit>({ words, meaning, keyOf: sameText, isFaint, isFirst })
    return {
      more: joined.length > limit || lists.words.more,
      parts: await this.named(tx, lists, joined.slice(0, limit).map((one) => ({ ...one, likeness: likeness.get(sameText(one.hit)) ?? null }))),
    }
  }

  /** With the names of the other documents that say the same. */
  private async named(tx: AreaTx, { shelf, edition, reader, where }: Where & { shelf: string }, parts: readonly Found[]): Promise<FoundPart[]> {
    const others = await documentsWithDigest(tx, { shelf, edition, reader, where, digests: parts.map(({ hit }) => hit.of.digest) })
    return parts.map(({ hit, by, inWords, inMeaning, score, likeness }) => ({
      document: hit.document, number: hit.number, of: hit.of, place: hit.place, text: hit.text, by, inWords, inMeaning, score, likeness,
      alsoIn: others.filter(({ id, digest }) => digest === hit.of.digest && id !== hit.of.id).sort((a, b) => (a.name < b.name ? -1 : 1)),
    }))
  }

  /** As the settings of a base say it (`HowToOrder`). */
  private async ordered(areaId: string, lists: Lists, { by, meaning, least, once, sort, limit, compared, isTry, forRelease, signal }: HowToOrder & Pick<SearchQuestion, 'forRelease'> & { by: SearchWay; limit: number; compared: Compared | null; isTry: boolean; signal: AbortSignal | undefined }): Promise<Pick<SearchAnswer, 'parts' | 'more' | 'under' | 'underCount' | 'alike' | 'sortedBy' | 'notSorted'>> {
    const { store } = this.parts
    // when there is no meaning to compare, the words are all that there is, and they count in full
    const weight = by === 'words' || !compared ? 0 : by === 'meaning' ? 1 : meaning
    const { found, vectors } = await store.inArea(areaId, async (tx) => {
      const { words, meaning: nearest, likeness, isFirst } = await this.both(tx, lists)
      const joined = joinByRank<PartHit>({ words, meaning: nearest, keyOf: sameText, isFaint, isFirst: (hit) => weight < 1 && isFirst(hit), weights: { words: Math.min(1, 2 * (1 - weight)), meaning: Math.min(1, 2 * weight) } })
      const needed = joined.filter(({ hit }) => once || !likeness.has(sameText(hit)))
      const vectors = new Map(compared ? (await vectorsOfParts(tx, needed.map(({ hit }) => hit), compared.model.name)).map((one) => [keyOf(one), one.embedding]) : [])
      const likenessOf = (hit: PartHit): number | null => likeness.get(sameText(hit)) ?? (vectors.has(keyOf(hit)) && compared ? product(vectors.get(keyOf(hit))!, compared.vector) : null)
      return { vectors, found: joined.map((one) => ({ ...one, likeness: likenessOf(one.hit), isFirst: weight < 1 && isFirst(one.hit) })) }
    }, 'search.join')

    const scale = compared?.model.scale ?? UNKNOWN_SCALE
    const scored = found.map((one) => ({ ...one, score: scoreOf({ share: one.hit.weighed, likeness: one.likeness }, weight, scale) }))
    // the numbers of a model that nobody has measured say less than the places in its list, and those of the words less than their order
    if (weight > 0 && compared?.model.scale) scored.sort((a, b) => Number(b.isFirst) - Number(a.isFirst) || b.score - a.score)
    let enough = scored.filter(({ score }) => score >= least)
    const under = scored.filter(({ score }) => score < least).sort((a, b) => b.score - a.score)

    let [sortedBy, notSorted]: [string | null, NotSorted | null] = [null, null]
    // of one part, there is nothing to put in order
    if (sort && enough.length > 1) {
      const again = await this.readAgain({ areaId, forRelease }, lists.question, enough.map(({ hit }) => hit), isTry, signal)
      if ('why' in again) notSorted = again.why
      else {
        sortedBy = again.model
        enough = withSecondOrder(enough, again.scores).sort((a, b) => Number(b.isFirst) - Number(a.isFirst))
      }
    }
    let shown = enough.slice(0, limit)
    let alike: typeof shown = []
    if (once && enough.length > 1) {
      // the place in the order says how well a part fits, also after somebody else has made it: the first place is worth the highest score
      const fits = enough.map(({ score }) => score).sort((a, b) => b - a)
      const places = notTwice(fits, samenessOf(enough.map(({ hit }) => ({ text: hit.text, vector: vectors.get(keyOf(hit)) ?? null })), scale.alike), limit)
      const chosen = new Set(places)
      alike = shown.filter((_, at) => !chosen.has(at))
      shown = places.map((at) => enough[at]!)
    }
    const all = await store.inArea(areaId, (tx) => this.named(tx, lists, [...shown, ...alike, ...under.slice(0, MOST_UNDER)]), 'search.names')
    return {
      parts: all.slice(0, shown.length), alike: all.slice(shown.length, shown.length + alike.length), under: all.slice(shown.length + alike.length), underCount: under.length,
      more: enough.length > limit || (least === 0 && lists.words.more), sortedBy, notSorted,
    }
  }

  /** How well each of the best parts answers the question, as a second model says it that reads the two together. */
  private async readAgain({ areaId, forRelease }: Asker, question: string, hits: readonly PartHit[], isTry: boolean, signal?: AbortSignal): Promise<{ scores: number[]; model: string } | { why: NotSorted }> {
    const not = (why: NotSorted, details: string): { why: NotSorted } => {
      this.parts.onNotSorted?.(areaId, why, details)
      return { why }
    }
    const model = this.parts.models.sorting(areaId)
    if (!model) return not('no_model', '')
    const words = new Finder(wordsOf(question))
    const texts = hits.slice(0, model.reads).map(({ place, text }) => {
      const heading = place === '' ? '' : `${place}\n`
      return heading + (model.letters === null ? text : pieceFor(words, text, Math.max(model.letters / 2, model.letters - heading.length)))
    })
    const within = this.parts.sortingWithinMs ?? (isTry ? Math.max(TRY_WITHIN_MS, model.withinMs) : model.withinMs)
    const over = new AbortController()
    const late = pause(this.parts.clock, within, over.signal).then(() => 'late' as const, () => 'late' as const)
    const asked = async (): Promise<{ scores: number[]; model: string } | { why: NotSorted; details: string }> => {
      try {
        // one look at all of it: what the rules of the area hide in one of the texts is hidden, and what they refuse is not sent
        const may = model.isHere ? { question, texts } : await this.parts.forVendor(areaId, { question, texts }, model, forRelease)
        if (may === null) return { why: 'kept', details: '' }
        return { scores: await model.scores(may.question, may.texts, over.signal), model: model.name }
      } catch (err) {
        if (err instanceof VectorProblem) return { why: 'away', details: err.message }
        return { why: 'away', details: over.signal.aborted ? 'It was ended.' : `The model "${model.name}" did not answer.` }
      }
    }
    const stopped = signal ? new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason as Error) : signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))) : null
    try {
      const got = await Promise.race([asked(), late, ...(stopped ? [stopped] : [])])
      if (got === 'late') return not('late', `The model "${model.name}" gave no order within ${within / 1000} seconds.`)
      return 'why' in got ? not(got.why, got.details) : got
    } finally {
      over.abort()
    }
  }
}

/** Of a hit in the list of the words. */
const isFaint = ({ share }: PartHit): boolean => share < ENOUGH_WORDS
/** Of two vectors with the length 1: their likeness. One can have zeros behind it. */
function product(one: Float32Array, other: Float32Array): number {
  let sum = 0
  for (let i = 0; i < Math.min(one.length, other.length); i++) sum += one[i]! * other[i]!
  return sum
}
const keyOf = ({ document, number }: PartKey): string => `${document}#${number}`
const sameText = ({ of, number }: PartHit): string => `${of.digest}#${number}`
