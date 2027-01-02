/**
 * What a question may be about: the approved tables, links, numbers and examples of a package, with the names that they have in a query. Whatever is not in here does
 * not exist for the model, and `check.ts` says no to it.
 */
import type { Expr } from '../expr/tree.ts'
import { type AcrossNumber, type TaxSaid, type UnitOf, checkAcross, checkNumber, checkRows, isNever, isObjectPlace, type Columns, type MapForNumbers, placeId, Reach, type Step } from '../meanings/index.ts'
import { whyNotInUse } from '../schema/entry.ts'
import type { PackageExample } from '../schema/examples.ts'
import { isObjectLink, type Link } from '../schema/links.ts'
import type { Missing } from '../schema/missing.ts'
import { isObjectNumber, type PackageNumber } from '../schema/numbers.ts'
import type { BusinessObject } from '../schema/objects.ts'
import type { Match } from '../schema/matches.ts'
import type { MapThing } from '../schema/things.ts'
import type { MapWord } from '../schema/words.ts'
import { withMatches } from '../meanings/across/matched.ts'
import { type SaidDays, workingDaysSaid } from '../working-days/index.ts'
import { type SaidYear, yearsSaid } from './business-year.ts'
import { type AskableThing, type CommonKey, partLinks, thingLinks, thingTable } from './things.ts'

export interface AskableTable {
  id: string
  /** In a query: the id with "_" in place of "-". */
  name: string
  title: string
  description: string | null
  also: readonly string[]
  /** Where it lies in the database. */
  place: string
  key: readonly string[]
  fields: Columns
  connection: string
  /** By which clock a day begins. Null: the package does not say it, and then it is that of the company for "today", and UTC for the times in the table. */
  zone: string | null
  /** Which rows the person sees who asks: every one with `where: null`, and none with null. Undefined: nobody asks, this is a check. */
  seen?: RowsSeen | null
  /** It is a thing that lies in several sources. `place`, `connection` and `seen` are those of the part that leads. */
  thing?: AskableThing
}
export interface RowsSeen {
  where: Expr | null
  /** The condition as the package writes it. Not there: every row, or it names a column of which agents never hear. */
  rule?: string
}
export interface AskableNumber {
  id: string
  name: string
  title: string
  description: string | null
  also: readonly string[]
  table: string
  formula: Expr
  where: Expr | null
  /** As a person reads the formula, its condition, and the day by which its rows count, when it has one. */
  written: { formula: string; where: string | null; day?: string }
  unit: string | null
  currency: string | null
  /** Whether the tax is in it. Null: nobody has said it, or it is no amount. */
  tax: TaxSaid | null
  /** In what it is counted, as its fields say. Null: none of them says it, or it is an amount of money. */
  measure: UnitOf | null
  day: string | null
  /** The words that say by which working days it counts, when it counts them. Null among them: nobody has said it. */
  days?: ReadonlyArray<SaidDays | null>
}
/**
 * A number that is made of several sources: one of a thing (#2462). It stands apart from the others, because nobody can write it as the sum of one table. A question with one of them
 * is worked out by `packages/data-across/src/numbers`.
 */
export interface AskableAcross extends Pick<AskableNumber, 'id' | 'name' | 'title' | 'description' | 'also' | 'written' | 'unit'> {
  /** The thing to which it belongs, when a question can name it. */
  table: string | null
  /** Null: whoever asks may not ask all sources in it, and a part of it would look like the whole. */
  number: AcrossNumber | null
}
export interface OverThings {
  numbers: readonly AskableAcross[]
  /** What of the map can be asked here. Every way of a number, and of what it is split by, goes over this and nothing else. */
  map: MapForNumbers
  reach: Reach
}
export interface AskableLink {
  id: string
  from: { table: string; fields: readonly string[] }
  to: { table: string; fields: readonly string[] }
  many: Link['many']
  when: { field: string; equals: string | number | boolean } | null
  /** Each row of "from" lies in the row of the same table to which it leads: a group in a larger one (`inside.ts`). */
  inside?: true
  missing?: Missing
  /** One of the sides is a thing: the two are the same when their common keys are, and not when their fields are equal. */
  keys?: { from: CommonKey; to: CommonKey }
}
/** A question that was answered right before, with its query (`patterns.ts`). Nobody has held the query against these tables yet. */
export interface AskableExample {
  id: string
  title: string
  question: string
  also: readonly string[]
  query: string
}
export interface Askable {
  tables: readonly AskableTable[]
  links: readonly AskableLink[]
  numbers: readonly AskableNumber[]
  examples: readonly AskableExample[]
  /** A question may go to several sources. Then it may also say which rows count by what stands in another table (`EXISTS`), because nobody can put the lines of two sources together first. */
  isAcross?: true
  /** With `isAcross`: the numbers that are made of several sources. */
  overThings?: OverThings
  /** The words that say when the business year of the company begins. None: nobody has said it. More than one can say the same. */
  businessYears?: readonly SaidYear[]
  /** The words that say which days are working days. None: nobody has said it. */
  workingDays?: readonly SaidDays[]
}

