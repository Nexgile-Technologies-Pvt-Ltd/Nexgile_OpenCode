/**
 * A search in an index that a company has already (KBS-7, docs/agents/company-index.md), in place of the one in our own database. It gives the same
 * answer in the same order as `DocumentSearch`, so agents, people and the settings of a knowledge base work with both.
 *
 * - The store does the finding, and nothing of the index is kept here but what it says about its fields, for some minutes.
 * - Who may see a part stands in the index, and every question names those values. What comes back is held to them once more.
 * - The question leaves the Runtime. So the rules of the area for systems outside come first, and a person can hold the connection back.
 * - A store that is slow or away ends the search with a sentence, within the time that the question has. Nobody gets half of an answer as a whole one.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import { timeLimit } from '../engine/time-limit.ts'
import { countKnownReaders, type FoundDocumentRow, getPersonInArea, groupsOfPerson, type Store } from '../store/index.ts'
import { type HowAge, newestOf, weightOf } from './age.ts'
import { bestOf, type Found, weightsOf } from './best-of.ts'
import { codesOf, hasCode, saysSomething } from './codes.ts'
import { joinByRank } from './join.ts'
import type { VectorModels } from './models.ts'
import type { Asker, QuestionVectors } from './question.ts'
import type { FoundPart, SearchAnswer, SearchQuestion, WithoutMeaning } from './search.ts'
import type { SecondReader } from './second-reader.ts'
import { pieceFor } from './sorting.ts'
import { all, fieldNamed, fieldOf, filterOf, IndexAway, type IndexFields, type IndexHit, type IndexLook, type IndexPlace, readBy, stillFits, StoreProblem, type Work } from './stores/index.ts'
import { ofLengthOne, type VectorModel, VectorProblem } from './vectors.ts'
import { rarityOf } from './words.ts'

/** What stands in the field of the index that says who may see a part: groups of the sign-in service, addresses of people, or roles of the area. */
export type RightsIn = 'groups' | 'emails' | 'roles'

export interface OutsideIndex {
  /** The name of the connection in the area. */
  connection: string
  /** Of the store, for sentences: "Azure AI Search". */
  title: string
  index: string
  fields: IndexFields
  /** Null: an administrator has said that everybody who may search in the base may see all of it. */
  rights: { in: RightsIn; /** What stands there for everybody. */ everybody: string | null } | null
  /** The store itself knows who may see what: every question goes there in the name of whoever asks, and without a person nothing does. */
  asPerson?: boolean
  /** The store compares the meaning itself: the words of the question go there, and no model of the area is asked for a vector. */
  comparesItself?: boolean
  /** The model that made its vectors, as the area can ask it. Null: the one of the area. */
  model: JsonObject | null
  /** Another one after each change of the settings: what the index said before counts no more then. */
  digest: string
  /** `as`: the address of the person in whose name the store is asked. */
  run<T>(around: { timeoutMs: number; signal?: AbortSignal; as?: string }, work: Work<T>): Promise<T>
}

/** Which knowledge base is searched in which index of the company. */
export interface OutsideOfBases {
  /** Null: its documents lie in the database of the Runtime. */
  of(areaId: string, base: string): OutsideIndex | null
  search: Pick<OutsideSearch, 'ask' | 'one'>
}

/** What is known about the person who asks, for an index whose parts name groups or addresses. Whoever has left has neither. */
export interface AboutReaders {
  groups(areaId: string, person: string): Promise<string[]>
  email(areaId: string, person: string): Promise<string | null>
  /** How many of these groups, addresses or roles somebody has who works in the area. */
  known(areaId: string, kind: RightsIn, values: readonly string[]): Promise<number>
}
export const readersOf = (store: Pick<Store, 'inArea'>): AboutReaders => ({
  groups: (areaId, person) => store.inArea(areaId, (tx) => groupsOfPerson(tx, person), 'outside.reader'),
  async email(areaId, person) {
    const found = await store.inArea(areaId, (tx) => getPersonInArea(tx, person), 'outside.reader')
    return found?.active ? found.email : null
  },
  known: (areaId, kind, values) => store.inArea(areaId, (tx) => countKnownReaders(tx, kind, values), 'outside.known'),
})

