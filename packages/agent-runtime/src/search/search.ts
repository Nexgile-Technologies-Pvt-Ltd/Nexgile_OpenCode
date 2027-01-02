/**
 * One search in the documents of a shelf (#1994): by their words, by their meaning, or by both, which joins the two lists by the places in them.
 *
 * It never gets worse than the search by words. Whatever is missing for the meaning, a model, its vectors, or its answer in time, leaves the
 * words, and `without` says what it was. Who may see which document is decided by whoever asks, before this is asked and after.
 *
 * With `how`, the settings of a knowledge base (KBS-4), each part gets a score from 0 to 1, and these put them in order: `order.ts`. Without it, the
 * order is the one of the two lists, as it was before there were any.
 */
import type { FixedCondition } from '@nexgile/agent-spec/documents'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock, Json } from '../contracts/index.ts'
import {
  type AreaTx, countPartsThatFit, documentsThatFit, documentsWithDigest, type FieldsWhere, type FoundDocumentRow, hiddenNow, isOneByOne, listShelfModels, type NearPart, nearestFirst, nearestParts, type PartKey, type Reader, readParts, readSearchDocuments, type ShelfKind, type ShelfModelRow, sizeOfEdition, type Store, StoreError, takeShelf, vectorsOfParts, vectorSupport,
} from '../store/index.ts'
import { type Aged, type HowAge, newestOf, notYetOld, weightOf, type Weighed } from './age.ts'
import { bestOf, type Found, type HowToOrder, weightsOf } from './best-of.ts'
import { codesOf, hasCode, saysSomething } from './codes.ts'
import { type FoundBy, joinByRank } from './join.ts'
import type { VectorModels } from './models.ts'
import { OneByOne } from './one-by-one.ts'
import { type Asker, type NoVector, QuestionVectors } from './question.ts'
import type { Scale } from './order.ts'
import { type NotSorted, type ReadAgain, SecondReader, type ToRead } from './second-reader.ts'
import type { OwnIndexSearch } from './own-index.ts'
import { ofLengthOne, type VectorModel } from './vectors.ts'
import { type ByWords, type CountedWords, findByWords, firstOfEach, type Newer, type PartHit } from './words.ts'

/** Parts of each list before they are joined. */
const NEAREST = 50
/** The same of the newer documents alone, when they count more: a new part can stand far behind many old ones that fit a little better. */
const NEAREST_OF_NEWER = 20
/** Old ones all count the same, so only the first ones of them can still stand high: twice as many as are wanted, because some say the same, and at least these. */
const OLD_ONES = 30
/**
 * A part with fewer of the telling words of the question is found by them only when nothing else is: "customer" alone stands in half of the documents
 * of a shop. With the 60 questions of #944, any share from 0.4 to 1 finds as many answers, and without one six fewer.
 */
const ENOUGH_WORDS = 0.5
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
  /** Only documents that name one of these records of the business map, by their marks (`../document-records`). Only for documents that lie here. */
  marks?: readonly string[]
  how?: HowToOrder
  /** An answer that somebody has made up for this question: what is like it and like the question is found by meaning. Its words are not looked for. */
  draft?: string | null
  /** Somebody tries it, and waits until the model that sorts has come into the memory. An agent does not. */
  isTry?: boolean
  signal?: AbortSignal
  /** So long the search may take, where it asks an index outside. Our own ends with the signal. */
  withinMs?: number
  /** This shelf is one of several that are searched as one (KNW-8). Whoever joins them puts the parts in order, leaves out what says the same, and has them read again: here only `how.least` counts, and the answer has `toJoin`. */
  isOneOfMany?: boolean
}

/** What makes the parts of several shelves comparable. */
export interface ToJoin {
  /** What the likeness of the model means. Null: nobody has measured it, or no meaning was compared. */
  scale: Scale | null
  /** Null: the words were not looked for. */
  words: CountedWords | null
  /** By `<document>#<number>`: when `how.once` asks which parts say the same. */
  vectors: ReadonlyMap<string, Float32Array>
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
  /** With `how.age`: what the age of the newest document with this text made of it. */
  aged?: Aged
}

