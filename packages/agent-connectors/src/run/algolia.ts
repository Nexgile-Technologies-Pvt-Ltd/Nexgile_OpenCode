/**
 * Algolia, the search of shops and websites. https://www.algolia.com/doc/rest-api/search
 *
 * A record has no version and no kinds of fields, and what is written is searched a moment later, when its task is over. So the words of before are read
 * right before a change, each new record has a number that is known before it leaves, and whatever goes out twice is there once. What an agent looks
 * for does not count among the searches of people (`analytics: false`).
 */
import { startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type Asks, each, got, isSameJson, sent, textsIn } from './asking.ts'
import { inAnswer, isNotThere, isText, mostOf, NOTHING_BEGUN, versionOf } from './common.ts'
import { isHeldAsNumber, jsonOfText } from './fields.ts'
import type { AppFunction, AppFunctions, AskHow, ChoiceReader, FunctionParts, PrepareParts } from './index.ts'
import { type AppShows, beforeItGoes, type ShownPart } from './shown.ts'

type Row = JsonObject & { objectID: string }
interface Found { hits: Row[]; nbHits: number; nbPages: number; facets?: Record<string, Record<string, number>>; exhaustive?: { nbHits?: boolean; facetsCount?: boolean }; exhaustiveNbHits?: boolean }
interface IndexThere { name: string; entries: number; dataSize: number; updatedAt: string; primary?: string; replicas?: string[] }
/** A value as text, and what it is: Algolia keeps "12" and 12 apart, and finds and sorts them in different ways. */
interface Written { field: string; value: string; as: As }
type As = 'text' | 'number' | 'yes_no' | 'json' | 'empty'

/** A question with a body. It leaves nothing behind. */
const READS = { prepares: true, mayRepeat: true } as const
const USUAL = 20
/** An answer holds ten megabytes, and one record a hundred thousand bytes at most. */
const PAGE = 50
/** What `/1/indexes/*\/objects` takes at once. */
const MOST_AT_ONCE = 1_000
/** Longer values stand in a list only with their beginning. */
const LONGEST_IN_LIST = 1_000
/** So much of deleted records is kept, so that they can be written again. */
const MOST_KEPT = 1_000_000
/** Most changes are searched after a second or two. https://www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/in-depth/index-operations-are-asynchronous */
const READY_MS = [300, 700, 1_000, 2_000, 4_000]
/** What people know a record by, when it has one of these. */
const NAMES = ['name', 'title', 'headline', 'label', 'question', 'subject'] as const

const half = () => new TypeError('Algolia gave half an answer.')
const SAYS_SO = 'All of this stands there already.'

// ── The values of a record ──────────────────────────────────────────────

const kindOf = (value: Json): As => (value === null ? 'empty' : typeof value === 'string' ? 'text' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'yes_no' : 'json')
const textOf = (value: Json | undefined): string => (value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value))
const writtenOf = (row: Row): Written[] => Object.entries(row).flatMap(([field, value]) => (field === 'objectID' ? [] : [{ field, value: textOf(value), as: kindOf(value!) }]))
const recordOf = (row: Row): JsonObject => ({ record: row.objectID, values: writtenOf(row) as unknown as Json })
/** "Chair with arms (chair-17)" */
function calledOf(row: JsonObject, id: string | null): string {
  const name = startOfMaybe(NAMES.map((one) => row[one]).find(isText)?.trim(), 200)
  return name === undefined ? (id ?? '') : id === null ? name : `${name} (${id})`
}
const linesOf = (row: JsonObject): string => Object.entries(row).filter(([field]) => field !== 'objectID').map(([field, value]) => `${field}: ${textOf(value)}`).join('\n')