export interface OutsideSearchParts {
  readers: AboutReaders
  clock: Clock
  models: Pick<VectorModels, 'of' | 'by'>
  questions: QuestionVectors
  second: SecondReader
  /** What of a value may go to a system outside, by the rules of the area and of the package whose run asks. Null: nothing. Rejects with a `VectorProblem` when nobody can look at it now. */
  mayLeave(areaId: string, value: Json, release?: string): Promise<Json | null>
  /** Why nothing of the work at hand may go over this connection, because of its class. Without it, no text has a class. */
  whyNotTo?(areaId: string, connection: string): Promise<string | null>
  /** A person holds this connection back: nothing leaves over it. */
  isHeld(areaId: string, connection: string): Promise<boolean>
  onWithout?(areaId: string, why: WithoutMeaning, details: string): void
  /** The store gave back parts that do not fit the question. They are left out, and somebody has to look why. */
  onStrange?(areaId: string, connection: string, count: number): void
}

/** Parts of each list before they are joined. */
const NEAREST = 50
/** The same, when newer documents count more. No store weighs a day against the words and the meaning as we do, so it is done here, with what the store finds best. */
const NEAREST_BY_AGE = 150
const ENOUGH_WORDS = 0.5
/** A part of a company can be a whole book. An agent gets what fits best of it. */
const MOST_LETTERS = 4_000
/** So much of it is looked at for that. */
const MOST_READ = 40_000
const LOOK_KEPT_MS = 5 * 60_000
/** For a person in front of a page. A read of an agent says how long it may take. */
export const WITHIN_MS = 15_000
/** The vector of the question may take so much of the time that is left. */
const VECTOR_SHARE = 0.6
const MOST_UNDER = 20
const LONGEST_TITLE = 300

/** One part as the index has it. */
interface Hit {
  id: string
  of: FoundDocumentRow
  place: string
  text: string
  /** Of the telling words of the question. */
  share: number
  weighed: number
  likeness: number | null
}
type Question = Omit<SearchQuestion, 'shelf' | 'edition'>

export class OutsideSearch {
  private readonly looks = new Map<string, { digest: string; at: number; look: IndexLook }>()

  constructor(private readonly parts: OutsideSearchParts) {}

  /** Rejects with an `IndexAway` or a `StoreProblem`. */
  async ask(index: OutsideIndex, question: Question): Promise<SearchAnswer> {
    const { areaId, reader = null, signal, withinMs = WITHIN_MS } = question
    const begun = performance.now()
    if (await this.parts.isHeld(areaId, index.connection)) throw new IndexAway('stopped', `A person holds the connection "${index.connection}" back, so nothing leaves over it, and nothing was searched.`, false)
    const asked = await this.allowed(index, question)
    const rights = index.rights && { field: index.fields.rights!, values: await valuesFor(this.parts.readers, areaId, index.rights, reader) }
    if (rights?.values.length === 0) return nothing(begun, [`In ${index.title}, each part says who may see it, and this search is for nobody whom it could name. So nothing was found.`])
    const as = index.asPerson ? await addressFor(this.parts.readers, areaId, reader) : undefined
    if (as === null) return nothing(begun, [`${index.title} shows each person only what they may see there, and this search is for nobody whom it could name. So nothing was found.`])
    const over = { signal, until: begun + withinMs, ...(as !== undefined && { as }) }
    const vector = question.by === 'words' ? null : this.vectorOf(index, question, asked, signal)
    // whoever asks waits for both, and a failure of the store ends the other one, too
    void vector?.catch(() => undefined)
    const work = () => this.find(index, question, asked, rights, vector, over, begun)
    try {
      return await work()
    } catch (error) {
      // the index can have been made anew since the last look
      if (!(error instanceof StoreProblem) || !['no_field', 'no_index', 'cannot'].includes(error.code) || !this.forget(areaId, index, begun)) throw error
      return work()
    }
  }

