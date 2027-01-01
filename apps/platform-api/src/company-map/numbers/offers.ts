/**
 * What can be asked of the numbers of the company map, and how it is asked (USE-9 #2473, docs/cloud/company-map-as-code.md).
 *
 * A value is a question over the names of the map, like one that a person writes (docs/agents/questions.md), and it goes the same way: the map says what the number is made of, by what it can
 * be split, and over which links. Nothing here writes a query of a database.
 */
import { type Askable, type AskableTable, objectsOfNumber, queryName } from '@nexgile/agent-spec/asked'
import { type AcrossNumber, checkAcross, columnOf, DAY_SPLITS, isObjectPlace, partsOf, placeId, type Split, splitsOf, type Step } from '@nexgile/agent-spec/meanings'
import { type CompanyMapNumberUnit, API_TOKEN_NUMBER_LIMITS as L } from '@nexgile/platform-client'
import type { OpenMap } from '../across/map.ts'

export interface SplitOffer {
  /** `customer.region` */
  by: string
  title: string
  /** Each line would stand for one thing or one person. */
  isPrivate: boolean
  /** What is named in the question, and the tables that lead there from the number, each to one partner at most. */
  written: string
  joins: readonly string[]
}
export interface NumberOffer {
  id: string
  title: string
  description: string | null
  also: readonly string[]
  unit: string | null
  /** Why it cannot be asked for some days, or by months. Null: it can. */
  noDays: string | null
  /** As it is called in a question, and its table. Null: it is worked out over several, and the question names none. */
  name: string
  table: string | null
  /** The column of that table with its day. */
  day: string | null
  splits: readonly SplitOffer[]
  /** What it adds up, out of which tables and sources. With something new in it, it is another number than the one that somebody agreed to. */
  adds: readonly string[]
  /** The objects in whose tables its rows lie. */
  objects: readonly string[]
}

export const isUnit = (by: string): by is CompanyMapNumberUnit => (DAY_SPLITS as readonly string[]).includes(by)

/** Everything that whoever this map is open for may ask, by the id. One of which a part is closed for them is not there. */
export function offersOf({ askable }: Pick<OpenMap, 'askable'>): Map<string, NumberOffer> {
  const { overThings } = askable
  if (!overThings) return new Map()
  const { map, reach } = overThings
  const tables = new Map(askable.tables.map((table) => [table.id, table]))
  const privates = privateFields(askable, map)
  const all = new Map<string, NumberOffer>()
  const add = ({ id, name, title, description, also, unit }: Pick<NumberOffer, 'id' | 'name' | 'title' | 'description' | 'also' | 'unit'>, number: AcrossNumber | null, table: string | null, day: string | null): void => {
    if (number === null) return
    const { fields, days } = splitsOf(map, number, reach)
    const splits = fields.flatMap((split): SplitOffer[] => {
      const way = table === null ? { joins: [], written: split.name } : wayTo(askable, tables, table, split)
      return way ? [{ by: split.name, title: titled(tables, split), isPrivate: privates.has(`${split.object}.${split.field}`), ...way }] : []
    })
    all.set(id, {
      id, name, title, description, also, unit, noDays: days.isPossible ? number.noDays : days.why, table, day, splits: splits.toSorted((a, b) => (a.by < b.by ? -1 : 1)).slice(0, L.splits), adds: addsOf(askable, number), objects: objectsOfNumber(number),
    })
  }
  for (const one of askable.numbers) add(one, tables.get(one.table)?.seen === null ? null : checkAcross(one.id, map, reach).number, one.table, one.day)
  for (const one of overThings.numbers) add(one, one.number, null, null)
  return all
}

const titled = (tables: ReadonlyMap<string, AskableTable>, { object, over, title }: Split): string => {
  const table = tables.get(over ?? object)
  return table ? `${title} (${table.title})` : title
}

/** The key of a table, what leads from one table to another one, what says something about a person, and a moment or an amount, which hardly two rows share. A line for each of them would be one about a single customer. */
function privateFields({ tables }: Askable, { objects, links }: NonNullable<Askable['overThings']>['map']): ReadonlySet<string> {
  const all = new Set<string>()
  for (const { id, key, fields } of Object.values(objects)) {
    for (const name of key) all.add(`${id}.${name}`)
    for (const [name, field] of Object.entries(fields)) if (field.personal === true || (field.type === 'string' && (field.format === 'date-time' || field.format === 'decimal'))) all.add(`${id}.${name}`)
  }
  for (const { from, to } of Object.values(links)) {
    for (const { object, thing, fields = [] } of [from, to]) {
      const parts = object !== undefined ? [object] : (tables.find(({ id }) => id === thing)?.thing?.parts.map(({ table }) => table.id) ?? [])
      for (const part of parts) for (const name of fields) all.add(`${part}.${name}`)
    }
  }
  return all
}