export interface MapEntries {
  objects: Readonly<Record<string, BusinessObject>>
  links: Readonly<Record<string, Link>>
  numbers: Readonly<Record<string, PackageNumber>>
  examples: Readonly<Record<string, PackageExample>>
  /** Only for a question that may go to several sources. */
  things?: Readonly<Record<string, MapThing>>
  /** They say which rows of two parts of a thing are one. Without them only those are found that have a number of the others. */
  matches?: Readonly<Record<string, Match>>
  /** Only those count that say when the business year begins, or which days are working days. */
  words?: Readonly<Record<string, Pick<MapWord, 'title' | 'business_year' | 'working_days' | 'state' | 'valid'>>>
}

/** Whether an entry can be used now, by the part and the id: `objects/order`. */
export type InUse = (part: 'objects' | 'links' | 'numbers' | 'examples' | 'things' | 'matches' | 'words', id: string) => boolean
/** What a question over several sources can be about beside objects. */
export interface AcrossSources {
  /** The ids of the things. */
  things: readonly string[]
  /** The connections that it may ask. */
  connections: readonly string[]
  /** By the id of a thing: fields for which a part counts that whoever asks may not see, and that was left out of its entry. */
  elsewhere?: Readonly<Record<string, readonly string[]>>
  /** The ids of those things of which the part that leads was left out in the same way. */
  ledElsewhere?: readonly string[]
}

export const queryName = (id: string): string => id.replaceAll('-', '_')

/**
 * The tables with these ids, and the links and numbers between and over them, as far as they are in use: on a day (year-month-day), or as a function says it.
 * A number whose formula has a mistake is left out, as the check of the package has said. `roles`: those of the person who asks. `across`: with this
 * a question can go to several sources. Without it all tables are those of one database.
 */