const KINDS: Readonly<Record<As, string>> = { text: 'a text', number: 'a number', yes_no: 'yes or no', json: 'a list or a value with parts', empty: 'nothing' }
/** The value that is written. `there`: what stands in this field now, or in the other records: a text beside numbers would be found and sorted apart from them. */
function valueIn({ field, value: given, as }: { field: string; value?: Json; as?: Json }, there: Json | undefined): Json {
  const text = typeof given === 'string' ? given : ''
  const usual = there === undefined ? 'text' : kindOf(there)
  const kind = (isText(as) ? as : usual === 'empty' ? 'text' : usual) as As
  const wrong = () => new BadInput(as === undefined || as === null ? `"${field}" has ${KINDS[kind]} there, and "${startOf(text, 100)}" is none. Say in "as" what it is when this is meant.` : `"${startOf(text, 100)}" in "${field}" is not ${KINDS[kind]}.`)
  switch (kind) {
    case 'text': return text
    case 'empty': return null
    case 'number': {
      if (!/^-?\d+(\.\d+)?$/.test(text.trim())) throw wrong()
      if (!isHeldAsNumber(text.trim())) throw new BadInput(`"${field}" has more digits than a number can hold. Say as: text when it may be one.`)
      return Number(text)
    }
    case 'yes_no': {
      const word = text.trim().toLowerCase()
      if (word !== 'true' && word !== 'false') throw wrong()
      return word === 'true'
    }
    case 'json':
      try {
        return jsonOfText(`"${field}"`, text)
      } catch (error) {
        throw error instanceof BadInput ? error : wrong()
      }
  }
}
interface Asked { record: string | null; values: Array<{ field: string; value?: Json; as?: Json }> }
function askedIn({ records }: JsonObject): Asked[] {
  const all = (Array.isArray(records) ? records : []) as unknown as Array<{ record?: Json; values?: Json }>
  const asked = all.map(({ record, values }): Asked => ({ record: isText(record) ? record.trim() : null, values: (Array.isArray(values) ? values : []) as unknown as Asked['values'] }))
  const seen = new Set<string>()
  for (const { record, values } of asked) {
    if (record !== null && seen.has(record)) throw new BadInput(`"${record}" stands in the list twice.`)
    if (record !== null) seen.add(record)
    const fields = values.map(({ field }) => field)
    if (fields.includes('objectID')) throw new BadInput('"objectID" is the number of a record and no value of it. It stands in "record".')
    const twice = fields.find((field, index) => fields.indexOf(field) !== index)
    if (twice !== undefined) throw new BadInput(`"${twice}" stands in one record twice.`)
  }
  return asked
}

// ── Asking ─────────────────────────────────────────────────────────────

/** For an answer that is no list, `most` of the input alone counts. */
const wantedIn = ({ most }: JsonObject): number => (typeof most === 'number' ? most : USUAL)
const indexIn = ({ input }: Pick<FunctionParts, 'input'>): string => String(input.index).trim()
async function searched(parts: Asks, index: string, body: JsonObject, how: AskHow = {}): Promise<Found> {
  const { value } = await sent(parts, 'POST', '/1/indexes/{index}/query', { values: { index }, body: { attributesToHighlight: [], attributesToSnippet: [], analytics: false, ...body }, how: { ...READS, ...how } })
  if (!isObject(value) || !Array.isArray(value.hits) || typeof value.nbHits !== 'number') throw half()
  return value as unknown as Found
}
/** These records as they are now, in this order. Null: it is not there. */
async function rowsOf(parts: Asks, index: string, ids: readonly string[], only: readonly string[] | null): Promise<Array<Row | null>> {
  const size = only === null ? PAGE : only.length === 0 ? MOST_AT_ONCE : PAGE * 4
  const pages = Array.from({ length: Math.ceil(ids.length / size) }, (_, at) => ids.slice(at * size, (at + 1) * size))
  const found = await each(pages, async (some) => {
    const requests = some.map((objectID) => ({ indexName: index, objectID, ...(only !== null && { attributesToRetrieve: ['objectID', ...only] }) }))
    const { value } = await sent(parts, 'POST', '/1/indexes/*/objects', { body: { requests }, how: READS })
    if (!isObject(value) || !Array.isArray(value.results) || value.results.length !== some.length) throw half()
    // a record that is not there and an index that is not there have the same answer, and only the words beside it tell which
    if (isText(value.message) && value.message.includes(`Index ${index} does not exist`)) throw new BadInput(`Algolia has no index "${index}". "list-indexes" shows those that there are.`)
    // they come in the order in which they were asked for
    return (value.results as unknown as Array<Row | null>).map((row, at) => row && { ...row, objectID: row.objectID ?? some[at]! })
  }, 3)
  return found.flat()
}
/** Sends all changes at once: Algolia takes all of them or none. Says whether searches show them already. */
async function written(parts: FunctionParts, index: string, requests: ReadonlyArray<{ action: string; body: JsonObject }>): Promise<boolean> {
  // each has a number that is known before, so twice is as once
  const { value } = await sent(parts, 'POST', '/1/indexes/{index}/batch', { values: { index }, body: { requests: requests as unknown as Json }, how: { mayRepeat: true } })
  if (!isObject(value) || value.taskID === undefined) throw half()
  return isReady(parts, index, value.taskID)
}
/** The task of a change is over. A key that only deletes may not ask for it. */
async function isReady(parts: FunctionParts, index: string, task: Json): Promise<boolean> {
  for (const ms of READY_MS) {
    await parts.wait(ms)
    const { status, value } = await parts.ask({ method: 'GET', path: '/1/indexes/{index}/task/{task}' }, { index, task: String(task) }, { takes: [403] })
    if (status === 403) return false
    if (isObject(value) && value.status === 'published') return true
  }
  return false
}
const madeFrom = (index: string, isVisible: boolean, more: JsonObject): JsonObject => ({ index, ...more, isVisible })

