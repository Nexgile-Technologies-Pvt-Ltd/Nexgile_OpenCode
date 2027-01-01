/** Fields of a model that have a formula each, as the files of Snowflake, Databricks and the open format write them. Many of these formulas are a column alone. */
import type { ColumnKind } from '../from-sql/describe.ts'
import { titleFrom, wordsOf } from '../from-sql/names.ts'
import { unitOf } from './days.ts'
import type { Left, Lies, Place, Said, TheirField, TheirLink, TheirTable } from './model.ts'
import type { Columns, Found, Names, Notes } from './scope.ts'
import { readSql, type Sql, type SqlOptions } from './sql/parse.ts'
import type { ColumnName } from './tree.ts'
import { Untold } from './why.ts'

/** A formula with the names that count inside of it. It is read when somebody asks for it. */
export interface Formed {
  sql(): Sql
  names: Names<Sql>
}
export interface Field extends Formed {
  name: string
  place: Place
  expr: string
  kind?: ColumnKind
  said: Said
}

export function lazy(expr: string, options: SqlOptions): () => Sql {
  let read: { sql: Sql } | { error: Untold } | undefined
  return () => {
    if (!read) { try { read = { sql: readSql(expr, options) } } catch (error) { if (!(error instanceof Untold)) throw error; read = { error } } }
    if ('error' in read) throw read.error
    return read.sql
  }
}

/** So many fields that are each another name of the next one. */
const DEEPEST = 20
/** The column that a field is another name for. `isDay`: the field is its day, and a day lies in the same place. Null: a formula makes the field. */
export function columnBehind({ sql: read, names }: Formed, around: readonly Sql[] = []): { column: ColumnName; isDay: boolean } | null {
  const sql = read()
  if (around.length > DEEPEST || around.includes(sql)) throw new Untold(around.includes(sql) ? 'circle' : 'too_large')
  const dayOf = sql.is === 'cast' && /^(?:date|timestamp.*|datetime)$/.test(sql.type) ? sql.of
    : sql.is !== 'call' ? undefined
    : (sql.name === 'date' || sql.name === 'to_date') && sql.args.length === 1 ? sql.args[0]
    : sql.name === 'date_trunc' && sql.args.length === 2 && unitOf(wordIn(sql.args[0]!)) === 'day' ? sql.args[1] : undefined
  const of = dayOf ?? sql
  if (of.is !== 'name') return null
  const found = names.find(of.parts.map(({ text }) => text), true)
  if (found.is === 'column') return { column: found.column, isDay: dayOf !== undefined }
  if (found.is !== 'made') return null
  const inside = columnBehind({ sql: () => found.tree, names: found.names }, [...around, sql])
  return inside && { column: inside.column, isDay: inside.isDay || dayOf !== undefined }
}
const wordIn = (sql: Sql): string => (sql.is === 'text' ? sql.text : sql.is === 'name' && sql.parts.length === 1 ? sql.parts[0]!.text : '')

/** A field as what stands in the formulas of others: its formula, or a column. */
export const madeBy = ({ sql, names }: Formed): Found<Sql> => ({ is: 'made', tree: sql(), names })

/** What a name says to people: `ORDER_DATE` is "Order date". */
export const spoken = (name: string): string => titleFrom(wordsOf(name), name)

/** What is wrong with the field itself. Any other formula is fine in its own program, and only the map cannot say it. */
const WRONG: ReadonlySet<string> = new Set(['not_readable', 'circle', 'too_large', 'twice', 'not_in_file'])

/** Takes a field into its table when it is a column of it. Two fields of one column are one, and the second name is another word for it. */
export function addField(table: TheirTable, field: Field, left: Left[]): void {
  const stays = (why: Left['why']) => left.push({ kind: 'field', name: `${table.name}.${field.name}`, place: field.place, why, said: field.expr })
  let behind: ReturnType<typeof columnBehind>
  try { behind = columnBehind(field) } catch (error) {
    if (!(error instanceof Untold)) throw error
    return void stays(WRONG.has(error.why.code) ? error.why : { code: 'unreadable_field' })
  }
  if (!behind) return void stays({ code: 'made_field' })
  if (behind.column.table !== table.id) return void stays({ code: 'several_tables', name: behind.column.table })
  const column = behind.column.field
  const kind = behind.isDay ? undefined : field.kind
  const title = field.said.title ?? (field.name.toLowerCase() === column.toLowerCase() ? undefined : spoken(field.name))
  const byColumn = known.get(table) ?? new Map<string, TheirField>()
  known.set(table, byColumn)
  const before = byColumn.get(column)
  if (!before) {
    const one: TheirField = { column, place: field.place, ...field.said, ...(field.said.also ? { also: [...field.said.also] } : {}), ...(title === undefined ? {} : { title }), ...(kind === undefined ? {} : { kind }) }
    byColumn.set(column, one)
    table.fields.push(one)
    return
  }
  before.description ??= field.said.description
  if (before.description === undefined) delete before.description
  if (before.kind === undefined && kind !== undefined) before.kind = kind
  const more = [...(title === undefined || title === before.title ? [] : [title]), ...(field.said.also ?? [])]
  if (more.length > 0) (before.also ??= []).push(...more)
}
/** The fields that a table has already, by their column. */
const known = new WeakMap<TheirTable, Map<string, TheirField>>()

/** One spelling for the columns of each table of a database, also when several tables of a model are the same one there: `ORDER_ID` and `order_id` are one column. */
export class Spellings {
  private readonly tables = new Map<string, Map<string, string>>()
  for(lies: Lies | null, id: string): (column: string) => string {
    const place = JSON.stringify(lies ? [lies.database, lies.schema, lies.name].map((part) => part && part.toLowerCase()) : id)
    const known = this.tables.get(place) ?? new Map<string, string>()
    this.tables.set(place, known)
    return (column) => {
      const before = known.get(column.toLowerCase())
      if (before !== undefined) return before
      known.set(column.toLowerCase(), column)
      return column
    }
  }
}

/** Two links between the same tables say what one end is to the other: "ship date". `ends` are the tables of a link, as they lie in the database. */
export function withRoles(links: readonly { link: TheirLink; ends: string }[]): TheirLink[] {
  const count = Map.groupBy(links, ({ ends }) => ends)
  return links.map(({ link, ends }) => (count.get(ends)!.length > 1 ? { ...link, role: link.name.replaceAll('_', ' ').toLowerCase() } : link))
}

/** So many days are named, when several could be the one. */
const MOST_NAMED = 5
/** The day by which the numbers of a table count over time. A model that has several does not say which one. */
export function onlyDay(days: readonly (ColumnName | null)[], columns: Columns, notes: Notes): ColumnName | null {
  const found = new Map<string, ColumnName>()
  for (const day of days) {
    const kind = day && columns.kindOf(day)
    if (day && (kind === undefined || kind === 'date' || kind === 'moment')) found.set(day.field, day)
    if (found.size === MOST_NAMED) break
  }
  if (found.size > 1) notes.add('which_day', [...found.keys()].join(', '))
  return found.size === 1 ? [...found.values()][0]! : null
}

