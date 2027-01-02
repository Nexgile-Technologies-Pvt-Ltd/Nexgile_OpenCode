/** What all parts of HubSpot need: the kinds of records, a search page by page, and the values of properties as HubSpot takes them. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import { writtenFields } from '../fields.ts'
import type { PrepareParts } from '../index.ts'

/** The property with the number of the attempt. An administrator makes it once for each kind of record. */
export const HUBSPOT_MARK = 'nexgile_attempt'
export const CRM = '/crm/objects/2026-09'
export const LINKS = '/crm/associations/2026-09'

export type Asks = Pick<PrepareParts, 'ask'>
export interface Row {
  id: string
  properties: Record<string, string | null>
  createdAt: string
  updatedAt: string
  archived?: boolean
  associations?: Readonly<Record<string, { results: Array<{ id: string; type?: string }> } | undefined>>
}

export interface Kind {
  one: string
  /** As HubSpot calls it in an address. */
  many: string
  title: string
  /** Our names, and those of the properties. */
  fields: Readonly<Record<string, string>>
  changed: string
  /** The kinds that a new one can belong to, with the number of the association (https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide). */
  belongsTo: Readonly<Record<string, number>>
}

export function time(value: string): string {
  const at = Date.parse(value)
  if (Number.isNaN(at)) throw new BadInput(`"${startOf(value, 40)}" is no time.`)
  return String(at)
}
/** Our own number of a record. A name or a path would ask for something else. */
export function numberOf(value: Json | undefined, what: string): string {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) throw new BadInput(`"${what}" has to be a number of HubSpot, with digits only.`)
  return value
}
/** A list of numbers of the input, each once. */
export const numbersOf = (value: Json | undefined, what: string): string[] => [...new Set(listOf<Json>(value).map((one) => numberOf(one, what)))]
export const listOf = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
export const textOr = (value: Json | undefined): string | null => (isText(value) ? value : null)
/** Without what says nothing. */
export const said = (values: Record<string, Json | undefined>): JsonObject => Object.fromEntries(Object.entries(values).filter((one): one is [string, Json] => one[1] !== undefined))

/** A question that HubSpot takes as a POST: nothing is changed by it, and once more does no harm. */
export const QUESTION = { prepares: true, mayRepeat: true } as const

export const is = (propertyName: string, value: string): JsonObject => ({ propertyName, operator: 'EQ', value })
export const since = (propertyName: string, at: string): JsonObject => ({ propertyName, operator: 'GTE', value: at })
export const link = (id: string, associationTypeId: number): JsonObject => ({ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId }] })

// ── A question ────────────────────────────────────────────────────────────────────────────────

/** "200 per page", and "paging beyond 10,000 results is not possible": https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm */
const PAGE = 200
export const MOST_FOUND = 10_000
export interface Question { words?: string; filters?: JsonObject[]; names: readonly string[]; sort?: string; isOldestFirst?: true }

/** The words and the conditions as the search takes them. */
export function askedFor({ words, filters = [] }: Pick<Question, 'words' | 'filters'>): JsonObject {
  // HubSpot finds everything for words without a letter
  if (words !== undefined && !/[\p{L}\p{N}]/u.test(words)) throw new BadInput('The words to look for have no letter and no digit.')
  // more than six filters do not fit into one group, and two groups would mean one or the other
  if (filters.length > 6) throw new BadInput('HubSpot takes at most six conditions beside the words at once.')
  return { ...(words !== undefined && { words: words.trim() }), ...(filters.length > 0 && { groups: [{ filters }] }) }
}
/** As many as somebody wants and one more, which says that there are more. */
export async function searched({ ask, note }: Pick<PrepareParts, 'ask' | 'note'>, object: string, { names, sort = 'createdate', isOldestFirst, ...asked }: Question, limit: number): Promise<Row[]> {
  const found: Row[] = []
  const most = Math.min(limit + 1, MOST_FOUND)
  for (let after: string | undefined; ;) {
    const { value } = await ask(
      { method: 'POST', path: `${CRM}/{object}/search`, body: { query: '${input.words}', filterGroups: '${input.groups}', properties: '${input.names}', sorts: [{ propertyName: '${input.sort}', direction: isOldestFirst ? 'ASCENDING' : 'DESCENDING' }], limit: '${input.limit}', after: '${input.after}' } },
      { object, ...askedFor(asked), names: [...names], sort, limit: Math.min(PAGE, most - found.length), ...(after !== undefined && { after }) }, QUESTION,
    )
    const { results, paging } = value as unknown as { results: Row[]; paging?: { next?: { after?: string } } }
    found.push(...results)
    after = paging?.next?.after
    if (after === undefined) return found
    if (found.length >= most) {
      if (most === MOST_FOUND) note(`HubSpot shows at most 10,000 results of one search. There are more: narrow it, such as by the time when a record was made.`)
      return found
    }
  }
}

// ── Records ───────────────────────────────────────────────────────────────────────────────────

/** "The batch endpoints take up to 100 records" (https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis). */
export const BATCH = 100
export const inParts = <T>(all: readonly T[], size = BATCH): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, at) => all.slice(at * size, (at + 1) * size))