// ── Reading ────────────────────────────────────────────────────────────

/** A name or a value may have any sign in it: https://www.algolia.com/doc/api-reference/api-parameters/filters */
const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`
const isNumber = (text: string): boolean => /^-?\d+(\.\d+)?$/.test(text.trim())
interface Condition { field: string; is: 'one_of' | 'none_of' | 'at_least' | 'at_most'; values: string[] }
const conditionsIn = ({ where }: JsonObject): Condition[] => ((Array.isArray(where) ? where : []) as unknown as Array<{ field: string; is?: Json; values?: Json }>).map(({ field, is, values }) => ({ field, is: (isText(is) ? is : 'one_of') as Condition['is'], values: textsIn(values) }))
/** `asNumbers`: these fields are compared as numbers, because the settings do not open them for a filter by words. */
function filterOf(all: readonly Condition[], asNumbers: ReadonlySet<string>): string {
  return all.map(({ field, is, values }) => {
    if (is === 'at_least' || is === 'at_most') {
      if (values.length !== 1 || !isNumber(values[0]!)) throw new BadInput(`"${is}" takes one number, and "${field}" has "${startOf(values.join('", "'), 200)}". A time stands in Algolia mostly as seconds since 1970, such as 1798761600.`)
      return `${quoted(field)} ${is === 'at_least' ? '>=' : '<='} ${values[0]!.trim()}`
    }
    const ones = values.map((value) => (asNumbers.has(field) ? `${quoted(field)} ${is === 'none_of' ? '!=' : '='} ${value.trim()}` : `${is === 'none_of' ? 'NOT ' : ''}${quoted(field)}:${quoted(value)}`))
    return is === 'none_of' ? ones.join(' AND ') : ones.length === 1 ? ones[0]! : `(${ones.join(' OR ')})`
  }).join(' AND ')
}
const inList = (row: Row): JsonObject => ({ record: row.objectID, values: writtenOf(row).map((one) => (one.value.length > LONGEST_IN_LIST ? { ...one, value: `${startOf(one.value, LONGEST_IN_LIST)}…` } : one)) as unknown as Json })

const find: AppFunction = async (parts) => {
  const { input, note } = parts
  const index = indexIn(parts)
  const [where, countBy, fields] = [conditionsIn(input), textsIn(input.countBy), textsIn(input.fields)]
  const words = isText(input.words) ? input.words : ''
  if (new TextEncoder().encode(words).byteLength > 512) throw new BadInput('Algolia takes 512 bytes of words at most. Take fewer of them.')
  const most = wantedIn(input)
  const ask = (filters: string, page = 0): Promise<Found> => searched(parts, index, { query: words, page, hitsPerPage: Math.min(PAGE, most), ...(filters !== '' && { filters }), ...(countBy.length > 0 && page === 0 && { facets: countBy }), ...(fields.length > 0 && { attributesToRetrieve: fields }) })
  let filters = filterOf(where, new Set())
  let first = await ask(filters)
  const named = [...new Set(where.filter(({ is }) => is === 'one_of' || is === 'none_of').map(({ field }) => field))]
  // Algolia finds nothing by a field that its settings do not open for filters, and does not say so
  if (named.length > 0 && (first.nbHits === 0 || where.some(({ is }) => is === 'none_of'))) {
    const { facets = {} } = await searched(parts, index, { query: '', hitsPerPage: 0, facets: named })
    const closed = named.filter((field) => !Object.hasOwn(facets, field))
    const asNumbers = closed.filter((field) => where.filter((one) => one.field === field && (one.is === 'one_of' || one.is === 'none_of')).every(({ values }) => values.every(isNumber)))
    if (asNumbers.length > 0) first = await ask((filters = filterOf(where, new Set(asNumbers))))
    const silent = closed.filter((field) => !asNumbers.includes(field))
    if (silent.length > 0) note(`Algolia counts nothing by ${silent.map((one) => `"${one}"`).join(' and ')}: perhaps the settings of the index do not open ${silent.length === 1 ? 'it' : 'them'} for filters (attributesForFaceting), and then the filter does nothing.`)
  }
  const hits = [...first.hits]
  const last = Math.min(first.nbPages, Math.ceil(most / PAGE))
  for (let page = 1; page < last && hits.length < most; page++) hits.push(...(await ask(filters, page)).hits)
  const lacking = countBy.filter((field) => !Object.hasOwn(first.facets ?? {}, field))
  if (lacking.length > 0 && first.nbHits > 0) note(`Algolia counts nothing by ${lacking.map((one) => `"${one}"`).join(' and ')}: the settings of the index have to open it for that (attributesForFaceting).`)
  return {
    total: first.nbHits, isExact: (first.exhaustive?.nbHits ?? first.exhaustiveNbHits) !== false, records: hits.slice(0, most).map(inList),
    counts: Object.entries(first.facets ?? {}).flatMap(([field, values]) => Object.entries(values).map(([value, count]) => ({ field, value, count }))),
  }
}

/** All of them: Algolia gives a thousand on a page. */
async function indexesThere(parts: Asks): Promise<IndexThere[]> {
  const all: IndexThere[] = []
  for (let page = 0; ; page++) {
    const value = await got(parts, '/1/indexes', { query: { page, hitsPerPage: MOST_AT_ONCE } })
    if (!isObject(value) || !Array.isArray(value.items)) throw half()
    all.push(...(value.items as unknown as IndexThere[]))
    if (value.items.length === 0 || page + 1 >= Number(value.nbPages ?? 1)) return all
  }
}
const listIndexes: AppFunction = async (parts) => {
  const words = isText(parts.input.words) ? parts.input.words.toLowerCase().split(/\s+/) : []
  const found = (await indexesThere(parts)).filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)))
  const most = mostOf(parts, 100)
  return {
    found: found.slice(0, most).map(({ name, entries, dataSize, updatedAt, primary, replicas = [] }) => ({ index: name, records: entries, bytes: dataSize, changedAt: updatedAt, ...(primary !== undefined && { copyOf: primary }), copies: replicas.map((one) => /^virtual\((.+)\)$/.exec(one)?.[1] ?? one) })),
    more: found.length > most,
  }
}

const readRecord: AppFunction = async (parts) => {
  const row = await got(parts, '/1/indexes/{index}/{record}', { values: { index: indexIn(parts), record: String(parts.input.record).trim() } })
  if (!isObject(row) || !isText(row.objectID)) throw half()
  return { index: indexIn(parts), ...recordOf(row as Row) }
}

/** What stands in the settings under these names, in words of ours. Everything else goes along as it is. */
const TOLD = ['searchableAttributes', 'attributesForFaceting', 'customRanking', 'ranking', 'replicas', 'unretrievableAttributes', 'attributesToRetrieve', 'queryLanguages', 'indexLanguages', 'paginationLimitedTo'] as const
const readSettings: AppFunction = async (parts) => {
  const all = await got(parts, '/1/indexes/{index}/settings', { values: { index: indexIn(parts) }, query: { getVersion: 2 } })
  if (!isObject(all)) throw half()
  const orders = [...textsIn(all.ranking), ...textsIn(all.customRanking)].flatMap((one) => { const [, order, field] = /^(asc|desc)\((.+)\)$/.exec(one) ?? []; return field ? [{ field, order: order! }] : [] })
  return {
    index: indexIn(parts),
    // fields on one level stand in one entry with a comma between them
    searches: textsIn(all.searchableAttributes).map((one) => one.replace(/\bunordered\(([^)]*)\)/g, '$1')),
    filters: textsIn(all.attributesForFaceting).map((one) => ({ field: /^\w+\((.+)\)$/.exec(one)?.[1] ?? one, isCounted: !one.startsWith('filterOnly(') })),
    sorts: orders, copies: textsIn(all.replicas).map((one) => /^virtual\((.+)\)$/.exec(one)?.[1] ?? one), hidden: textsIn(all.unretrievableAttributes),
    languages: [...new Set([...textsIn(all.queryLanguages), ...textsIn(all.indexLanguages)])], ...(typeof all.paginationLimitedTo === 'number' && { reach: all.paginationLimitedTo }),
    others: Object.entries(all).flatMap(([setting, value]) => ((TOLD as readonly string[]).includes(setting) || value === null || value === undefined || setting === 'version' ? [] : [{ setting, value: textOf(value) }])),
  }
}

const DAY_MS = 86_400_000
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
interface Counted { count: number; noResultCount: number; rate: number | null }
const readNumbers: AppFunction = async (parts) => {
  const { input, now } = parts
  const until = isText(input.until) ? input.until : dayOf(now().getTime())
  const from = isText(input.from) ? input.from : dayOf(Date.parse(until) - 7 * DAY_MS)
  if (from > until) throw new BadInput('"from" is after "until".')
  const query = { index: indexIn(parts), startDate: from, endDate: until }
  const limit = wantedIn(input)
  const all = (await got(parts, '/2/searches/noResultRate', { at: 'numbers', query })) as unknown as Counted & { dates?: Array<Counted & { date: string }> }
  if (!isObject(all as unknown as Json) || typeof all.count !== 'number' || !Array.isArray(all.dates)) throw half()
  const listOf = async <One>(path: string): Promise<One[]> => {
    const value = await got(parts, path, { at: 'numbers', query: { ...query, limit } })
    if (!isObject(value) || !(Array.isArray(value.searches) || value.searches === null)) throw half()
    return (value.searches ?? []) as unknown as One[]
  }
  const [top, none] = all.count === 0 ? [[], []] : await Promise.all([listOf<{ search: string; count: number; nbHits: number }>('/2/searches'), listOf<{ search: string; count: number; withFilterCount?: number }>('/2/searches/noResults')])
  return {
    index: query.index, from, until, searches: all.count, withoutResult: all.noResultCount, percentWithoutResult: (all.count === 0 ? 0 : (inAnswer(all.noResultCount, 'the number of searches without a result') / all.count) * 100).toFixed(2),
    days: all.dates.map(({ date, count, noResultCount }) => ({ day: date, searches: count, withoutResult: noResultCount })),
    mostSearched: top.map(({ search, count, nbHits }) => ({ words: search, searches: count, results: nbHits })),
    foundNothing: none.map(({ search, count, withFilterCount }) => ({ words: search, searches: count, ...(withFilterCount !== undefined && { withFilter: withFilterCount }) })),
  }
}

// ── Adding ─────────────────────────────────────────────────────────────

type Adding = Pick<PrepareParts, 'input' | 'ask'> & { known: JsonObject | null }
interface New { index: string; isNew: boolean; rows: Array<{ record: string | null; row: JsonObject }> }
async function newOnes(parts: Adding): Promise<New> {
  const { input, known } = parts
  const index = indexIn(parts)
  const asked = askedIn(input)
  const fields = [...new Set(asked.flatMap(({ values }) => values.map(({ field }) => field)))]
  // one record of the index says which of these fields hold numbers there
  const sample = await searched(parts, index, { query: '', hitsPerPage: 1, attributesToRetrieve: fields }).catch((error: unknown) => {
    // Algolia makes an index with the first record that goes into it, also after a slip of the pen
    if (isNotThere(error) && input.isNewIndex === true) return null
    throw error
  })
  const like = sample?.hits[0] ?? {}
  const rows = asked.map(({ record, values }) => ({ record, row: Object.fromEntries(values.map((one) => [one.field, valueIn(one, (like as JsonObject)[one.field])])) }))
  const given = asked.flatMap(({ record }) => (record === null ? [] : [record]))
  // after the first try, those that are there can be ours
  if (sample !== null && known === null && given.length > 0) {
    const there = (await rowsOf(parts, index, given, [])).flatMap((row) => (row === null ? [] : [row.objectID]))
    if (there.length > 0) throw new BadInput(`${there.slice(0, 5).map((one) => `"${one}"`).join(', ')}${there.length > 5 ? ` and ${there.length - 5} more` : ''} ${there.length === 1 ? 'is' : 'are'} there already. "change-records" changes single fields of a record.`)
  }
  return { index, isNew: sample === null, rows }
}
/** The same in every try, so that a record without a number of its own is there once. */
const idsFor = (input: JsonObject, attempt: Json | undefined): string[] => askedIn(input).map(({ record }, at) => record ?? `${String(attempt)}-${at + 1}`)

const addRecords: AppFunction = async (parts) => {
  await parts.turn(indexIn(parts))
  const { index, rows } = await newOnes(parts)
  const records = idsFor(parts.input, parts.run.attempt)
  await parts.writeDown({ hasBegun: true })
  return madeFrom(index, await written(parts, index, rows.map(({ row }, at) => ({ action: 'addObject', body: { ...row, objectID: records[at]! } }))), { records })
}
const addedRecords: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const records = idsFor(parts.input, parts.run.attempt)
  const there = await rowsOf(parts, indexIn(parts), records, []).catch((error: unknown) => {
    // the index comes with the first record
    if (error instanceof BadInput) return []
    throw error
  })
  // a record that is on its way is not there yet, and writing it once more does no harm
  return there.length === records.length && there.every((one) => one !== null) ? { found: [madeFrom(indexIn(parts), true, { records })] } : NOTHING_BEGUN
}

// ── Changing ───────────────────────────────────────────────────────────

interface Change { record: string; field: string; before: Json | undefined; after: Json }
interface Changing { index: string; rows: Map<string, Row>; changes: Change[] }
async function changesOf(parts: Pick<PrepareParts, 'input' | 'ask'>): Promise<Changing> {
  const index = indexIn(parts)
  const asked = askedIn(parts.input)
  const fields = [...new Set(asked.flatMap(({ values }) => values.map(({ field }) => field.split('.')[0]!).concat(values.map(({ field }) => field))))]
  const ids = asked.map(({ record }) => record!)
  const found = await rowsOf(parts, index, ids, [...new Set([...fields, ...NAMES])])
  const missing = ids.filter((_, at) => found[at] === null)
  if (missing.length > 0) throw new BadInput(`${missing.slice(0, 5).map((one) => `"${one}"`).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''} ${missing.length === 1 ? 'is' : 'are'} not in the index "${index}".`)
  const changes = asked.flatMap(({ record, values }, at) => values.map((one): Change => {
    const row = found[at]!
    const [whole] = one.field.split('.')
    if (whole !== one.field && !Object.hasOwn(row, one.field) && isObject(row[whole!])) throw new BadInput(`"${whole}" is one value with parts, and Algolia changes only all of it. Read the record, and write "${whole}" with "as: json".`)
    return { record: record!, field: one.field, before: row[one.field], after: valueIn(one, row[one.field]) }
  }))
  return { index, rows: new Map(found.map((row) => [row!.objectID, row!])), changes }
}
const isSo = ({ before, after }: Change): boolean => isSameJson(before, after)
interface Kept { record: string; field: string; before: string; after: string; was: Written }
const keptIn = (known: JsonObject | null): Kept[] => (Array.isArray(known?.changes) ? (known.changes as unknown as Kept[]) : [])
const digestOf = (value: Json | undefined): Promise<string> => versionOf(value ?? null)
/** Where each change stands, by what was there before the first try. */
async function stateOf(kept: readonly Kept[], rows: ReadonlyMap<string, JsonObject>): Promise<'done' | 'open' | 'other'> {
  const all = await Promise.all(kept.map(async ({ record, field, before, after }) => { const now = await digestOf(rows.get(record)?.[field]); return now === after ? 'done' : now === before ? 'open' : 'other' }))
  return all.includes('other') ? 'other' : all.every((one) => one === 'done') ? 'done' : 'open'
}
const changedFrom = (index: string, isVisible: boolean, kept: readonly Kept[]): JsonObject => {
  const records = [...Map.groupBy(kept, ({ record }) => record)]
  return madeFrom(index, isVisible, { records: records.map(([record]) => record), before: records.map(([record, some]) => ({ record, values: some.map(({ was }) => was) })) as unknown as Json })
}

const changeRecords: AppFunction = async (parts) => {
  await parts.turn(indexIn(parts))
  const { index, rows, changes } = await changesOf(parts)
  let kept = keptIn(parts.known)
  if (parts.known === null) {
    const real = changes.filter((one) => !isSo(one))
    if (real.length === 0) throw new BadInput(SAYS_SO)
    kept = await Promise.all(real.map(async ({ record, field, before, after }) => ({ record, field, before: await digestOf(before), after: await digestOf(after), was: { field, value: textOf(before), as: kindOf(before ?? null) } })))
    await parts.writeDown({ changes: kept as unknown as Json }, 'before')
  } else {
    const state = await stateOf(kept, rows)
    if (state === 'done') return changedFrom(index, true, kept)
    if (state === 'other') throw new ChangedThere('Somebody else has changed one of these records in the meantime. Nothing more was written. Read them again.')
  }
  const ours = new Set(kept.map(({ record, field }) => JSON.stringify([record, field])))
  const bodies = Map.groupBy(changes.filter(({ record, field }) => ours.has(JSON.stringify([record, field]))), ({ record }) => record)
  const isVisible = await written(parts, index, [...bodies].map(([record, some]) => ({ action: 'partialUpdateObjectNoCreate', body: { ...Object.fromEntries(some.map(({ field, after }) => [field, after])), objectID: record } })))
  return changedFrom(index, isVisible, kept)
}
const changedRecords: AppFunction = async (parts) => {
  const kept = keptIn(parts.known)
  if (kept.length === 0) return NOTHING_BEGUN
  const ids = [...new Set(kept.map(({ record }) => record))]
  const found = await rowsOf(parts, indexIn(parts), ids, [...new Set(kept.map(({ field }) => field))])
  const state = await stateOf(kept, new Map(ids.map((id, at) => [id, found[at] ?? {}])))
  return state === 'done' ? { found: [changedFrom(indexIn(parts), true, kept)] } : state === 'open' ? NOTHING_BEGUN : { found: [] }
}

// ── Deleting ───────────────────────────────────────────────────────────

async function thoseThere(parts: Pick<PrepareParts, 'input' | 'ask'>): Promise<{ index: string; rows: Row[]; notThere: string[] }> {
  const index = indexIn(parts)
  const ids = [...new Set(textsIn(parts.input.records).map((one) => one.trim()))]
  const found = await rowsOf(parts, index, ids, null)
  return { index, rows: found.filter((one) => one !== null), notThere: ids.filter((_, at) => found[at] === null) }
}
function canBeKept(rows: readonly Row[], index: string): void {
  if (rows.length === 0) throw new BadInput(`None of these records is in the index "${index}".`)
  if (JSON.stringify(rows).length > MOST_KEPT) throw new BadInput('These records are too large to be deleted in one go: what stood in them is kept, so that it can be written again. Take fewer of them.')
}
const deletedFrom = (index: string, isVisible: boolean, rows: readonly Row[], notThere: readonly string[]): JsonObject => madeFrom(index, isVisible, { records: rows.map(recordOf), notThere: [...notThere] })
const keptRows = (known: JsonObject | null): { rows: Row[]; notThere: string[] } | null => (Array.isArray(known?.rows) ? { rows: known.rows as unknown as Row[], notThere: textsIn(known.notThere) } : null)

const deleteRecords: AppFunction = async (parts) => {
  await parts.turn(indexIn(parts))
  const index = indexIn(parts)
  let kept = keptRows(parts.known)
  if (kept === null) {
    const { rows, notThere } = await thoseThere(parts)
    canBeKept(rows, index)
    kept = { rows, notThere }
    await parts.writeDown(kept as unknown as JsonObject, 'before')
  }
  const isVisible = await written(parts, index, kept.rows.map(({ objectID }) => ({ action: 'deleteObject', body: { objectID } })))
  return deletedFrom(index, isVisible, kept.rows, kept.notThere)
}
const deletedRecords: AppFunction = async (parts) => {
  const kept = keptRows(parts.known)
  if (kept === null) return NOTHING_BEGUN
  const there = await rowsOf(parts, indexIn(parts), kept.rows.map(({ objectID }) => objectID), [])
  return there.every((one) => one === null) ? { found: [deletedFrom(indexIn(parts), true, kept.rows, kept.notThere)] } : NOTHING_BEGUN
}

export const RUN: AppFunctions[string] = {
  find, 'list-indexes': listIndexes, 'read-record': readRecord, 'read-settings': readSettings, 'read-numbers': readNumbers,
  'add-records': addRecords, 'added-records': addedRecords, 'change-records': changeRecords, 'changed-records': changedRecords, 'delete-records': deleteRecords, 'deleted-records': deletedRecords,
}

export const SHOW: AppShows[string] = {
  'what-is-new': beforeItGoes(async (parts) => {
    const { index, isNew, rows } = await newOnes(parts)
    return { parts: rows.map(({ record, row }): ShownPart => ({ title: calledOf(row, record), text: linesOf(row) })), records: rows.length, facts: [{ kind: isNew ? 'makes' : 'into', value: index }] }
  }),
  'what-changes': beforeItGoes(async (parts) => {
    const { index, rows, changes } = await changesOf(parts)
    const real = changes.filter((one) => !isSo(one))
    if (real.length === 0) throw new BadInput(SAYS_SO)
    return { parts: real.map(({ record, field, before, after }): ShownPart => ({ to: calledOf(rows.get(record)!, record), title: field, before: textOf(before), text: textOf(after) })), records: new Set(real.map(({ record }) => record)).size, facts: [{ kind: 'belongs_to', value: index }] }
  }),
  'what-is-deleted': beforeItGoes(async (parts) => {
    const { index, rows, notThere } = await thoseThere(parts)
    canBeKept(rows, index)
    return { parts: rows.map((row): ShownPart => ({ title: calledOf(row, row.objectID), text: linesOf(row) })), records: rows.length, leftOut: notThere.map((name) => ({ name, why: 'not_there' as const })), facts: [{ kind: 'belongs_to', value: index }] }
  }),
}

/** A copy that only sorts otherwise says of which index it is one. */
const indexes: ChoiceReader = async (parts) => (await indexesThere(parts)).map(({ name, primary }) => ({ value: name, title: name, ...(primary !== undefined && { about: primary }) }))
export const CHOICES: Readonly<Record<string, ChoiceReader>> = { index: indexes }
