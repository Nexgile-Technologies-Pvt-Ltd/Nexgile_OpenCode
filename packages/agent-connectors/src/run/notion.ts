/**
 * Notion: pages with their text, the rows of its databases with the fields of the company, comments and files, and how a change of ours is found again.
 *
 * - The API: https://developers.notion.com/reference/intro (the version of 1 December 2026)
 * - Texts of pages: https://developers.notion.com/guides/data-apis/notion-flavored-markdown
 * - Fields: https://developers.notion.com/reference/page-property-values
 *
 * A row of a database is a page. What the pages of Notion call a database is one with a "data source" for each of its tables, and nearly all have one: the
 * number of a database is here the number of its data source. Notion knows no key against repeats. What we have made there already is written down before
 * something new is made, and so only a newer one is taken for ours. Its times are exact to the minute, so a version is the time together with what the page says.
 */
import { inlineOf, partOf as markOf, plainOf, type Block } from '@nexgile/agent-spec/text-tree'
import { BadInput, ChangedThere } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type ChoicesOf, eachOnce, withinOne } from './choices.ts'
import { attemptAt, CLOCKS_MS, filled, inAnswer, isNotThere, isText } from './common.ts'
import { MOST_OF_A_FILE } from './files.ts'
import { type FieldType, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, AskedAnswer, AskHow, FieldReader, FunctionParts } from './index.ts'
import { fileNameIn, inlineFrom, type NotionThere, plainFrom, readNotion, richFrom, whoIn, withoutSignature, writeNotion } from './texts/notion.ts'
import { losesNothing, markdownOf, treeOf } from './texts/there.ts'

type Asks = Pick<FunctionParts, 'ask'>