/** Those that are there, by their number or by a property of which each value is there once. What is not there is left out. */
export async function readAll({ ask }: Asks, object: string, ids: readonly string[], names: readonly string[], { by, archived }: { by?: string; archived?: true } = {}): Promise<Row[]> {
  const found: Row[] = []
  for (const some of inParts([...new Set(ids)])) {
    const { value } = await ask(
      { method: 'POST', path: `${CRM}/{object}/batch/read`, ...(archived && { query: { archived: true } }), body: { ...(by !== undefined && { idProperty: '${input.by}' }), properties: '${input.names}', inputs: '${input.inputs}' } },
      { object, names: [...names], inputs: some.map((id) => ({ id })), ...(by !== undefined && { by }) }, QUESTION,
    )
    found.push(...(value as unknown as { results: Row[] }).results)
  }
  return found
}
/**
 * HubSpot changes a record whatever somebody else has written into it a moment before, and takes no condition. So a change that rests on what was read asks
 * right before it whether the record is still the one of then.
 */
export async function asItWasRead({ ask, run }: Pick<PrepareParts, 'ask' | 'run'>, object: string, id: string): Promise<void> {
  if (!isText(run.version ?? undefined)) return
  const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{id}`, query: { properties: 'hs_object_id' } }, { object, id })
  isStillThat(run.version!, (value as unknown as Row).updatedAt)
}
export function isStillThat(read: string | null | undefined, now: string | null | undefined): void {
  if (isText(read ?? undefined) && read !== now) throw new ChangedThere('Somebody has changed this record in HubSpot since it was read. Read it again.')
}
/** The ones that hang on a record, each once, in the order of their numbers. One with a label of its own stands there twice. */
export const beside = ({ associations }: Row, name: string): string[] => [...new Set((associations?.[name]?.results ?? []).map(({ id }) => id))].sort((a, b) => Number(a) - Number(b))

/** Everything that belongs to a record, also more than its own answer holds. */
export async function joinedTo({ ask }: Asks, object: string, id: string, to: string): Promise<Array<{ id: string; types: Array<{ category: string; typeId: number; label: string | null }> }>> {
  const found: Array<{ id: string; types: Array<{ category: string; typeId: number; label: string | null }> }> = []
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{id}/associations/{to}`, query: { limit: 500, after: '${input.after}' } }, { object, id, to, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Array<{ toObjectId: string | number; associationTypes: Array<{ category: string; typeId: number; label: string | null }> }>; paging?: { next?: { after?: string } } }
    found.push(...results.map(({ toObjectId, associationTypes: types }) => ({ id: String(inAnswer(toObjectId, 'the number of a record')), types })))
    after = paging?.next?.after
    if (after === undefined) return found
  }
}

/**
 * The values as HubSpot takes them: every value as a text, an empty one for nothing, and a ";" between two choices. They are held against the properties
 * that the kind of record has here, before anything leaves.
 */
export async function written({ fields }: Pick<PrepareParts, 'fields'>, object: string, values: JsonObject, { isNew = false, hasMark = isNew }: { isNew?: boolean; hasMark?: boolean } = {}): Promise<Record<string, string>> {
  const there = await fields(object, [...Object.keys(values), ...(hasMark ? [HUBSPOT_MARK] : [])])
  if (hasMark && !there.fields.some(({ name }) => name === HUBSPOT_MARK)) throw new BadInput(`HubSpot has no property "${HUBSPOT_MARK}" for ${object} with a value that is there once only. An administrator of HubSpot makes it: docs/agents/customer-systems.md says how.`)
  return inTexts(writtenFields(there, values, { isNew }))
}
export const inTexts = (values: JsonObject): Record<string, string> => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value === null ? '' : Array.isArray(value) ? value.join(';') : String(value)]))

/** The company's own fields of an input, beside the usual ones. None of them stands there twice. */
export function withOwn(usual: JsonObject, own: Json | undefined): JsonObject {
  const more = typeof own === 'object' && own !== null && !Array.isArray(own) ? own : {}
  const twice = Object.keys(more).find((name) => Object.hasOwn(usual, name))
  if (twice !== undefined) throw new BadInput(`"${twice}" stands in the input twice.`)
  return { ...usual, ...more }
}
/** What the input says for the usual fields of a kind, by the names of the properties. */
export const usualOf = ({ fields }: Pick<Kind, 'fields'>, input: JsonObject): JsonObject => Object.fromEntries(Object.entries(fields).flatMap(([name, property]): Array<[string, Json]> => (input[name] === undefined ? [] : [[property, input[name]]])))
/** The names of the properties that come back, those of the company that the package wants among them. */
export async function namesOf(object: string, usual: readonly string[], { own, fields }: Pick<PrepareParts, 'own' | 'fields'>): Promise<string[]> {
  if (own.length === 0) return [...new Set(usual)]
  const there = new Map((await fields(object, own)).fields.map((one) => [one.name, one]))
  return [...new Set([...usual, ...own.flatMap((name) => { const one = there.get(name); return one ? [one.key ?? one.name] : [] })])]
}

/** The currency of the account: a price without one of its own is in it. */
export const currencyHere = once(async ({ ask }) => String(((await ask({ method: 'GET', path: '/account-info/2026-09/details' })).value as JsonObject).companyCurrency ?? ''))
/** What stays the same for the length of one call is asked once in it. */
export function once<T>(read: (parts: Asks) => Promise<T>): (parts: Asks) => Promise<T> {
  const known = new WeakMap<Asks['ask'], Promise<T>>()
  return (parts) => {
    const found = known.get(parts.ask) ?? read(parts)
    known.set(parts.ask, found)
    return found
  }
}