  /** A part by its id, for whoever may see it. Null: it is not there, or not for them. */
  async one(index: OutsideIndex, { areaId, id, reader = null, signal, withinMs = WITHIN_MS }: Pick<Question, 'areaId' | 'reader' | 'signal' | 'withinMs'> & { id: string }): Promise<{ of: FoundDocumentRow; text: string } | null> {
    if (await this.parts.isHeld(areaId, index.connection)) throw new IndexAway('stopped', `A person holds the connection "${index.connection}" back, so nothing leaves over it.`, false)
    const rights = index.rights && { field: index.fields.rights!, values: await valuesFor(this.parts.readers, areaId, index.rights, reader) }
    if (rights?.values.length === 0) return null
    const as = index.asPerson ? await addressFor(this.parts.readers, areaId, reader) : undefined
    if (as === null) return null
    const place = await this.placeOf(areaId, index, [], { signal, until: performance.now() + withinMs })
    // a store that keeps the rights for itself says nothing of them with a part, and then nobody can know
    if (rights && !(fieldNamed(place.look, rights.field)?.shows ?? false)) return null
    const hit = await index.run({ timeoutMs: withinMs, ...(signal && { signal }), ...(as !== undefined && { as }) }, (store, line, within) => store.one(line, place, id, within))
    if (!hit || !stillFits(hit.values, { rights, conditions: [], look: place.look })) return null
    const [text] = textsIn(hit.values[index.fields.text])
    return text === undefined ? null : { of: rowOf(index, hit, text), text }
  }

  /** What the index says about itself, as it was some minutes ago. */
  private async placeOf(areaId: string, index: OutsideIndex, named: readonly string[], { signal, until }: { signal: AbortSignal | undefined; until: number }): Promise<IndexPlace> {
    const key = `${areaId} ${index.connection}`
    const known = this.looks.get(key)
    let look = known && known.digest === index.digest && performance.now() - known.at < LOOK_KEPT_MS ? known.look : null
    if (!look) {
      look = await index.run({ timeoutMs: left(until), ...(signal && { signal }) }, (store, line, within) => store.look(line, index.index, within))
      this.looks.set(key, { digest: index.digest, at: performance.now(), look })
    }
    const wrong = whoIsAsked(index, look)
    if (wrong !== null) throw wrong
    const also = named.flatMap((name) => fieldNamed(look, name)?.name ?? [])
    return { index: index.index, fields: index.fields, look, also: [...new Set(also)] }
  }
  /** False: it was looked at for this question already. */
  private forget(areaId: string, { connection }: OutsideIndex, begun: number): boolean {
    const key = `${areaId} ${connection}`
    const known = this.looks.get(key)
    return known !== undefined && known.at < begun && this.looks.delete(key)
  }

  /** The question and the conditions as far as they may leave. */
  private async allowed({ title, connection }: OutsideIndex, { areaId, question, where = [], forRelease }: Question): Promise<{ question: string }> {
    const values = [...new Set(where.flatMap((one) => one.values))]
    const ofClass = (await this.parts.whyNotTo?.(areaId, connection)) ?? null
    if (ofClass !== null) throw new IndexAway('kept', `${ofClass} Nothing was searched.`, false)
    let may: Json | null
    try {
      may = await this.parts.mayLeave(areaId, { question, values }, forRelease)
    } catch (error) {
      if (error instanceof VectorProblem) throw new IndexAway('check_away', `${error.message} So the question does not leave the Runtime, and nothing was searched.`, true)
      throw error
    }
    const found = may as { question: string; values: string[] } | null
    // a value that is hidden would find other parts than the ones that are meant
    if (found === null || !Bun.deepEquals(found.values, values)) throw new IndexAway('kept', `The rules of this area keep this question from ${title}, which is a system outside of the Runtime. Nothing was searched.`, false)
    return { question: found.question }
  }

