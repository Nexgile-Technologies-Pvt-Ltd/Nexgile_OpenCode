/**
 * What the functions for Notion share: how it is asked, its numbers, people, the fields of its databases and their values, pages in our words, and how
 * something that we have made is found again.
 */
import { inlineOf, partOf as markOf, plainOf, type Block } from '@nexgile/agent-spec/text-tree'
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { attemptAt, beforeIn, CLOCKS_MS, filled, inAnswer, isNotThere, isText } from '../common.ts'
import { type FieldType, type RecordField, type RecordKind, writtenFields } from '../fields.ts'
import type { AskedAnswer, AskHow, FieldReader, FunctionParts } from '../index.ts'
import { fileNameIn, inlineFrom, type NotionThere, plainFrom, readNotion, richFrom, whoIn, withoutSignature, writeNotion } from '../texts/notion.ts'
import { LETTERS_ONLY, markdownOf, meantTree } from '../texts/there.ts'

export type Asks = Pick<FunctionParts, 'ask'>

/** "page_size: maximum 100" */
const PER_PAGE = 100
/** Pages of 100, for whatever is read whole. */
const MOST_PAGES = 100
/** For the names of people: each costs a request. */
const MOST_NAMES = 25
/** A page gives up to 25 references of a field, and only a relation says that there are more. */
const MOST_REFERENCES = 25
/** "20 MB" with one request, and more of them only for whoever pays for Notion. */
export const MOST_SENT = 20 * 1024 * 1024
const MINUTE_MS = 60_000
/** Files of a workspace lie in the first one, and those of other days in the second one. */
const FILE_HOSTS = [['space-files', /^https:\/\/[a-z0-9-]+\.s3\.us-west-2\.amazonaws\.com\//], ['files', /^https:\/\/s3\.us-west-2\.amazonaws\.com\//]] as const

export const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
export const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
/** Null: the answer comes without it. */
export const idOf = (one: Json | undefined): string | null => filled`${partOf(one, 'id')}`
/** `what`: "the number of the page". */
export const itsId = (one: Json | undefined, what: string): string => inAnswer(idOf(one), what)
export const pageId = (page: JsonObject): string => itsId(page, 'the number of a page')
export const sourceId = (source: JsonObject): string => itsId(source, 'the number of the database')
export const columnId = (prop: JsonObject): string => itsId(prop, 'the number of a column')
/** The numbers of these. One that comes without it is not in the list. */
export const idsOf = (all: readonly JsonObject[]): string[] => all.map(idOf).filter(isText)
export const namesIn = (all: readonly JsonObject[]): string[] => all.map(({ name }) => name).filter(isText)
export const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
export const isLike = (one: Json | undefined, name: string): boolean => isText(one) && one.trim().toLowerCase() === name.trim().toLowerCase()
export const msOf = (value: Json | undefined): number => Date.parse(String(value))
export const minuteOf = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS

// ── Asking ────────────────────────────────────────────────────────────────────

interface Place { path: string; values?: JsonObject }
export function get({ ask }: Asks, { path, values = {} }: Place, query: Readonly<Record<string, Json | undefined>> = {}, how: AskHow = {}): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', path, query: Object.fromEntries(given.map(([name], index) => [name, `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.map(([, value], index) => [`q${index}`, value as Json])) }, how)
}
/** Whole, because a null in it empties something, and a value of its own that is null would be left out. */
export const post = ({ ask }: Asks, { path, values = {} }: Place, data: JsonObject, query?: Record<string, Json>, how: AskHow = {}): Promise<AskedAnswer> =>
  ask({ method: 'POST', path, ...(query && { query: Object.fromEntries(Object.keys(query).map((name) => [name, `\${input.${name}}`])) }), body: '${input.data}' }, { ...values, ...query, data }, how)
export const patch = async ({ ask }: Asks, { path, values = {} }: Place, data: JsonObject): Promise<JsonObject> => one(await ask({ method: 'PATCH', path, body: '${input.data}' }, { ...values, data }))
export function one({ value }: AskedAnswer): JsonObject {
  if (!isObject(value)) throw new TypeError('Notion gave no record.')
  return value
}
/** All entries of a list, page by page, or as many as somebody wants. `ask`: one page of it, from where the last one ended. */
export async function listed(ask: (from: Json) => Promise<AskedAnswer>, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: { most?: number; isWanted?(one: JsonObject): boolean; onCut?(): void } = {}): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (let from: Json = null, page = 1; ; page++) {
    const { value } = await ask(from)
    const found = partOf(value, 'results')
    if (!Array.isArray(found)) throw new TypeError('Notion gave no list.')
    all.push(...(found as JsonObject[]).filter(isWanted))
    from = partOf(value, 'next_cursor')
    if (partOf(value, 'has_more') !== true || !isText(from) || all.length >= most) return all
    if (page === MOST_PAGES) {
      onCut?.()
      return all
    }
  }
}
export const pagesOf = (parts: Asks, place: Place, query: Record<string, Json> = {}, how?: Parameters<typeof listed>[1]): Promise<JsonObject[]> => listed((from) => get(parts, place, { ...query, page_size: PER_PAGE, start_cursor: from }), how)
/** A question, although Notion takes it with POST. */
const ASKS: AskHow = { prepares: true, mayRepeat: true }
export const foundBy = (parts: Asks, place: Place, data: JsonObject, how?: Parameters<typeof listed>[1], query?: Record<string, Json>): Promise<JsonObject[]> => listed((from) => post(parts, place, { ...data, page_size: PER_PAGE, ...(from !== null && { start_cursor: from }) }, query, ASKS), how)

