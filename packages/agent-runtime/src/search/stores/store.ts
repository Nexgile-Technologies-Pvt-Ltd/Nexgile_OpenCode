/**
 * An index that a company has already (KBS-7, docs/agents/company-index.md): what every store can be asked, whatever its own words for it are. Each
 * store is one file here that turns this into its requests and its answers back. It opens no line itself: how the Runtime signs in, how long it
 * waits, and which hosts it may call is decided where the line is made (`connectors/company-index`).
 */
import type { Json } from '../../contracts/index.ts'
import type { Filter } from './filter.ts'

/** How a store compares two vectors. `other`: it does not say, or in a way that has no likeness from -1 to 1. */
export type Measure = 'cosine' | 'dot' | 'euclid' | 'other'

/** What a store keeps in a field. `unknown`: it does not say what is in it before somebody looks. */
export type FieldKind = 'text' | 'texts' | 'number' | 'day' | 'yes' | 'vector' | 'other' | 'unknown'

export interface IndexField {
  /** With points for what lies in something else: `metadata.source`. */
  name: string
  kind: FieldKind
  /** Of a vector: how many numbers it has, how it is compared, and how the store keeps each number, such as `float16`. Null: the store does not say it. */
  size?: number | null
  measure?: Measure
  element?: string
  /** What the store calls its kind, where its requests need the word. */
  type?: string
  /** The store finds parts by its value. */
  filters: boolean
  /** The store looks for words in it. */
  words: boolean
  /** The store gives its value back. Some keep one that is only for finding. */
  shows: boolean
  /** False: it cannot tell a part without a value from the others. */
  knowsEmpty?: false
  /** Some stores cut a text into words, and keep the whole of it under another name: only that one can be compared with a value. */
  whole?: string
  /** What a search in this field has to name, where that is not the field itself: an index of the store, or a field that it fills. */
  by?: string
}

/** `files`: documents that were read, with pages. `website`: pages of the web. `rows`: a table, or records with fields. */
export type IndexOf = 'files' | 'website' | 'rows'

/** An index that is there, before somebody chooses it. */
export interface IndexThere {
  /** As the settings write it. */
  index: string
  /** What people call it there. */
  title: string
  of: IndexOf | null
  /** Null: the store does not say it, or only when it is asked about this one. */
  documents: number | null
  parts: number | null
}

/** `text`: whole sentences. A page has its own words for the codes that it knows. */
export interface IndexNote {
  code: string
  text: string
}

export interface IndexLook {
  /** How many parts are in it. Null: the store does not say it. */
  parts: number | null
  fields: IndexField[]
  /** False: fields can be there that the store does not name. */
  isWhole: boolean
  /** The field by which the store knows a part, where each index has a name of its own for it. */
  key?: string
  /** How many documents its parts belong to, when the store says it. */
  documents?: number | null
  /** What its parts come from, for whoever looks at it before connecting it. */
  of?: IndexOf
  /** Each person finds only what the store itself lets them see, so it has to be asked in their name. */
  isPersonal?: boolean
  /** What works otherwise in this index than in our own database, for whoever connects it. */
  notes?: readonly IndexNote[]
  /** What the file of the store has to know again when it asks: which kind of index this one is. */
  about?: Readonly<Record<string, string>>
  /** Without such a field, what else tells its parts from each other: `partitions`, a place in one of several tables; `look`, only what stands in them. */
  knownBy?: 'partitions' | 'look'
}

/** Which field of the index is which of ours. Only the text has to be there. */
export interface IndexFields {
  text: string
  vector?: string | undefined
  title?: string | undefined
  /** Of the source: where a person reads the whole of it. */
  address?: string | undefined
  /** Who may see it. */
  rights?: string | undefined
  /** When it was changed last. */
  date?: string | undefined
}

export interface IndexPlace {
  index: string
  fields: IndexFields
  look: IndexLook
  /** Beside `fields`, what else is to come back: those that a condition names. */
  also: readonly string[]
}

export interface IndexHit {
  /** By which the store knows it. */
  id: string
  /** Its cosine with the question. Null: it was not compared, or the store says it in a way that has no such number. */
  likeness: number | null
  /** By the names of the fields, with those that lie in others under their long name. */
  values: Record<string, Json>
  /** Where in its document it stands, as our own documents say it: `Page 3`. */
  place?: string
}

export interface AskedOfStore {
  most: number
  /** Null: everything in it. */
  filter: Filter | null
  signal: AbortSignal
}

/** What a store cannot do says a sentence that a page shows. */
export interface Can {
  /** `ranked`: the best first. `found`: it only says which parts have one of the words. */
  words: 'ranked' | 'found' | null
  meaning: boolean
  /** It takes the whole question, and puts what it finds in an order of its own (`byQuestion`). */
  question?: true
  /** The Runtime can make an index of its own in it. */
  write: boolean
}