  private async vectorOf(index: OutsideIndex, { areaId, forRelease, draft = null }: Question, { question }: { question: string }, signal?: AbortSignal): Promise<{ model: VectorModel; vector: Float32Array; drafted: boolean; savedMs: number } | { without: WithoutMeaning; why: string }> {
    if (!saysSomething(question)) return { without: 'only_codes', why: '' }
    if (index.fields.vector === undefined) return { without: 'no_vectors', why: 'The settings of the index name no field with vectors.' }
    const { models, questions } = this.parts
    const model = index.model === null ? (models.of(areaId)?.model ?? null) : models.by(areaId, index.model)
    if (!model) return { without: 'no_model', why: '' }
    const asker: Asker = { areaId, forRelease }
    const asked = await questions.of(asker, model, question, signal)
    if ('without' in asked) return asked
    const drafted = draft === null ? null : await questions.of(asker, model, draft, signal)
    const between = drafted && 'vector' in drafted ? ofLengthOne(asked.vector.map((n, i) => n + drafted.vector[i]!)) : null
    return { model, vector: between ?? asked.vector, drafted: between !== null, savedMs: asked.savedMs + (drafted && 'vector' in drafted ? drafted.savedMs : 0) }
  }

  /** A model that takes most of the time leaves the words, and not a search that ends without anything. */
  private async before(asking: ReturnType<OutsideSearch['vectorOf']>, ms: number): ReturnType<OutsideSearch['vectorOf']> {
    const over = new AbortController()
    try {
      return await Promise.race([asking, timeLimit(this.parts.clock, ms, over.signal).then(() => ({ without: 'late' as const, why: `The model gave no vector within ${Math.round(ms)} ms, and the store needs the rest of the time.` }))])
    } finally {
      over.abort()
    }
  }

