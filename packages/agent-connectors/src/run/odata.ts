/**
 * OData as the systems of SAP speak it, in its version 2: a question with its pages, and what its values mean.
 *
 * - The protocol: https://www.odata.org/documentation/odata-version-2-0/json-format/
 * - Its texts in an address: https://www.odata.org/documentation/odata-version-2-0/overview/ (6. Primitive data types)
 *
 * A question is put together here and nowhere else: a value of an input stands in quotes with every quote doubled, or has the form of its kind.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { got, type Query } from './asking.ts'
import { isText } from './common.ts'
import type { AskedAnswer, FunctionParts } from './index.ts'
import { amountFrom, quantityFrom } from './money.ts'

export const quoted = (text: string): string => `'${text.replace(/\p{Cc}/gu, ' ').replaceAll("'", "''")}'`

/** `2027-03-31`, as a person writes it. */
export function dayIn(value: Json | undefined, name: string): string {
  const day = typeof value === 'string' ? value.trim() : ''
  const at = /^\d{4}-\d\d-\d\d$/.test(day) ? Date.parse(day) : Number.NaN
  if (Number.isNaN(at) || !new Date(at).toISOString().startsWith(day)) throw new BadInput(`"${name}" has to be a day, such as "2027-03-31".`)
  return day
}
/** The first and the last day of something, as "from" and "to" of an input. */
export function daysIn(input: JsonObject): { from: string; to: string } {
  const [from, to] = [dayIn(input.from, 'from'), dayIn(input.to, 'to')]
  if (to < from) throw new BadInput('"to" lies before "from".')
  return { from, to }
}
/** How a day goes in the body of a request. */
export const asDay = (day: string): string => `${day}T00:00:00`
export const dayLiteral = (day: string): string => `datetime'${day}T00:00:00'`
export const timeLiteral = (at: string): string => `datetimeoffset'${new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')}'`

/** The time behind `/Date(1806451200000+0000)/`, or an ISO text. A day that nobody has entered is nothing, however it is written: "00000000", "0000-00-00". */
function millisecondsIn(value: Json | undefined): number | null {
  if (typeof value !== 'string') return null
  const [, digits] = /^\/Date\((-?\d{1,16})(?:[+-]\d{1,4})?\)\/$/.exec(value) ?? []
  if (digits !== undefined) return Number(digits)
  if (!/^\d{4}-\d\d-\d\d(?:T.*)?$/.test(value) || /^0{4}-/.test(value)) return null
  const at = Date.parse(/T.*(?:Z|[+-]\d\d:?\d\d)$/.test(value) || !value.includes('T') ? value : `${value}Z`)
  return Number.isNaN(at) ? null : at
}
export const dayFromSap = (value: Json | undefined): string | null => { const at = millisecondsIn(value); return at === null ? null : new Date(at).toISOString().slice(0, 10) }
export const timeFromSap = (value: Json | undefined): string | null => { const at = millisecondsIn(value); return at === null ? null : new Date(at).toISOString().replace('.000Z', 'Z') }

/**
 * Our fields, and what they are called over there with what they are: "GrossAmount:amount". Without a kind it is a text, and an empty one is nothing. A
 * number of an item has its leading zeros left out ("00010" and "10" are one item), while every other number is a text and keeps them.
 */
export type Shape = Readonly<Record<string, string>>
export function shaped(row: JsonObject, shape: Shape, currency?: Json): JsonObject {
  return Object.fromEntries(Object.entries(shape).flatMap(([ours, theirs]): Array<[string, Json]> => {
    const [name, kind = 'text'] = theirs.split(':') as [string, string?]
    const value = row[name]
    // an older release does not know every field. Then it is missing here too, which does not mean that it is empty
    if (value === undefined) return []
    switch (kind) {
      case 'day': return [[ours, dayFromSap(value)]]
      case 'time': return [[ours, timeFromSap(value)]]
      case 'amount': return [[ours, amountFrom(value, currency)]]
      case 'number': return [[ours, quantityFrom(value)]]
      case 'yes': return [[ours, value === true || value === 'X' || value === 'true']]
      case 'item': return [[ours, isText(value) ? value.replace(/^0+(?=.)/, '') : null]]
      default: return [[ours, isText(value) ? value : typeof value === 'number' ? String(value) : null]]
    }
  }))
}
export const columnsOf = (...shapes: readonly Shape[]): string[] => [...new Set(shapes.flatMap((shape) => Object.values(shape).map((one) => one.split(':', 1)[0]!)))]

/** What came for one record. */
export function recordIn({ value }: Pick<AskedAnswer, 'value'>): JsonObject {
  const { d } = value as { d: JsonObject }
  if (typeof d !== 'object' || d === null || Array.isArray(d)) throw new TypeError('no record')
  return d
}
/** What lies below a record, such as its items. */
export const below = (row: JsonObject, name: string): JsonObject[] => {
  const { results } = (row[name] ?? {}) as { results?: Json }
  return Array.isArray(results) ? (results as JsonObject[]) : Array.isArray(row[name]) ? (row[name] as JsonObject[]) : []
}
export const versionOf = (row: JsonObject): string | null => { const { etag } = (row.__metadata ?? {}) as { etag?: Json }; return isText(etag) ? etag : null }

/**
 * The rows of a question, page by page, and at least one more than is wanted when there are more. `page`: a system that gives so many at once takes no
 * larger "$top" either. Then its pages say how it goes on.
 */
export async function rowsOf(parts: Pick<FunctionParts, 'ask'>, { at, set, filter, page: largest = Infinity, ...query }: { at?: string; set: string; select?: readonly string[]; expand?: string; filter?: readonly string[]; order?: string; page?: number }, most: number): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  const asked: Query = { $select: query.select?.join(','), $expand: query.expand, $filter: filter && filter.length > 0 ? filter.join(' and ') : undefined, $orderby: query.order, $top: most < largest ? String(most + 1) : undefined }
  for (let link: string | undefined; ; ) {
    const page = link === undefined ? await got(parts, `/${set}`, { ...(at !== undefined && { at }), query: asked }) : (await parts.ask({ method: 'GET', ...(at !== undefined && { at }), path: `/${set}` }, {}, { link })).value
    const { results, __next: next } = (page as { d: { results: JsonObject[]; __next?: string } }).d
    if (!Array.isArray(results)) throw new TypeError('no rows')
    found.push(...results)
    if (!isText(next) || results.length === 0 || found.length > most) return found
    link = next
  }
}
