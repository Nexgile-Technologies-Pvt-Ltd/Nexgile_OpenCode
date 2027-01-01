/**
 * The lists of SharePoint: https://learn.microsoft.com/en-us/graph/api/resources/list
 *
 * Every list has columns of its own, so the fields of an entry are those of the company (`fields_of`). Whoever builds an agent copies the address of
 * a list from the browser, and `find-lists` gives its number, which names the site too: Graph finds a list only within one. `Sites.Selected` is enough
 * here, as for the libraries.
 *
 * Three traps, and what is done about them:
 *
 * - A day comes as a moment: midnight where the site is, told in UTC, which can be the day before (./days.ts).
 * - An empty column is not in the answer, and neither is the name behind a number. So the columns of the list say what was asked for and is empty.
 * - A new entry takes no key against repeats. So the place in the list of changes is written down first, and the next try looks at what came after it.
 */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { type Asks, got, instant, refusalIn, sent, timeIn } from '../asking.ts'
import { filled, isSameText, isText, withId } from '../common.ts'
import { noKind, type RecordField, type RecordKind, writtenFields } from '../fields.ts'
import type { AppFunction, FieldReader, FunctionParts } from '../index.ts'
import { listed, quoted, timeOf } from './common.ts'
import { beginOf, dayIn, HOUR, middayOf } from './days.ts'
import { type By, isOurs, nameOfWho } from './files.ts'
import { decoded, siteAt } from './sites.ts'

// ── Which list ────────────────────────────────────────────────────────────────────────

