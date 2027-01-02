/**
 * Records of any kind: those that HubSpot has by itself, and the company's own, such as machines or contracts.
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis
 * - The search and its signs: https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import { changedIn, namedBy, nameFrom, objectOf } from './kinds.ts'
import { kindToWrite } from './many.ts'
import { sharedQuotes } from './offers.ts'
import { asItWasRead, type Asks, beside, CRM, HUBSPOT_MARK, listOf, namesOf, numberOf, readAll, type Row, searched, since, time, written } from './shared.ts'

/** Our words, and the signs of HubSpot's search. A "*" stands for whatever follows. */
const SIGNS = { same: 'EQ', other: 'NEQ', one_of: 'IN', none_of: 'NOT_IN', contains: 'CONTAINS_TOKEN', begins_with: 'CONTAINS_TOKEN', more: 'GT', less: 'LT', at_least: 'GTE', at_most: 'LTE', empty: 'NOT_HAS_PROPERTY', not_empty: 'HAS_PROPERTY' } as const
const ALONE = ['empty', 'not_empty']
const SEVERAL = ['one_of', 'none_of']

/** Each condition as the search takes it. The field is one that this kind has, and a time is a number for HubSpot. */
export async function filtersOf({ fields }: Pick<PrepareParts, 'fields'>, object: string, conditions: Json | undefined): Promise<JsonObject[]> {
  const all = listOf<{ field: string; is: keyof typeof SIGNS; value?: string | null; values?: string[] }>(conditions)
  if (all.length === 0) return []
  const there = new Map((await fields(object, all.map(({ field }) => field))).fields.map((one) => [one.name, one]))
  return all.map(({ field, is, value, values = [] }) => {
    const its = there.get(field)
    if (!its) throw new BadInput(`"${object}" has no field "${field}", or the account may not see it. "list-fields" says which there are.`)
    const asked = { propertyName: its.key ?? field, operator: SIGNS[is] }
    if (ALONE.includes(is)) return asked
    const said = (one: string): string => (its.type === 'date' || its.type === 'date-time' ? time(one) : one)
    if (SEVERAL.includes(is)) {
      if (values.length === 0) throw new BadInput(`The condition on "${field}" needs "values".`)
      // "the searched values must be lowercase"
      return { ...asked, values: values.map((one) => (its.type === 'text' ? said(one).toLowerCase() : said(one))) }
    }
    if (!isText(value)) throw new BadInput(`The condition on "${field}" needs a "value".`)
    return { ...asked, value: is === 'begins_with' ? `${value}*` : said(value) }
  })
}