const codeOf = (error: unknown): string | null => (error instanceof Error && 'code' in error ? String(error.code) : null)
/** Null: it is not there, or the account may not see it. Everything else goes on. */
export async function maybe<T>(ask: () => Promise<T>, isNothing: (error: unknown) => boolean = isNotThere): Promise<T | null> {
  try {
    return await ask()
  } catch (error) {
    if (isNothing(error)) return null
    throw error
  }
}

// ── Numbers ───────────────────────────────────────────────────────────────────

export const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
export const dashed = (id: string): string => id.replaceAll('-', '').toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
const OF_NOTION = /^(?:[\w-]+\.)*notion\.(?:so|com|site)$/i
/** Of what the address of a page shows: a page that is open beside a database stands in "p", and the number is the end of the path elsewhere. */
export function numberIn(given: string): string | null {
  if (UUID.test(given)) return dashed(given)
  const url = URL.canParse(given) ? new URL(given) : null
  if (!url || !OF_NOTION.test(url.hostname)) return null
  const found = [url.searchParams.get('p') ?? '', /([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.exec(url.pathname)?.[1] ?? ''].find((each) => UUID.test(each))
  return found === undefined ? null : dashed(found)
}
export function pageIn(input: JsonObject, field = 'page'): string {
  const found = numberIn(isText(input[field]) ? input[field].trim() : '')
  if (found === null) throw new BadInput(`"${field}" has to be the number of a page, such as 1f3a5d10-7b2c-80d1-9e4f-0a1b2c3d4e5f, or its address.`)
  return found
}
/** The address of a database has another number than its table has. */
export interface Named { id: string; isAddress: boolean }
export function databaseNamed(given: string): Named | null {
  const id = numberIn(given.trim())
  return id === null ? null : { id, isAddress: !UUID.test(given.trim()) }
}
export function databaseIn(input: JsonObject, field = 'database'): Named {
  const found = isText(input[field]) ? databaseNamed(input[field]) : null
  if (found === null) throw new BadInput(`"${field}" has to be the number of a database, as "find-databases" gives it, or its address.`)
  return found
}
/** The database with its fields. `write`: how the number goes into the address. */
export async function sourceAt(parts: Asks, { id, isAddress }: Named, write: (id: string) => string = (same) => same): Promise<JsonObject> {
  const sources = isAddress ? list<JsonObject>(partOf((await get(parts, { path: '/databases/{database}', values: { database: write(id) } })).value, 'data_sources')) : [{ id }]
  if (sources.length === 0) throw new BadInput('This database shows the table of another one. Give the number or the address of that one.')
  if (sources.length > 1) throw new BadInput(`This database has more than one table. Give the number of the one that you mean: ${sources.map((each) => filled`"${each.name}" is ${idOf(each)}` ?? idOf(each)).filter(isText).join(', ')}.`)
  const found = one(await get(parts, { path: '/data_sources/{source}', values: { source: write(itsId(sources[0], 'the number of its table')) } }))
  if (!isText(found.id) || !isObject(found.properties)) throw new TypeError('Notion gave a database without fields.')
  return found
}

// ── People ────────────────────────────────────────────────────────────────────

export interface Person { id: string | null; name: string | null; mail: string | null }
export const personFrom = (user: JsonObject): Person => ({ id: idOf(user), name: isText(user.name) ? user.name : null, mail: isText(partOf(user.person, 'email')) ? String(partOf(user.person, 'email')) : null })
export const calledAs = ({ id, name, mail }: Person): string => mail ?? name ?? id ?? ''
/** Whom an answer names only by number. Without the right to see people, the number has to do. */
export async function peopleBy(parts: Asks, ids: Iterable<string>): Promise<Map<string, Person>> {
  const known = new Map<string, Person>()
  for (const id of [...new Set(ids)].slice(0, MOST_NAMES)) {
    const { value } = await get(parts, { path: '/users/{user}', values: { user: id } }, {}, { takes: [403, 404] })
    if (idOf(value) === id) known.set(id, personFrom(value as JsonObject))
  }
  return known
}
export const namesOf = (people: ReadonlyMap<string, Person>): Map<string, string> => new Map([...people].flatMap(([id, { name, mail }]) => (name ?? mail) === null ? [] : [[id, (name ?? mail)!]]))
/** The numbers under which our account stands at what it has made: a token of a person can write as that person. */
export async function ourselves(parts: Asks): Promise<Set<string>> {
  const me = one(await get(parts, { path: '/users/me' }))
  const owner = partOf(partOf(me.bot, 'owner'), 'user')
  return new Set([inAnswer(idOf(me), 'the number of our own account'), idOf(owner)].filter(isText))
}
/** Finds people by what somebody calls them. Everybody is asked for once, and only when a number does not say it. */
export class Everybody {
  private all: Promise<Person[]> | null = null
  constructor(private readonly parts: Asks) {}
  private async list(): Promise<Person[]> {
    const found = await maybe(() => pagesOf(this.parts, { path: '/users' }), (error) => codeOf(error) === 'not_allowed')
    if (found === null) throw new BadInput('This account may not see who is in Notion: a personal access token never may, and a connection needs the right to read users. Name people by their numbers, as they stand in the fields of a row, or as "me".')
    return found.filter((user) => user.type !== 'bot').map(personFrom)
  }
  async number(value: string): Promise<string> {
    const name = value.trim().replace(/^@/, '')
    if (UUID.test(name)) return dashed(name)
    if (name === 'me') {
      const [me, owner] = [...(await ourselves(this.parts))]
      return owner ?? me!
    }
    const all = await (this.all ??= this.list())
    const same = all.filter(({ mail }) => isLike(mail, name))
    const found = same.length > 0 ? same : all.filter((each) => isLike(each.name, name))
    if (found.length === 1) return inAnswer(found[0]!.id, 'the number of a person')
    if (found.length > 1) throw new BadInput(`There is more than one "${name}" in Notion. Give the mail address: ${named(found.map(calledAs))}.`)
    throw new BadInput(`Nobody "${name}" is in Notion. There is ${named(all.map(calledAs))}.`)
  }
}
/** The number of everybody whom these texts name. */
export async function namedBy(everybody: Everybody, blocks: readonly Block[]): Promise<Map<string, string>> {
  const numbers = new Map<string, string>()
  for (const piece of inlineOf(blocks)) if (piece.kind === 'mention' && !numbers.has(piece.id)) numbers.set(piece.id, await everybody.number(piece.id))
  return numbers
}

// ── Fields of the company ─────────────────────────────────────────────────────

const TYPES: Readonly<Record<string, FieldType>> = {
  rich_text: 'text', number: 'decimal', select: 'choice', status: 'choice', multi_select: 'choices', checkbox: 'boolean', url: 'text', email: 'text', phone_number: 'text',
  // a day, a time, or from one to another; and more than one person or page
  date: 'text', people: 'text', relation: 'text',
  // only Notion writes these
  files: 'text', formula: 'text', rollup: 'text', unique_id: 'text', created_by: 'text', last_edited_by: 'text', created_time: 'date-time', last_edited_time: 'date-time', verification: 'text', place: 'text',
}
export const WRITTEN: ReadonlySet<string> = new Set(['rich_text', 'number', 'select', 'status', 'multi_select', 'checkbox', 'url', 'email', 'phone_number', 'date', 'people', 'relation'])
const ABOUT: Readonly<Record<string, string>> = {
  date: 'A day such as 2027-04-30, a time with its zone such as 2027-04-30T09:00:00Z, or two of them with "/" between them: from and until.',
  people: 'Mail addresses or numbers of people, with a comma between them, or "me".',
  relation: 'Numbers or addresses of pages, with a comma between them.',
  rich_text: 'Markdown in a line: bold, links, code and people. It has no lists and tables.',
}
/** "URL: 2000 characters. Email: 200. Phone number: 200." */
const LENGTHS: Readonly<Record<string, number>> = { url: 2_000, email: 200, phone_number: 200 }
export const optionsOf = (prop: JsonObject): string[] => namesIn(list(partOf(prop[String(prop.type)], 'options')))
/** What a field of ours is over there: its kind and its number. What the answer comes without is empty in it. */
const keyOf = (prop: JsonObject): string => `${isText(prop.type) ? prop.type : ''} ${idOf(prop) ?? ''}`
export const thereOf = (key: string): { type: string; id: string } => { const at = key.indexOf(' '); return { type: key.slice(0, at), id: key.slice(at + 1) } }
export const numberOf = ({ name, key }: Pick<RecordField, 'name' | 'key'>): string => inAnswer(thereOf(key!).id, `the number of the field "${name}"`)
export const titleOf = (source: JsonObject): string => plainFrom(source.title)

export function kindFrom(source: JsonObject): RecordKind {
  const taken = new Set<string>()
  const props = Object.entries(source.properties as Record<string, JsonObject>).map(([name, prop]): JsonObject => ({ name, ...prop }))
  const fields = props.filter(({ type }) => type !== 'title').map((prop): RecordField => {
    const [type, plain] = [String(prop.type), fieldNameOf(String(prop.name))]
    let name = plain
    // two names that differ only in signs which a package cannot write
    for (let again = 1; taken.has(name); again++) name = again === 1 ? `${plain}_${type}` : `${plain}_${again}`
    taken.add(name)
    const [ours, choices, about] = [TYPES[type] ?? 'other', optionsOf(prop), [isText(prop.description) ? prop.description : '', ABOUT[type] ?? ''].filter((text) => text !== '').join(' ')]
    return {
      name, key: keyOf(prop), title: String(prop.name), type: ours, ...((ours === 'choice' || ours === 'choices') && { choices: choices.map((choice) => ({ value: choice, title: choice })) }),
      ...(LENGTHS[type] !== undefined && { most: LENGTHS[type] }), ...(!WRITTEN.has(type) && { isFixed: true as const }), ...(about !== '' && { about }),
    }
  })
  return { kind: itsId(source, 'the number of the database'), title: titleOf(source), called: String(props.find(({ type }) => type === 'title')?.name ?? 'title'), fields }
}
export const DATABASES = { filter: { property: 'object', value: 'data_source' } } as const
/** Notion takes a number with and without dashes. */
const bare = (id: string): string => id.replaceAll('-', '')
/** Every database has fields of its own, so each is a kind of record. */
export const FIELDS: FieldReader = {
  async kinds({ ask }) {
    const parts = { ask: ask as FunctionParts['ask'] }
    const found = await foundBy(parts, { path: '/search' }, { ...DATABASES, sort: { timestamp: 'last_edited_time', direction: 'ascending' } })
    return found.map((source) => ({ kind: itsId(source, 'the number of a database'), title: titleOf(source) }))
  },
  async of(kind, { ask }) {
    const named = databaseNamed(kind)
    if (named === null) return null
    const found = await maybe(() => sourceAt({ ask: ask as FunctionParts['ask'] }, named, bare))
    return found && kindFrom(found)
  },
}
/** The database that the input names, with the fields that somebody needs. */
export const databaseOf = ({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>, names: readonly string[]): Promise<RecordKind> => { databaseIn(input); return fields(String(input.database), names) }

/** The value of a field, whole: a page gives up to 25 references of it. */
export async function wholeOf(parts: Asks, page: string, prop: JsonObject): Promise<Json> {
  const type = String(prop.type)
  const value = prop[type] ?? null
  const isCut = prop.has_more === true || (['people', 'rich_text', 'title'].includes(type) && list<JsonObject>(value).filter((each) => type === 'people' || each.type === 'mention').length >= MOST_REFERENCES)
  if (!isCut) return value
  const items = await pagesOf(parts, { path: '/pages/{page}/properties/{field}', values: { page, field: decodedId(itsId(prop, 'the number of a field')) } })
  return items.map((item) => item[type] ?? null)
}
/** The number of a field comes with signs such as "%3B", which stand for one sign each. */
function decodedId(id: string): string {
  try {
    return decodeURIComponent(id)
  } catch {
    return id
  }
}
export const dateFrom = (value: Json): string | null => { const [start, end] = [partOf(value, 'start'), partOf(value, 'end')]; return start === null ? null : end === null ? String(start) : `${String(start)}/${String(end)}` }
export function valueOf(type: string, value: Json, people: ReadonlyMap<string, Person>): Json {
  if (value === null) return null
  switch (type) {
    case 'rich_text': { const text = markdownOf([{ kind: 'paragraph', inside: inlineFrom(value, namesOf(people)) }]); return text === '' ? null : text }
    case 'number': return String(value)
    case 'select':
    case 'status': return partOf(value, 'name')
    case 'multi_select': return namesIn(list(value))
    case 'checkbox': return value === true
    case 'date': return dateFrom(value)
    case 'people': return list<JsonObject>(value).map((each) => calledAs(people.get(idOf(each) ?? '') ?? personFrom(each))).join(', ') || null
    case 'created_by':
    case 'last_edited_by': return calledAs(people.get(idOf(value) ?? '') ?? personFrom(value as JsonObject)) || null
    case 'relation': return list<JsonObject>(value).map(idOf).filter(isText).join(', ') || null
    case 'files': return namesIn(list(value)).join(', ') || null
    case 'unique_id': return partOf(value, 'number') === null ? null : `${isText(partOf(value, 'prefix')) ? `${String(partOf(value, 'prefix'))}-` : ''}${String(partOf(value, 'number'))}`
    case 'formula':
    case 'rollup': {
      const [kind, inside] = [String(partOf(value, 'type')), partOf(value, String(partOf(value, 'type')))]
      if (inside === null) return null
      if (kind === 'date') return dateFrom(inside)
      return kind === 'array' ? list<JsonObject>(inside).map((each) => String(asWords(valueOf(String(each.type), each[String(each.type)] ?? null, people)))).filter((text) => text !== '').join(', ') || null : String(inside)
    }
    case 'verification': return partOf(value, 'state')
    case 'place': return partOf(value, 'address') ?? partOf(value, 'name')
    case 'title': return plainFrom(value)
    default: return typeof value === 'string' ? value : null
  }
}
const asWords = (value: Json): string => (value === null ? '' : Array.isArray(value) ? value.join(', ') : String(value))
export const idsIn = (type: string, value: Json): string[] =>
  type === 'people' ? list<JsonObject>(value).filter((each) => !isText(each.name)).map(idOf).filter(isText) : type === 'created_by' || type === 'last_edited_by' ? (isText(partOf(value, 'name')) ? [] : [idOf(value)].filter(isText))
    : type === 'rich_text' ? list<JsonObject>(value).flatMap((each) => (isObject(partOf(each.mention, 'user')) ? [idOf(partOf(each.mention, 'user'))].filter(isText) : [])) : []
export const propOf = (page: JsonObject, id: string): JsonObject | undefined => Object.values(page.properties as Record<string, JsonObject>).find((prop) => idOf(prop) === id)

/** The wanted fields of these pages, by our names. */
export async function moreOf(parts: Asks, pages: readonly JsonObject[], own: readonly RecordField[]): Promise<JsonObject[]> {
  const read: Array<Array<[name: string, type: string, value: Json]>> = []
  for (const page of pages) {
    const values: Array<[string, string, Json]> = []
    for (const field of own) {
      const { name } = field
      const prop = propOf(page, numberOf(field))
      if (prop) values.push([name, String(prop.type), await wholeOf(parts, pageId(page), prop)])
    }
    read.push(values)
  }
  const people = await peopleBy(parts, read.flat().flatMap(([, type, value]) => idsIn(type, value)))
  return read.map((values) => Object.fromEntries(values.map(([name, type, value]) => [name, valueOf(type, value, people)])))
}

const DAY = String.raw`\d{4}-\d\d-\d\d`
const TIME = String.raw`${DAY}T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)`
/** A 30th of February is no day, although some programs read it as one of March. */
const isDay = (text: string): boolean => { const day = Date.parse(`${text}T00:00:00Z`); return !Number.isNaN(day) && new Date(day).toISOString().startsWith(text) }
export const isTimeOf = (text: string): boolean => new RegExp(`^(?:${DAY}|${TIME})$`).test(text) && !Number.isNaN(Date.parse(text)) && isDay(text.slice(0, 10))
export function dateFor(name: string, text: string): JsonObject {
  const [start = '', end, ...more] = text.split('/').map((each) => each.trim())
  if (more.length > 0 || !isTimeOf(start) || (end !== undefined && !isTimeOf(end))) throw new BadInput(`"${name}" has to be ${ABOUT.date!.replace(/^A/, 'a').replace(/\.$/, '')}.`)
  if (end !== undefined && start.includes('T') !== end.includes('T')) throw new BadInput(`"${name}" needs two days or two times, and not one of each.`)
  if (end !== undefined && Date.parse(end) < Date.parse(start)) throw new BadInput(`"${name}" ends before it begins.`)
  return { start, end: end ?? null }
}
export const piecesOf = (text: string): string[] => text.split(/[,;\n]/).map((each) => each.trim()).filter((each) => each !== '')
function numbersOfPages(name: string, text: string): string[] {
  return piecesOf(text).map((each) => {
    const id = numberIn(each)
    if (id === null) throw new BadInput(`"${name}" takes numbers or addresses of pages, with a comma between them.`)
    return id
  })
}

export interface Written { field: RecordField; type: string; id: string; value: Json }
/** The values of "more" as somebody wrote them, held against the fields of the database before anything else is asked. */
export function checkedMore({ input }: Pick<FunctionParts, 'input'>, kind: RecordKind, isNew: boolean): Written[] {
  const more = isObject(input.more) ? input.more : {}
  const written = writtenFields(kind, more, { isNew })
  return Object.keys(more).flatMap((name) => {
    const field = kind.fields.find((each) => each.name === name)!
    const { type, id } = { ...thereOf(field.key!), id: numberOf(field) }
    const value = written[field.key!]!
    // a state is never empty: Notion puts its first one there, and nobody would know which
    if (type === 'status' && isNothing(value)) {
      if (isNew) return []
      throw new BadInput(`"${name}" is never empty. There is ${named((field.choices ?? []).map((choice) => choice.value))}.`)
    }
    if (type === 'date' && isText(value)) dateFor(name, value)
    if (type === 'relation' && isText(value)) numbersOfPages(name, value)
    return [{ field, type, id, value }]
  })
}
export const isNothing = (value: Json): boolean => value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
/** The same value as Notion wants it. */
async function valueFor(everybody: Everybody, { field: { name }, type, value }: Written): Promise<JsonObject> {
  if (type === 'checkbox') return { checkbox: value === true }
  // "To clear …, set the value to null", or to an empty list
  if (isNothing(value)) return { [type]: ['rich_text', 'multi_select', 'people', 'relation'].includes(type) ? [] : null }
  switch (type) {
    case 'rich_text': { const blocks = meantTree(String(value), LETTERS_ONLY); return { rich_text: richFrom(blocks, await namedBy(everybody, blocks)) } }
    case 'select':
    case 'status': return { [type]: { name: value } }
    case 'multi_select': return { multi_select: list<Json>(value).map((each) => ({ name: each })) }
    case 'date': return { date: dateFor(name, String(value)) }
    case 'people': { const ids: string[] = []; for (const each of piecesOf(String(value))) ids.push(await everybody.number(each)); return { people: [...new Set(ids)].map((id) => ({ object: 'user', id })) } }
    case 'relation': return { relation: numbersOfPages(name, String(value)).map((id) => ({ id })) }
    default: return { [type]: value }
  }
}
export async function propertiesFor(everybody: Everybody, written: readonly Written[]): Promise<JsonObject> {
  const properties: JsonObject = {}
  for (const each of written) properties[each.id] = await valueFor(everybody, each)
  return properties
}
/** Notion makes a choice that it does not know, and then a slip of the pen, or a choice that was taken away, stands there for everybody. */
export function checkChoices(source: JsonObject, written: readonly Written[]): void {
  for (const { field: { name }, type, id, value } of written) {
    if (!['select', 'status', 'multi_select'].includes(type) || isNothing(value)) continue
    const prop = Object.values(source.properties as Record<string, JsonObject>).find((each) => idOf(each) === id)
    const [there, asked] = [prop ? optionsOf(prop) : [], Array.isArray(value) ? value : [value]]
    if (!asked.every((each) => there.includes(String(each)))) throw new BadInput(`"${name}" has no such choice any more. There is ${named(there)}.`)
  }
}
export const hasChoice = (written: readonly Written[]): boolean => written.some(({ type, value }) => ['select', 'status', 'multi_select'].includes(type) && !isNothing(value))
export const lettersIn = (value: Json): string => JSON.stringify(list<JsonObject>(value).map((each) => (isObject(each.mention) ? idOf(partOf(each.mention, 'user')) : (partOf(each.text, 'content') ?? each.plain_text ?? ''))).join(''))
/** Whether the page has this value now. `asked`: as it was sent. */
export function isAs(type: string, there: Json, asked: Json): boolean {
  if (isNothing(asked) || isNothing(there)) return isNothing(asked) === isNothing(there)
  switch (type) {
    case 'rich_text':
    case 'title': return lettersIn(there) === lettersIn(asked)
    case 'select':
    case 'status': return partOf(there, 'name') === partOf(asked, 'name')
    case 'date': return (['start', 'end'] as const).every((end) => { const [a, b] = [partOf(there, end), partOf(asked, end)]; return a === b || (a !== null && b !== null && String(a).includes('T') === String(b).includes('T') && msOf(a) === msOf(b)) })
    case 'multi_select':
    case 'people':
    case 'relation': { const by = type === 'multi_select' ? 'name' : 'id'; const of = (value: Json) => list<JsonObject>(value).map((each) => String(each[by])).sort().join(); return of(there) === of(asked) }
    case 'number': return Number(there) === Number(asked)
    default: return there === asked
  }
}
export async function areAs(parts: Asks, page: JsonObject, asked: JsonObject): Promise<boolean> {
  for (const [id, value] of Object.entries(asked)) {
    const prop = propOf(page, id)
    if (!prop || !isAs(String(prop.type), await wholeOf(parts, pageId(page), prop), partOf(value, String(prop.type)))) return false
  }
  return true
}

// ── Pages in our words ────────────────────────────────────────────────────────

export const pageTitle = (page: JsonObject): string => plainFrom(Object.values(page.properties as Record<string, JsonObject>).find((prop) => prop.type === 'title')?.title)
export async function pageAt(parts: Asks, page: string): Promise<JsonObject> {
  const found = one(await get(parts, { path: '/pages/{page}', values: { page } }))
  if (!isText(found.id) || !isObject(found.properties) || !isText(found.last_edited_time)) throw new TypeError('Notion gave a page without its fields.')
  return found
}
export interface Text { markdown: string; isCut: boolean }
export async function textAt(parts: Asks, page: string): Promise<Text> {
  const found = one(await get(parts, { path: '/pages/{page}/markdown', values: { page } }))
  if (typeof found.markdown !== 'string') throw new TypeError('Notion gave a page without a text.')
  return { markdown: found.markdown, isCut: found.truncated === true }
}
/** Links to files are signed anew each time, and what Notion works out by itself is no change of anybody. */
const unsigned = (text: string): string => text.replace(/(https:\/\/[a-z0-9.-]+\.amazonaws\.com\/[^\s?)"<>]*)\?[^\s)"<>]*/g, '$1')
export function versionOf(page: JsonObject, { markdown }: Text): string {
  const values = Object.values(page.properties as Record<string, JsonObject>).filter(({ type }) => WRITTEN.has(String(type)) || type === 'title' || type === 'files').map((prop) => [idOf(prop), prop[String(prop.type)] ?? null])
  const said = JSON.stringify([values.sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)), page.parent ?? null, page.in_trash === true], (name, value: unknown) => (name === 'expiry_time' ? undefined : value))
  return `${String(inAnswer(page.last_edited_time, 'the time of the last change'))} ${markOf('', unsigned(said)).id}${markOf('', unsigned(markdown)).id}`
}
/** The table that a row stands in. */
export const sourceOf = (page: JsonObject): string | null => (isText(partOf(page.parent, 'data_source_id')) ? String(partOf(page.parent, 'data_source_id')) : null)
export const placeOf = (page: JsonObject): JsonObject => ({ parent: partOf(page.parent, 'page_id'), database: sourceOf(page) })
export const pageFrom = (page: JsonObject): JsonObject => ({ page: idOf(page), title: pageTitle(page), ...placeOf(page), link: filled`${page.url}`, madeAt: page.created_time ?? null, changedAt: page.last_edited_time ?? null, by: isObject(page.created_by) ? idOf(page.created_by) : null })

export const storeOf = (link: string): string | null => FILE_HOSTS.find(([, pattern]) => pattern.test(link))?.[0] ?? null
/** What stands in the address of a file before its signature. It stays the same. */
export const fileOf = (link: string): string => { const path = withoutSignature(link).replace(/^https:\/\/[^/]+\//, ''); try { return decodeURIComponent(path) } catch { return path } }
/** Files that Notion keeps, in the text and in the fields. Others are only links to something elsewhere. */
export function filesIn(page: JsonObject, { markdown }: Text): Array<{ file: string; name: string; link: string }> {
  const inText = [...markdown.matchAll(/\bsource="(https:[^"]+)"|!\[(?:\\.|[^\]\\])*\]\((https:[^)\s]+)\)/g)].map(([, source, image]) => (source ?? image!).replaceAll('&amp;', '&'))
  const inFields = Object.values(page.properties as Record<string, JsonObject>).filter(({ type }) => type === 'files').flatMap(({ files }) => list<JsonObject>(files)).map((each) => ({ link: String(partOf(each.file, 'url') ?? ''), name: each.name }))
  const all = [...inText.map((link) => ({ link, name: null as Json })), ...inFields].filter(({ link }) => storeOf(link) !== null)
  return [...new Map(all.map(({ link, name }) => [fileOf(link), { file: fileOf(link), name: isText(name) ? name : fileNameIn(link), link }])).values()]
}
const pagesIn = (markdown: string): JsonObject[] => [...markdown.matchAll(/<page url="([^"]+)"[^>]*>\n?([^<]*)\n?<\/page>/g)].flatMap(([, link, title]) => { const page = numberIn(link!); return page === null ? [] : [{ page, title: title!.trim() }] })

/** A page with everything that stands on it, and the people whom it names. */
export async function wholePage(parts: Asks & Pick<FunctionParts, 'note'>, page: JsonObject): Promise<JsonObject> {
  const text = await textAt(parts, pageId(page))
  const [maker, changer] = [idOf(page.created_by), idOf(page.last_edited_by)]
  const people = await peopleBy(parts, [...[maker, changer].filter(isText), ...whoIn(text.markdown)])
  if (text.isCut) parts.note('Not everything on this page can be read: it is too long, or parts of it are not shared with the account of the connection.')
  const files = filesIn(page, text)
  return {
    ...pageFrom(page), text: markdownOf(readNotion(text.markdown, namesOf(people)).blocks), byName: people.get(maker ?? '')?.name ?? null, changedBy: changer, changedByName: people.get(changer ?? '')?.name ?? null,
    isInTrash: page.in_trash === true, files: files.map(({ file, name }) => ({ file, name })), pages: pagesIn(text.markdown), version: versionOf(page, text),
  }
}

export function fieldIn(kind: RecordKind, name: string): RecordField {
  const found = kind.fields.find((each) => each.name === name) ?? kind.fields.find((each) => isLike(each.title, name))
  if (!found) throw new BadInput(`"${kind.title}" has no field "${name}", or the account may not see it. There is ${named(['title', ...kind.fields.map((each) => each.name)])}.`)
  return found
}
/** The rows that fit, and of each only its title and the fields that somebody wants. */
export async function rowsOf(parts: Asks & Pick<FunctionParts, 'note'>, kind: RecordKind, { filters, sorts, own = [], most }: { filters: readonly JsonObject[]; sorts: readonly JsonObject[]; own?: readonly RecordField[]; most?: number }): Promise<JsonObject[]> {
  return foundBy(parts, { path: '/data_sources/{source}/query', values: { source: kind.kind } }, { ...(filters.length > 0 && { filter: filters.length === 1 ? filters[0]! : { and: [...filters] } }), sorts: [...sorts] }, { ...(most !== undefined && { most }), onCut: () => parts.note(`Only the first ${MOST_PAGES * PER_PAGE} rows were read.`) },
    { filter_properties: ['title', ...own.map(numberOf)] })
}
// ── What we make ──────────────────────────────────────────────────────────────

/** Times are exact to the minute. */
export const sinceAttempt = (run: FunctionParts['run']): number => minuteOf(msOf(attemptAt(run)) - CLOCKS_MS)
export const titleIn = (value: Json | undefined): string => {
  const title = isText(value) ? value.replace(/\s+/g, ' ').trim() : ''
  if (title === '') throw new BadInput('"title" must not be empty.')
  return title
}
export const asTitle = (title: string): JsonObject => ({ title: [{ type: 'text', text: { content: title } }] })
/** What somebody wrote, as Notion writes it. */
export async function markdownFor(everybody: Everybody, text: Json | undefined, there: NotionThere | null = null): Promise<{ blocks: Block[]; markdown: string }> {
  const blocks = meantTree(isText(text) ? text : '', LETTERS_ONLY)
  return { blocks, markdown: writeNotion(blocks, await namedBy(everybody, blocks), there) }
}
/** The letters and digits of a text. Notion writes the signs around them in its own way, and a name can be another one than the one that somebody wrote. */
export const lettersOf = (blocks: readonly Block[]): string => plainOf(inlineOf(blocks).filter(({ kind }) => kind !== 'mention')).replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
export const linked = (page: JsonObject): JsonObject => ({ page: idOf(page), link: filled`${page.url}` })

/** The pages with this title that our account has made since our attempt. */
interface Made { title: string; text: Json | undefined; made(): Promise<JsonObject[]> }
export async function newOnes(parts: Asks & Pick<FunctionParts, 'run'>, { title, made }: Made): Promise<JsonObject[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  return (await made()).filter((each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since && titleThere(each) === title)
}
export const titleThere = (each: JsonObject): string => (isObject(each.child_page) ? String(each.child_page.title ?? '') : pageTitle(each)).replace(/\s+/g, ' ').trim()
export async function madeBefore(parts: Asks & Pick<FunctionParts, 'run' | 'known'>, wanted: Made): Promise<JsonObject> {
  const [before, letters] = [beforeIn(parts.known), lettersOf(meantTree(isText(wanted.text) ? wanted.text : '', LETTERS_ONLY))]
  const found: JsonObject[] = []
  for (const each of await newOnes(parts, wanted)) {
    const page = before.has(pageId(each)) ? null : await maybe(() => pageAt(parts, pageId(each)))
    if (page && page.in_trash !== true && lettersOf(readNotion((await textAt(parts, pageId(page))).markdown).blocks) === letters) found.push(linked(page))
  }
  return { found }
}
export const underPage = (parts: Asks, parent: string) => async (): Promise<JsonObject[]> => pagesOf(parts, { path: '/blocks/{parent}/children', values: { parent } }, {}, { isWanted: ({ type }) => type === 'child_page' })
export const inDatabase = (parts: Asks & Pick<FunctionParts, 'note' | 'run'>, kind: RecordKind, title: string) => (): Promise<JsonObject[]> =>
  rowsOf(parts, kind, { filters: [{ property: 'title', title: { equals: title } }, { timestamp: 'created_time', created_time: { on_or_after: new Date(sinceAttempt(parts.run)).toISOString() } }], sorts: [] })
/** The page right before a change. Whoever has read an older one does not write over what somebody else did since. */
export async function pageNow(parts: Pick<FunctionParts, 'input' | 'ask' | 'run'>, id: string): Promise<{ page: JsonObject; text: Text; version: string }> {
  const page = await pageAt(parts, id)
  const text = await textAt(parts, id)
  const version = versionOf(page, text)
  if (isText(parts.run.version) && parts.run.version !== version) throw new ChangedThere('Somebody has changed this page since it was read. Read it again.')
  return { page, text, version }
}
export const PAGE = '/pages/{page}'
export const TEXT = '/pages/{page}/markdown'
