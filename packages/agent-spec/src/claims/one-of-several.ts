/**
 * Three customers are called Anna Miller, and the agent takes the first (#2215). The answer of a search holds several records that fit just as well, and an
 * action names one of them. Whether that is the right one stands in the case or nowhere: a town in the letter, the address of its sender, the number of an
 * order. This finds such an action and what tells the records apart. It asks no model.
 *
 * It says nothing where it cannot tell: when an answer has no list of records in it, when nobody in the case has said the name, or when it is not kept any more.
 */
import { startOf } from '../cut/index.ts'
import type { Json } from '../schema/index.ts'
import { factsIn, isCurrency, isYear } from './facts.ts'

/** An answer of a system on which an action rests. */
export interface SearchedAnswer {
  /** What was asked. */
  input: Json
  output: Json
  /** The fields that tell a record of it from the others, as the package says it. */
  keys?: readonly string[]
  /** It was read with the access of a person, so what stands in it is for nobody else. */
  isTheirs?: boolean
}

export interface ChosenFrom {
  /** The input of the action. */
  input: Json
  /** Only these fields of it, when the others were chosen by nobody here. Left out: all. */
  fields?: readonly string[]
  /** In the order in which they were read. */
  answers: readonly SearchedAnswer[]
  /** What people have said in the case, each text by itself. */
  texts: readonly string[]
}

export interface RecordFound {
  /** What tells it from the others: its number, its address. */
  key: string
  /** What it is called, when the answer says it. */
  name: string | null
  /** What is another one at each of them, the most telling first. */
  values: Array<{ field: string; value: string | number }>
}
export interface OtherRecord extends RecordFound {
  /** What would stand in the action with this one, by the place in its input. Null: the answer does not hold all of it. */
  puts: Record<string, Json> | null
}

export interface OneOfSeveral {
  /** Where it stands in the input: `/customer_id`. */
  paths: string[]
  /** `name`: they have the name that the case says. `list`: they only stand in one list, such as the orders of a customer, and nobody has named one. */
  by: 'name' | 'list'
  /** The name, as it was looked for or as the record has it. Null with `list`. */
  name: string | null
  took: RecordFound
  /** Those for which most speaks come first. */
  others: OtherRecord[]
  /** So many more that are not in `others`. */
  more: number
  /** What the case says about it: something that only another one has, something of both, or nothing. */
  tells: 'other' | 'both' | 'nothing'
  /** The words of the case that speak for the first of `others`. */
  said?: string
  isTheirs: boolean
  /**
   * Nobody has seen the others: only one was asked for with this name, or the answer says that there are more than it holds. `others` is empty and `more` is 0
   * then, and that says nothing about how many there are.
   */
  isCut?: true
  /** Which of `answers` it stood in, and in which list of it: `customers`, or nothing when the answer is the list. */
  from: { answer: number; list: string }
}

const MOST_RECORDS = 200
/** So many of a list are told. With more of them nobody has chosen one of a few. */
const MOST_OF_A_LIST = 10
const MOST_SHOWN = 5
const MOST_VALUES = 5
const MOST_TEXT = 1_000_000

export const words = (name: string): string[] => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')
const setOf = (all: string): ReadonlySet<string> => new Set(all.split(' '))

/** The last word of a field that tells one record from the others. */
const KEYS = setOf('id ids key number no nr num code uuid guid email mail emailaddress sku iban bic handle login username phone mobile telephone tel ref reference sid gid nummer kennung numero identifier')
/** The last word of a field in which the name of something stands. */
const NAMES = setOf('name names firstname lastname surname forename fullname displayname nickname title subject label company customer client account contact person patient employee supplier vendor user guest tenant member product item article project firma kunde kundin kundenname nachname vorname bezeichnung titel lieferant artikel nom prenom societe nombre apellido apellidos empresa nome cognome sobrenome naam voornaam achternaam bedrijf imie nazwisko nazwa')
const PARTS_OF_A_NAME = setOf('firstname first lastname last surname forename vorname nachname prenom apellido apellidos cognome sobrenome voornaam achternaam imie nazwisko given family middle middlename')
/** What stands there says nothing about who is meant, also when a letter has the same word in it. */
const VAGUE = setOf('status state type kind stage priority category source url link href avatar photo picture version etag self object')
/** Fields of a question that say how many records are wanted, by their last word. */
const HOW_MANY = setOf('limit top max size count take results records rows hits')
/** Fields beside a list that say how many there are, and those that say that there are more. */
const IN_ALL = setOf('total totals totalcount totalsize totalresults totalrecords totalitems totalhits count found numfound hits matches resultcount recordcount gesamt anzahl')
const HAS_MORE = setOf('hasmore more hasnext hasnextpage incomplete truncated istruncated next nextpage nextcursor nextpagetoken nextpageurl nextlink nextrecordsurl continuation')
/** Fields of a question that say how much of an answer is wanted, and in which order. */
const HOW_MUCH = setOf('limit top max size take results records rows hits page offset cursor skip count sort order direction fields include expand select orderby')
/** What a person knows others by. */
const TELLING = ['email', 'mail', 'phone', 'mobile', 'city', 'town', 'ort', 'stadt', 'address', 'street', 'zip', 'postal', 'postcode', 'plz', 'birthday', 'birth', 'company', 'department', 'country', 'total', 'amount', 'date', 'created', 'status']