  private async find(index: OutsideIndex, { areaId, by, limit, where = [], how, isTry = false, forRelease, signal }: Question, { question }: { question: string }, rights: { field: string; values: string[] } | null, asking: ReturnType<OutsideSearch['vectorOf']> | null, over: { signal: AbortSignal | undefined; until: number; as?: string }, begun: number): Promise<SearchAnswer> {
    const age = how?.age ?? null
    const most = age ? NEAREST_BY_AGE : NEAREST
    const place = await this.placeOf(areaId, index, [...where.map(({ field }) => field), ...(age?.field ? [age.field] : [])], over)
    const { look } = place
    const can = await index.run({ timeoutMs: left(over.until) }, (store) => Promise.resolve(store.can(place)))
    const filter = all([rights && readBy(rights.field, rights.values, look), filterOf(where, look)])
    const words = [...new Set(tellingWords(searchWords(question)))]
    const finder = new Finder(words)
    const within = () => ({ timeoutMs: left(over.until), ...(over.signal && { signal: over.signal }), ...(over.as !== undefined && { as: over.as }) })
    // a store with an order of its own takes the whole question, and looks for its words and its meaning at once
    const isWhole = can.question === true
    const isAlone = isWhole && index.fields.vector === undefined
    const wordsIn = (): Promise<IndexHit[]> => (isWhole ? index.run(within(), (store, line, ends) => store.byQuestion!(line, place, { question, most, filter, signal: ends })) : can.words === null || words.length === 0 ? Promise.resolve([]) : index.run(within(), (store, line, ends) => store.byWords(line, place, { words, most, filter, signal: ends })))
    const nearTo = async (): Promise<{ near: IndexHit[]; model: VectorModel; drafted: boolean; savedMs: number } | { without: WithoutMeaning; why: string } | null> => {
      const got = asking && (await this.before(asking, left(over.until) * VECTOR_SHARE))
      if (got === null || 'without' in got) return got
      const size = fieldOf(place, 'vector')?.size ?? null
      if (!can.meaning) return { without: 'no_vectors', why: `${index.title} does not find the nearest vectors in this index.` }
      if (size !== null && size !== got.vector.length) return { without: 'no_vectors', why: `The vectors of the index have ${size} numbers, and those of the model "${got.model.name}" have ${got.vector.length}.` }
      const near = await index.run(within(), (store, line, ends) => store.byMeaning(line, place, { vector: got.vector, most, filter, signal: ends }))
      return { near: near.filter(({ likeness }) => likeness === null || likeness >= (got.model.least ?? -1)), model: got.model, drafted: got.drafted, savedMs: got.savedMs }
    }
    const [inWords, meaning] = await Promise.all([by === 'meaning' && !isAlone ? [] : wordsIn(), isAlone ? null : nearTo()])
    const without = meaning && 'without' in meaning ? meaning : null
    if (without) this.parts.onWithout?.(areaId, without.without, without.why)
    const compared = meaning && 'near' in meaning ? meaning : null
    // whoever asked for the meaning alone gets the words when it cannot be had
    const byWords = by === 'meaning' && without ? await wordsIn() : inWords

    const fitting = (hits: readonly IndexHit[]): IndexHit[] => {
      const those = hits.filter(({ values }) => stillFits(values, { rights, conditions: where, look }))
      if (those.length < hits.length) this.parts.onStrange?.(areaId, index.connection, hits.length - those.length)
      return those
    }
    // What a store has put in its order by the meaning, too, has a place in this list, also when none of the words stands in it.
    // Beside vectors that are compared here, such a part comes behind what they found, as in every other store: its place may be made of the small words of the question.
    const lists = isAlone ? made(index, finder, words.length, look, age, [], fitting(byWords)) : made(index, finder, words.length, look, age, fitting(byWords), fitting(compared?.near ?? []))
    // a store that only says which parts have a word leaves the order to us
    if (can.words === 'found') lists.words.sort((a, b) => b.weighed - a.weighed || a.text.length - b.text.length)
    const codes = codesOf(question)
    const isFirst = ({ of, text }: Hit): boolean => hasCode(`${of.title}\n${text}`, codes)
    // when there is no meaning to compare, the words are all that there is, and the other way round
    const weight = isAlone ? 1 : !compared ? 0 : by === 'meaning' || (can.words === null && !isWhole) ? 1 : how ? how.meaning : 0.5
    const joined = joinByRank<Hit>({ words: lists.words, meaning: lists.meaning, keyOf: ({ of }) => of.digest, isFaint: ({ share }) => share < ENOUGH_WORDS, isFirst: (hit) => weight < 1 && isFirst(hit), ...(how && { weights: weightsOf(weight) }) })
    const likeness = new Map(lists.meaning.map((hit) => [hit.of.digest, hit.likeness]))
    // a store whose number is no likeness still has them in order: the first place counts as very alike, and the last one as half of it
    const isMeasured = lists.meaning.every((hit) => hit.likeness !== null)
    const fits = new Map(lists.meaning.map((hit, at) => [hit.of.digest, isMeasured ? hit.likeness : at < NEAREST ? 1 - (at / NEAREST) * 0.5 : 0.5 * (NEAREST / at)]))
    const found = joined.map((one): Found<Hit> => ({ ...one, likeness: fits.get(one.hit.of.digest) ?? null }))
    const others = Map.groupBy([...lists.words, ...lists.meaning], ({ of }) => of.digest)
    // of several documents with the same text, the newest one counts, and stands for the others
    const newest = new Map([...others].map(([digest, hits]) => [digest, newestOf(hits.map(({ of }) => of))]))
    const best = how
      ? await bestOf(found, { weight, weighs: age && ((hit) => newest.get(hit.of.digest)!.weighed!), limit, least: how.least, once: how.once, sort: how.sort, isFirst, vectorOf: () => null, scale: isMeasured ? (compared?.model.scale ?? null) : null, again: (hits) => this.parts.second.read({ areaId, forRelease }, question, hits, isTry, signal) })
      : { shown: found.slice(0, limit), alike: [], under: [], more: found.length > limit, sortedBy: null, notSorted: null }
    signal?.throwIfAborted()

    const shown = ({ hit: { of: found, ...hit }, by, inWords, inMeaning, score, aged }: Found<Hit>, number: number): FoundPart => {
      const of = (age && newest.get(found.digest)) ?? found
      return {
        document: of.id, number, of, place: hit.place, text: hit.text, by, inWords, inMeaning, score, likeness: likeness.get(of.digest) ?? null, ...(aged && { aged }),
        alsoIn: [...new Map((others.get(of.digest) ?? []).filter((one) => one.of.id !== of.id).map((one) => [one.of.id, one.of])).values()],
      }
    }
    const parts = best.shown.map(shown)
    const counts = { words: 0, meaning: 0, both: 0 }
    for (const one of parts) counts[one.by]++
    return {
      parts, counts, more: best.more || byWords.length >= most, under: best.under.slice(0, MOST_UNDER).map(shown), underCount: best.under.length, alike: best.alike.map(shown), sortedBy: best.sortedBy, notSorted: best.notSorted,
      without: without?.without ?? null, model: compared?.model.name ?? null, drafted: compared?.drafted ?? false, savedMs: compared?.savedMs ?? 0, ms: performance.now() - begun,
      ...(can.words === null && !isWhole && by !== 'meaning' && { said: [`${index.title} does not look for words in this index, so only meanings were compared. A name or a number can be missing.`] }),
    }
  }
}