const recordFrom = ({ id, properties, createdAt, updatedAt }: Row, named: readonly string[]): JsonObject => ({ record: id, name: nameFrom(properties, named), madeAt: createdAt, changedAt: updatedAt, properties })
const find: AppFunction = async (parts) => {
  const { input, limit, fields } = parts
  const object = objectOf(input.object)
  const filters = await filtersOf(parts, object, input.conditions)
  if (isText(input.changedSince)) filters.push(since(changedIn(object), time(input.changedSince)))
  if (isText(input.madeSince)) filters.push(since('createdate', time(input.madeSince)))
  const own = await namesOf(object, [], parts)
  let sort = 'createdate'
  if (isText(input.sortBy)) {
    const by = (await fields(object, [input.sortBy])).fields.find(({ name }) => name === input.sortBy)
    if (!by) throw new BadInput(`"${object}" has no field "${input.sortBy}" to sort by.`)
    sort = by.key ?? by.name
  }
  const named = await namedBy(parts, object)
  const found = await searched(parts, object, { filters, names: [...new Set([...named, ...own])], sort, ...(isText(input.words) && { words: input.words }), ...(input.descending === false && { isOldestFirst: true as const }) }, limit)
  return { records: found.map((one) => recordFrom(one, named)) }
}
const read: AppFunction = async (parts) => {
  const { input, ask } = parts
  const object = objectOf(input.object)
  const own = await namesOf(object, [], parts)
  const named = await namedBy(parts, object)
  const by = isText(input.by) ? input.by.trim() : null
  const id = by === null ? numberOf(input.record, 'record') : String(input.record)
  const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{id}`, query: { properties: '${input.names}', idProperty: '${input.by}' } }, { object, id, names: [...new Set([...named, ...own])].join(','), ...(by !== null && { by }) })
  const row = value as unknown as Row
  // by a field, the number was never said
  if (by === null && isText(row.id) && row.id !== id) parts.note(`The record "${id}" was merged into "${row.id}" in HubSpot. This is the one that is left.`)
  return recordFrom(row, named)
}
/**
 * The record that is left: HubSpot answers with it when it is asked for the number of one that was merged.
 * https://developers.hubspot.com/changelog/primary-record-id-now-preserved-after-merge
 */
const leftOf: AppFunction = async ({ input, ask }) => {
  const { status, value } = await ask({ method: 'GET', path: `${CRM}/{object}/{record}`, query: { properties: 'hs_object_id' } }, { object: objectOf(input.kind), record: numberOf(input.record, 'record') }, { takes: [404] })
  return { into: status === 404 ? null : String(inAnswer((value as JsonObject).id, 'the number of the record')) }
}

/** A line of a quote that a customer can read stays as it is. */
async function lineIsOpen(parts: Asks, object: string, record: string): Promise<void> {
  if (object !== 'line_items') return
  const { value } = await parts.ask({ method: 'GET', path: `${CRM}/line_items/{record}`, query: { properties: 'hs_object_id', associations: 'quotes' } }, { record })
  if ((await sharedQuotes(parts, beside(value as unknown as Row, 'quotes'))).size > 0) throw new BadInput('The quote of this line is shared, and the customer may be reading it. Take it back first with "take-quote-back".')
}
const wanted = async (parts: FunctionParts, object: string, isNew: boolean): Promise<Record<string, string>> => {
  const values = await written(parts, object, typeof parts.input.more === 'object' && parts.input.more !== null && !Array.isArray(parts.input.more) ? parts.input.more : {}, { isNew })
  if (Object.keys(values).length === 0) throw new BadInput('Say at least one field: "more" is empty.')
  return values
}
const make: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  const values = await wanted(parts, object, true)
  const { value } = await parts.ask({ method: 'POST', path: `${CRM}/{object}`, body: { properties: '${input.values}' } }, { object, values: { ...values, [HUBSPOT_MARK]: parts.run.attempt! } })
  return { record: textOrNull((value as JsonObject).id) }
}
const made: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  return { found: (await readAll(parts, object, [parts.run.attempt!], [HUBSPOT_MARK], { by: HUBSPOT_MARK })).map(({ id }) => ({ record: id })) }
}
const change: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  const record = numberOf(parts.input.record, 'record')
  const values = await wanted(parts, object, false)
  await lineIsOpen(parts, object, record)
  await asItWasRead(parts, object, record)
  await parts.ask({ method: 'PATCH', path: `${CRM}/{object}/{record}`, body: { properties: '${input.values}' } }, { object, record, values })
  return { record }
}
/** The same values once more change nothing, so it is asked whether they stand there. */
const changed: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  const record = numberOf(parts.input.record, 'record')
  const values = await wanted(parts, object, false)
  const { value } = await parts.ask({ method: 'GET', path: `${CRM}/{object}/{record}`, query: { properties: '${input.names}' } }, { object, record, names: Object.keys(values).join(',') })
  const { properties: there } = value as unknown as Row
  const types = new Map((await parts.fields(object)).fields.map(({ name, key = name, type }) => [key, type]))
  return { found: Object.entries(values).every(([name, one]) => isSameText(types.get(name) ?? 'text', one, there[name])) ? [{ record }] : [] }
}
const archive: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  const record = numberOf(parts.input.record, 'record')
  // a 204 comes also for what is not there
  if ((await readAll(parts, object, [record], ['hs_object_id'])).length === 0) throw new BadInput('HubSpot has no such record, or it is in the archive already.')
  await lineIsOpen(parts, object, record)
  await parts.ask({ method: 'DELETE', path: `${CRM}/{object}/{record}` }, { object, record }, { mayRepeat: true })
  return { record }
}
const archived: AppFunction = async (parts) => {
  const object = kindToWrite(parts.input.object)
  const record = numberOf(parts.input.record, 'record')
  return { found: (await readAll(parts, object, [record], ['hs_object_id'], { archived: true })).map(({ id }) => ({ record: id })) }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'find-objects': find, 'read-object': read, 'make-object': make, 'made-object': made, 'change-object': change, 'changed-object': changed, 'archive-object': archive, 'archived-object': archived, 'merged-into': leftOf }
