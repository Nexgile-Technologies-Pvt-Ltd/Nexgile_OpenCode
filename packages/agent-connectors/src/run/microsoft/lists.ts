/**
 * The lists of SharePoint: https://learn.microsoft.com/en-us/graph/api/resources/list
 *
 * Every list has columns of its own, so the fields of an entry are those of the company (`fields_of`), and the number of a list names its site too:
 * Graph finds a list only within one. `Sites.Selected` is enough here, as for the libraries.
 *
 * Three traps, and what is done about them:
 *
 * - A day comes as a moment: midnight where the site is, told in UTC, which can be the day before. So half a day is added or taken (`dayIn`).
 * - An empty column is not in the answer, and neither is the name behind a number. So the columns of the list say what was asked for and is empty.
 * - A new entry takes no key against repeats. So the place in the list of changes is written down first, and the next try looks at what came after it.
 */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { type Asks, got, instant, sent, timeIn } from '../asking.ts'
import { isSameText, isText } from '../common.ts'
import { noKind, type RecordField, type RecordKind, writtenFields } from '../fields.ts'
import type { AppFunction, FieldReader, FunctionParts } from '../index.ts'
import { listed, quoted, timeOf } from './common.ts'
import { type By, isOurs, nameOfWho, siteAt } from './files.ts'

// ── Which list ────────────────────────────────────────────────────────────────────────

/** `<site>/<list>`: fabrikam.sharepoint.com,<guid>,<guid>/<guid>. */
const LIST = /^([\w.-]+,[\w-]+,[\w-]+)\/([\w-]+)$/
const LISTS = '/sites/{site}/lists/{list}'
function listOf(value: Json | undefined): JsonObject {
  const [, site, list] = LIST.exec(isText(value) ? value.trim() : '') ?? []
  if (site === undefined || list === undefined) throw new BadInput('This is no number of a list. "find-lists" gives the numbers of the lists of a site.')
  return { site, list }
}
const ITEM = /^[1-9]\d{0,9}$/
function placeOf({ list, item }: JsonObject): JsonObject {
  if (!isText(item) || !ITEM.test(item.trim())) throw new BadInput('"item" is the number of an entry in the list, such as "17".')
  return { ...listOf(list), item: item.trim() }
}

interface List { id: string; displayName?: string; description?: string; webUrl?: string; list?: { hidden?: boolean; template?: string } }
/** A library of files is a list too, and has actions of its own. */
const isLibrary = ({ list }: List): boolean => list?.template === 'documentLibrary'
const findLists: AppFunction = async (parts) => {
  const site = await siteAt(parts, parts.input.site)
  const { all } = await listed<List>(parts, '/sites/{site}/lists', parts.limit + 1, { values: { site: site.id }, query: { $select: 'id,displayName,description,webUrl,list' }, page: null, isSome: true }, (page) => page.filter((one) => !isLibrary(one) && one.list?.hidden !== true))
  return { lists: all.map(({ id, displayName, description, webUrl }) => ({ list: `${site.id}/${id}`, name: displayName ?? '', about: isText(description) ? description : null, site: site.displayName ?? '', link: webUrl ?? null })) }
}

// ── Its columns ───────────────────────────────────────────────────────────────────────

interface Column {
  name: string
  displayName?: string
  description?: string
  hidden?: boolean
  readOnly?: boolean
  required?: boolean
  defaultValue?: JsonObject | null
  text?: { maxLength?: number; allowMultipleLines?: boolean }
  number?: { decimalPlaces?: string }
  currency?: JsonObject
  boolean?: JsonObject
  dateTime?: { format?: string }
  choice?: { allowTextEntry?: boolean; choices?: string[]; displayAs?: string }
  lookup?: { allowMultipleValues?: boolean }
  personOrGroup?: { allowMultipleSelection?: boolean }
  calculated?: { outputType?: string }
}
/** Those that every list has. Graph gives them among the others, and nothing but their names tells them apart. */
const OF_SHAREPOINT = new Set(['ContentType', 'Modified', 'Created', 'Author', 'Editor', 'Attachments', 'Edit', 'LinkTitle', 'LinkTitleNoMenu', 'DocIcon', 'ItemChildCount', 'FolderChildCount', 'AppAuthor', 'AppEditor', 'ID', 'ComplianceAssetId'])
/** `_UIVersionString` is one too, and `_x0031__x002e_` is what somebody has called "1." */
const isOfSharePoint = ({ name }: Column): boolean => OF_SHAREPOINT.has(name) || /^_(?!x[0-9a-f]{4}_)/i.test(name)
/** A column that leads to somebody or to another entry gives a number below this name, and the words below its own one: https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset */
const NUMBER = 'LookupId'
const LINE = 255
const LINES = 63_999