/**
 * Why nothing was compared by meaning: nobody named a model, the vectors of the shelf are still being made, the model does not answer, or not in
 * time, the rules of the area keep this question from it, it gave nothing for this question, the question has nothing but codes and numbers, or an index
 * of the company has no vectors that fit the model. `too_slow`: the database did not compare so many parts in its time, because it has no index for
 * them (yet), or is busy.
 */
export type WithoutMeaning = 'no_model' | 'not_ready' | NoVector | 'only_codes' | 'no_vectors' | 'too_slow'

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
  /** The titles of sources of which nobody could say now who may read some of their documents. Whoever asks could read those an hour ago, and they are left out. */
  notAsked?: string[]
  /** With `marks`, when nothing fits the question: the first parts of each document about these records. They have none of its words, and whoever asked sees at least which documents there are. */
  begins?: FoundPart[]
  /** What whoever reads the answer has to know about the index, in whole sentences: what it could not do. */
  said?: string[]
  /** With `isOneOfMany`. An index of the company does not say it. */
  toJoin?: ToJoin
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
  forVendor<T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'name' | 'labels' | 'called' | 'connection'>, release?: string): Promise<T | null>
  /** Hears why a search went without the meaning, for the log. Never a word of the question. */
  onWithout?(areaId: string, why: WithoutMeaning, details: string): void
  onNotSorted?(areaId: string, why: NotSorted, details: string): void
  /** Tests: as if pgvector was not there. */
  neverPgvector?: boolean
  /** The vectors of questions, and who reads the best parts again, when others ask the same models too. */
  questions?: QuestionVectors
  second?: SecondReader
  /** For knowledge bases that keep their vectors in a store of the company, too. */
  ownIndexes?: Pick<OwnIndexSearch, 'nearest'>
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

interface Where {
  edition: number
  reader: Reader
  where: FieldsWhere
}
interface Look extends Where {
  /** Parts of each list. */
  most: number
  /** The age counts: which documents count more than an old one, and are looked at once more when there are more parts than that. */
  newer: Newer | null
}

/** Of those below the lowest score, so many are named. */
const MOST_UNDER = 20

type Size = Awaited<ReturnType<typeof sizeOfEdition>>
const SIZES_KEPT = 500
/** Of the documents about one record, so many are looked at when nothing in them fits the question. */
const MOST_BEGINS = 100
/** After a comparison that took too long, so long the shelf is searched by words alone. Each try holds one of the few connections for all the time that the database gives it. */
const TOO_SLOW_FOR_MS = 60_000

export class DocumentSearch {
  private readonly oneByOne = new OneByOne()
  private readonly questions: QuestionVectors
  private readonly second: SecondReader
  private looked: { at: number; isReady: boolean } | null = null
  /** An edition never changes, and to count a large one takes longer than to search in it. */
  private readonly sizes = new Map<string, Size>()
  /** Until when nobody compares the meaning in a shelf. */
  private readonly tooSlow = new Map<string, number>()

  constructor(private readonly parts: DocumentSearchParts) {
    this.questions = parts.questions ?? new QuestionVectors({ clock: parts.clock, forVendor: parts.forVendor, ...(parts.questionWithinMs !== undefined && { withinMs: parts.questionWithinMs }) })
    const { clock, models, forVendor, onNotSorted, sortingWithinMs: withinMs } = parts
    this.second = parts.second ?? new SecondReader({ clock, models, forVendor, ...(onNotSorted && { onNotSorted }), ...(withinMs !== undefined && { withinMs }) })
  }

