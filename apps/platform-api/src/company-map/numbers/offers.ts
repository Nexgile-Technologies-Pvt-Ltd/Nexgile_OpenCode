/**
 * What can be asked of the numbers of the company map, and how it is asked (USE-9 #2473, docs/cloud/company-map-as-code.md).
 *
 * A value is a question over the names of the map, like one that a person writes (docs/agents/questions.md), and it goes the same way: the map says what the number is made of, by what it can
 * be split, and over which links. Nothing here writes a query of a database.
 */
import { type Askable, type AskableTable, objectsOfNumber, queryName } from '@nexgile/agent-spec/asked'
import { type AcrossNumber, checkAcross, columnOf, DAY_SPLITS, isObjectPlace, objectPlace, partsOf, type Place, placeId, type Split, splitsOf, type Step, thingPlace } from '@nexgile/agent-spec/meanings'
import { type CompanyMapNumberUnit, API_TOKEN_NUMBER_LIMITS as L } from '@nexgile/platform-client'
import type { OpenMap } from '../across/map.ts'

export interface SplitOffer {
  /** `customer.region` */
  by: string
  title: string
  /** Each line would stand for one thing or one person. */
  isPrivate: boolean
  /** What the tables between the number and the field are called. Of several ways the map takes the shortest one. Empty as well where the sums of the number go different ways. */
  way: readonly string[]
  at: Pick<Split, 'object' | 'over'>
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
  /** The object of each of its sums. */
  starts: readonly string[]
  /** The objects in whose tables its rows lie. */
  objects: readonly string[]
}

export const isUnit = (by: string): by is CompanyMapNumberUnit => (DAY_SPLITS as readonly string[]).includes(by)

/** Everything that whoever this map is open for may ask, by the id. One of which a part is closed for them is not there. `only`: of these, for whoever needs no others. */
export function offersOf({ askable }: Pick<OpenMap, 'askable'>, only?: ReadonlySet<string>): Map<string, NumberOffer> {
  const { overThings } = askable
  if (!overThings) return new Map()
  const { map, reach } = overThings
  const tables = new Map(askable.tables.map((table) => [table.id, table]))
  const privates = privateFields(askable, overThings)
  const all = new Map<string, NumberOffer>()
  const add = ({ id, name, title, description, also, unit }: Pick<NumberOffer, 'id' | 'name' | 'title' | 'description' | 'also' | 'unit'>, number: AcrossNumber | null, table: string | null, day: string | null): void => {
    if (number === null) return
    const { fields, days } = splitsOf(map, number, reach)
    const splits = fields.flatMap((split): SplitOffer[] => {
      const way = table === null ? { joins: [], written: split.name } : wayTo(askable, tables, table, split)
      return way ? [{ way: wayOf(tables, split), by: split.name, title: titled(tables, split), isPrivate: privates.has(`${split.object}.${split.field}`), at: { object: split.object, ...(split.over !== undefined && { over: split.over }) }, ...way }] : []
    })
    all.set(id, {
      id, name, title, description, also, unit, noDays: days.isPossible ? number.noDays : days.why, table, day, splits: splits.toSorted((a, b) => (a.by < b.by ? -1 : 1)).slice(0, L.splits), adds: addsOf(askable, number), starts: [...new Set(number.parts.map(({ object }) => object))], objects: objectsOfNumber(number),
    })
  }
  const isAsked = ({ id }: { id: string }): boolean => only === undefined || only.has(id)
  for (const one of askable.numbers) if (isAsked(one)) add(one, tables.get(one.table)?.seen === null ? null : checkAcross(one.id, map, reach).number, one.table, one.day)
  for (const one of overThings.numbers) if (isAsked(one)) add(one, one.number, null, null)
  return all
}

const titled = (tables: ReadonlyMap<string, AskableTable>, { object, over, title }: Split): string => {
  const table = tables.get(over ?? object)
  return table ? `${title} (${table.title})` : title
}

/**
 * The key of a table, what leads from one table to another one, what says something about a person, and a moment or an amount, which hardly two rows share. A line for each of them would be one
 * about a single customer. What leads to something that many share is none of them, such as the region of a customer: the map lists its values, and nothing that it leads to is about a person.
 */
function privateFields({ tables }: Askable, { map: { objects, links }, reach }: NonNullable<Askable['overThings']>): ReadonlySet<string> {
  const all = new Set<string>()
  const personal = new Set<string>()
  for (const { id, key, fields } of Object.values(objects)) {
    for (const name of key) all.add(`${id}.${name}`)
    for (const [name, field] of Object.entries(fields)) {
      if (field.personal === true) personal.add(id)
      if (field.personal === true || (field.type === 'string' && (field.format === 'date-time' || field.format === 'decimal'))) all.add(`${id}.${name}`)
    }
  }
  const isAboutPeople = (place: Place): boolean => [...reach.from(place).keys()].some((one) => isObjectPlace(one) && personal.has(placeId(one)))
  for (const { from, to, many } of Object.values(links)) {
    for (const [side, other, hasMany] of [[from, to, many === 'from' || many === 'both'], [to, from, many === 'to' || many === 'both']] as const) {
      const { object, thing, fields = [] } = side
      const parts = object !== undefined ? [object] : (tables.find(({ id }) => id === thing)?.thing?.parts.map(({ table }) => table.id) ?? [])
      const leads = other.object !== undefined ? objectPlace(other.object) : other.thing !== undefined ? thingPlace(other.thing) : null
      const isShared = hasMany && leads !== null && !isAboutPeople(leads)
      for (const part of parts) for (const name of fields) if (!isShared || !hasList(objects[part]?.fields[name])) all.add(`${part}.${name}`)
    }
  }
  return all
}