function fieldsOf(column: Column): RecordField[] {
  const { name, displayName, description, readOnly, required, defaultValue, text, number, currency, boolean, dateTime, choice, lookup, personOrGroup, calculated } = column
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

export const FIELDS: FieldReader = {
  async of(kind, { ask }): Promise<RecordKind> {
    if (!LIST.test(kind)) throw noKind('SharePoint', kind)
    const values = listOf(kind)
    const { status, value } = await ask({ method: 'GET', path: LISTS, query: { $select: 'id,displayName,list' } }, values, { takes: [404] })
    if (status === 404) throw noKind('SharePoint', kind)
    const list = value as unknown as List
    if (isLibrary(list)) throw new BadInput(`"${list.displayName ?? ''}" is a library with files. "find-files" lists what is in it.`)
    const all: Column[] = []
    for (let next: URLSearchParams | null = new URLSearchParams(); next !== null; ) {
      const turns = [...next]
      const { value: page } = await ask({ method: 'GET', path: `${LISTS}/columns`, query: Object.fromEntries(turns.map(([name], at) => [name, `\${input.turn_${at}}`])) }, { ...values, ...Object.fromEntries(turns.map(([, text], at) => [`turn_${at}`, text])) })
      const { value: columns, '@odata.nextLink': link } = page as unknown as { value: Column[]; '@odata.nextLink'?: string }
      if (!Array.isArray(columns)) throw new TypeError('These are no columns.')
      all.push(...columns)
      next = link !== undefined && columns.length > 0 ? new URL(link).searchParams : null
    }
    return { kind, title: list.displayName ?? kind, fields: all.filter((one) => one.hidden !== true && !isOfSharePoint(one)).flatMap(fieldsOf) }
  },
}

// ── Days ──────────────────────────────────────────────────────────────────────────────

const HOUR = 60 * 60_000
/** The day of a moment that stands for a whole one: midnight at the site, wherever between UTC-10 and UTC+13 it is. */
export const dayIn = (text: string): string => new Date(Date.parse(timeOf(text)) + 13 * HOUR).toISOString().slice(0, 10)
/** A moment that is within this day everywhere between UTC-10 and UTC+13. Planner writes its days like this too. */
export const middayOf = (day: string): string => `${day}T10:00:00Z`
/** The first moment that belongs to this day (`dayIn`). */
const beginOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) - 13 * HOUR

// ── An entry ──────────────────────────────────────────────────────────────────────────

interface Item { id: string; eTag?: string; webUrl?: string; createdDateTime?: string; lastModifiedDateTime?: string; createdBy?: By; lastModifiedBy?: By; deleted?: JsonObject; fields?: JsonObject }

const keyOf = ({ name, key }: RecordField): string => key ?? name
/** "Up to 12 lookup fields may be requested in a single query": https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset */
const MOST_LOOKED_UP = 12
/** What to ask for: the title, and the fields that the package wants. */
function opened(there: RecordKind, own: readonly string[]): string {
  const wanted = there.fields.filter(({ name }) => own.includes(name))
  if (wanted.filter(({ wordsOf }) => wordsOf !== undefined).length > MOST_LOOKED_UP) throw new BadInput(`SharePoint gives at most ${MOST_LOOKED_UP} fields at once that name a person or another entry.`)
  // with the words goes their number: without it, "nobody" and "not told" look the same
  const words = wanted.flatMap(({ wordsOf }) => there.fields.filter(({ name }) => name === wordsOf))
  return `fields($select=${[...new Set(['Title', ...[...wanted, ...words].map(keyOf)])].join(',')})`
}