  /** Null: there is no such shelf (yet). */
  async ask({ areaId, shelf: { kind, owner }, edition = 1, reader = null, question, by, limit, where = [], marks, how, draft = null, isTry = false, forRelease, signal, isOneOfMany = false }: SearchQuestion): Promise<SearchAnswer | null> {
    const begun = performance.now()
    const { store } = this.parts
    const fits: FieldsWhere = marks === undefined ? where : [...where, { field: '', is: 'about', values: marks, orEmpty: false }]
    const shelf = await store.inArea(areaId, async (tx) => {
      const row = await takeShelf(tx, kind, owner)
      if (!row) return null
      const size = await this.sizeOf(tx, row.id, edition)
      const isLimited = reader !== null || fits.length > 0
      return { ...row, models: await listShelfModels(tx, row.id), size, fits: isLimited && !isOneByOne(size.parts, size.parts) ? await countPartsThatFit(tx, { shelf: row.id, edition, reader, where: fits }) : size.parts }
    }, 'search.shelf')
    if (!shelf) return null
    const age = how?.age ?? null
    const look: Look = { edition, reader, where: fits, most: NEAREST, newer: age && { where: notYetOld(age), isNew: (of) => weightOf(of, age).weight > age.floor, most: NEAREST_OF_NEWER } }

    const wantsWords = by !== 'meaning'
    const [words, meaning] = await Promise.all([
      wantsWords ? this.byWords(areaId, shelf, look, question, signal) : null,
      by === 'words' ? null : this.byMeaning({ areaId, forRelease }, shelf, look, question, draft, signal),
    ])
    const without = meaning && 'without' in meaning ? meaning.without : null
    // whoever asked for the meaning alone gets the words when it cannot be had: nothing at all would say that there is nothing
    const found = words ?? (without === null ? { parts: [], more: false } : await this.byWords(areaId, shelf, look, question, signal))
    const compared = meaning && 'near' in meaning ? meaning : null
    const lists = { shelf: shelf.id, edition, reader, where: fits, question, words: found, near: compared?.near ?? [] }
    const answer = how
      ? await this.ordered(areaId, lists, { ...how, limit, by, compared, isTry, forRelease, signal, isOneOfMany })
      : { ...(await store.inArea(areaId, (tx) => this.joined(tx, lists, limit), 'search.join')), under: [], underCount: 0, alike: [], sortedBy: null, notSorted: null }
    signal?.throwIfAborted()
    const counts = { words: 0, meaning: 0, both: 0 }
    for (const one of answer.parts) counts[one.by]++
    const begins = marks !== undefined && answer.parts.length === 0 && answer.underCount === 0 ? await store.inArea(areaId, (tx) => this.beginsOf(tx, lists, limit), 'search.begins') : []
    return { ...answer, ...(begins.length > 0 && { begins }), counts, without, model: compared?.model.name ?? null, drafted: compared?.drafted ?? false, ms: performance.now() - begun, savedMs: compared?.savedMs ?? 0 }
  }