/** Something that is written into an index of our own: what the search needs. */
export interface OwnPart {
  /** A UUID, always the same one for the same part. */
  id: string
  document: string
  number: number
  vector: ArrayLike<number>
  /** The versions of the base in which it stands: from this one on, and before that one. */
  since: number
  until: number
  /** `*`: everybody who may search in the base. */
  readers: readonly string[]
  /** What stands in it, and the name of its document. Only for a store that takes texts, when an administrator has said that they may lie there. */
  text?: string
  title?: string
}
/** The last version of all. It fits in 32 bits, which some stores have for a whole number. */
export const NO_END = 2_147_483_647
export const EVERYBODY = '*'

export interface OwnIndex<Line> {
  /**
   * `there`: one with this name is there already, and nothing was done to it. `hasBegun`: the Runtime began to make this one, and does not know how
   * far it came. What is missing is made then. `hasTexts`: its parts come with their texts.
   */
  make(line: Line, index: string, size: number, signal: AbortSignal, hasBegun?: boolean, hasTexts?: boolean): Promise<'made' | 'there'>
  /** Those with the same id are replaced. When it comes back, a search finds them, or will in a moment. */
  put(line: Line, index: string, parts: readonly OwnPart[], signal: AbortSignal): Promise<void>
  /** Those that are not there are no mistake. */
  remove(line: Line, index: string, ids: readonly string[], signal: AbortSignal): Promise<void>
  drop(line: Line, index: string, signal: AbortSignal): Promise<void>
  /** The nearest parts of a version for a reader, by the document and the number there. `question`: its text, only for an index with texts. */
  near(line: Line, index: string, asked: { vector: ArrayLike<number>; question?: string; most: number; version: number; readers: readonly string[] | null; documents: readonly string[] | null; signal: AbortSignal }): Promise<Array<{ document: string; number: number; likeness: number }>>
  /** Parts put together in one request. */
  readonly atOnce: number
  /** So many of these requests in a minute, at most. Without it, as many as it takes. */
  readonly perMinute?: number
  /** Until a search finds what was written, hours can go by, and that is no mistake of anybody. */
  readonly takesLong?: true
  /** It can hold the texts of the parts, too. */
  readonly texts?: 'may'
  /** The most numbers of a vector that it takes. A longer one is left out, and the part is found by its text. Without it, any. */
  readonly longest?: number
  /** How a name is made that this store takes: each one has other signs that it allows. */
  readonly names: { begins: string; between: '-' | '_' }
}

/**
 * An index of our own in a store that keeps whole files, cuts them itself and makes the vectors itself. It knows neither the versions of a document nor
 * who may read it, so all of that is held here. What it finds is a piece of a text, and the marks in it say which of our parts that is.
 */
export interface OwnFiles<Line> {
  readonly names: OwnIndex<Line>['names']
  /** Bytes of one file. */
  readonly longest: number
  /** So many of these requests in a minute, at most, a search aside. */
  readonly perMinute: number
  /** Gives the id that the store has for it. `model`: whose vectors the base has. `hasBegun`: one with this name can be there already. */
  make(line: Line, name: string, model: string, signal: AbortSignal, hasBegun?: boolean): Promise<string>
  /** Gives the id of the file. Null: the store cannot read this one, however often it gets it. */
  put(line: Line, index: string, file: { name: string; text: string }, signal: AbortSignal): Promise<string | null>
  /** One that is not there is no mistake. */
  remove(line: Line, index: string, file: string, signal: AbortSignal): Promise<void>
  /** How many files are in it. */
  count(line: Line, index: string, signal: AbortSignal): Promise<number>
  /** The ids of the files, page by page. */
  some(line: Line, index: string, after: string | null, signal: AbortSignal): Promise<{ files: string[]; after: string | null }>
  /** By the name that we have given it. */
  drop(line: Line, name: string, signal: AbortSignal): Promise<void>
  /** The nearest pieces, each with the name of its file. */
  near(line: Line, index: string, asked: { question: string; most: number; signal: AbortSignal }): Promise<Array<{ name: string; text: string }>>
}