/** "page_size: maximum 100" */
const PER_PAGE = 100
/** Pages of 100, for whatever is read whole. */
const MOST_PAGES = 100
/** For the names of people: each costs a request. */
const MOST_NAMES = 25
/** A page gives up to 25 references of a field, and only a relation says that there are more. */
const MOST_REFERENCES = 25
/** "20 MB" with one request, and more of them only for whoever pays for Notion. */
const MOST_SENT = 20 * 1024 * 1024
const MINUTE_MS = 60_000
/** Files of a workspace lie in the first one, and those of other days in the second one. */
const FILE_HOSTS = [['space-files', /^https:\/\/[a-z0-9-]+\.s3\.us-west-2\.amazonaws\.com\//], ['files', /^https:\/\/s3\.us-west-2\.amazonaws\.com\//]] as const

const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
/** Null: the answer comes without it. */
const idOf = (one: Json | undefined): string | null => filled`${partOf(one, 'id')}`
/** `what`: "the number of the page". */
const itsId = (one: Json | undefined, what: string): string => inAnswer(idOf(one), what)
const pageId = (page: JsonObject): string => itsId(page, 'the number of a page')
const namesIn = (all: readonly JsonObject[]): string[] => all.map(({ name }) => name).filter(isText)
const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
const isLike = (one: Json | undefined, name: string): boolean => isText(one) && one.trim().toLowerCase() === name.trim().toLowerCase()
const msOf = (value: Json | undefined): number => Date.parse(String(value))
const minuteOf = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS

// ── Asking ────────────────────────────────────────────────────────────────────

interface Place { path: string; values?: JsonObject }
function get({ ask }: Asks, { path, values = {} }: Place, query: Readonly<Record<string, Json | undefined>> = {}, how: AskHow = {}): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', path, query: Object.fromEntries(given.map(([name], index) => [name, `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.map(([, value], index) => [`q${index}`, value as Json])) }, how)
}
/** Whole, because a null in it empties something, and a value of its own that is null would be left out. */
const post = ({ ask }: Asks, { path, values = {} }: Place, data: JsonObject, query?: Record<string, Json>, how: AskHow = {}): Promise<AskedAnswer> =>
  ask({ method: 'POST', path, ...(query && { query: Object.fromEntries(Object.keys(query).map((name) => [name, `\${input.${name}}`])) }), body: '${input.data}' }, { ...values, ...query, data }, how)
const patch = async ({ ask }: Asks, { path, values = {} }: Place, data: JsonObject): Promise<JsonObject> => one(await ask({ method: 'PATCH', path, body: '${input.data}' }, { ...values, data }))
function one({ value }: AskedAnswer): JsonObject {
  if (!isObject(value)) throw new TypeError('Notion gave no record.')
  return value
}
/** All entries of a list, page by page, or as many as somebody wants. `ask`: one page of it, from where the last one ended. */
async function listed(ask: (from: Json) => Promise<AskedAnswer>, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: { most?: number; isWanted?(one: JsonObject): boolean; onCut?(): void } = {}): Promise<JsonObject[]> {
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
const pagesOf = (parts: Asks, place: Place, query: Record<string, Json> = {}, how?: Parameters<typeof listed>[1]): Promise<JsonObject[]> => listed((from) => get(parts, place, { ...query, page_size: PER_PAGE, start_cursor: from }), how)
const foundBy = (parts: Asks, place: Place, data: JsonObject, how?: Parameters<typeof listed>[1], query?: Record<string, Json>): Promise<JsonObject[]> => listed((from) => post(parts, place, { ...data, page_size: PER_PAGE, ...(from !== null && { start_cursor: from }) }, query), how)

const codeOf = (error: unknown): string | null => (error instanceof Error && 'code' in error ? String(error.code) : null)
/** Null: it is not there, or the account may not see it. Everything else goes on. */
async function maybe<T>(ask: () => Promise<T>, isNothing: (error: unknown) => boolean = isNotThere): Promise<T | null> {
  try {
    return await ask()
  } catch (error) {
    if (isNothing(error)) return null
    throw error
  }
}

// ── Numbers ───────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const dashed = (id: string): string => id.replaceAll('-', '').toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
const OF_NOTION = /^(?:[\w-]+\.)*notion\.(?:so|com|site)$/i
/** Of what the address of a page shows: a page that is open beside a database stands in "p", and the number is the end of the path elsewhere. */
function numberIn(given: string): string | null {
  if (UUID.test(given)) return dashed(given)
  const url = URL.canParse(given) ? new URL(given) : null
  if (!url || !OF_NOTION.test(url.hostname)) return null
  const found = [url.searchParams.get('p') ?? '', /([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.exec(url.pathname)?.[1] ?? ''].find((each) => UUID.test(each))
  return found === undefined ? null : dashed(found)
}
function pageIn(input: JsonObject, field = 'page'): string {
  const found = numberIn(isText(input[field]) ? input[field].trim() : '')
  if (found === null) throw new BadInput(`"${field}" has to be the number of a page, such as 1f3a5d10-7b2c-80d1-9e4f-0a1b2c3d4e5f, or its address.`)
  return found
}
/** The address of a database has another number than its table has. */
interface Named { id: string; isAddress: boolean }
function databaseNamed(given: string): Named | null {
  const id = numberIn(given.trim())
  return id === null ? null : { id, isAddress: !UUID.test(given.trim()) }
}
function databaseIn(input: JsonObject, field = 'database'): Named {
  const found = isText(input[field]) ? databaseNamed(input[field]) : null
  if (found === null) throw new BadInput(`"${field}" has to be the number of a database, as "find-databases" gives it, or its address.`)
  return found
}
/** The database with its fields. `write`: how the number goes into the address. */
async function sourceAt(parts: Asks, { id, isAddress }: Named, write: (id: string) => string = (same) => same): Promise<JsonObject> {
  const sources = isAddress ? list<JsonObject>(partOf((await get(parts, { path: '/databases/{database}', values: { database: write(id) } })).value, 'data_sources')) : [{ id }]
  if (sources.length === 0) throw new BadInput('This database shows the table of another one. Give the number or the address of that one.')
  if (sources.length > 1) throw new BadInput(`This database has more than one table. Give the number of the one that you mean: ${sources.map((each) => filled`"${each.name}" is ${idOf(each)}` ?? idOf(each)).filter(isText).join(', ')}.`)
  const found = one(await get(parts, { path: '/data_sources/{source}', values: { source: write(itsId(sources[0], 'the number of its table')) } }))
  if (!isText(found.id) || !isObject(found.properties)) throw new TypeError('Notion gave a database without fields.')
  return found
}

// ── People ────────────────────────────────────────────────────────────────────

interface Person { id: string | null; name: string | null; mail: string | null }
const personFrom = (user: JsonObject): Person => ({ id: idOf(user), name: isText(user.name) ? user.name : null, mail: isText(partOf(user.person, 'email')) ? String(partOf(user.person, 'email')) : null })
const calledAs = ({ id, name, mail }: Person): string => mail ?? name ?? id ?? ''
/** Whom an answer names only by number. Without the right to see people, the number has to do. */
async function peopleBy(parts: Asks, ids: Iterable<string>): Promise<Map<string, Person>> {
  const known = new Map<string, Person>()
  for (const id of [...new Set(ids)].slice(0, MOST_NAMES)) {
    const { value } = await get(parts, { path: '/users/{user}', values: { user: id } }, {}, { takes: [403, 404] })
    if (idOf(value) === id) known.set(id, personFrom(value as JsonObject))
  }
  return known
}
const namesOf = (people: ReadonlyMap<string, Person>): Map<string, string> => new Map([...people].flatMap(([id, { name, mail }]) => (name ?? mail) === null ? [] : [[id, (name ?? mail)!]]))
/** The numbers under which our account stands at what it has made: a token of a person can write as that person. */
async function ourselves(parts: Asks): Promise<Set<string>> {
  const me = one(await get(parts, { path: '/users/me' }))
  const owner = partOf(partOf(me.bot, 'owner'), 'user')
  return new Set([inAnswer(idOf(me), 'the number of our own account'), idOf(owner)].filter(isText))
}
/** Finds people by what somebody calls them. Everybody is asked for once, and only when a number does not say it. */
class Everybody {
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
async function namedBy(everybody: Everybody, blocks: readonly Block[]): Promise<Map<string, string>> {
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
const WRITTEN: ReadonlySet<string> = new Set(['rich_text', 'number', 'select', 'status', 'multi_select', 'checkbox', 'url', 'email', 'phone_number', 'date', 'people', 'relation'])
const ABOUT: Readonly<Record<string, string>> = {
  date: 'A day such as 2027-04-30, a time with its zone such as 2027-04-30T09:00:00Z, or two of them with "/" between them: from and until.',
  people: 'Mail addresses or numbers of people, with a comma between them, or "me".',
  relation: 'Numbers or addresses of pages, with a comma between them.',
  rich_text: 'Markdown in a line: bold, links, code and people. It has no lists and tables.',
}
/** "URL: 2000 characters. Email: 200. Phone number: 200." */
const LENGTHS: Readonly<Record<string, number>> = { url: 2_000, email: 200, phone_number: 200 }
const optionsOf = (prop: JsonObject): string[] => namesIn(list(partOf(prop[String(prop.type)], 'options')))
/** What a field of ours is over there: its kind and its number. What the answer comes without is empty in it. */
const keyOf = (prop: JsonObject): string => `${isText(prop.type) ? prop.type : ''} ${idOf(prop) ?? ''}`
const thereOf = (key: string): { type: string; id: string } => { const at = key.indexOf(' '); return { type: key.slice(0, at), id: key.slice(at + 1) } }
const numberOf = ({ name, key }: Pick<RecordField, 'name' | 'key'>): string => inAnswer(thereOf(key!).id, `the number of the field "${name}"`)
const titleOf = (source: JsonObject): string => plainFrom(source.title)

function kindFrom(source: JsonObject): RecordKind {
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
const DATABASES = { filter: { property: 'object', value: 'data_source' } } as const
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
const databaseOf = ({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>, names: readonly string[]): Promise<RecordKind> => { databaseIn(input); return fields(String(input.database), names) }

/** The value of a field, whole: a page gives up to 25 references of it. */
async function wholeOf(parts: Asks, page: string, prop: JsonObject): Promise<Json> {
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
const dateFrom = (value: Json): string | null => { const [start, end] = [partOf(value, 'start'), partOf(value, 'end')]; return start === null ? null : end === null ? String(start) : `${String(start)}/${String(end)}` }
function valueOf(type: string, value: Json, people: ReadonlyMap<string, Person>): Json {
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
const idsIn = (type: string, value: Json): string[] =>
  type === 'people' ? list<JsonObject>(value).filter((each) => !isText(each.name)).map(idOf).filter(isText) : type === 'created_by' || type === 'last_edited_by' ? (isText(partOf(value, 'name')) ? [] : [idOf(value)].filter(isText))
    : type === 'rich_text' ? list<JsonObject>(value).flatMap((each) => (isObject(partOf(each.mention, 'user')) ? [idOf(partOf(each.mention, 'user'))].filter(isText) : [])) : []
const propOf = (page: JsonObject, id: string): JsonObject | undefined => Object.values(page.properties as Record<string, JsonObject>).find((prop) => idOf(prop) === id)

/** The wanted fields of these pages, by our names. */
async function moreOf(parts: Asks, pages: readonly JsonObject[], own: readonly RecordField[]): Promise<JsonObject[]> {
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
const isTimeOf = (text: string): boolean => new RegExp(`^(?:${DAY}|${TIME})$`).test(text) && !Number.isNaN(Date.parse(text))
function dateFor(name: string, text: string): JsonObject {
  const [start = '', end, ...more] = text.split('/').map((each) => each.trim())
  if (more.length > 0 || !isTimeOf(start) || (end !== undefined && !isTimeOf(end))) throw new BadInput(`"${name}" has to be ${ABOUT.date!.replace(/^A/, 'a').replace(/\.$/, '')}.`)
  if (end !== undefined && start.includes('T') !== end.includes('T')) throw new BadInput(`"${name}" needs two days or two times, and not one of each.`)
  if (end !== undefined && Date.parse(end) < Date.parse(start)) throw new BadInput(`"${name}" ends before it begins.`)
  return { start, end: end ?? null }
}
const piecesOf = (text: string): string[] => text.split(/[,;\n]/).map((each) => each.trim()).filter((each) => each !== '')
function numbersOfPages(name: string, text: string): string[] {
  return piecesOf(text).map((each) => {
    const id = numberIn(each)
    if (id === null) throw new BadInput(`"${name}" takes numbers or addresses of pages, with a comma between them.`)
    return id
  })
}

interface Written { field: RecordField; type: string; id: string; value: Json }
/** The values of "more" as somebody wrote them, held against the fields of the database before anything else is asked. */
function checkedMore({ input }: Pick<FunctionParts, 'input'>, kind: RecordKind, isNew: boolean): Written[] {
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
const isNothing = (value: Json): boolean => value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
/** The same value as Notion wants it. */
async function valueFor(everybody: Everybody, { field: { name }, type, value }: Written): Promise<JsonObject> {
  if (type === 'checkbox') return { checkbox: value === true }
  // "To clear …, set the value to null", or to an empty list
  if (isNothing(value)) return { [type]: ['rich_text', 'multi_select', 'people', 'relation'].includes(type) ? [] : null }
  switch (type) {
    case 'rich_text': { const blocks = treeOf(String(value)); return { rich_text: richFrom(blocks, await namedBy(everybody, blocks)) } }
    case 'select':
    case 'status': return { [type]: { name: value } }
    case 'multi_select': return { multi_select: list<Json>(value).map((each) => ({ name: each })) }
    case 'date': return { date: dateFor(name, String(value)) }
    case 'people': { const ids: string[] = []; for (const each of piecesOf(String(value))) ids.push(await everybody.number(each)); return { people: [...new Set(ids)].map((id) => ({ object: 'user', id })) } }
    case 'relation': return { relation: numbersOfPages(name, String(value)).map((id) => ({ id })) }
    default: return { [type]: value }
  }
}
async function propertiesFor(everybody: Everybody, written: readonly Written[]): Promise<JsonObject> {
  const properties: JsonObject = {}
  for (const each of written) properties[each.id] = await valueFor(everybody, each)
  return properties
}
/** Notion makes a choice that it does not know, and then a slip of the pen, or a choice that was taken away, stands there for everybody. */
function checkChoices(source: JsonObject, written: readonly Written[]): void {
  for (const { field: { name }, type, id, value } of written) {
    if (!['select', 'status', 'multi_select'].includes(type) || isNothing(value)) continue
    const prop = Object.values(source.properties as Record<string, JsonObject>).find((each) => idOf(each) === id)
    const [there, asked] = [prop ? optionsOf(prop) : [], Array.isArray(value) ? value : [value]]
    if (!asked.every((each) => there.includes(String(each)))) throw new BadInput(`"${name}" has no such choice any more. There is ${named(there)}.`)
  }
}
const hasChoice = (written: readonly Written[]): boolean => written.some(({ type, value }) => ['select', 'status', 'multi_select'].includes(type) && !isNothing(value))
const lettersIn = (value: Json): string => JSON.stringify(list<JsonObject>(value).map((each) => (isObject(each.mention) ? idOf(partOf(each.mention, 'user')) : (partOf(each.text, 'content') ?? each.plain_text ?? ''))).join(''))
/** Whether the page has this value now. `asked`: as it was sent. */
function isAs(type: string, there: Json, asked: Json): boolean {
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
async function areAs(parts: Asks, page: JsonObject, asked: JsonObject): Promise<boolean> {
  for (const [id, value] of Object.entries(asked)) {
    const prop = propOf(page, id)
    if (!prop || !isAs(String(prop.type), await wholeOf(parts, pageId(page), prop), partOf(value, String(prop.type)))) return false
  }
  return true
}

// ── Pages in our words ────────────────────────────────────────────────────────

const pageTitle = (page: JsonObject): string => plainFrom(Object.values(page.properties as Record<string, JsonObject>).find((prop) => prop.type === 'title')?.title)
async function pageAt(parts: Asks, page: string): Promise<JsonObject> {
  const found = one(await get(parts, { path: '/pages/{page}', values: { page } }))
  if (!isText(found.id) || !isObject(found.properties) || !isText(found.last_edited_time)) throw new TypeError('Notion gave a page without its fields.')
  return found
}
interface Text { markdown: string; isCut: boolean }
async function textAt(parts: Asks, page: string): Promise<Text> {
  const found = one(await get(parts, { path: '/pages/{page}/markdown', values: { page } }))
  if (typeof found.markdown !== 'string') throw new TypeError('Notion gave a page without a text.')
  return { markdown: found.markdown, isCut: found.truncated === true }
}
/** Links to files are signed anew each time, and what Notion works out by itself is no change of anybody. */
const unsigned = (text: string): string => text.replace(/(https:\/\/[a-z0-9.-]+\.amazonaws\.com\/[^\s?)"<>]*)\?[^\s)"<>]*/g, '$1')
function versionOf(page: JsonObject, { markdown }: Text): string {
  const values = Object.values(page.properties as Record<string, JsonObject>).filter(({ type }) => WRITTEN.has(String(type)) || type === 'title' || type === 'files').map((prop) => [idOf(prop), prop[String(prop.type)] ?? null])
  const said = JSON.stringify([values.sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)), page.parent ?? null, page.in_trash === true], (name, value: unknown) => (name === 'expiry_time' ? undefined : value))
  return `${String(inAnswer(page.last_edited_time, 'the time of the last change'))} ${markOf('', unsigned(said)).id}${markOf('', unsigned(markdown)).id}`
}
/** The table that a row stands in. */
const sourceOf = (page: JsonObject): string | null => (isText(partOf(page.parent, 'data_source_id')) ? String(partOf(page.parent, 'data_source_id')) : null)
const placeOf = (page: JsonObject): JsonObject => ({ parent: partOf(page.parent, 'page_id'), database: sourceOf(page) })
const pageFrom = (page: JsonObject): JsonObject => ({ page: idOf(page), title: pageTitle(page), ...placeOf(page), link: filled`${page.url}`, madeAt: page.created_time ?? null, changedAt: page.last_edited_time ?? null, by: isObject(page.created_by) ? idOf(page.created_by) : null })

const storeOf = (link: string): string | null => FILE_HOSTS.find(([, pattern]) => pattern.test(link))?.[0] ?? null
/** What stands in the address of a file before its signature. It stays the same. */
const fileOf = (link: string): string => { const path = withoutSignature(link).replace(/^https:\/\/[^/]+\//, ''); try { return decodeURIComponent(path) } catch { return path } }
/** Files that Notion keeps, in the text and in the fields. Others are only links to something elsewhere. */
function filesIn(page: JsonObject, { markdown }: Text): Array<{ file: string; name: string; link: string }> {
  const inText = [...markdown.matchAll(/\bsource="(https:[^"]+)"|!\[(?:\\.|[^\]\\])*\]\((https:[^)\s]+)\)/g)].map(([, source, image]) => (source ?? image!).replaceAll('&amp;', '&'))
  const inFields = Object.values(page.properties as Record<string, JsonObject>).filter(({ type }) => type === 'files').flatMap(({ files }) => list<JsonObject>(files)).map((each) => ({ link: String(partOf(each.file, 'url') ?? ''), name: each.name }))
  const all = [...inText.map((link) => ({ link, name: null as Json })), ...inFields].filter(({ link }) => storeOf(link) !== null)
  return [...new Map(all.map(({ link, name }) => [fileOf(link), { file: fileOf(link), name: isText(name) ? name : fileNameIn(link), link }])).values()]
}
const pagesIn = (markdown: string): JsonObject[] => [...markdown.matchAll(/<page url="([^"]+)"[^>]*>\n?([^<]*)\n?<\/page>/g)].flatMap(([, link, title]) => { const page = numberIn(link!); return page === null ? [] : [{ page, title: title!.trim() }] })

/** A page with everything that stands on it, and the people whom it names. */
async function wholePage(parts: Asks & Pick<FunctionParts, 'note'>, page: JsonObject): Promise<JsonObject> {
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

// ── Finding ──────────────────────────────────────────────────────────────────

const wordsIn = (input: JsonObject): string => (isText(input.words) ? input.words.trim() : '')
const findPages: AppFunction = async (parts) => {
  const { input, limit } = parts
  const found = await foundBy(parts, { path: '/search' }, { query: wordsIn(input), filter: { property: 'object', value: 'page' }, sort: { timestamp: 'last_edited_time', direction: 'descending' } }, { most: limit + 1, isWanted: (page) => input.withoutRows !== true || sourceOf(page) === null })
  return { pages: found.slice(0, limit + 1).map(pageFrom) }
}
const readPage: AppFunction = async (parts) => wholePage(parts, await pageAt(parts, pageIn(parts.input)))

const databaseFrom = (source: JsonObject): JsonObject => ({ database: idOf(source), name: titleOf(source), about: plainFrom(source.description) || null, link: filled`${source.url}` })
const findDatabases: AppFunction = async (parts) => {
  const found = await foundBy(parts, { path: '/search' }, { query: wordsIn(parts.input), ...DATABASES }, { most: parts.limit + 1 })
  return { databases: found.slice(0, parts.limit + 1).map(databaseFrom) }
}
const readDatabase: AppFunction = async (parts) => {
  const source = await sourceAt(parts, databaseIn(parts.input))
  const { fields, called } = kindFrom(source)
  return { ...databaseFrom(source), titleField: called!, fields: fields.map(({ name, title, key, choices = [], isFixed }) => ({ field: name, name: title, kind: (thereOf(key!).type || 'other').replaceAll('_', ' '), choices: choices.map(({ value }) => value), isFixed: isFixed === true })) }
}

const HOW: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  text: { same: 'equals', other: 'does_not_equal', contains: 'contains', contains_not: 'does_not_contain', begins_with: 'starts_with' },
  number: { same: 'equals', other: 'does_not_equal', more: 'greater_than', less: 'less_than', at_least: 'greater_than_or_equal_to', at_most: 'less_than_or_equal_to' },
  date: { same: 'equals', more: 'after', less: 'before', at_least: 'on_or_after', at_most: 'on_or_before' },
  one: { same: 'equals', other: 'does_not_equal' },
  some: { contains: 'contains', contains_not: 'does_not_contain' },
}
const ASKED_AS: Readonly<Record<string, keyof typeof HOW>> = {
  title: 'text', rich_text: 'text', url: 'text', email: 'text', phone_number: 'text', number: 'number', unique_id: 'number', date: 'date', created_time: 'date', last_edited_time: 'date', checkbox: 'one', select: 'one', status: 'one', multi_select: 'some', people: 'some', relation: 'some',
}
interface Condition { field: string; is: string; value?: Json }
/** One condition as Notion wants it, on a field by our name for it or by its own. */
async function conditionFor(everybody: Everybody, kind: RecordKind, { field: name, is, value = null }: Condition): Promise<JsonObject> {
  const isTitle = name === 'title' || name === kind.called
  const field = isTitle ? null : fieldIn(kind, name)
  const { type, id } = field ? { ...thereOf(field.key!), id: numberOf(field) } : { type: 'title', id: 'title' }
  const by = (condition: JsonObject): JsonObject => ({ property: id, [type]: condition })
  if (is === 'empty' || is === 'not_empty') {
    if (type === 'checkbox') throw new BadInput(`"${name}" is never empty: it is true or false.`)
    return by({ [is === 'empty' ? 'is_empty' : 'is_not_empty']: true })
  }
  const asked = ASKED_AS[type]
  if (asked === undefined) throw new BadInput(`Notion does not search in "${name}" from here.`)
  const how = HOW[asked]![is]
  if (how === undefined) throw new BadInput(`"${is}" says nothing about "${name}". There is ${named([...Object.keys(HOW[asked]!), 'empty', 'not_empty'])}.`)
  const text = value === null ? '' : String(value).trim()
  if (text === '') throw new BadInput(`The condition on "${name}" needs a value.`)
  const bad = (what: string) => new BadInput(`The value for "${name}" has to be ${what}.`)
  switch (type) {
    case 'number': if (Number.isNaN(Number(text))) throw bad('a number'); return by({ [how]: Number(text) })
    case 'unique_id': { const number = /(?<!\d)(\d+)$/.exec(text)?.[1]; if (number === undefined) throw bad('a number such as TASK-12'); return by({ [how]: Number(number) }) }
    case 'checkbox': if (!['true', 'false'].includes(text)) throw bad('true or false'); return by({ [how]: text === 'true' })
    case 'date':
    case 'created_time':
    case 'last_edited_time': if (!isTimeOf(text)) throw bad('a day or a time with its zone'); return by({ [how]: text })
    case 'select':
    case 'status':
    case 'multi_select': {
      const choices = (field!.choices ?? []).map((choice) => choice.value)
      const found = choices.find((choice) => isLike(choice, text))
      if (found === undefined) throw new BadInput(`"${name}" has no choice "${text}". There is ${named(choices)}.`)
      return by({ [how]: found })
    }
    case 'people': return by({ [how]: await everybody.number(text) })
    case 'relation': { const page = numberIn(text); if (page === null) throw bad('the number or the address of a page'); return by({ [how]: page }) }
    default: return by({ [how]: text })
  }
}
function fieldIn(kind: RecordKind, name: string): RecordField {
  const found = kind.fields.find((each) => each.name === name) ?? kind.fields.find((each) => isLike(each.title, name))
  if (!found) throw new BadInput(`"${kind.title}" has no field "${name}", or the account may not see it. There is ${named(['title', ...kind.fields.map((each) => each.name)])}.`)
  return found
}
/** The rows that fit, and of each only its title and the fields that somebody wants. */
async function rowsOf(parts: Asks & Pick<FunctionParts, 'note'>, kind: RecordKind, { filters, sorts, own = [], most }: { filters: readonly JsonObject[]; sorts: readonly JsonObject[]; own?: readonly RecordField[]; most?: number }): Promise<JsonObject[]> {
  return foundBy(parts, { path: '/data_sources/{source}/query', values: { source: kind.kind } }, { ...(filters.length > 0 && { filter: filters.length === 1 ? filters[0]! : { and: [...filters] } }), sorts: [...sorts] }, { ...(most !== undefined && { most }), onCut: () => parts.note(`Only the first ${MOST_PAGES * PER_PAGE} rows were read.`) },
    { filter_properties: ['title', ...own.map(numberOf)] })
}
const findRows: AppFunction = async (parts) => {
  const { input, limit } = parts
  const conditions = list<Condition & JsonObject>(input.conditions)
  const kind = await databaseOf(parts, [...parts.own, ...conditions.map(({ field }) => field).filter((name) => name !== 'title')])
  const [own, everybody] = [seenFields(kind, parts.own), new Everybody(parts)]
  const filters: JsonObject[] = wordsIn(input).split(/\s+/).filter((word) => word !== '').map((word) => ({ property: 'title', title: { contains: word } }))
  for (const each of conditions) filters.push(await conditionFor(everybody, kind, each))
  for (const [name, time] of [['madeSince', 'created_time'], ['changedSince', 'last_edited_time']] as const) if (isText(input[name])) filters.push({ timestamp: time, [time]: { on_or_after: new Date(minuteOf(msOf(input[name]))).toISOString() } })
  const by = isText(input.sortBy) ? input.sortBy.trim() : null
  const direction = input.descending === false || (by !== null && input.descending !== true) ? 'ascending' : 'descending'
  const sort: JsonObject = by === null || by === 'madeAt' ? { timestamp: 'created_time', direction } : by === 'changedAt' ? { timestamp: 'last_edited_time', direction } : { property: by === 'title' || by === kind.called ? 'title' : numberOf(fieldIn(kind, by)), direction }
  const rows = (await rowsOf(parts, kind, { filters, sorts: [sort], own, most: limit + 1 })).slice(0, limit + 1)
  const more = own.length > 0 ? await moreOf(parts, rows, own) : []
  return { rows: rows.map((row, index) => ({ ...pageFrom(row), ...(own.length > 0 && { more: more[index]! }) })) }
}
/** A row of the database that the input names. */
function checkRow(page: JsonObject, kind: RecordKind): void {
  if (sourceOf(page) !== kind.kind) throw new BadInput(`This page is not a row of "${kind.title}".`)
}
const readRow: AppFunction = async (parts) => {
  const page = pageIn(parts.input)
  const kind = await databaseOf(parts, parts.own)
  const [found, own] = [await pageAt(parts, page), seenFields(kind, parts.own)]
  checkRow(found, kind)
  const whole = await wholePage(parts, found)
  return { ...whole, ...(own.length > 0 && { more: (await moreOf(parts, [found], own))[0]! }) }
}

// ── What we make ──────────────────────────────────────────────────────────────

const beforeIn = (known: JsonObject | null): Set<string> => new Set(list<string>(partOf(known, 'before')))
/** Times are exact to the minute. */
const sinceAttempt = (run: FunctionParts['run']): number => minuteOf(msOf(attemptAt(run)) - CLOCKS_MS)
const titleIn = (value: Json | undefined): string => {
  const title = isText(value) ? value.replace(/\s+/g, ' ').trim() : ''
  if (title === '') throw new BadInput('"title" must not be empty.')
  return title
}
const asTitle = (title: string): JsonObject => ({ title: [{ type: 'text', text: { content: title } }] })
/** What somebody wrote, as Notion writes it. */
async function markdownFor(everybody: Everybody, text: Json | undefined, there: NotionThere | null = null): Promise<{ blocks: Block[]; markdown: string }> {
  const blocks = treeOf(isText(text) ? text : '')
  return { blocks, markdown: writeNotion(blocks, await namedBy(everybody, blocks), there) }
}
/** The letters and digits of a text. Notion writes the signs around them in its own way, and a name can be another one than the one that somebody wrote. */
const lettersOf = (blocks: readonly Block[]): string => plainOf(inlineOf(blocks).filter(({ kind }) => kind !== 'mention')).replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
const linked = (page: JsonObject): JsonObject => ({ page: idOf(page), link: filled`${page.url}` })

/** The pages with this title that our account has made since our attempt. */
interface Made { title: string; text: Json | undefined; made(): Promise<JsonObject[]> }
async function newOnes(parts: Asks & Pick<FunctionParts, 'run'>, { title, made }: Made): Promise<JsonObject[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  return (await made()).filter((each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since && titleThere(each) === title)
}
const titleThere = (each: JsonObject): string => (isObject(each.child_page) ? String(each.child_page.title ?? '') : pageTitle(each)).replace(/\s+/g, ' ').trim()
async function madeBefore(parts: Asks & Pick<FunctionParts, 'run' | 'known'>, wanted: Made): Promise<JsonObject> {
  const [before, letters] = [beforeIn(parts.known), lettersOf(treeOf(isText(wanted.text) ? wanted.text : ''))]
  const found: JsonObject[] = []
  for (const each of await newOnes(parts, wanted)) {
    const page = before.has(pageId(each)) ? null : await maybe(() => pageAt(parts, pageId(each)))
    if (page && page.in_trash !== true && lettersOf(readNotion((await textAt(parts, pageId(page))).markdown).blocks) === letters) found.push(linked(page))
  }
  return { found }
}
const underPage = (parts: Asks, parent: string) => async (): Promise<JsonObject[]> => pagesOf(parts, { path: '/blocks/{parent}/children', values: { parent } }, {}, { isWanted: ({ type }) => type === 'child_page' })
const makePage: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [title, parent] = [titleIn(input.title), pageIn(input, 'parent')]
  const { markdown } = await markdownFor(new Everybody(parts), input.text)
  await writeDown({ before: (await newOnes(parts, { title, text: input.text, made: underPage(parts, parent) })).map(idOf) })
  return linked(one(await post(parts, { path: '/pages' }, { parent: { type: 'page_id', page_id: parent }, properties: { title: asTitle(title) }, ...(markdown !== '' && { markdown, markdown_version: 'v2' }) })))
}
const madePage: AppFunction = (parts) => madeBefore(parts, { title: titleIn(parts.input.title), text: parts.input.text, made: underPage(parts, pageIn(parts.input, 'parent')) })

const inDatabase = (parts: Asks & Pick<FunctionParts, 'note' | 'run'>, kind: RecordKind, title: string) => (): Promise<JsonObject[]> =>
  rowsOf(parts, kind, { filters: [{ property: 'title', title: { equals: title } }, { timestamp: 'created_time', created_time: { on_or_after: new Date(sinceAttempt(parts.run)).toISOString() } }], sorts: [] })
const makeRow: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const title = titleIn(input.title)
  const kind = await databaseOf(parts, Object.keys(isObject(input.more) ? input.more : {}))
  const [written, everybody] = [checkedMore(parts, kind, true), new Everybody(parts)]
  if (hasChoice(written)) checkChoices(await sourceAt(parts, { id: kind.kind, isAddress: false }), written)
  const properties = await propertiesFor(everybody, written)
  const { markdown } = await markdownFor(everybody, input.text)
  await writeDown({ before: (await newOnes(parts, { title, text: input.text, made: inDatabase(parts, kind, title) })).map(idOf) })
  return linked(one(await post(parts, { path: '/pages' }, { parent: { type: 'data_source_id', data_source_id: kind.kind }, properties: { title: asTitle(title), ...properties }, ...(markdown !== '' && { markdown, markdown_version: 'v2' }) })))
}
const madeRow: AppFunction = async (parts) => {
  const title = titleIn(parts.input.title)
  const kind = await databaseOf(parts, [])
  return madeBefore(parts, { title, text: parts.input.text, made: inDatabase(parts, kind, title) })
}

/** The page right before a change. Whoever has read an older one does not write over what somebody else did since. */
async function pageNow(parts: Pick<FunctionParts, 'input' | 'ask' | 'run'>, id: string): Promise<{ page: JsonObject; text: Text; version: string }> {
  const page = await pageAt(parts, id)
  const text = await textAt(parts, id)
  const version = versionOf(page, text)
  if (isText(parts.run.version) && parts.run.version !== version) throw new ChangedThere('Somebody has changed this page since it was read. Read it again.')
  return { page, text, version }
}
const PAGE = '/pages/{page}'
const TEXT = '/pages/{page}/markdown'

const changeText: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [id, isAdded] = [pageIn(input), isText(input.addText)]
  if (isAdded === (input.text !== undefined)) throw new BadInput('Give "text" for all of it, or "addText" for more at its end, and not both.')
  const everybody = new Everybody(parts)
  const { text, version } = await pageNow(parts, id)
  const { there } = readNotion(text.markdown)
  const { blocks, markdown } = await markdownFor(everybody, isAdded ? input.addText : input.text, there)
  const isAllowed = input.mayLose === true
  if (!isAdded) {
    losesNothing(there, blocks, { isAllowed, instead: 'Leave its parts in the text where they are, add only something with "addText", or allow it with "mayLose". A page below that is not in the text any more goes to the trash.' })
    if (text.isCut && !isAllowed) throw new BadInput('Not everything on this page can be read, and what is not would be gone. Add something with "addText", or allow it with "mayLose".')
  }
  await writeDown({ version })
  await patch(parts, { path: TEXT, values: { page: id } }, isAdded ? { type: 'insert_content', insert_content: { content: markdown, position: { type: 'end' } }, markdown_version: 'v2' } : { type: 'replace_content', replace_content: { new_str: markdown, ...(isAllowed && { allow_deleting_content: true }) }, markdown_version: 'v2' })
  return { page: id }
}
const changedText: AppFunction = async (parts) => {
  const { input, known } = parts
  const id = pageIn(input)
  const [page, text] = [await pageAt(parts, id), await textAt(parts, id)]
  const now = lettersOf(readNotion(text.markdown).blocks)
  const asked = lettersOf(treeOf(String(input.addText ?? input.text ?? '')))
  return { found: versionOf(page, text) !== partOf(known, 'version') && (isText(input.addText) ? now.endsWith(asked) : now === asked) ? [{ page: id }] : [] }
}

const renamePage: AppFunction = async (parts) => {
  const [id, title] = [pageIn(parts.input), titleIn(parts.input.title)]
  await pageNow(parts, id)
  await patch(parts, { path: PAGE, values: { page: id } }, { properties: { title: asTitle(title) } })
  return { page: id }
}
const renamedPage: AppFunction = async (parts) => {
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: titleThere(page) === titleIn(parts.input.title) ? [{ page: idOf(page) }] : [] }
}

/** What a change of a row says, in the words of Notion. */
async function changesFor(parts: Pick<FunctionParts, 'input' | 'ask'>, kind: RecordKind): Promise<{ written: Written[]; properties: JsonObject }> {
  const [written, title] = [checkedMore(parts, kind, false), parts.input.title === undefined ? null : titleIn(parts.input.title)]
  if (written.length === 0 && title === null) throw new BadInput('Say what to change: nothing here does.')
  return { written, properties: { ...(title !== null && { title: asTitle(title) }), ...(await propertiesFor(new Everybody(parts), written)) } }
}
const moreNames = ({ input }: Pick<FunctionParts, 'input'>): string[] => Object.keys(isObject(input.more) ? input.more : {})
const changeRow: AppFunction = async (parts) => {
  const id = pageIn(parts.input)
  const kind = await databaseOf(parts, moreNames(parts))
  const { written, properties } = await changesFor(parts, kind)
  const { page } = await pageNow(parts, id)
  checkRow(page, kind)
  if (hasChoice(written)) checkChoices(await sourceAt(parts, { id: kind.kind, isAddress: false }), written)
  await patch(parts, { path: PAGE, values: { page: id } }, { properties })
  return { page: id }
}
const changedRow: AppFunction = async (parts) => {
  const kind = await databaseOf(parts, moreNames(parts))
  const [{ properties }, page] = [await changesFor(parts, kind), await pageAt(parts, pageIn(parts.input))]
  const { title, ...others } = properties
  return { found: (title === undefined || titleThere(page) === titleIn(parts.input.title)) && (await areAs(parts, page, others)) ? [{ page: idOf(page) }] : [] }
}

function toWhere({ input }: Pick<FunctionParts, 'input'>): { page: string } | { database: Named } {
  if (isText(input.toDatabase) === isText(input.toPage)) throw new BadInput('Say where it goes: "toPage" or "toDatabase", and not both.')
  return isText(input.toDatabase) ? { database: databaseIn(input, 'toDatabase') } : { page: pageIn(input, 'toPage') }
}
const movePage: AppFunction = async (parts) => {
  const [id, to] = [pageIn(parts.input), toWhere(parts)]
  const target = 'database' in to ? await sourceAt(parts, to.database) : null
  const { page } = await pageNow(parts, id)
  const was = { page: id, parentBefore: partOf(page.parent, 'page_id'), databaseBefore: sourceOf(page) }
  if (target) {
    const kept = kindFrom(target).fields.map((field) => `${field.title} ${thereOf(field.key!).type}`)
    const lost = Object.entries(page.properties as Record<string, JsonObject>).filter(([name, prop]) => WRITTEN.has(String(prop.type)) && !isNothing(prop[String(prop.type)] ?? null) && prop.checkbox !== false && !kept.includes(`${name} ${String(prop.type)}`)).map(([name]) => name)
    if (lost.length > 0) parts.note(`The database does not have these fields of the page, and their values are gone: ${named(lost)}.`)
  }
  await parts.writeDown({ was })
  // "add" would give the database of others new fields
  await post(parts, { path: '/pages/{page}/move', values: { page: id } }, { parent: target ? { type: 'data_source_id', data_source_id: itsId(target, 'the number of the database') } : { type: 'page_id', page_id: (to as { page: string }).page }, ...(target && { missing_properties: 'omit' }) })
  return was
}
const movedPage: AppFunction = async (parts) => {
  const to = toWhere(parts)
  const target = 'database' in to ? itsId(await sourceAt(parts, to.database), 'the number of the database') : to.page
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: ('database' in to ? sourceOf(page) : partOf(page.parent, 'page_id')) === target && isObject(parts.known?.was) ? [parts.known.was] : [] }
}

const inTrash = (isGone: boolean): AppFunction => async (parts) => {
  const id = pageIn(parts.input)
  const { page } = await pageNow(parts, id)
  if ((page.in_trash === true) === isGone) throw new BadInput(isGone ? 'This page is in the trash already.' : 'This page is not in the trash.')
  await patch(parts, { path: PAGE, values: { page: id } }, { in_trash: isGone })
  return { page: id }
}
const isInTrash = (isGone: boolean): AppFunction => async (parts) => {
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: (page.in_trash === true) === isGone ? [{ page: idOf(page) }] : [] }
}

// ── Comments ─────────────────────────────────────────────────────────────────

const commentsOf = (parts: Asks, page: string, how?: Parameters<typeof listed>[1]): Promise<JsonObject[]> => pagesOf(parts, { path: '/comments' }, { block_id: page }, how)
const COMMENT = { path: '/comments/{comment}' } as const
const commentIn = (input: JsonObject, field = 'comment'): string => {
  const given = isText(input[field]) ? input[field].trim() : ''
  if (!UUID.test(given)) throw new BadInput(`"${field}" has to be the number of a comment, as "read-comments" gives it.`)
  return dashed(given)
}
const byName = (comment: JsonObject): Json => partOf(comment.display_name, 'resolved_name')
const commentFrom = (comment: JsonObject, names: ReadonlyMap<string, string>): JsonObject => ({ comment: idOf(comment), thread: filled`${comment.discussion_id}`, by: isObject(comment.created_by) ? idOf(comment.created_by) : null, byName: byName(comment), text: markdownOf([{ kind: 'paragraph', inside: inlineFrom(comment.rich_text, names) }]), at: comment.created_time! })
async function commentsFrom(parts: Asks, comments: readonly JsonObject[]): Promise<JsonObject[]> {
  const known = new Map(comments.flatMap((each) => (isText(byName(each)) && idOf(each.created_by) !== null ? [[idOf(each.created_by)!, String(byName(each))] as const] : [])))
  const others = comments.flatMap(({ rich_text: text }) => idsIn('rich_text', text ?? null)).filter((id) => !known.has(id))
  const names = new Map([...known, ...namesOf(await peopleBy(parts, others))])
  return comments.map((each) => commentFrom(each, names))
}
const readComments: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const page = pageIn(input)
  const isNewestFirst = input.newestFirst === true
  const all = await commentsOf(parts, page, { ...(!isNewestFirst && { most: limit + 1 }), onCut: () => note('There are more comments than were read.') })
  // Notion has them in the order in which they were written
  return { comments: await commentsFrom(parts, (isNewestFirst ? all.toReversed() : all).slice(0, limit + 1)) }
}
/** The comment that somebody answers or takes away, and it stands at this page. */
async function commentAt(parts: Asks, page: string, comment: string): Promise<JsonObject> {
  const found = one(await get(parts, { ...COMMENT, values: { comment } }))
  if (partOf(found.parent, 'page_id') !== page) throw new BadInput('This comment is at another page, or at some words in the text. The page itself has no comment with this number.')
  return found
}
async function richOf(parts: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject[]> {
  const blocks = treeOf(String(parts.input.text))
  const rich = richFrom(blocks, await namedBy(new Everybody(parts), blocks))
  if (rich.length === 0) throw new BadInput('"text" has no word in it.')
  return rich
}
/** The comments that our account has written at this page since our attempt, with the same words. */
async function sameComments(parts: Asks & Pick<FunctionParts, 'run'>, page: string, rich: JsonObject[]): Promise<string[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  return (await commentsOf(parts, page)).filter((each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since && lettersIn(each.rich_text ?? null) === lettersIn(rich)).map((each) => itsId(each, 'the number of a comment'))
}
const writeComment: AppFunction = async (parts) => {
  const page = pageIn(parts.input)
  const answerTo = isText(parts.input.answerTo) ? commentIn(parts.input, 'answerTo') : null
  const rich = await richOf(parts)
  await parts.writeDown({ before: await sameComments(parts, page, rich) })
  const thread = answerTo === null ? null : inAnswer((await commentAt(parts, page, answerTo)).discussion_id, 'the number of the talk that the comment is in')
  return { page, comment: idOf(one(await post(parts, { path: '/comments' }, { ...(thread === null ? { parent: { page_id: page } } : { discussion_id: thread }), rich_text: rich }))) }
}
const commented: AppFunction = async (parts) => {
  const [page, before] = [pageIn(parts.input), beforeIn(parts.known)]
  return { found: (await sameComments(parts, page, await richOf(parts))).filter((id) => !before.has(id)).map((comment) => ({ page, comment })) }
}
const deleteComment: AppFunction = async (parts) => {
  const [page, comment] = [pageIn(parts.input), commentIn(parts.input)]
  const found = await commentAt(parts, page, comment)
  // "a comment created by another user or connection": it would say that there is none
  if (!(await ourselves(parts)).has(itsId(found.created_by, 'the number of who has written this comment'))) throw new BadInput('Notion lets an account take away only its own comments, and this one is by somebody else.')
  await parts.ask({ method: 'DELETE', path: COMMENT.path }, { comment })
  return {}
}
const goneComment: AppFunction = async (parts) => ({ found: (await maybe(() => get(parts, { ...COMMENT, values: { comment: commentIn(parts.input) } }))) === null ? [{}] : [] })

// ── Files ────────────────────────────────────────────────────────────────────

const fileIn = (input: JsonObject): string => {
  if (!isText(input.file)) throw new BadInput('"file" has to be the number of a file, as "read-page" gives it.')
  return input.file.trim()
}
const readFile: AppFunction = async (parts) => {
  const { input, ask, keep } = parts
  const [id, wanted] = [pageIn(input), fileIn(input)]
  const found = filesIn(await pageAt(parts, id), await textAt(parts, id)).find(({ file }) => file === wanted)
  if (!found) throw new BadInput('The page has no file with this number, or it is only a link to something elsewhere.')
  const { file } = await ask({ at: storeOf(found.link)!, method: 'GET', path: '/' }, {}, { link: found.link, asFile: MOST_OF_A_FILE, goesOn: () => ({ name: found.name }) })
  return { file: wanted, name: found.name, content: keep(file!) }
}
const kindOfFile = (type: string): string => (/^image\/(?:png|jpe?g|gif|webp|svg\+xml|heic|tiff|bmp)$/.test(type) ? 'image' : type === 'application/pdf' ? 'pdf' : /^(?:audio|video)\//.test(type) ? type.slice(0, 5) : 'file')
const FILE_BLOCKS: ReadonlySet<Json> = new Set(['image', 'pdf', 'audio', 'video', 'file'])
interface FileBlock { block: string; file: string; name: string; by: string | null; at: number }
/** The files that stand in the text of a page by themselves, with whoever has put them there. */
async function fileBlocks(parts: Asks, page: string): Promise<FileBlock[]> {
  const found = await pagesOf(parts, { path: '/blocks/{page}/children', values: { page } }, {}, { isWanted: ({ type }) => FILE_BLOCKS.has(type ?? null) })
  return found.flatMap((each) => {
    const about = each[String(each.type)]
    const link = String(partOf(partOf(about, 'file'), 'url') ?? '')
    return storeOf(link) === null ? [] : [{ block: itsId(each, 'the number of a part of the page'), file: fileOf(link), name: isText(partOf(about, 'name')) ? String(partOf(about, 'name')) : fileNameIn(link), by: idOf(each.created_by), at: msOf(each.created_time) }]
  })
}
const addFile: AppFunction = async (parts) => {
  const { input, ask, file, writeDown } = parts
  const [page, { name, type, size }] = [pageIn(input), file(input.file)]
  if (size > MOST_SENT) throw new BadInput('The file is larger than 20 MB, and Notion takes no larger one at once.')
  await writeDown({ before: (await fileBlocks(parts, page)).map(({ block }) => block) })
  // two requests that put it nowhere, and what stands nowhere goes away after an hour
  const upload = itsId(one(await post(parts, { path: '/file_uploads' }, { mode: 'single_part', filename: name, content_type: type }, undefined, { prepares: true })), 'the number of the place for the file')
  await ask({ method: 'POST', path: '/file_uploads/{upload}/send', as: 'multipart', body: { file: { file: '${input.file}' } } }, { upload, file: input.file! }, { prepares: true })
  const kind = kindOfFile(type)
  const made = list<JsonObject>((await patch(parts, { path: '/blocks/{page}/children', values: { page } }, { children: [{ object: 'block', type: kind, [kind]: { type: 'file_upload', file_upload: { id: upload } } }] })).results)[0]
  return { page, file: fileOf(String(partOf(partOf(made?.[kind], 'file'), 'url') ?? '')) }
}
const addedFile: AppFunction = async (parts) => {
  const [page, before, { name }, us, since] = [pageIn(parts.input), beforeIn(parts.known), parts.file(parts.input.file), await ourselves(parts), sinceAttempt(parts.run)]
  return { found: (await fileBlocks(parts, page)).filter((each) => !before.has(each.block) && us.has(each.by ?? '') && each.at >= since && each.name === name).map(({ file }) => ({ page, file })) }
}
const removeFile: AppFunction = async (parts) => {
  const [page, wanted] = [pageIn(parts.input), fileIn(parts.input)]
  const found = (await fileBlocks(parts, page)).find(({ file }) => file === wanted)
  if (!found) throw new BadInput('The page has no file with this number that stands by itself in its text.')
  await parts.ask({ method: 'DELETE', path: '/blocks/{block}' }, { block: found.block })
  return {}
}
const removedFile: AppFunction = async (parts) => {
  const [page, wanted] = [pageIn(parts.input), fileIn(parts.input)]
  const there = await maybe(() => fileBlocks(parts, page))
  return { found: there?.some(({ file }) => file === wanted) ? [] : [{}] }
}

// ── What is new ──────────────────────────────────────────────────────────────

/** The rows that were made or changed since then, the oldest first. A time is a minute, so the one in which the question begins is asked for whole. */
async function newRows(parts: FunctionParts, time: 'created_time' | 'last_edited_time'): Promise<JsonObject[]> {
  const { input, run } = parts
  const [name, value] = [isText(input.field) ? input.field.trim() : null, isText(input.value) ? input.value.trim() : null]
  if ((name === null) !== (value === null)) throw new BadInput('"field" and "value" belong together.')
  const kind = await databaseOf(parts, name === null || name === 'title' ? [] : [name])
  const filters: JsonObject[] = [{ timestamp: time, [time]: { on_or_after: new Date(minuteOf(msOf(run.since))).toISOString() } }]
  if (name !== null) {
    const type = name === 'title' || name === kind.called ? 'title' : thereOf(fieldIn(kind, name).key!).type
    filters.push(await conditionFor(new Everybody(parts), kind, { field: name, is: ASKED_AS[type] === 'some' ? 'contains' : 'same', value }))
  }
  return rowsOf(parts, kind, { filters, sorts: [{ timestamp: time, direction: 'ascending' }] })
}
/** Without what our own account has done. Who that is, is asked for only when there is something. */
async function byOthers(parts: FunctionParts, all: JsonObject[], field: 'created_by' | 'last_edited_by'): Promise<JsonObject[]> {
  if (parts.input.alsoOwn === true || all.length === 0) return all
  const us = await ourselves(parts)
  return all.filter((each) => !us.has(idOf(each[field]) ?? ''))
}
const rowsMade: AppFunction = async (parts) => ({ rows: (await byOthers(parts, await newRows(parts, 'created_time'), 'created_by')).map(pageFrom) })
/** A minute that is not over yet can bring another change, and that one would look the same. The next question finds it. */
const rowsChanged: AppFunction = async (parts) => {
  const over = minuteOf(Math.min(parts.now().getTime(), msOf(parts.run.until)))
  const rows = (await newRows(parts, 'last_edited_time')).filter((row) => msOf(row.last_edited_time) < over && msOf(row.last_edited_time) > msOf(row.created_time))
  return { changes: (await byOthers(parts, rows, 'last_edited_by')).map((row) => ({ ...pageFrom(row), change: filled`${idOf(row)} ${row.last_edited_time}`, changedBy: idOf(row.last_edited_by) })) }
}
const newComments: AppFunction = async (parts) => {
  const id = pageIn(parts.input)
  const found = await byOthers(parts, await commentsOf(parts, id, { isWanted: (each) => msOf(each.created_time) >= minuteOf(msOf(parts.run.since)) }), 'created_by')
  if (found.length === 0) return { comments: [] }
  const page = await pageAt(parts, id)
  return { comments: (await commentsFrom(parts, found)).map((comment) => ({ ...comment, page: id, title: pageTitle(page), link: filled`${page.url}` })) }
}

/** What a company has set up: its databases, and what stands in the field of one that holds a choice. */
const kindWithin = async (parts: Parameters<ChoicesOf[string]>[0]): Promise<RecordKind> => kindFrom(await sourceAt(parts, databaseIn({ database: withinOne(parts, 'database') })))
export const CHOICES: ChoicesOf = {
  // two can have the same name, and an action finds one by its number
  database: async (parts) => (await FIELDS.kinds!(parts)).map(({ kind, title }) => ({ value: kind, title })),
  field: async (parts) => (await kindWithin(parts)).fields.filter(({ type }) => ['choice', 'choices', 'boolean'].includes(type)).map(({ name, title }) => ({ value: name, title })),
  async value(parts) {
    const { type, choices = [] } = fieldIn(await kindWithin(parts), withinOne(parts, 'field'))
    return type === 'boolean' ? [{ value: 'true', title: 'Yes' }, { value: 'false', title: 'No' }] : eachOnce(choices.map(({ value }) => ({ name: value })))
  },
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-pages': findPages, 'read-page': readPage, 'find-databases': findDatabases, 'read-database': readDatabase, 'find-rows': findRows, 'read-row': readRow, 'read-comments': readComments, 'read-file': readFile,
  'make-page': makePage, 'made-page': madePage, 'make-row': makeRow, 'made-row': madeRow, 'change-text': changeText, 'changed-text': changedText, 'rename-page': renamePage, 'renamed-page': renamedPage, 'change-row': changeRow, 'changed-row': changedRow,
  'move-page': movePage, 'moved-page': movedPage, 'trash-page': inTrash(true), 'trashed-page': isInTrash(true), 'restore-page': inTrash(false), 'restored-page': isInTrash(false),
  'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': goneComment, 'add-file': addFile, 'added-file': addedFile, 'remove-file': removeFile, 'removed-file': removedFile,
  'rows-made': rowsMade, 'rows-changed': rowsChanged, 'new-comments': newComments,
}
