/**
 * What a question may be about: the approved tables, links, numbers and examples of a package, with the names that they have in a query. Whatever is not in here does
 * not exist for the model, and `check.ts` says no to it.
 */
import type { Expr } from '../expr/tree.ts'
import { checkNumber, checkRows, isNever, type Columns } from '../meanings/index.ts'
import { whyNotInUse } from '../schema/entry.ts'
import type { PackageExample } from '../schema/examples.ts'
import { isObjectLink, type Link } from '../schema/links.ts'
import { isObjectNumber, type PackageNumber } from '../schema/numbers.ts'
import type { BusinessObject } from '../schema/objects.ts'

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
  /** As a person reads the formula and its condition. */
  written: { formula: string; where: string | null }
  unit: string | null
  currency: string | null
  day: string | null
}
export interface AskableLink {
  id: string
  from: { table: string; fields: readonly string[] }
  to: { table: string; fields: readonly string[] }
  many: Link['many']
  when: { field: string; equals: string | number | boolean } | null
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
}

export interface MapEntries {
  objects: Readonly<Record<string, BusinessObject>>
  links: Readonly<Record<string, Link>>
  numbers: Readonly<Record<string, PackageNumber>>
  examples: Readonly<Record<string, PackageExample>>
}

/** Whether an entry can be used now, by the part and the id: `objects/order`. */
export type InUse = (part: 'objects' | 'links' | 'numbers' | 'examples', id: string) => boolean

export const queryName = (id: string): string => id.replaceAll('-', '_')

/**
 * The tables with these ids, and the links and numbers between and over them, as far as they are in use: on a day (year-month-day), or as a function says it.
 * A number whose formula has a mistake is left out, as the check of the package has said. `roles`: those of the person who asks.
 */
export function askableOf(entries: MapEntries, ids: readonly string[], now: string | InUse, roles?: readonly string[]): Askable {
  const isInUse: InUse = typeof now === 'function' ? now : (part, id) => whyNotInUse(entries[part][id]!, now) === null
  const isIn = <T>(record: Readonly<Record<string, T>>, id: string): T | null => (Object.hasOwn(record, id) ? record[id]! : null)
  const tables = [...new Set(ids)].flatMap((id): AskableTable[] => {
    const object = isIn(entries.objects, id)
    if (!object?.questions || object.table === undefined || !isInUse('objects', id)) return []
    const { questions } = object
    return [{
      id, name: queryName(id), title: object.title, description: object.description ?? null, also: questions.also ?? [], place: object.table, key: object.key,
      fields: object.fields, connection: questions.connection, zone: questions.time_zone ?? null, ...(roles && { seen: rowsFor(object, roles) }),
    }]
  })
  const has = new Set(tables.map(({ id }) => id))
  const links = Object.entries(entries.links).flatMap(([id, link]): AskableLink[] =>
    isObjectLink(link) && has.has(link.from.object) && has.has(link.to.object) && isInUse('links', id)
      ? [{ id, from: { table: link.from.object, fields: link.from.fields }, to: { table: link.to.object, fields: link.to.fields }, many: link.many, when: link.when ?? null }]
      : [])
  const numbers = Object.entries(entries.numbers).flatMap(([id, number]): AskableNumber[] => {
    // one over a thing takes more than one source, and is no number of a single database (#2462)
    if (!isObjectNumber(number) || !has.has(number.object) || !isInUse('numbers', id)) return []
    const { formula, where, currency } = checkNumber(number, entries.objects[number.object]!)
    if (!formula || (number.where !== undefined && !where)) return []
    return [{
      id, name: queryName(id), title: number.title, description: number.description ?? null, also: number.also ?? [], table: number.object, formula, where,
      written: { formula: number.formula, where: number.where ?? null }, unit: number.unit ?? currency, currency, day: number.day ?? null,
    }]
  })
  const examples = Object.entries(entries.examples).flatMap(([id, { title, question, also, query }]): AskableExample[] => (isInUse('examples', id) ? [{ id, title, question, also: also ?? [], query }] : []))
  return { tables, links, numbers, examples }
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