const MOST_KEPT = 5000
/**
 * What a program says about the name of a field, found out once for each name: an answer has few of them, and each one thousands of times, such as `left` for every word
 * on a page that was read from a picture.
 */
export function once<T>(work: (field: string) => T): (field: string) => T {
  const kept = new Map<string, T>()
  return (field) => {
    if (kept.has(field)) return kept.get(field)!
    const made = work(field)
    // some answers have a number for the name of each field
    if (kept.size >= MOST_KEPT) kept.clear()
    if (field.length <= 200) kept.set(field, made)
    return made
  }
}
export const wordsOf: (field: string) => readonly string[] = once(words)

export const lastWord = (field: string): string => wordsOf(field).at(-1) ?? ''
/** `customerName`: what stands there, several can have. */
export const isNameField = (field: string): boolean => NAMES.has(lastWord(field)) || (PARTS_OF_A_NAME.has(lastWord(field)) && wordsOf(field).length === 1)
const isKeyField = (field: string, keys: readonly string[]): boolean => KEYS.has(lastWord(field)) || keys.includes(field.slice(field.lastIndexOf('.') + 1))

const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u
/** "K-4711" and "0030c00001AbCdE", but no day and no amount. */
const looksLikeKey = (value: string): boolean => MAIL.test(value) || (/^(?=.*\d)[\p{L}\p{N}][\p{L}\p{N}\-_:/.#]{4,}$/u.test(value) && !/^\d{4}-\d{2}-\d{2}/u.test(value) && !/^\d+[.,]\d+$/u.test(value))

type Scalar = string | number
const isScalar = (value: unknown): value is Scalar => (typeof value === 'string' && value.trim() !== '') || typeof value === 'number'
const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
export const asWritten = (value: Scalar): string => String(value).trim().toLowerCase().replace(/^0+(?=\d)/u, '')

/** Text that a server of tools gives in the place of values. */
export function opened(value: Json): Json {
  if (typeof value !== 'string' || value.length > MOST_TEXT || !/^\s*[[{]/u.test(value)) return value
  try {
    return JSON.parse(value) as Json
  } catch {
    return value
  }
}

interface Leaf {
  path: string
  /** The name of the nearest field. */
  field: string
  value: Scalar
}
function leavesOf(value: Json, path = '', field = ''): Leaf[] {
  if (isScalar(value)) return [{ path, field, value }]
  if (Array.isArray(value)) return value.flatMap((one, at) => leavesOf(one, `${path}/${at}`, field))
  return isObject(value) ? Object.entries(value).flatMap(([name, one]) => leavesOf(one, `${path}/${name}`, name)) : []
}

// ── The records of an answer ───────────────────────────────────────────────────────────────────────────────────────────────

interface Row {
  /** Its values by their names, also of the objects inside of it: `address.city`. */
  fields: Map<string, Scalar>
  /** What stands in the lists inside of it, such as what was ordered. */
  inner: Array<{ field: string; value: Scalar }>
}

function rowOf(value: Record<string, Json>): Row {
  const row: Row = { fields: new Map(), inner: [] }
  const walk = (one: Record<string, Json>, before: string): void => {
    for (const [name, inside] of Object.entries(one)) {
      if (isScalar(inside)) row.fields.set(before + name, inside)
      else if (isObject(inside)) walk(inside, `${before}${name}.`)
      else if (Array.isArray(inside)) row.inner.push(...leavesOf(inside, '', name).map(({ field, value: leaf }) => ({ field, value: leaf })))
    }
  }
  walk(value, '')
  return row
}

interface List {
  /** The fields on the way to it. */
  place: string
  rows: Row[]
}

/** The only record of a list. */
interface Single extends Omit<List, 'rows'> {
  row: Row
  /** The answer says that there are more. */
  hasMore: boolean
}

/** Every list of an answer with one record in it. */
function singlesOf(answer: Json): Single[] {
  const singles: Single[] = []
  // whether it says more is asked where a list has one record: most of a long answer has none
  const walk = (given: Json, way: readonly string[], hasMore: () => boolean): void => {
    const value = opened(given)
    if (Array.isArray(value)) {
      const [one, ...rest] = value.filter(isObject)
      if (one && rest.length === 0) singles.push({ place: way.join('.'), row: rowOf(one), hasMore: hasMore() })
      for (const inside of value) walk(inside, way, () => false)
    } else if (isObject(value)) {
      const isMore = (): boolean => hasMore() || saysMore(value)
      for (const [name, one] of Object.entries(value)) walk(one, [...way, name], isMore)
    }
  }
  walk(answer, [], () => false)
  return singles
}

/** `{ total: 3, customers: […] }` and `{ data: […], paging: { next: "…" } }` with one record. */
function saysMore(beside: Record<string, Json>, isInside = false): boolean {
  return Object.entries(beside).some(([name, value]) => {
    const field = wordsOf(name).join('')
    // `@odata.nextLink`
    const isCalled = (names: ReadonlySet<string>): boolean => wordsOf(name).some((_, at, all) => names.has(all.slice(at).join('')))
    if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) return isCalled(IN_ALL) && Number(value) > 1
    if (isCalled(HAS_MORE)) return value === true || (typeof value === 'string' && value.trim() !== '') || isObject(value)
    return !isInside && isObject(value) && /^(?:meta|metadata|paging|pagination|page|pages|cursor|links|pageinfo|responsemetadata)$/.test(field) && saysMore(value, true)
  })
}

/** Every list of an answer with at least two records in it, however deep it lies. */
function listsOf(answer: Json): List[] {
  const lists: List[] = []
  const walk = (given: Json, way: readonly string[]): void => {
    const value = opened(given)
    if (Array.isArray(value)) {
      const records = value.filter(isObject)
      if (records.length > 1) lists.push({ place: way.join('.'), rows: records.map(rowOf) })
      for (const one of value) walk(one, way)
    } else if (isObject(value)) for (const [name, one] of Object.entries(value)) walk(one, [...way, name])
  }
  walk(answer, [])
  return lists
}

/** What an answer has is looked up once, and not for each value of an action and each look at it once more. */
interface Known {
  lists?: List[]
  singles?: Single[]
  says?: Said
}
const KNOWN = new WeakMap<SearchedAnswer, Known>()
function knownOf(answer: SearchedAnswer): Known {
  const known = KNOWN.get(answer) ?? {}
  KNOWN.set(answer, known)
  return known
}
const listsIn = (answer: SearchedAnswer): List[] => (knownOf(answer).lists ??= listsOf(answer.output))
const singlesIn = (answer: SearchedAnswer): Single[] => (knownOf(answer).singles ??= singlesOf(answer.output))

interface Member {
  key: string
  rows: Row[]
}

/** In which fields of a list each value stands, as it is written there. */
type Places = Map<string, Map<string, Scalar[]>>
const PLACES = new WeakMap<readonly Row[], Places>()
function placesIn(rows: readonly Row[]): Places {
  const known = PLACES.get(rows)
  if (known) return known
  const places: Places = new Map()
  for (const { fields } of rows) {
    for (const [field, one] of fields) {
      const written = asWritten(one)
      const at = places.get(written) ?? new Map<string, Scalar[]>()
      const same = at.get(field)
      if (!same) places.set(written, at.set(field, [one]))
      else if (!same.includes(one)) same.push(one)
    }
  }
  PLACES.set(rows, places)
  return places
}

interface Members {
  all: Member[]
  by: Map<string, Member>
}
const MEMBERS = new WeakMap<readonly Row[], Map<string, Members>>()
/** The records of a list by one of its fields. The same ones each time, so that what is found out about them is found out once. */
function membersBy(rows: readonly Row[], field: string): Members {
  const ofList = MEMBERS.get(rows) ?? new Map<string, Members>()
  MEMBERS.set(rows, ofList)
  const known = ofList.get(field)
  if (known) return known
  const by = new Map<string, Member>()
  for (const row of rows) {
    const own = row.fields.get(field)
    if (own === undefined) continue
    const member = by.get(asWritten(own))
    if (member) member.rows.push(row)
    else by.set(asWritten(own), { key: String(own), rows: [row] })
  }
  const members = { all: [...by.values()], by }
  ofList.set(field, members)
  return members
}

/** The records of a list by the field in which one of them has this value. Null: no field of the list tells its records apart and has it. */
function byKey(rows: readonly Row[], value: Scalar, keys: readonly string[]): { field: string; members: Member[]; mine: Member } | null {
  const wanted = asWritten(value)
  const fields = [...(placesIn(rows).get(wanted) ?? [])].flatMap(([field, all]) => (isKeyField(field, keys) || all.some((one) => looksLikeKey(String(one))) ? [field] : []))
  for (const field of fields.sort((a, b) => Number(isKeyField(b, keys)) - Number(isKeyField(a, keys)))) {
    const { all, by } = membersBy(rows, field)
    const mine = by.get(wanted)
    if (mine && all.length > 1 && all.length <= MOST_RECORDS) return { field, members: all, mine }
  }
  return null
}

// ── Names ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Müller", "Mueller" and "MULLER" are one name here. */
export const plain = (text: string): string[] =>
  // most of what a system answers is written with these letters alone, and there are thousands of them for one sentence
  /^\p{ASCII}*$/u.test(text) ? text.toLowerCase().replaceAll('ae', 'a').replaceAll('oe', 'o').replaceAll('ue', 'u').match(/[a-z0-9]+/gu) ?? [] : text.toLowerCase().replaceAll('ß', 'ss').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ae/gu, 'a').replace(/oe/gu, 'o').replace(/ue/gu, 'u').split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')

const OWN_NAMES = setOf('name title filename documentname')
/** What a record is called. Two files came with one mail, and its subject is the name of the mail: files have names of their own. */
function calledIn({ fields }: Row): Array<[field: string, name: string]> {
  const hasOwn = [...fields.keys()].some((field) => OWN_NAMES.has(wordsOf(field).join('')))
  return [...fields].flatMap(([field, value]) => (typeof value === 'string' && isNameField(field) && !(hasOwn && lastWord(field) === 'subject') ? [[field, value]] : []))
}

/** The names of a record: each by itself, and the first one with the last one. */
function namesOf({ rows }: Member): string[][] {
  const all = rows.flatMap((row) => {
    const names = calledIn(row)
    const parts = names.filter(([field]) => PARTS_OF_A_NAME.has(wordsOf(field).slice(-2)[0]!) || PARTS_OF_A_NAME.has(lastWord(field)))
    return [...names.map(([, value]) => value), ...(parts.length > 1 ? [parts.map(([, value]) => value).join(' ')] : [])]
  })
  return all.map(plain).filter((name) => name.length > 0 && name.length <= 12)
}

const holds = (name: readonly string[], part: readonly string[]): boolean => part.every((word) => name.includes(word))
/** 2: it is called so. 1: that is a part of what it is called. */
const fits = (names: ReadonlyArray<readonly string[]>, looked: readonly string[]): number => Math.max(0, ...names.map((name) => (holds(name, looked) ? (holds(looked, name) ? 2 : 1) : 0)))

/** Whether these words stand together in a text, also as "Miller, Anna". */
function standsIn(texts: ReadonlyArray<readonly string[]>, name: readonly string[]): boolean {
  const most = name.length + 2
  return texts.some((text) => text.some((word, at) => name.includes(word) && holds(text.slice(at, at + most), name)))
}

// ── What tells one from the others ────────────────────────────────────────────────────────────────────────────────────────

/** Something that stands in a text and in a record: as it is written in the text, and how much it says. */
interface Mark {
  written: string
  weight: 1 | 2
}
type Marks = Map<string, Mark>

/**
 * A town says something. A number, a day or an address says more. `isSaid`: somebody has written it, and there a short number without a currency can count
 * anything.
 */
export function marksIn(text: string, into: Marks = new Map(), { hasWords = true, isSaid = false } = {}): Marks {
  const add = (mark: string, written: string, weight: Mark['weight']): void => {
    if (!into.has(mark)) into.set(mark, { written, weight })
  }
  const addNumber = (digits: string, written: string, isAmount = false): void => {
    const short = digits.replace(/^0+/u, '')
    if (short !== '' && (!isSaid || isAmount || short.length >= 4)) add(`number ${short}`, written, 2)
    // "0170 123 45 67" and "+49 170 1234567"
    if (short.length >= 9) add(`ends ${short.slice(-8)}`, written, 2)
  }
  for (const fact of factsIn(text, { hasNames: false })) {
    const { kind, readings, text: written, unit, year } = fact
    if (kind === 'address' && written.includes('@')) for (const one of readings) add(`address ${one}`, written, 2)
    if (kind === 'date' && year !== undefined) for (const one of readings) add(`day ${year}-${one}`, written, 2)
    if (kind === 'number' && !isYear(fact)) for (const one of readings) addNumber(one, written, isCurrency(unit) || /[.,]\d{2}(?!\d)/u.test(written))
    if (kind === 'code') for (const one of readings) {
      const letters = one.replace(/\d+$/u, '')
      const digits = one.slice(letters.length)
      if (letters === '') addNumber(digits, written)
      else {
        add(`code ${letters.toLowerCase()}${digits.replace(/^0+(?=\d)/u, '')}`, written, 2)
        addNumber(digits, written)
      }
    }
  }
  // "K 4711"
  for (const [written, letters = '', digits = ''] of text.matchAll(/(?<![\p{L}\p{N}])(\p{Lu}{1,4})\s(\d{2,})(?![\p{L}\p{N}])/gu)) add(`code ${letters.toLowerCase()}${digits.replace(/^0+(?=\d)/u, '')}`, written, 2)
  if (hasWords) for (const [written] of text.matchAll(/\p{L}{3,}/gu)) for (const word of plain(written)) if (word.length > 2) add(`word ${word}`, written, 1)
  return into
}

/** Numbers that no program knows the form of: "cus_Nq1", or "12" where it was asked for. */
function keysAs(text: string, into: Marks, least: number): Marks {
  for (const [token] of text.matchAll(/\S+/gu)) {
    const key = asWritten(token.replace(/^[^\p{L}\p{N}+#]+|[^\p{L}\p{N}]+$/gu, ''))
    if (key.length >= least && !into.has(`key ${key}`)) into.set(`key ${key}`, { written: token, weight: /^\p{L}+$/u.test(key) ? 1 : 2 })
  }
  return into
}
/** What somebody has said. A short number by itself can count anything. */
const marksSaid = (text: string, into: Marks = new Map()): Marks => keysAs(text, marksIn(text, into, { isSaid: true }), 4)

function marksOf({ rows, key }: Member): Marks {
  const marks = keysAs(key, marksIn(key), 1)
  for (const { fields, inner } of rows) {
    for (const [field, value] of [...fields, ...inner.map((one) => [one.field, one.value] as const)]) {
      if (VAGUE.has(lastWord(field))) continue
      const text = String(value)
      // in a long text about somebody stand words of all kinds
      marksIn(text, marks, { hasWords: text.length <= 80 && plain(text).length <= 8 })
    }
  }
  return marks
}

/** What of each one no other one has. */
function ownOf(all: readonly Marks[]): Marks[] {
  const many = new Map<string, number>()
  for (const marks of all) for (const mark of marks.keys()) many.set(mark, (many.get(mark) ?? 0) + 1)
  return all.map((marks) => new Map([...marks].filter(([mark]) => many.get(mark) === 1)))
}

interface Speaks {
  weight: number
  written: string | null
}
/** The strongest of what the case says about one. */
function speaksFor(own: Marks, said: Marks): Speaks {
  let best: Speaks = { weight: 0, written: null }
  for (const mark of own.keys()) {
    const one = said.get(mark)
    if (one && one.weight > best.weight) best = { weight: one.weight, written: one.written }
  }
  return best
}

// ── The look ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const MOST_KEY = 320
/** What of an input can name a record. */
function keysIn({ input, fields }: ChosenFrom): Leaf[] {
  if (!isObject(input)) return []
  return Object.entries(input).filter(([name]) => fields === undefined || fields.includes(name)).flatMap(([name, value]) => leavesOf(value, `/${name}`, name))
    .filter(({ value }) => (typeof value === 'number' ? Number.isSafeInteger(value) : value.length <= MOST_KEY && !/\s/u.test(value.trim())))
}

/** Whether an action can name one of several. Only then it is worth it to fetch the answers and the texts of the case. */
export const canBeOneOf = (input: Json, fields?: readonly string[]): boolean => keysIn({ input, ...(fields && { fields }), answers: [], texts: [] }).length > 0

/** Whether a record of the input stood beside others in one of these answers. Only then it is worth it to fetch what was said in the case. */
export function standsBesideOthers(chosen: Omit<ChosenFrom, 'texts'>): boolean {
  const keys = keysIn({ ...chosen, texts: [] })
  return keys.length > 0 && chosen.answers.some((answer) => listsIn(answer).some(({ rows }) => keys.some(({ value }) => byKey(rows, value, answer.keys ?? []) !== null)) || keys.some(({ value }) => firstSeen(answer, value) !== null))
}

/** A moment by itself is when something came, and no word of a person. */
const withoutMoments = (text: string): string => text.split('\n').filter((line) => !ISO_MOMENT.test(line.trim())).join('\n')
/** The orders of one customer, the tickets of one person: something was asked with a number. */
const isOfOne = (input: Json): boolean => leavesOf(opened(input)).some(({ field, value }) => KEYS.has(lastWord(field)) || looksLikeKey(String(value)))

/** A record that was taken out of several, with the records themselves. */
interface Taken {
  one: Omit<OneOfSeveral, 'took' | 'others' | 'more'>
  /** By which field it was found. */
  field: string
  mine: Member
  others: Member[]
  /** Those that are another one at each of them. */
  fields: string[]
}

/** The records of an action that were taken out of several, with nothing in the case that says which. Each record once. */
export function oneOfSeveral(chosen: ChosenFrom): OneOfSeveral[] {
  const { answers } = chosen
  const keys = keysIn(chosen)
  if (keys.length === 0 || answers.length === 0) return []
  const texts = chosen.texts.map(withoutMoments)
  const byPeople = marksSaid(texts.join('\n'))
  const people = texts.map(plain)
  // who stands there with their number or their address is meant
  const open = keys.filter(({ value }) => speaksFor(keysAs(String(value), marksIn(String(value)), 1), byPeople).weight < 2)
  if (open.length === 0) return []
  const lists = answers.map(listsIn)
  const elsewhere: Looked['elsewhere'] = new Map()

  const found: Taken[] = []
  for (const leaf of open) {
    let taken: Taken | null = null
    let isSettled = false
    // what was read last says most, and a name says more than a list
    for (let at = answers.length - 1; at >= 0 && taken?.one.by !== 'name'; at--) {
      const here = lists[at]!.flatMap(({ place, rows }) => { const one = byKey(rows, leaf.value, answers[at]!.keys ?? []); return one ? [{ ...one, place }] : [] })[0]
      if (!here) continue
      const known = found.find(({ mine }) => mine.rows[0] === here.mine.rows[0])
      if (known) {
        known.one.paths.push(leaf.path)
        taken = null
        isSettled = true
        break
      }
      const look = lookAt({ answers, at, ...here, people, byPeople, elsewhere })
      if (look === 'clear') {
        taken = null
        isSettled = true
        break
      }
      if (look && (taken === null || look.one.by === 'name')) taken = look
    }
    if (!taken && !isSettled) {
      const first = theFirst(leaf.value, answers, people, byPeople)
      const known = first && found.find(({ one }) => one.isCut && one.from.answer === first.one.from.answer && one.from.list === first.one.from.list)
      if (known) known.one.paths.push(leaf.path)
      else taken = first
    }
    if (taken) found.push({ ...taken, one: { ...taken.one, paths: [leaf.path] } })
  }
  const valueAt = new Map(keys.map(({ path, value }) => [path, value]))
  // what else of this record stands in the action goes with it, also when the others have no such value
  const placed = new Set(found.flatMap(({ one }) => one.paths))
  for (const { one, mine } of found) one.paths.push(...keys.filter(({ path, value }) => !placed.has(path) && keyFieldOf(mine.rows[0]!, value) !== undefined).map(({ path }) => path))
  return found.map(({ one, field, mine, others, fields }) => ({
    ...one, took: shownOf(mine, fields), more: Math.max(0, others.length - MOST_SHOWN),
    others: others.slice(0, MOST_SHOWN).map((other) => ({ ...shownOf(other, fields), puts: putsOf(one.paths.map((path, index) => [path, valueAt.get(path)!, index === 0 ? field : undefined] as const), mine, other) })),
  }))
}

/** Whether somebody has asked for one record and no more. */
const asksForOne = (input: Json): boolean => leavesOf(opened(input)).some(({ field, value }) => HOW_MANY.has(lastWord(field)) && asWritten(value) === '1')

/** The only record of an answer that has this value, when it was asked for by a name alone. `isCut`: there can be others that nobody has seen. */
function firstSeen(answer: SearchedAnswer, value: Scalar): { field: string; place: string; mine: Member; isCut: boolean } | null {
  const { input, keys = [] } = answer
  const wanted = asWritten(value)
  for (const { row, place, hasMore } of singlesIn(answer)) {
    const field = [...row.fields].filter(([name, one]) => asWritten(one) === wanted && (isKeyField(name, keys) || looksLikeKey(String(one)))).map(([name]) => name).sort((a, b) => Number(isKeyField(b, keys)) - Number(isKeyField(a, keys)))[0]
    if (field === undefined) continue
    const mine = { key: String(row.fields.get(field)), rows: [row] }
    const asked = leavesOf(opened(input)).filter(({ field: name }) => !HOW_MUCH.has(lastWord(name)))
    if (asked.length > 0 && isOnlyByName(input, mine)) return { field, place, mine, isCut: hasMore || asksForOne(input) }
  }
  return null
}

/** The first one with this name, and nobody has looked whether there are others: as good as one of several, when nothing in the case says that it is this one. */
function theFirst(value: Scalar, answers: readonly SearchedAnswer[], people: readonly string[][], byPeople: Marks): Taken | null {
  const all = answers.map((answer) => firstSeen(answer, value))
  // another search for the name has shown that there is only this one
  const at = all.some((one) => one?.isCut === false) ? -1 : all.findLastIndex((one) => one?.isCut === true)
  const first = all[at]
  if (!first) return null
  const { field, place, mine } = first
  const names = namesOf(mine)
  const { said, saidWords } = saidElsewhere(answers, at, [mine], people, byPeople)
  const name = leavesOf(opened(answers[at]!.input)).flatMap(({ value: one }) => (typeof one === 'string' ? [one] : [])).find((one) => plain(one).join('').length > 2 && fits(names, plain(one)) > 0 && standsIn(saidWords, plain(one)))
  if (name === undefined) return null
  const own = new Map([...marksOf(mine)].filter(([mark]) => !names.some((words) => words.some((word) => mark === `word ${word}` || mark === `key ${word}`))))
  return speaksFor(own, said).weight > 0 ? null : { one: { paths: [], by: 'name', name, tells: 'nothing', isTheirs: answers[at]!.isTheirs === true, isCut: true, from: { answer: at, list: place } }, field, mine, others: [], fields: tellingFields([mine], field, true) }
}

/** In which field of a record this value stands, when it is one by which records are told apart. */
const keyFieldOf = ({ fields }: Row, value: Scalar): string | undefined => {
  const those = [...fields].filter(([field, own]) => asWritten(own) === asWritten(value) && (KEYS.has(lastWord(field)) || looksLikeKey(String(own)))).map(([field]) => field)
  return those.find((field) => KEYS.has(lastWord(field))) ?? those[0]
}

/** What stands in the action with another one of them: what was taken from the one comes from the same fields of the other. */
function putsOf(places: ReadonlyArray<readonly [path: string, value: Scalar, field: string | undefined]>, { rows: [mine] }: Member, { rows: [other] }: Member): Record<string, Json> | null {
  const puts: Record<string, Json> = {}
  for (const [path, value, field] of places) {
    const from = field ?? keyFieldOf(mine!, value)
    const its = from === undefined ? undefined : other!.fields.get(from)
    if (its === undefined || (typeof value === 'number' && typeof its !== 'number')) return null
    puts[path] = typeof value === 'string' ? String(its) : its
  }
  return puts
}

interface Looked {
  answers: readonly SearchedAnswer[]
  at: number
  place: string
  field: string
  members: Member[]
  mine: Member
  people: string[][]
  byPeople: Marks
  /** What the other answers say about these records, once it was looked up. */
  elsewhere: Map<readonly Member[], Elsewhere & { at: number }>
}

/** Nothing was asked but the name of this one. */
function isOnlyByName(input: Json, one: Member): boolean {
  const called = namesOf(one).flat()
  return leavesOf(opened(input)).every(({ field, value }) => HOW_MUCH.has(lastWord(field)) || (typeof value === 'string' && holds(called, plain(value))))
}

/** `clear`: the case says that it is this one. Null: nobody has chosen here. */
function lookAt({ answers, at, place, field, members, mine, people, byPeople, elsewhere }: Looked): Taken | 'clear' | null {
  const answer = answers[at]!
  const names = new Map(members.map((one) => [one, namesOf(one)]))
  const own = names.get(mine)!
  // each line of an order is one of the same lines
  if (elsewhere.get(members)?.at !== at) elsewhere.set(members, { at, ...saidElsewhere(answers, at, members, people, byPeople) })
  const { said, saidWords, more } = elsewhere.get(members)!

  // the names under which they were looked for, or that the record has, as far as somebody in the case has said them
  const asked = leavesOf(opened(answer.input)).flatMap(({ value }) => (typeof value === 'string' ? [value] : []))
  const called = mine.rows.flatMap((row) => calledIn(row).map(([, name]) => name))
  const looked = [...called, ...asked].map((text) => ({ text, name: plain(text) }))
    .filter(({ name }) => name.join('').length > 2 && name.length <= 12 && fits(own, name) > 0 && standsIn(saidWords, name))
  const by = looked.length === 0 ? 'list' : 'name'
  const same = by === 'list' ? members : members.filter((one) => looked.every(({ name }) => fits(names.get(one)!, name) >= fits(own, name)))
  if (by === 'list' && (same.length > MOST_OF_A_LIST || !isOfOne(answer.input))) return null
  if (same.length < 2) return 'clear'

  const marks = ownOf(same.map((one) => new Map([...marksOf(one), ...(more.get(one) ?? [])])))
  const speaks = new Map(same.map((one, index) => [one, speaksFor(marks[index]!, said)]))
  const isBetter = (one: Member): boolean => looked.some(({ name }) => fits(names.get(one)!, name) > fits(own, name))
  const others = same.filter((one) => one !== mine).map((one) => ({ one, ...speaks.get(one)!, isBetter: isBetter(one) })).sort((a, b) => b.weight - a.weight || Number(b.isBetter) - Number(a.isBetter))
  const first = others[0]!
  const { weight } = speaks.get(mine)!
  if (weight > first.weight) return 'clear'

  const isOther = first.weight > weight || (weight === 0 && first.isBetter)
  const name = looked.sort((a, b) => b.name.length - a.name.length)[0]?.text ?? null
  const written = first.written ?? (isOther ? name : null)
  return {
    one: { paths: [], by, name, tells: isOther ? 'other' : weight > 0 ? 'both' : 'nothing', ...(written !== null && { said: written }), isTheirs: answer.isTheirs === true, from: { answer: at, list: place } },
    field, mine, others: others.map(({ one }) => one), fields: tellingFields(same, field),
  }
}

interface Elsewhere {
  said: Marks
  saidWords: string[][]
  more: Map<Member, Marks>
}

/** What stands in an answer, as if somebody had said it. */
interface Said {
  values: ReadonlySet<string>
  marks: () => Marks
  /** What it says about a record, for which a short number counts too. */
  facts: () => Marks
  plainWords: () => string[]
}
function saidIn(answer: SearchedAnswer): Said {
  const known = knownOf(answer)
  if (known.says) return known.says
  const leaves = leavesOf(opened(answer.output))
  const text = withoutMoments(leaves.map(({ value }) => String(value)).join('\n'))
  let [marks, facts, words]: [Marks | null, Marks | null, string[] | null] = [null, null, null]
  return (known.says = { values: new Set(leaves.map(({ value }) => asWritten(value))), marks: () => (marks ??= marksSaid(text)), facts: () => (facts ??= marksIn(text)), plainWords: () => (words ??= plain(text)) })
}
/** What stands there already was said first. */
function addTo(into: Marks, more: Marks): Marks {
  for (const [mark, one] of more) if (!into.has(mark)) into.set(mark, one)
  return into
}

/**
 * What the other answers say. One that was asked with something of one of these records, which nobody in the case has said, only says more about that
 * record: whoever reads the orders of the Anna Miller in Hamburg hears of Hamburg again. Any other one speaks for itself, such as the ticket with the address
 * of its sender. One that holds several of them says nothing, and neither does a search for the name alone that gave the first of them.
 */
function saidElsewhere(answers: readonly SearchedAnswer[], at: number, members: readonly Member[], people: readonly string[][], byPeople: Marks): Elsewhere {
  const all = ownOf(members.map(marksOf))
  const ownBy = new Map(members.map((one, index) => [one, all[index]!]))
  const said: Marks = new Map(byPeople)
  const saidWords = [...people]
  const more = new Map<Member, Marks>()
  for (const [index, other] of answers.entries()) {
    if (index === at) continue
    const { values, marks, facts, plainWords } = saidIn(other)
    const inIt = members.filter((one) => values.has(asWritten(one.key)))
    if (inIt.length > 1 || inIt.some((one) => isOnlyByName(other.input, one))) continue
    const question = new Map<string, Mark>()
    for (const { value } of leavesOf(opened(other.input))) keysAs(String(value), marksIn(String(value), question), 1)
    for (const mark of said.keys()) question.delete(mark)
    const about = members.filter((one) => speaksFor(ownBy.get(one)!, question).weight > 0)
    if (about.length === 1) more.set(about[0]!, addTo(more.get(about[0]!) ?? new Map(), facts()))
    if (about.length > 0) continue
    addTo(said, marks())
    saidWords.push(plainWords())
  }
  return { said, saidWords, more }
}

/** The fields that are not the same at all of them, those by which people know others first. */
function tellingFields(members: readonly Member[], key: string, areAll = false): string[] {
  const all = new Map<string, Set<string>>()
  const many = new Map<string, number>()
  for (const { rows } of members) {
    for (const [field, value] of rows[0]!.fields) {
      if (String(value).length > 80) continue
      all.set(field, (all.get(field) ?? new Set()).add(asWritten(value)))
      many.set(field, (many.get(field) ?? 0) + 1)
    }
  }
  const placeOf = (field: string): number => {
    const at = TELLING.findIndex((word) => words(field).includes(word))
    return isNameField(field) ? -1 : at === -1 ? TELLING.length : at
  }
  return [...all].filter(([field, values]) => field !== key && (areAll || values.size > 1 || many.get(field)! < members.length)).map(([field]) => field).sort((a, b) => placeOf(a) - placeOf(b)).slice(0, MOST_VALUES)
}

function shownOf({ key, rows }: Member, fields: readonly string[]): RecordFound {
  const [{ fields: values }] = rows as [Row]
  const names = [...values].filter(([field, value]) => typeof value === 'string' && isNameField(field))
  const parts = names.filter(([field]) => PARTS_OF_A_NAME.has(lastWord(field)))
  const name = parts.length > 1 ? parts.map(([, value]) => value).join(' ') : names[0]?.[1]
  return { key, name: name === undefined ? null : startOf(String(name), 200), values: fields.flatMap((field) => (values.has(field) ? [{ field, value: values.get(field)! }] : [])) }
}