/** `<site>/<list>`: fabrikam.sharepoint.com,<guid>,<guid>/<guid>. */
const LIST = /^([\w.-]+,[\w-]+,[\w-]+)\/([\w-]+)$/
export const LISTS = '/sites/{site}/lists/{list}'
const nameOfList = ({ list }: JsonObject): string => String(list).trim()
/** Where the list lies that the input names, with its columns. `names`: the fields that somebody needs. */
export async function listIn({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>, names: readonly string[] = []): Promise<{ there: RecordKind; at: JsonObject }> {
  const there = await fields(nameOfList(input), names)
  const [, site, list] = LIST.exec(there.at ?? '')!
  return { there, at: { site: site!, list: list! } }
}
const ITEM = /^[1-9]\d{0,9}$/
export function numberOf({ item }: JsonObject): string {
  if (!isText(item) || !ITEM.test(item.trim())) throw new BadInput('"item" is the number of an entry in the list, such as "17".')
  return item.trim()
}

export interface List { id: string; displayName?: string; name?: string; description?: string; webUrl?: string; createdBy?: By; list?: { hidden?: boolean; template?: string } }
/** A library of files is a list too, and has actions of its own. */
export const isLibrary = ({ list }: List): boolean => list?.template === 'documentLibrary'
const findLists: AppFunction = async (parts) => {
  const site = await siteAt(parts, parts.input.site)
  const { all: lists } = await listed<List>(parts, '/sites/{site}/lists', parts.limit + 1, { values: { site: site.id }, query: { $select: 'id,displayName,description,webUrl,list' }, page: null, isSome: true }, (page) => page.filter((one) => !isLibrary(one) && one.list?.hidden !== true))
  return { lists: lists.map(({ id, displayName, description, webUrl }) => ({ list: filled`${site.id}/${id}`, name: displayName ?? '', about: isText(description) ? description : null, site: site.displayName ?? '', link: webUrl ?? null })) }
}

// ── Its columns ───────────────────────────────────────────────────────────────────────

export interface Column {
  id?: string
  name: string
  displayName?: string
  description?: string
  hidden?: boolean
  readOnly?: boolean
  required?: boolean
  defaultValue?: JsonObject | null
  text?: { maxLength?: number; allowMultipleLines?: boolean; textType?: string }
  number?: { decimalPlaces?: string }
  currency?: { locale?: string }
  boolean?: JsonObject
  enforceUniqueValues?: boolean
  indexed?: boolean
  isSealed?: boolean
  isDeletable?: boolean
  dateTime?: { format?: string }
  choice?: { allowTextEntry?: boolean; choices?: string[]; displayAs?: string }
  lookup?: { allowMultipleValues?: boolean; listId?: string; columnName?: string }
  personOrGroup?: { allowMultipleSelection?: boolean }
  calculated?: { outputType?: string }
}
/** Those that every list has. Graph gives them among the others, and nothing but their names tells them apart. */
const OF_SHAREPOINT = new Set(['ContentType', 'Modified', 'Created', 'Author', 'Editor', 'Attachments', 'Edit', 'LinkTitle', 'LinkTitleNoMenu', 'DocIcon', 'ItemChildCount', 'FolderChildCount', 'AppAuthor', 'AppEditor', 'ID', 'ComplianceAssetId'])
/** `_UIVersionString` is one too, and `_x0031__x002e_` is what somebody has called "1." */
export const isOfSharePoint = ({ name }: Column): boolean => OF_SHAREPOINT.has(name) || /^_(?!x[0-9a-f]{4}_)/i.test(name)
/** A column that leads to somebody or to another entry gives a number below this name, and the words below its own one: https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset */
const NUMBER = 'LookupId'
const LINE = 255
const LINES = 63_999

export function fieldsOf(column: Column): RecordField[] {
  const { name, displayName, description, readOnly, required, defaultValue, text, number, currency, boolean, dateTime, choice, lookup, personOrGroup, calculated } = column
  // nobody could ask for a column without a name
  if (!isText(name)) return []
  const title = isText(displayName) ? displayName : name
  const named = (raw: string): Pick<RecordField, 'name' | 'key'> => { const mine = fieldNameOf(raw); return { name: mine, ...(mine !== raw && { key: raw }) } }
  const beside = {
    title, ...(isText(description) && { about: description }),
    ...(readOnly === true || calculated !== undefined ? { isFixed: true as const } : required === true && (defaultValue ?? null) === null ? { isNeeded: true as const } : {}),
  }
  const one = (type: RecordField['type'], more: Partial<RecordField> = {}): RecordField[] => [{ ...named(name), ...beside, type, ...more }]
  if (text) return one('text', { most: text.maxLength ?? (text.allowMultipleLines === true ? LINES : LINE) })
  if (number) return one(number.decimalPlaces === 'none' ? 'integer' : 'decimal')
  if (currency) return one('decimal')
  if (boolean) return one('boolean')
  if (dateTime) return one(dateTime.format === 'dateOnly' ? 'date' : 'date-time')
  if (choice) {
    const choices = (choice.choices ?? []).map((value) => ({ value, title: value }))
    if (choice.displayAs === 'checkBoxes') return one('choices', { choices })
    // where everybody may write a word of their own, there is nothing to hold it against
    return choice.allowTextEntry === true ? one('text', { most: LINE }) : one('choice', { choices })
  }
  if ((lookup && lookup.allowMultipleValues !== true) || (personOrGroup && personOrGroup.allowMultipleSelection !== true)) {
    const id = named(`${name}${NUMBER}`)
    return [{ ...id, ...beside, title: `${title}, as a number`, type: 'integer' }, { ...named(name), title, type: 'text', isFixed: true, wordsOf: id.name }]
  }
  if (calculated) return one(calculated.outputType === 'number' || calculated.outputType === 'currency' ? 'decimal' : 'text')
  return one('other')
}

/** Of a list with this address, or of one of its pages: https://acme.sharepoint.com/sites/finance/Lists/Approvals/AllItems.aspx */
const ADDRESS = /^https:\/\/[\w.-]+\/(?:(?:sites|teams)\/[^/?#]+\/)?Lists\/[^/?#]+(?=$|[/?#])/i
const plain = (address: string): string => decoded(address).toLowerCase()
async function listAt(parts: Asks, kind: string): Promise<{ list: List; at: string }> {
  const [, site, number] = LIST.exec(kind) ?? []
  if (site !== undefined) return { list: (await got(parts, LISTS, { values: { site, list: number! }, query: { $select: WHAT } })) as unknown as List, at: kind }
  const [address] = ADDRESS.exec(kind) ?? []
  if (address === undefined) throw new BadInput('This is neither the address of a list, such as https://acme.sharepoint.com/sites/finance/Lists/Approvals, nor its number from "find-lists".')
  const { id } = await siteAt(parts, address)
  // a list can be called something else by now than it was when its address was made
  const list = (await all<List>(parts, '/sites/{site}/lists', { site: id }, { $select: WHAT })).find(({ webUrl }) => plain(webUrl ?? '') === plain(address))
  if (list === undefined) throw noKind('SharePoint', kind)
  return { list, at: `${id}/${withId(list, 'the number of the list').id}` }
}
const WHAT = 'id,displayName,webUrl,list'
/** A list by its address or its number: for whoever needs the list itself and not its columns. */
export async function listNamed(parts: Asks, text: string): Promise<{ site: string; list: string; title: string; webUrl?: string; list_: List }> {
  const { list, at } = await listAt(parts, text.trim())
  const [, site, number] = LIST.exec(at)!
  return { site: site!, list: number!, title: list.displayName ?? '', ...(list.webUrl !== undefined && { webUrl: list.webUrl }), list_: list }
}

/** All entries of a short list. Whoever reads fields cannot follow a link, so what stands in it is asked for again. */
export async function all<One>(parts: Asks, path: string, values: JsonObject, query: Record<string, string> = {}): Promise<One[]> {
  const found: One[] = []
  for (let next: Record<string, string> | null = query; next !== null; ) {
    const { value, '@odata.nextLink': link } = (await got(parts, path, { values, query: next })) as unknown as { value: One[]; '@odata.nextLink'?: string }
    if (!Array.isArray(value)) throw new TypeError('This is no list.')
    found.push(...value)
    next = link !== undefined && value.length > 0 ? Object.fromEntries(new URL(link).searchParams) : null
  }
  return found
}

export const FIELDS: FieldReader = {
  async of(kind, parts): Promise<RecordKind> {
    const { list, at } = await listAt(parts, kind)
    if (!isText(list?.id)) throw new TypeError('This is no list.')
    if (isLibrary(list)) throw new BadInput(`"${list.displayName ?? ''}" is a library with files. "find-files" lists what is in it.`)
    const [, site, number] = LIST.exec(at)!
    const columns = await all<Column>(parts, `${LISTS}/columns`, { site: site!, list: number! })
    return { kind, title: list.displayName ?? kind, at, fields: columns.filter((one) => one.hidden !== true && !isOfSharePoint(one)).flatMap(fieldsOf) }
  },
}

// ── An entry ──────────────────────────────────────────────────────────────────────────

export interface Item { id: string; eTag?: string; webUrl?: string; createdDateTime?: string; lastModifiedDateTime?: string; createdBy?: By; lastModifiedBy?: By; deleted?: JsonObject; fields?: JsonObject }

const keyOf = ({ name, key }: RecordField): string => key ?? name
/** "Up to 12 lookup fields may be requested in a single query": https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset */
const MOST_LOOKED_UP = 12
/** What to ask for: the title, and the fields that the package wants. */
export function opened(there: RecordKind, own: readonly string[]): string {
  const wanted = there.fields.filter(({ name }) => own.includes(name))
  if (wanted.filter(({ wordsOf }) => wordsOf !== undefined).length > MOST_LOOKED_UP) throw new BadInput(`SharePoint gives at most ${MOST_LOOKED_UP} fields at once that name a person or another entry.`)
  // with the words goes their number: without it, "nobody" and "not told" look the same
  const words = wanted.flatMap(({ wordsOf }) => there.fields.filter(({ name }) => name === wordsOf))
  return `fields($select=${[...new Set(['Title', ...[...wanted, ...words].map(keyOf)])].join(',')})`
}

/** Undefined: Graph did not say it. An empty column is not in its answer. */
export function valueIn(there: RecordKind, field: RecordField, values: JsonObject): Json | undefined {
  const value = values[keyOf(field)]
  if (value === undefined || value === null) {
    const number = there.fields.find(({ name }) => name === field.wordsOf)
    return number !== undefined && isText(String(values[keyOf(number)] ?? '')) ? undefined : null
  }
  if (field.type === 'date') return dayIn(String(value))
  // a calculated amount can have the name of its kind in front: "float;#12.50"
  if (field.type === 'integer' || field.type === 'decimal') return typeof value === 'number' ? value : numberIn(String(value))
  return field.type === 'text' ? String(value) : value
}
function numberIn(text: string): number {
  const number = Number(text.split(';#').at(-1))
  if (Number.isNaN(number)) throw new TypeError('This is no number.')
  return number
}
const ownIn = (there: RecordKind, own: readonly string[], values: JsonObject): JsonObject =>
  Object.fromEntries(there.fields.filter(({ name }) => own.includes(name)).flatMap((field): Array<[string, Json]> => { const value = valueIn(there, field, values); return value === undefined ? [] : [[field.name, value]] }))

export function shownItem(item: Item, there: RecordKind, own: readonly string[]): JsonObject {
  if (!isText(item.id) || item.fields === undefined) throw new TypeError('This is no entry of a list.')
  return {
    item: item.id, title: titleIn(item.fields), link: item.webUrl ?? null, madeAt: timeOf(item.createdDateTime), madeBy: nameOfWho(item.createdBy), changedAt: timeOf(item.lastModifiedDateTime), changedBy: nameOfWho(item.lastModifiedBy),
    own: ownIn(there, own, item.fields), version: item.eTag ?? null,
  }
}
const titleIn = ({ Title: title }: JsonObject): string | null => (isText(title) ? title : null)

const itemWith = async (parts: Asks, place: JsonObject, expand: string): Promise<Item> => (await got(parts, `${LISTS}/items/{item}`, { values: place, query: { $expand: expand } })) as unknown as Item

const readItem: AppFunction = async (parts) => {
  const item = numberOf(parts.input)
  const { there, at } = await listIn(parts, parts.own)
  return shownItem(await itemWith(parts, { ...at, item }, opened(there, parts.own)), there, parts.own)
}

// ── A question ────────────────────────────────────────────────────────────────────────

const HOW = { same: 'eq', other: 'ne', more: 'gt', less: 'lt', at_least: 'ge', at_most: 'le' } as const
interface Condition { field: string; is: keyof typeof HOW | 'begins_with'; value: string }
/** What Graph takes in a filter of a list: https://learn.microsoft.com/en-us/graph/api/listitem-list#optional-query-parameters. A value that is no such thing never gets into it. */
function condition(there: RecordKind, { field: name, is, value }: Condition): string {
  const field = there.fields.find((one) => one.name === name)
  if (!field) throw new BadInput(`"${there.title}" has no field "${name}", or the account of the connection may not see it.`)
  const { type, wordsOf, choices = [] } = field
  if (wordsOf !== undefined) throw new BadInput(`Ask for "${wordsOf}" in place of "${name}": SharePoint finds only the number.`)
  if (type === 'other' || type === 'choices') throw new BadInput(`SharePoint cannot search in "${name}".`)
  const bad = (what: string) => new BadInput(`"${name}" ${what}.`)
  const column = `fields/${keyOf(field)}`
  if (is === 'begins_with') {
    if (type !== 'text') throw bad('is no text, so nothing can begin with it: ask with "same", "more" or "less"')
    return `startswith(${column},${quoted(value)})`
  }
  if (!['same', 'other'].includes(is) && !['integer', 'decimal', 'date', 'date-time'].includes(type)) throw bad('has no order, so nothing in it is more or less')
  if (type === 'choice' && !choices.some((one) => one.value === value)) throw bad(`has no such choice. There is ${choices.slice(0, 20).map((one) => `"${one.value}"`).join(', ')}`)
  if (type === 'text' || type === 'choice') return `${column} ${HOW[is]} ${quoted(value)}`
  if (type === 'date') {
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value))) throw bad('is a day, such as "2027-03-31"')
    const [begin, end] = [beginOf(value), beginOf(value) + 24 * HOUR].map((at) => quoted(instant(at)))
    const [from, before] = [`${column} ge ${begin}`, `${column} lt ${end}`]
    return { same: `${from} and ${before}`, other: `(${column} lt ${begin} or ${column} ge ${end})`, more: `${column} ge ${end}`, at_least: from, less: `${column} lt ${begin}`, at_most: before }[is]
  }
  if (type === 'date-time') {
    if (!/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) throw bad('is a time with its zone, such as "2027-03-31T08:00:00Z"')
    return `${column} ${HOW[is]} ${quoted(instant(value))}`
  }
  if (type === 'boolean' ? !['true', 'false'].includes(value) : !/^-?\d{1,15}(?:\.\d{1,10})?$/.test(value)) throw bad(type === 'boolean' ? 'is true or false' : 'is a number, such as "12.50"')
  return `${column} ${HOW[is]} ${value}`
}