/** One that shows each person something else has to know who asks, and one that does not would show everything to everybody. */
export function whoIsAsked({ title, asPerson = false }: Pick<OutsideIndex, 'title' | 'asPerson'>, { isPersonal = false }: IndexLook): StoreProblem | null {
  if (isPersonal === asPerson) return null
  return new StoreProblem(isPersonal ? 'personal' : 'not_personal', isPersonal
    ? `This index of ${title} shows each person only what they may see there, so it has to be asked in the name of whoever asks. Say that in its settings: { ask_as_person: true }.`
    : `This index of ${title} shows the same to everybody, so asking it in the name of a person holds nothing back. Say which of its fields holds who may see a part, or why everybody may see all of it.`)
}

/** What can stand in the field of the rights for this reader. */
export async function valuesFor(readers: Pick<AboutReaders, 'groups' | 'email'>, areaId: string, { in: kind, everybody }: NonNullable<OutsideIndex['rights']>, reader: readonly string[] | null): Promise<string[]> {
  const own = async (): Promise<string[]> => {
    if (kind === 'roles') return (reader ?? []).flatMap((one) => (one.startsWith('role:') ? [one.slice('role:'.length)] : []))
    if (kind === 'groups') {
      const person = personIn(reader)
      return person === undefined ? [] : readers.groups(areaId, person)
    }
    const email = await addressFor(readers, areaId, reader)
    return email === null ? [] : [email, email.toLowerCase()]
  }
  return [...new Set([...(everybody === null ? [] : [everybody]), ...(await own())])]
}
/** By which a store knows the person who asks. Null: nobody asks, or somebody who has left. */
export async function addressFor(readers: Pick<AboutReaders, 'email'>, areaId: string, reader: readonly string[] | null): Promise<string | null> {
  const person = personIn(reader)
  return person === undefined ? null : readers.email(areaId, person)
}
const personIn = (reader: readonly string[] | null): string | undefined => reader?.find((one) => one.startsWith('person:'))?.slice('person:'.length)

const left = (until: number): number => Math.max(1, Math.round(until - performance.now()))

const nothing = (begun: number, said: string[]): SearchAnswer => ({ parts: [], more: false, counts: { words: 0, meaning: 0, both: 0 }, without: null, model: null, under: [], underCount: 0, alike: [], sortedBy: null, notSorted: null, drafted: false, ms: performance.now() - begun, savedMs: 0, said })

/** Some keep one text as a list with one in it. */
const textsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value : [value]).flatMap((one) => (typeof one === 'string' ? (one.trim() === '' ? [] : [one]) : typeof one === 'number' ? [String(one)] : []))