/** The tables between the one of the number and the one of the field, as a question names them. Null: no question can be written like this. */
function wayTo({ links }: Askable, tables: ReadonlyMap<string, AskableTable>, table: string, { object, field, over, name, ways }: Split): Pick<SplitOffer, 'joins' | 'written'> | null {
  if (object === table) return { joins: [], written: `${queryName(table)}.${field}` }
  const steps: readonly Step[] = [...ways.values()][0] ?? []
  const places: string[] = []
  for (const [at, { to, link }] of steps.entries()) {
    const next = steps[at + 1]
    // a link that is drawn to a part of a thing leads to the thing, whose fields are asked by its own names
    if (link !== null) places.push(placeId(next?.link === null && isObjectPlace(to) && !isObjectPlace(next.to) ? next.to : to))
  }
  const last = places.at(-1)
  if (last === undefined || (last !== object && last !== over) || new Set([table, ...places]).size !== places.length + 1) return null
  const isOne = places.every((place, at) => {
    const before = at === 0 ? table : places[at - 1]!
    return tables.has(place) && links.filter(({ from, to }) => (from.table === before && to.table === place) || (from.table === place && to.table === before)).length === 1
  })
  // the thing has a name of its own for it
  return isOne ? { joins: places.map(queryName), written: last === over ? name : `${queryName(object)}.${field}` } : null
}

/** In words that stay the same as long as the number adds up the same: `sum invoice.amount`, `rows invoice`, `source erp`. */
function addsOf({ tables }: Askable, number: AcrossNumber): string[] {
  const all = new Set<string>()
  for (const { object, calls, with: rates } of number.parts) {
    all.add(`rows ${object}`)
    for (const { name, args: [value] } of calls) if (name !== 'count' && value) for (const column of columnsOf(value)) all.add(`${name} ${column}`)
    if (rates) all.add(`rates ${rates.object}`)
  }
  const connections = new Map(tables.flatMap(({ id, connection, thing }) => (thing ? thing.parts.map(({ table }) => [table.id, table.connection] as const) : [[id, connection] as const])))
  for (const object of objectsOfNumber(number)) { const connection = connections.get(object); if (connection !== undefined) all.add(`source ${connection}`) }
  return [...all].sort()
}
/** In the tree of a part a column is `[object, field]`. */
const columnsOf = (expr: Parameters<typeof columnOf>[0] & object): string[] => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' ? [part.reference.path.join('.')] : []))

export interface Wanted {
  from: string | null
  to: string | null
  /** Units of time, and the `by` of its splits. */
  by: readonly string[]
}
/** The question, in the names of the map. Everything in it comes out of the map, but for the days, which are days by then. */
export function questionFor(offer: Pick<NumberOffer, 'name' | 'table' | 'day' | 'splits'>, { from, to, by }: Wanted): string {
  const splits = by.map((one) => (isUnit(one) ? null : offer.splits.find((split) => split.by === one)!))
  const day = offer.table === null || offer.day === null ? '' : `, ${queryName(offer.table)}.${offer.day}`
  const keys = by.map((one, at) => splits[at]?.written ?? `date_trunc('${one}'${day})`)
  const joins = [...new Set(splits.flatMap((split) => split?.joins ?? []))]
  const across = [...new Set(splits.flatMap((split) => (split && offer.table === null ? [split.written.slice(0, split.written.indexOf('.'))] : [])))]
  const tables = offer.table === null ? across : [queryName(offer.table), ...joins]
  return [
    `SELECT ${[...keys, `${offer.name}()`].join(', ')}`,
    // a row without a partner stays, so that the lines add up to the whole
    ...(tables.length > 0 ? [`FROM ${tables.join(' LEFT JOIN ')}`] : []),
    ...(from !== null ? [`WHERE during('${from} to ${to}')`] : []),
    ...(keys.length > 0 ? [`GROUP BY ${keys.map((_, at) => at + 1).join(', ')}`, `ORDER BY ${keys.map((_, at) => at + 1).join(', ')}`] : []),
  ].join(' ')
}