export function askableOf(entries: MapEntries, ids: readonly string[], now: string | InUse, roles?: readonly string[], across?: AcrossSources): Askable {
  const isInUse: InUse = typeof now === 'function' ? now : (part, id) => whyNotInUse(entries[part]![id]!, now) === null
  const isIn = <T>(record: Readonly<Record<string, T>>, id: string): T | null => (Object.hasOwn(record, id) ? record[id]! : null)
  const tableOf = (id: string): AskableTable | null => {
    const object = isIn(entries.objects, id)
    if (!object?.questions || object.table === undefined || !isInUse('objects', id)) return null
    const { questions } = object
    return {
      id, name: queryName(id), title: object.title, description: object.description ?? null, also: questions.also ?? [], place: object.table, key: object.key,
      fields: object.fields, connection: questions.connection, zone: questions.time_zone ?? null, ...(roles && { seen: rowsFor(object, roles) }),
    }
  }
  const tables = [...new Set(ids)].flatMap((id) => tableOf(id) ?? []).filter(({ connection }) => across === undefined || across.connections.includes(connection))
  const ofObjects = new Set(tables.map(({ id }) => id))
  const allThings = across === undefined ? {} : thingsOf(entries, isInUse, (id) => { const table = tableOf(id); return table !== null && table.seen !== null && across.connections.includes(table.connection) })
  const linked = (object: string): string[] => Object.entries(entries.links).flatMap(([id, { from, to }]) => (isInUse('links', id) ? [from, to].flatMap((end) => (end.object === object ? (end.fields ?? []) : [])) : []))
  for (const id of new Set(across?.things)) {
    const thing = isIn(allThings, id)
    const table = thing && !ofObjects.has(id) && isInUse('things', id) ? thingTable(thing, queryName(id), tableOf, (connection) => across!.connections.includes(connection), linked, across!.elsewhere && isIn(across!.elsewhere, id) ? across!.elsewhere[id]! : [], across!.ledElsewhere?.includes(id)) : null
    if (table) tables.push(table)
  }
  const has = new Map(tables.map((table) => [table.id, table]))
  const plain = Object.entries(entries.links).flatMap(([id, link]): AskableLink[] =>
    isObjectLink(link) && has.has(link.from.object) && has.has(link.to.object) && isInUse('links', id)
      ? [{ id, from: { table: link.from.object, fields: link.from.fields }, to: { table: link.to.object, fields: link.to.fields }, many: link.many, when: link.when ?? null, ...(link.inside && { inside: true as const }), ...(link.missing && { missing: link.missing }) }]
      : [])
  const ofMap = Object.fromEntries([...new Set(across?.things)].flatMap((id) => { const thing = isIn(allThings, id); return thing && isInUse('things', id) ? [[id, thing]] : [] }))
  const links = across === undefined ? plain : [...plain, ...linksOfThings(entries.links, has, isInUse, ofMap, plain)]
  const workingDays = workingDaysSaid(entries.words ?? {}, (id) => isInUse('words', id))
  const numbers = Object.entries(entries.numbers).flatMap(([id, number]): AskableNumber[] => {
    // one over a thing takes more than one source, and is no number of a single database: `overThings`
    if (!isObjectNumber(number) || !has.has(number.object) || !isInUse('numbers', id)) return []
    const { formula, where, currency, tax, measure, days } = checkNumber(number, entries.objects[number.object]!, workingDays)
    if (!formula || (number.where !== undefined && !where)) return []
    return [{
      id, name: queryName(id), title: number.title, description: number.description ?? null, also: number.also ?? [], table: number.object, formula, where,
      written: { formula: number.formula, where: number.where ?? null, ...(number.day !== undefined && { day: number.day }) }, unit: number.unit ?? currency ?? measure?.unit ?? null, currency, tax, measure, day: number.day ?? null, ...(days.length > 0 && { days }),
    }]
  })
  const examples = Object.entries(entries.examples).flatMap(([id, { title, question, also, query }]): AskableExample[] => (isInUse('examples', id) ? [{ id, title, question, also: also ?? [], query }] : []))
  const businessYears = yearsSaid(entries.words ?? {}, (id) => isInUse('words', id))
  const said = { ...(businessYears.length > 0 && { businessYears }), ...(workingDays.length > 0 && { workingDays }) }
  if (across === undefined) return { tables, links, numbers, examples, ...said }
  return { tables, links, numbers, examples, ...said, isAcross: true, overThings: overThings(entries, [...ids, ...Object.values(ofMap).flatMap((thing) => Object.values(thing.in).map(({ object }) => object))], ofMap, across, isInUse, tableOf, (thing) => has.has(thing)) }
}

/**
 * The things, with what the matches know that hold. One needs both of its lists: of a part that somebody may not ask, nobody hears that it has anything, and so not that somebody in it is known here.
 */
function thingsOf({ things = {}, matches = {}, objects }: MapEntries, isInUse: InUse, mayAsk: (object: string) => boolean): Readonly<Record<string, MapThing>> {
  const used = Object.entries(matches).filter(([id, { from, to }]) => isInUse('matches', id) && [from, to].every(({ object }) => mayAsk(object))).map(([, match]) => match)
  return used.length === 0 ? things : withMatches(things, used, objects)
}