/** What came back as parts: of a long one the piece that fits best, and with the words of the question that stand in it. */
function made(index: OutsideIndex, finder: Finder, asked: number, look: IndexLook, age: HowAge | null, inWords: readonly IndexHit[], near: readonly IndexHit[]): { words: Hit[]; meaning: Hit[] } {
  const known = new Map<string, Omit<Hit, 'share' | 'weighed' | 'likeness'> & { has: number[] }>()
  // parts with the same address are one document, and the best one says what is known about it
  const documents = new Map<string, FoundDocumentRow>()
  for (const hit of [...near, ...inWords]) {
    if (known.has(hit.id)) continue
    const whole = textsIn(hit.values[index.fields.text]).join('\n')
    if (whole === '') continue
    const row: FoundDocumentRow = { ...rowOf(index, hit, whole), ...(age?.field && { fields: { [age.field]: daysIn(hit.values[fieldNamed(look, age.field)?.name ?? '']) } }) }
    if (age) row.weighed = weightOf(row, age)
    const first = documents.get(row.id)
    if (!first) documents.set(row.id, row)
    const text = whole.length > MOST_LETTERS ? pieceFor(finder, startOf(whole, MOST_READ), MOST_LETTERS) : whole
    known.set(hit.id, { id: hit.id, of: first ? { ...first, digest: row.digest } : row, place: hit.place ?? '', text, has: [...finder.countIn(wordsOf(`${row.title} ${startOf(whole, MOST_READ)}`)).keys()] })
  }
  const counts = Array.from({ length: asked }, () => 0)
  for (const { has } of known.values()) for (const word of has) counts[word]!++
  const rare = rarityOf(counts, Math.max(look.parts ?? 0, known.size))
  const sum = rare.reduce((so, one) => so + one, 0)
  const listOf = (hits: readonly IndexHit[]): Hit[] => hits.flatMap(({ id, likeness }) => {
    const one = known.get(id)
    if (!one) return []
    const { has, ...hit } = one
    return [{ ...hit, likeness, share: has.length / Math.max(1, asked), weighed: sum === 0 ? 0 : has.reduce((so, word) => so + rare[word]!, 0) / sum }]
  })
  return { words: listOf(inWords), meaning: listOf(near) }
}

/** As a page shows it. */
export const titleOf = (text: string): string => text.trim().slice(0, LONGEST_TITLE).toWellFormed()

/** A part as a document: its text is what the version stands for, so a changed text is another version. */
function rowOf({ fields, index }: OutsideIndex, { id, values }: IndexHit, text: string): FoundDocumentRow {
  const digest = createHash('sha256').update(text).digest('hex')
  const [address = ''] = fields.address === undefined ? [] : textsIn(values[fields.address])
  const [title = ''] = fields.title === undefined ? [] : textsIn(values[fields.title])
  return {
    id: address === '' ? `part ${id}` : address, name: id, digest, parts: 1, words: 0,
    title: titleOf(title) || titleOf(nameIn(address)) || titleOf(index),
    about: { version: digest.slice(0, 12), address: address === '' ? null : address, changedAt: fields.date === undefined ? null : timeIn(values[fields.date]), notes: [] },
  }
}

/** `https://help.acme.test/guides/laptop.html` is about `laptop.html`. */
const nameIn = (address: string): string => decoded(address.split(/[?#]/)[0]!.split('/').filter((one) => one !== '').at(-1) ?? '')
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The days that stand in a field, as our own documents have them. */
const daysIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value : [value]).flatMap((one) => timeIn(one)?.slice(0, 10) ?? [])

/** The day or the moment that an index has in one of the usual ways: as a text, or in seconds or thousandths since 1970. Null: it is something else. */
export function timeIn(value: Json | undefined): string | null {
  const one = Array.isArray(value) ? value[0] : value
  const number = typeof one === 'number' ? one : typeof one === 'string' && /^\d{9,13}$/.test(one) ? Number(one) : null
  const read = number === null ? (typeof one === 'string' && /^\d{4}-\d{2}-\d{2}/.test(one) ? new Date(one) : null) : new Date(number > 1e11 ? number : number * 1_000)
  return read && Number.isFinite(read.getTime()) && read.getTime() > 0 ? read.toISOString() : null
}