export interface IndexStore<Line> {
  readonly title: string
  /** By what its index is, as far as it says so. */
  can(place: IndexPlace): Can
  look(line: Line, index: string, signal: AbortSignal): Promise<IndexLook>
  /** Some parts as they are, for a look at what is in the fields. */
  some(line: Line, place: IndexPlace, most: number, signal: AbortSignal): Promise<IndexHit[]>
  /** `words`: the telling ones of the question, in small letters, with nothing in them but letters and digits. */
  byWords(line: Line, place: IndexPlace, asked: AskedOfStore & { words: readonly string[] }): Promise<IndexHit[]>
  byMeaning(line: Line, place: IndexPlace, asked: AskedOfStore & { vector: ArrayLike<number> }): Promise<IndexHit[]>
  /** For a store with an order of its own: by the words and by what they mean, as it does it. */
  byQuestion?(line: Line, place: IndexPlace, asked: AskedOfStore & { question: string }): Promise<IndexHit[]>
  /** Those that are there, not more than `most`, for whoever does not know the name. A store without this one is asked about one index only. */
  all?(line: Line, most: number, signal: AbortSignal): Promise<IndexThere[]>
  /** One part by its id. Null: it is not there any more. */
  one(line: Line, place: IndexPlace, id: string, signal: AbortSignal): Promise<IndexHit | null>
  /** Rights of the account that the Runtime does not need for this use, in the words of the vendor. Only for a store where an account can ask what it may do. */
  tooMuch?(line: Line, use: 'read' | 'write', signal: AbortSignal): Promise<string[]>
  /** Which version answers there, in its own words. A service of a cloud has none, and is without this one. */
  version?(line: Line, signal: AbortSignal): Promise<unknown>
  readonly own?: OwnIndex<Line>
  /** In place of `own`. */
  readonly ownFiles?: OwnFiles<Line>
}

/**
 * - `no_index`: it has no index with this name
 * - `no_field`: the index has no such field
 * - `cannot`: the store cannot do that
 * - `strange`: its answer has not the form that its documents say
 * - `read_only`: somebody wanted to write into an index that is not ours
 * - `personal`: it shows each person something else, and nobody has said that it is to be asked in their name
 * - `not_personal`: it is to be asked in the name of a person, and shows the same to everybody
 */
export type StoreProblemCode = 'no_index' | 'no_field' | 'cannot' | 'strange' | 'read_only' | 'personal' | 'not_personal'
/** Its message is a whole sentence for an administrator, and holds nothing of what was searched. */
export class StoreProblem extends Error {
  override readonly name = 'StoreProblem'
  constructor(
    readonly code: StoreProblemCode,
    message: string,
  ) {
    super(message)
  }
}

/** Something that ended a question on its way. The message is a whole sentence for people, and holds no value and no secret. */
export class IndexAway extends Error {
  override readonly name = 'IndexAway'
  constructor(
    readonly code: string,
    message: string,
    /** It can work in a moment. */
    readonly mayPass: boolean,
  ) {
    super(message)
  }
}

/** What is done with one store on its line, whichever protocol it speaks. */
export type Work<T> = <Line>(store: IndexStore<Line>, line: Line, signal: AbortSignal) => Promise<T>

/** One request to a store that speaks HTTP. */
export interface StoreRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'PATCH'
  /** Behind the address of the store, with each name in it written for an address. */
  path: string
  /** Another service of the same vendor. Where the connection names an address of its own, that one answers for all of them. */
  host?: string
  /** A list where a name stands several times. */
  query?: Readonly<Record<string, string>> | ReadonlyArray<readonly [string, string]>
  body?: unknown
  /** In place of `body`: a text with one JSON value in each line. */
  lines?: readonly unknown[]
  /** In place of `body`: a text as it is, and of which type it is. */
  form?: { type: string; text: string }
  headers?: Readonly<Record<string, string>>
  /** It changes something over there, or is asked on the way to that. Only `OwnIndex` does it. */
  writes?: true
  /** Sent a second time, it would be there twice. So it goes once, whatever happens on its way. */
  once?: true
  /** These come back as an answer, too, and are no failure. */
  takes?: readonly number[]
}
export interface HttpLine {
  /** Of the store, without a way behind it. */
  readonly host: string
  /** Where the customer is, when a store serves all of them at one address: `projects/example-knowledge/locations/eu`. Empty: the address is the customer's own. */
  readonly home: string
  /** The answer as JSON; null for an empty one. Anything but a good status is a failure, unless `takes` names it. */
  ask(request: StoreRequest, signal: AbortSignal): Promise<{ status: number; answer: unknown }>
}

/** Every value beside the text and never in it. */
export interface SqlLine {
  rows(text: string, values: readonly unknown[], signal: AbortSignal, writes?: true): Promise<Array<Record<string, unknown>>>
}

/** One command of a database that keeps documents. Its values are values and never text. */
export interface CommandLine {
  run(command: Readonly<Record<string, unknown>>, signal: AbortSignal, more?: { database?: string; writes?: true; takes?: readonly number[] }): Promise<Record<string, unknown>>
}

/** A question to a graph, in Cypher: https://opencypher.org. Every value stands beside the text under a name. A whole number is one over there, too, and the numbers of a typed array are not. */
export interface GraphLine {
  rows(text: string, values: Readonly<Record<string, unknown>>, signal: AbortSignal, writes?: true): Promise<Array<Record<string, unknown>>>
}