/** Undefined: Graph did not say it. An empty column is not in its answer. */
function valueIn(there: RecordKind, field: RecordField, values: JsonObject): Json | undefined {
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

function shown(item: Item, there: RecordKind, own: readonly string[]): JsonObject {
  if (!isText(item.id) || item.fields === undefined) throw new TypeError('This is no entry of a list.')
  return {
    item: item.id, title: titleIn(item.fields), link: item.webUrl ?? null, madeAt: timeOf(item.createdDateTime), madeBy: nameOfWho(item.createdBy), changedAt: timeOf(item.lastModifiedDateTime), changedBy: nameOfWho(item.lastModifiedBy),
    own: ownIn(there, own, item.fields), version: item.eTag ?? null,
  }
}
const titleIn = ({ Title: title }: JsonObject): string | null => (isText(title) ? title : null)

const itemWith = async (parts: Asks, place: JsonObject, expand: string): Promise<Item> => (await got(parts, `${LISTS}/items/{item}`, { values: place, query: { $expand: expand } })) as unknown as Item

const readItem: AppFunction = async (parts) => {
  const place = placeOf(parts.input)
  const there = await parts.fields(String(parts.input.list).trim(), parts.own)
  return shown(await itemWith(parts, place, opened(there, parts.own)), there, parts.own)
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
const findItems: AppFunction = async (parts) => {
  const { input, own, limit } = parts
  const values = listOf(input.list)
  const conditions = (Array.isArray(input.conditions) ? input.conditions : []) as unknown as Condition[]
  const there = await parts.fields(String(input.list).trim(), [...own, ...conditions.map(({ field }) => field)])
  const filter = [...conditions.map((one) => condition(there, one)), ...(isText(input.changedSince) ? [`fields/Modified ge ${quoted(instant(timeIn(input.changedSince, 'changedSince')))}`] : [])]
  const { all } = await listed<Item>(parts, `${LISTS}/items`, limit + 1, {
    values, query: { $expand: opened(there, own), $filter: filter.length === 0 ? null : filter.join(' and ') }, page: 200, ...(filter.length > 0 && { headers: ALSO_WITHOUT_INDEX }),
  })
  return { items: all.map((item) => shown(item, there, own)) }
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

const makeItem: AppFunction = async (parts) => {
  const { input, own, known, writeDown } = parts
  const values = listOf(input.list)
  const more = moreIn(input)
  const there = await parts.fields(String(input.list).trim(), [...own, ...Object.keys(more)])
  const fields = written(there, more, true)
  const made = isText(known?.since) ? await madeSince(parts, values, known.since, there, more) : null
  if (made !== null) return shown(made, there, own)
  if (known === null) await writeDown({ since: await latest(parts, values) })
  const { value } = await sent(parts, 'POST', `${LISTS}/items`, { values, body: { fields } })
  return shown(value as unknown as Item, there, own)
}

const changeItem: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const place = placeOf(input)
  const more = moreIn(input)
  const there = await parts.fields(String(input.list).trim(), Object.keys(more))
  const fields = written(there, more, false)
  const before = await itemWith(parts, place, opened(there, Object.keys(more)))
  const version = before.eTag
  if (!isText(version)) throw new TypeError('SharePoint does not say which version this is.')
  const now = (values: JsonObject): JsonObject => ({ item: before.id, title: titleIn(values), link: before.webUrl ?? null, version: isText(values['@odata.etag']) ? values['@odata.etag'] : version })
  if (known === null && isText(run.version) && run.version !== version) throw new ChangedThere()
  if (isAsAsked(there, more, before.fields ?? {})) return now(before.fields ?? {})
  if (isText(known?.version) && known.version !== version) throw new ChangedThere()
  if (known === null) await writeDown({ version })
  const { value } = await sent(parts, 'PATCH', `${LISTS}/items/{item}/fields`, { values: place, body: fields, how: { ifVersion: version, mayRepeat: true } })
  return now(value as JsonObject)
}

const deleteItem: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const place = placeOf(input)
  if (known === null) {
    const { eTag } = await itemWith(parts, place, 'fields($select=Title)')
    if (isText(run.version) && run.version !== eTag) throw new ChangedThere()
    await writeDown({ version: eTag ?? null })
  }
  const { status } = await sent(parts, 'DELETE', `${LISTS}/items/{item}`, { values: place, how: { mayRepeat: true, takes: [404], ...(isText(run.version) && { ifVersion: run.version }) } })
  if (status === 404) parts.note('The entry was gone already.')
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-lists': findLists, 'find-list-items': findItems, 'read-list-item': readItem, 'make-list-item': makeItem, 'change-list-item': changeItem, 'delete-list-item': deleteItem,
}