/** Without it, a question about a column without an index is refused at once. With it, a list with more than 5,000 entries may still refuse: https://learn.microsoft.com/en-us/graph/api/listitem-list */
const ALSO_WITHOUT_INDEX = { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' }
/** Above 5,000 entries SharePoint searches only in columns with an index: https://support.microsoft.com/en-us/office/manage-large-lists-and-libraries-b8588dae-9387-48c2-9248-c24122f07c59 */
async function tooLarge(parts: Asks, at: JsonObject, there: RecordKind, conditions: readonly Condition[]): Promise<BadInput> {
  const { value } = (await got(parts, `${LISTS}/columns`, { values: at, query: { $select: 'name,displayName,indexed,hidden' } })) as unknown as { value: Column[] }
  const [asked, indexed] = [new Set(conditions.map(({ field }) => keyOf(there.fields.find(({ name }) => name === field)!))), value.filter((column) => column.indexed === true && column.hidden !== true).map((column) => `"${column.displayName ?? column.name}"`)]
  const without = value.filter((column) => asked.has(column.name ?? '') && column.indexed !== true).map((column) => `"${column.displayName ?? column.name}"`)
  return new BadInput(`This list has more than 5,000 entries, and SharePoint finds something in it only by a column with an index.${without.length > 0 ? ` ${without.join(', ')} ${without.length > 1 ? 'have' : 'has'} none.` : ''} ${indexed.length > 0 ? `Ask for ${indexed.slice(0, 10).join(', ')} alone. ` : ''}Whoever looks after the list adds an index in its settings, under "Indexed columns".`)
}
const findItems: AppFunction = async (parts) => {
  const { input, own, limit } = parts
  const conditions = (Array.isArray(input.conditions) ? input.conditions : []) as unknown as Condition[]
  const { there, at } = await listIn(parts, [...own, ...conditions.map(({ field }) => field)])
  const filter = [...conditions.map((one) => condition(there, one)), ...(isText(input.changedSince) ? [`fields/Modified ge ${quoted(instant(timeIn(input.changedSince, 'changedSince')))}`] : [])]
  const { all: items } = await listed<Item>(parts, `${LISTS}/items`, limit + 1, {
    values: at, query: { $expand: opened(there, own), $filter: filter.length === 0 ? null : filter.join(' and ') }, page: 200, ...(filter.length > 0 && { headers: ALSO_WITHOUT_INDEX }),
  }).catch(async (error: unknown) => {
    throw refusalIn(error) === 'server_refused' && /list view threshold/i.test((error as Error).message) ? await tooLarge(parts, at, there, conditions) : error
  })
  return { items: items.map((item) => shownItem(item, there, own)) }
}

// ── Changing ──────────────────────────────────────────────────────────────────────────

/** The fields as Graph takes them. */
function written(there: RecordKind, more: JsonObject, isNew: boolean): JsonObject {
  const values = writtenFields(there, more, { isNew })
  return Object.fromEntries(there.fields.filter((field) => Object.hasOwn(values, keyOf(field))).flatMap((field): Array<[string, Json]> => {
    const [key, value] = [keyOf(field), values[keyOf(field)]!]
    if (value === null) return [[key, null]]
    if (field.type === 'date') return [[key, middayOf(String(value))]]
    if (field.type === 'date-time') return [[key, instant(String(value))]]
    // without its type beside it, a list is refused
    return field.type === 'choices' ? [[`${key}@odata.type`, 'Collection(Edm.String)'], [key, value]] : [[key, value]]
  }))
}
const moreIn = ({ more }: JsonObject): JsonObject => {
  if (Object.keys(more as JsonObject).length === 0) throw new BadInput('"more" has no field in it.')
  return more as JsonObject
}
/** Whether all of these fields say what was asked for. */
const isAsAsked = (there: RecordKind, more: JsonObject, values: JsonObject): boolean =>
  there.fields.filter(({ name }) => Object.hasOwn(more, name)).every((field) => {
    const [asked, now] = [more[field.name]!, valueIn(there, field, values) ?? null]
    const text = (value: Json): string => (value === null ? '' : Array.isArray(value) ? value.join(';#') : String(value))
    return isSameText(field.type, text(asked), text(now), ';#')
  })

/** Where the list of changes ends now: https://learn.microsoft.com/en-us/graph/api/listitem-delta */
async function latest(parts: Asks, values: JsonObject): Promise<string> {
  const { '@odata.deltaLink': link } = (await got(parts, `${LISTS}/items/delta`, { values, query: { token: 'latest' } })) as { '@odata.deltaLink'?: string }
  const token = link === undefined ? null : new URL(link).searchParams.get('token')
  if (!isText(token ?? undefined)) throw new TypeError('Graph did not say where the changes begin.')
  return token!
}
/** The entry that an earlier try has made, when it has. */
async function madeSince(parts: FunctionParts, values: JsonObject, token: string, there: RecordKind, more: JsonObject): Promise<Item | null> {
  const cannotSay = (why: string): BadInput => new BadInput(`Nobody can say whether the entry is there: ${why}. Look into the list.`)
  for (let link: string | undefined; ; ) {
    const { status, value } = await parts.ask({ method: 'GET', path: `${LISTS}/items/delta`, query: { token: '${input.token}', $expand: 'fields' } }, { ...values, token }, { takes: [410], ...(link !== undefined && { link }) })
    if (status === 410) throw cannotSay('SharePoint does not know any more what has changed since')
    const { value: items, '@odata.nextLink': next } = value as unknown as { value: Item[]; '@odata.nextLink'?: string }
    if (!Array.isArray(items)) throw new TypeError('These are no entries.')
    for (const item of items) {
      if (item.deleted !== undefined || !(await isOurs(parts, item.createdBy))) continue
      if (isAsAsked(there, more, item.fields ?? {})) return item
      // the first version of it says something else, so another run has made it. A later version can be ours, and somebody has worked on it
      if (!/,1"?$/.test(item.eTag ?? '')) throw cannotSay(`this account has made entry ${item.id}, and somebody has changed it since`)
    }
    if (next === undefined || items.length === 0) return null
    link = next
  }
}

/** What was made comes back without the names behind numbers. Whoever wants one hears it from one more question: "nobody" would be wrong. */
async function withNames(parts: FunctionParts, at: JsonObject, item: Item, there: RecordKind): Promise<Item> {
  const names = there.fields.filter(({ name, wordsOf }) => wordsOf !== undefined && parts.own.includes(name))
  if (names.length === 0 || names.every((field) => valueIn(there, field, item.fields ?? {}) !== undefined)) return item
  const { status, value } = await parts.ask({ method: 'GET', path: `${LISTS}/items/{item}`, query: { $expand: '${input.open}' } }, { ...at, item: item.id, open: opened(there, parts.own) }, { takes: [400, 403, 404] })
  if (status === 200) return value as unknown as Item
  parts.note(`SharePoint did not say ${names.map(({ name }) => `"${name}"`).join(', ')}. This does not mean that nothing is there.`)
  return item
}

const makeItem: AppFunction = async (parts) => {
  const { input, own, known, writeDown } = parts
  const more = moreIn(input)
  const { there, at: values } = await listIn(parts, [...own, ...Object.keys(more)])
  const fields = written(there, more, true)
  const made = isText(known?.since) ? await madeSince(parts, values, known.since, there, more) : null
  if (made !== null) return shownItem(await withNames(parts, values, made, there), there, own)
  if (known === null) await writeDown({ since: await latest(parts, values) })
  const { value } = await sent(parts, 'POST', `${LISTS}/items`, { values, body: { fields } })
  return shownItem(await withNames(parts, values, value as unknown as Item, there), there, own)
}

const changeItem: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const [item, more] = [numberOf(input), moreIn(input)]
  const { there, at } = await listIn(parts, Object.keys(more))
  const place = { ...at, item }
  const fields = written(there, more, false)
  const before = await itemWith(parts, place, opened(there, Object.keys(more)))
  const version = before.eTag
  if (!isText(version)) throw new TypeError('SharePoint does not say which version this is.')
  const now = (values: JsonObject): JsonObject => ({ item: before.id, title: titleIn(values), link: before.webUrl ?? null, version: isText(values['@odata.etag']) ? values['@odata.etag'] : version })
  if (known === null && isText(run.version) && run.version !== version) throw new ChangedThere()
  if (isAsAsked(there, more, before.fields ?? {})) return now(before.fields ?? {})
  if (isText(known?.version) && known.version !== version) throw new ChangedThere()
  if (known === null) await writeDown({ version })
  // not twice in one try: when it was done and SharePoint answers with a failure of its own, the second one would be told of another version. The next try reads first
  const { value } = await sent(parts, 'PATCH', `${LISTS}/items/{item}/fields`, { values: place, body: fields, how: { ifVersion: version } })
  return now(value as JsonObject)
}

const deleteItem: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const item = numberOf(input)
  const place = { ...(await listIn(parts)).at, item }
  const before = await parts.ask({ method: 'GET', path: `${LISTS}/items/{item}`, query: { $expand: 'fields($select=Title)' } }, place, known === null ? {} : { takes: [404] })
  // what an earlier try has begun is done
  if (before.status === 404) return {}
  const { eTag: version } = before.value as unknown as Item
  if (!isText(version)) throw new TypeError('SharePoint does not say which version this is.')
  const read = isText(known?.version) ? known.version : run.version
  if (isText(read) && read !== version) throw new ChangedThere()
  if (known === null) await writeDown({ version })
  const { status } = await sent(parts, 'DELETE', `${LISTS}/items/{item}`, { values: place, how: { mayRepeat: true, takes: [404], ifVersion: version } })
  if (status === 404) parts.note('The entry was gone already.')
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-lists': findLists, 'find-list-items': findItems, 'read-list-item': readItem, 'make-list-item': makeItem, 'change-list-item': changeItem, 'delete-list-item': deleteItem,
}