/** A number of a vector has seven digits that say something. All that JSON would write is three times as long. */
export const numbers = (vector: ArrayLike<number>): number[] => Array.from(vector, (one) => Number(one.toPrecision(7)))

type Loose = Record<string, unknown>
export const loose = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const UUID = /^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/i

export const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : null)
export const numberOf = (value: unknown): number | null => {
  const read = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof read === 'number' && Number.isFinite(read) ? read : null
}
/** A list has to be there. `store`: its title. */
export function theList(value: unknown, store: string, what: string): unknown[] {
  if (Array.isArray(value)) return value
  throw new StoreProblem('strange', `The answer of ${store} has no ${what}.`)
}

/** What lies in something else gets a long name: `{ metadata: { source: 'a' } }` is `metadata.source`. A list stays a list. */
export function flat(value: unknown, before = '', into: Record<string, Json> = {}): Record<string, Json> {
  for (const [name, one] of Object.entries(loose(value))) {
    if (typeof one === 'object' && one !== null && !Array.isArray(one)) flat(one, `${before}${name}.`, into)
    else if (one !== undefined) into[before + name] = one as Json
  }
  return into
}

/** The names of all fields that have to come back, each once. */
export const wanted = ({ fields: { text, title, address, rights, date }, also, look }: IndexPlace): string[] => {
  const hidden = new Set(look.fields.filter(({ shows }) => !shows).map(({ name }) => name))
  return [...new Set([text, title, address, rights, date, ...also].filter((name): name is string => name !== undefined && !hidden.has(name)))]
}

export const fieldOf = ({ look, fields }: Pick<IndexPlace, 'look' | 'fields'>, which: keyof IndexFields): IndexField | null => look.fields.find(({ name }) => name === fields[which]) ?? null

/** From the ways in which stores write how near two vectors are. */
export const cosineFrom = {
  /** 0 is the same direction. */
  distance: (distance: number): number => 1 - distance,
  /** From 0 to 1, with 1 for the same direction. */
  half: (score: number): number => 2 * score - 1,
  /** The square of the way between two vectors with the length 1. */
  squared: (way: number): number => 1 - way / 2,
}
/** Of our own vectors, which all have the length 1. Someone else's can be longer, and then the number says nothing. */
export const inRange = (likeness: number): number | null => (Number.isFinite(likeness) && likeness >= -1.01 && likeness <= 1.01 ? Math.max(-1, Math.min(1, likeness)) : null)

/** For a filter that finds what an own index has for a version and a reader. */
export const mayRead = (readers: readonly string[] | null): string[] | null => (readers === null ? null : [...new Set([EVERYBODY, ...readers])])

/** A name that every store takes, with enough by chance in it that no other index has it. The shortest limit is the one of PostgreSQL: 63 letters. */
export function ownName({ names: { begins, between } }: Pick<OwnIndex<never>, 'names'>, { area, base, chance }: { area: string; base: string; chance: string }): string {
  // two dashes behind each other are refused by some
  const clean = (text: string, most: number): string => text.toLowerCase().replace(/[^a-z0-9]+/g, between).slice(0, most).replace(/^[-_]+|[-_]+$/g, '')
  return [begins, clean(area, 14), clean(base, 20), chance].filter((one) => one !== '').join(between)
}

/** The value of the field in each part, whatever is around it. */
export const sameKind = (values: readonly (string | number | boolean)[]): { texts: string[]; numbers: number[]; yes: boolean[] } => ({
  texts: values.filter((one) => typeof one === 'string'),
  numbers: values.filter((one) => typeof one === 'number'),
  yes: values.filter((one) => typeof one === 'boolean'),
})

/** What a field has, by what stands in it in one of the parts. */
export function kindOf(value: unknown): FieldKind {
  if (Array.isArray(value)) return listOf(value).every((one) => typeof one === 'string') ? 'texts' : 'other'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'yes'
  if (typeof value !== 'string') return 'unknown'
  return /^\d{4}-\d{2}-\d{2}([T ]|$)/.test(value) ? 'day' : 'text'
}

/**
 * Of a large index only the words that stand in few parts, which say the most: whoever has a common one beside them comes first all the same, because
 * the order is made once more from the text. With common words alone, all of them have to be there (`areAll`). None: no part has any.
 */
export function telling(counts: ReadonlyArray<{ word: string; fitting: number }>, most: number): { words: string[]; areAll: boolean } {
  const there = counts.filter(({ fitting }) => fitting > 0).sort((a, b) => a.fitting - b.fitting)
  let all = 0
  const few = there.filter(({ fitting }) => (all += fitting) <= most)
  return { words: (few.length > 0 ? few : there).map(({ word }) => word), areAll: few.length === 0 }
}