const hasList = (field: object | undefined): boolean => field !== undefined && 'enum' in field && field.enum !== undefined

/** The tables between the one of the number and the one of the field, as a question names them. Null: no question can be written like this. */
function wayTo({ links }: Askable, tables: ReadonlyMap<string, AskableTable>, table: string, { object, field, over, name, ways }: Split): Pick<SplitOffer, 'joins' | 'written'> | null {
  if (object === table) return { joins: [], written: `${queryName(table)}.${field}` }
  const places = placesOn([...ways.values()][0] ?? [])
  const last = places.at(-1)
  if (last === undefined || (last !== object && last !== over) || new Set([table, ...places]).size !== places.length + 1) return null
  const isOne = places.every((place, at) => {
    const before = at === 0 ? table : places[at - 1]!
    return tables.has(place) && links.filter(({ from, to }) => (from.table === before && to.table === place) || (from.table === place && to.table === before)).length === 1
  })
  // the thing has a name of its own for it
  return isOne ? { joins: places.map(queryName), written: last === over ? name : `${queryName(object)}.${field}` } : null
}
/** A link that is drawn to a part of a thing leads to the thing, whose fields are asked by its own names. */
const placesOn = (steps: readonly Step[]): string[] => steps.flatMap(({ to, link }, at) => {
  const next = steps[at + 1]
  return link === null ? [] : [placeId(next?.link === null && isObjectPlace(to) && !isObjectPlace(next.to) ? next.to : to)]
})
const between = (tables: ReadonlyMap<string, AskableTable>, steps: readonly Step[]): string[] => placesOn(steps).slice(0, -1).map((place) => tables.get(place)?.title ?? place)
const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, at) => name === b[at])
function wayOf(tables: ReadonlyMap<string, AskableTable>, { ways }: Split): string[] {
  const [first = [], ...others] = [...ways.values()].map((steps) => between(tables, steps))
  return others.every((one) => isSame(one, first)) ? first : []
}

const overThem = (way: readonly string[]): string => {
  const names = way.map((name) => `"${name}"`)
  return names.length === 0 ? 'directly' : `over ${[names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ')}`
}
/** For whoever reads a value: over which tables its lines were found, where the map has another way there that somebody else may mean. `isProgram`: it hears nothing of tables that nobody chose for it. */
export function wayInWords({ askable }: Pick<OpenMap, 'askable'>, { starts }: Pick<NumberOffer, 'starts'>, { title, way, at: { object, over } }: Pick<SplitOffer, 'title' | 'way' | 'at'>, { isProgram }: { isProgram: boolean }): string | null {
  // nobody takes a link that leads there by itself for another one
  if (way.length === 0 || !askable.overThings) return null
  const { reach } = askable.overThings
  const tables = new Map(askable.tables.map((one) => [one.id, one]))
  const other = starts.flatMap((start) => { const steps = reach.another(start, object, over); return steps ? [between(tables, steps)] : [] }).find((one) => !isSame(one, way))
  return other ? `"${title}" is found ${overThem(way)}. Another way of the map leads there ${isProgram ? 'as well' : overThem(other)}, and can give other lines.`.slice(0, 2_000) : null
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
  /** Also how many rows of its table are in these days, in a column of their own behind the value. Only for a number that has a table. */
  withRows?: boolean
  /** In the place of `from` and `to`: days that are others each time it is asked, such as `last month`. */
  during?: string | null
  /** What its columns are called, one for each of `by`. */
  called?: readonly string[]
}
/** The question, in the names of the map. Everything in it comes out of the map, but for the days, which are days by then. */
export function questionFor(offer: Pick<NumberOffer, 'name' | 'table' | 'day' | 'splits'>, { from, to, by, withRows = false, during = from === null ? null : `${from} to ${to}`, called }: Wanted): string {
  const splits = by.map((one) => (isUnit(one) ? null : offer.splits.find((split) => split.by === one)!))
  const day = offer.table === null || offer.day === null ? '' : `, ${queryName(offer.table)}.${offer.day}`
  const keys = by.map((one, at) => splits[at]?.written ?? `date_trunc('${one}'${day})`)
  const joins = [...new Set(splits.flatMap((split) => split?.joins ?? []))]
  const across = [...new Set(splits.flatMap((split) => (split && offer.table === null ? [split.written.slice(0, split.written.indexOf('.'))] : [])))]
  const tables = offer.table === null ? across : [queryName(offer.table), ...joins]
  return [
    `SELECT ${[...keys.map((key, at) => (called ? `${key} AS ${called[at]}` : key)), `${offer.name}()`, ...(withRows ? ['count(*)'] : [])].join(', ')}`,
    // a row without a partner stays, so that the lines add up to the whole
    ...(tables.length > 0 ? [`FROM ${tables.join(' LEFT JOIN ')}`] : []),
    ...(during !== null ? [`WHERE during('${during}')`] : []),
    ...(keys.length > 0 ? [`GROUP BY ${keys.map((_, at) => at + 1).join(', ')}`, `ORDER BY ${keys.map((_, at) => at + 1).join(', ')}`] : []),
  ].join(' ')
}