  /** The first part of each document that fits, then the second one of each. */
  private async beginsOf(tx: AreaTx, { shelf, edition, reader, where }: Lists, limit: number): Promise<FoundPart[]> {
    const ids = await documentsThatFit(tx, { shelf, edition, reader, where }, MOST_BEGINS)
    const documents = (await readSearchDocuments(tx, ids.map(({ id }) => id))).sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.name < b.name ? -1 : 1))
    const different = firstOfEach(documents)
    const keys: Array<PartKey & { of: FoundDocumentRow }> = []
    for (let number = 1, size = -1; keys.length < limit && keys.length > size; number++) {
      size = keys.length
      keys.push(...different.filter(({ parts }) => number <= parts).map((of) => ({ of, document: of.id, number })).slice(0, limit - size))
    }
    const texts = new Map((await readParts(tx, keys)).map((part) => [keyOf(part), part]))
    return keys.flatMap(({ of, document, number }): FoundPart[] => {
      const part = texts.get(keyOf({ document, number }))
      return part ? [{ document, number, of, alsoIn: documents.filter(({ id, digest }) => digest === of.digest && id !== of.id), place: part.place, text: part.text, by: 'words', inWords: null, inMeaning: null, likeness: null, score: 0 }] : []
    })
  }

  /** Has the best parts of several shelves read again, as `how.sort` has it done for those of one. */
  again({ areaId, forRelease }: Asker, question: string, hits: readonly ToRead[], isTry: boolean, signal?: AbortSignal): Promise<ReadAgain> {
    return this.second.read({ areaId, ...(forRelease !== undefined && { forRelease }) }, question, hits, isTry, signal)
  }

  private async sizeOf(tx: AreaTx, shelf: string, edition: number): Promise<Size> {
    const key = `${shelf} ${edition}`
    const known = this.sizes.get(key)
    if (known) return known
    const size = await sizeOfEdition(tx, shelf, edition)
    // an empty one may be one that is still to come, and whoever does not see all of it counts too few
    if (size.documents > 0 && hiddenNow() === '') this.sizes.set(key, size)
    if (this.sizes.size > SIZES_KEPT) this.sizes.delete(this.sizes.keys().next().value!)
    return size
  }

  private byWords(areaId: string, shelf: { id: string; size: Size; fits: number }, where: Look, question: string, signal?: AbortSignal): Promise<ByWords> {
    return this.parts.store.inArea(areaId, (tx) => findByWords(tx, { shelf: shelf.id, ...where, question, size: shelf.size, fits: shelf.fits, ...(signal && { signal }) }), 'search.words')
  }

  private async byMeaning({ areaId, forRelease }: Asker, shelf: { id: string; kind: ShelfKind; owner: string; models: readonly ShelfModelRow[]; size: Size; fits: number }, { newer, ...where }: Look, question: string, draft: string | null, signal?: AbortSignal): Promise<Compared | { without: WithoutMeaning }> {
    if (!saysSomething(question)) return { without: 'only_codes' }
    const model = this.modelFor(areaId, shelf.models)
    if (typeof model === 'string') return this.without(areaId, model, '')
    const asked = await this.questions.of({ areaId, forRelease }, model, question, signal)
    if ('without' in asked) return this.without(areaId, asked.without, asked.why)
    const drafted = draft === null ? null : await this.questions.of({ areaId, forRelease }, model, draft, signal)
    // the draft can be wrong in what it says, so the question counts as much as it does
    const between = drafted && 'vector' in drafted ? ofLengthOne(asked.vector.map((n, i) => n + drafted.vector[i]!)) : null
    const vector = between ?? asked.vector
    const what = { shelf: shelf.id, ...where, model: model.name, vector }
    const [own, among] = [shelf.kind === 'base' ? this.parts.ownIndexes : undefined, newer && shelf.fits > where.most ? newer : null]
    const ask = async (most: number, also: FieldsWhere) => (await own?.nearest(areaId, { ...what, most, where: [...where.where, ...also], base: shelf.owner, question, ...(forRelease !== undefined && { forRelease }) }, signal)) || null
    // an index of the company is asked twice, side by side: nobody waits longer because the age counts
    const [there, ofNewer] = own ? await Promise.all([ask(where.most, []), among && ask(among.most, among.where)]) : [null, null]
    const near = there ? (ofNewer ? nearestOf([...there, ...ofNewer]) : there) : await this.nearestInTime(areaId, { ...what, parts: shelf.fits, of: shelf.size.parts, newer: among }, signal)
    if (!near) return this.without(areaId, 'too_slow', '')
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

  /** Null: the database did not compare them in the time that it gives to a question, or did not a moment ago. */
  private async nearestInTime(areaId: string, what: Parameters<DocumentSearch['nearest']>[1], signal?: AbortSignal): Promise<NearPart[] | null> {
    const now = performance.now()
    if ((this.tooSlow.get(what.shelf) ?? 0) > now) return null
    try {
      return await this.nearest(areaId, what, signal)
    } catch (err) {
      if (!(err instanceof StoreError) || err.code !== 'too_slow') throw err
      for (const [shelf, until] of this.tooSlow) if (until <= now) this.tooSlow.delete(shelf)
      this.tooSlow.set(what.shelf, performance.now() + TOO_SLOW_FOR_MS)
      return null
    }
  }

  private async nearest(areaId: string, what: Parameters<typeof nearestParts>[1] & { vector: Float32Array }, signal?: AbortSignal): Promise<NearPart[]> {
    const { store } = this.parts
    if (await this.hasPgvector(areaId)) {
      try {
        return await store.inArea(areaId, (tx) => nearestParts(tx, what), 'search.near')
      } catch (err) {
        // somebody has taken the extension out of the database since the last look
        if (!(err instanceof StoreError) || err.code === 'too_slow' || (await this.hasPgvector(areaId, true))) throw err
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
    const parts = joined.slice(0, limit).map((one) => ({ ...one, likeness: likeness.get(sameText(one.hit)) ?? null }))
    return {
      more: joined.length > limit || lists.words.more,
      parts: this.named(await this.sayTheSame(tx, lists, parts), null, parts),
    }
  }

  /** With the names of the other documents that say the same. Where the age counts, the newest of them stands for all. */
  private named(others: readonly FoundDocumentRow[], age: HowAge | null, parts: readonly Found<PartHit>[]): FoundPart[] {
    if (age) {
      const known = Map.groupBy(others.map((of) => ({ ...of, weighed: weightOf(of, age) })), ({ digest }) => digest)
      return parts.map(({ hit: { of: found, number, place, text }, by, inWords, inMeaning, score, likeness, aged }) => {
        const all = [{ ...found, weighed: weightOf(found, age) }, ...(known.get(found.digest) ?? []).filter(({ id }) => id !== found.id).sort((a, b) => (a.name < b.name ? -1 : 1))]
        const of = newestOf(all)
        return { document: of.id, number, of, place, text, by, inWords, inMeaning, score, likeness, ...(aged && { aged }), alsoIn: all.filter((one) => one !== of) }
      })
    }
    return parts.map(({ hit, by, inWords, inMeaning, score, likeness }) => ({
      document: hit.document, number: hit.number, of: hit.of, place: hit.place, text: hit.text, by, inWords, inMeaning, score, likeness,
      alsoIn: others.filter(({ id, digest }) => digest === hit.of.digest && id !== hit.of.id).sort((a, b) => (a.name < b.name ? -1 : 1)),
    }))
  }

  /** The documents that say the same as one of these. */
  private sayTheSame(tx: AreaTx, { shelf, edition, reader, where }: Where & { shelf: string }, parts: readonly Pick<Found<PartHit>, 'hit'>[]): Promise<FoundDocumentRow[]> {
    const known = [...Map.groupBy(new Map(parts.map(({ hit: { of } }) => [of.id, of])).values(), ({ digest }) => digest)]
    return documentsWithDigest(tx, { shelf, edition, reader, where, digests: known.map(([digest]) => digest), but: known.flatMap(([, those]) => (those.length === 1 ? [those[0]!.id] : [])) })
  }

  /** As the settings of a base say it (`HowToOrder`). */
  private async ordered(areaId: string, lists: Lists, { by, meaning, least, once, sort, age = null, limit, compared, isTry, forRelease, signal, isOneOfMany }: HowToOrder & Pick<SearchQuestion, 'forRelease'> & { by: SearchWay; limit: number; compared: Compared | null; isTry: boolean; signal: AbortSignal | undefined; isOneOfMany: boolean }): Promise<Pick<SearchAnswer, 'parts' | 'more' | 'under' | 'underCount' | 'alike' | 'sortedBy' | 'notSorted' | 'toJoin'>> {
    const { store } = this.parts
    // when there is no meaning to compare, the words are all that there is, and they count in full
    const weight = by === 'words' || !compared ? 0 : by === 'meaning' ? 1 : meaning
    const { found, vectors, isFirst, others, newest } = await store.inArea(areaId, async (tx) => {
      const { words, meaning: nearest, likeness, isFirst } = await this.both(tx, lists)
      const all = joinByRank<PartHit>({ words, meaning: nearest, keyOf: sameText, isFaint, isFirst: (hit) => weight < 1 && isFirst(hit), weights: weightsOf(weight) })
      const others = age && (await this.sayTheSame(tx, lists, all))
      const newest = others && newestByText([...all.map(({ hit }) => hit.of), ...others], age)
      let left = Math.max(OLD_ONES, 2 * limit)
      const joined = newest ? all.filter(({ hit }) => newest.get(hit.of.digest)!.weight > age.floor || isFirst(hit) || left-- > 0) : all
      const needed = joined.filter(({ hit }) => once || !likeness.has(sameText(hit)))
      const vectors = new Map(compared ? (await vectorsOfParts(tx, needed.map(({ hit }) => hit), compared.model.name)).map((one) => [keyOf(one), one.embedding]) : [])
      const likenessOf = (hit: PartHit): number | null => likeness.get(sameText(hit)) ?? (vectors.has(keyOf(hit)) && compared ? product(vectors.get(keyOf(hit))!, compared.vector) : null)
      return { vectors, isFirst, others, newest, found: joined.map((one) => ({ ...one, likeness: likenessOf(one.hit) })) }
    }, 'search.join')

    const { shown, alike, under, more, sortedBy, notSorted } = await bestOf(found, {
      weight, least, once: once && !isOneOfMany, sort: sort && !isOneOfMany, limit, scale: compared?.model.scale ?? null, isFirst, weighs: newest && ((hit) => newest.get(hit.of.digest)!), vectorOf: (hit) => vectors.get(keyOf(hit)) ?? null,
      again: (hits) => this.second.read({ areaId, forRelease }, lists.question, hits, isTry, signal),
    })
    // whoever joins them weighs them: here the age only says which ones come along
    if (isOneOfMany && age) shown.sort((a, b) => a.aged!.place - b.aged!.place)
    const those = [...shown, ...alike, ...under.slice(0, MOST_UNDER)]
    const all = this.named(others ?? (await store.inArea(areaId, (tx) => this.sayTheSame(tx, lists, those), 'search.names')), age, those).map((part, at) => {
      const vector = vectors.get(keyOf(those[at]!.hit))
      if (vector) vectors.set(keyOf(part), vector)
      return isOneOfMany && part.aged ? { ...part, score: part.aged.fits } : part
    })
    return {
      parts: all.slice(0, shown.length), alike: all.slice(shown.length, shown.length + alike.length), under: all.slice(shown.length + alike.length), underCount: under.length,
      more: more || (least === 0 && lists.words.more), sortedBy, notSorted,
      ...(isOneOfMany && { toJoin: { scale: compared?.model.scale ?? null, words: weight < 1 ? (lists.words.counted ?? null) : null, vectors } }),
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
/** Each part once, the nearest first. */
/** How much each text counts by its age: as much as the newest one of its documents. */
function newestByText(documents: readonly FoundDocumentRow[], age: HowAge): Map<string, Weighed> {
  const newest = new Map<string, Weighed>()
  for (const of of documents) {
    const its = weightOf(of, age)
    if (its.weight > (newest.get(of.digest)?.weight ?? 0)) newest.set(of.digest, its)
  }
  return newest
}
const nearestOf = (parts: readonly NearPart[]): NearPart[] => [...new Map(parts.map((part) => [keyOf(part), part])).values()].sort(nearestFirst)
const keyOf = ({ document, number }: PartKey): string => `${document}#${number}`
const sameText = ({ of, number }: PartHit): string => `${of.digest}#${number}`