/** `ids`: the objects that a question can be about, and those that are parts of its things. No number goes over another one. */
function overThings(entries: MapEntries, ids: readonly string[], things: MapForNumbers['things'], { connections }: AcrossSources, isInUse: InUse, tableOf: (id: string) => AskableTable | null, isTable: (thing: string) => boolean): OverThings {
  const inUse = <T>(part: 'links' | 'numbers' | 'words', all: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([id]) => isInUse(part, id)))
  const tables = new Map([...new Set(ids)].flatMap((id) => { const table = tableOf(id); return table && connections.includes(table.connection) ? [[id, table] as const] : [] }))
  const map: MapForNumbers = { objects: Object.fromEntries([...tables.keys()].map((id) => [id, entries.objects[id]!])), things, links: inUse('links', entries.links), numbers: inUse('numbers', entries.numbers), words: inUse('words', entries.words ?? {}) }
  const reach = new Reach(map)
  const numbers = Object.entries(map.numbers).flatMap(([id, one]): AskableAcross[] => {
    if (isObjectNumber(one)) return []
    // one with a mistake, or over a table that nobody can ask here, is left out. The check of the map has said why
    const { number } = checkAcross(id, map, reach)
    if (number === null) return []
    return [{
      id, name: queryName(id), title: one.title, description: one.description ?? null, also: one.also ?? [], table: one.thing !== undefined && isTable(one.thing) ? one.thing : null,
      written: { formula: one.formula, where: one.where ?? null, ...(one.day !== undefined && { day: one.day }) }, unit: number.unit, number: objectsOfNumber(number).some((object) => tables.get(object)!.seen === null) ? null : number,
    }]
  })
  return { numbers, map, reach }
}
/** Every table that is asked for it, also one that it only passes on its way. */
export const objectsOfNumber = ({ parts }: Pick<AcrossNumber, 'parts'>): string[] =>
  [...new Set(parts.flatMap((part) => [part.object, ...[...part.ways.values()].flatMap(objectsOnWay), ...(part.with ? [part.with.object] : [])]))]
export const objectsOnWay = (way: readonly Step[]): string[] => way.flatMap(({ from, to }) => [from, to]).filter(isObjectPlace).map(placeId)

/** A link that somebody made for a thing comes before one that goes to its part in one source. */
function linksOfThings(links: MapEntries['links'], tables: ReadonlyMap<string, AskableTable>, isInUse: InUse, things: Readonly<Record<string, MapThing>>, plain: readonly AskableLink[]): AskableLink[] {
  const used = Object.entries(links).filter(([id]) => isInUse('links', id)).map(([, link]) => link)
  const between = ({ from, to }: AskableLink): string => [from.table, to.table].sort().join('\n')
  const inOne = new Set(plain.map(between))
  const own = used.filter((link) => !isObjectLink(link)).flatMap((link) => thingLinks(link, tables, things)).filter((link) => !inOne.has(between(link)))
  const known = new Set(own.map(between))
  const ofMap = [...own, ...used.filter(isObjectLink).flatMap((link) => thingLinks(link, tables, things)).filter((link) => !known.has(between(link)))]
  const all = new Set(ofMap.map(between))
  return [...ofMap, ...partLinks(tables).filter((link) => !all.has(between(link)) && !inOne.has(between(link)))]
}

/** What a person sees of a table. `where: null`: every row. Null: no row at all, because none of their roles is named there. */
export function rowsFor(object: Pick<BusinessObject, 'fields' | 'questions'>, roles: readonly string[]): RowsSeen | null {
  const own = (object.questions?.rows ?? []).filter(({ who }) => roles.includes(who.replace(/^role:/, '')))
  if (own.length === 0) return null
  if (own.some(({ all }) => all === true)) return { where: null }
  // a condition with a mistake lets nobody see anything
  const good = own.flatMap(({ where }) => { const { expr, columns } = checkRows(where!, object, { person: true }); return expr ? [{ expr, columns, text: where! }] : [] })
  if (good.length === 0) return null
  const isTold = !good.some(({ columns }) => columns.some((name) => isNever(object.fields[name])))
  return {
    where: good.map(({ expr }) => expr).reduce((left, right) => ({ kind: 'logic', op: 'or', left, right, from: 0, to: 0 })),
    ...(isTold && { rule: good.length === 1 ? good[0]!.text : good.map(({ text }) => `(${text})`).join(' or ') }),
  }
}

/** The columns that somebody may ask about at all. */
export const openColumns = (table: Pick<AskableTable, 'fields'>): string[] => Object.keys(table.fields).filter((name) => !isNever(table.fields[name]))
