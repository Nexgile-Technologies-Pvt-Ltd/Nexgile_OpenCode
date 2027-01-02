/**
 * "It is the same": what an entry says after somebody has said which new name something in its source has (CMP-8). Only the place is another one. What the
 * entry means, and the names of its own fields, stay, so that numbers and links that stand on them need no change.
 */
import type { DatabaseEngine, TableName } from '../from-sql/describe.ts'
import { namesTheSame, tableFor } from './database.ts'

export interface Renamed {
  /** What is gone. `column` null: the whole table. */
  from: { table: TableName; column: string | null }
  to: { table: TableName; column: string | null }
}

type Json = Record<string, unknown>
const isGroup = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A name as `evidence/database.ts` reads it: in quotes when a point, a bracket or a quote is in it. */
const writtenName = (name: string): string => (/[".[\]]/.test(name) ? `"${name.replaceAll('"', '""')}"` : name)
export const writtenTable = ({ schema, name }: TableName): string => (schema === '' ? writtenName(name) : `${writtenName(schema)}.${writtenName(name)}`)

/** The content of an entry with the new place, or null when it does not name the old one. A query that a person wrote is theirs to change. */
export function withNewPlace(content: Json, { from, to }: Renamed, engine: DatabaseEngine): Json | null {
  let isOther = false
  const other = <T>(value: T): T => { isOther = true; return value }
  const isTable = (written: unknown): boolean => typeof written === 'string' && tableFor(written, [from.table], engine) !== null
  const isColumn = (name: unknown): boolean => from.column !== null && typeof name === 'string' && namesTheSame(name, from.column, engine)
  const table = (written: unknown): unknown => (from.column === null && isTable(written) ? other(writtenTable(to.table)) : written)
  const column = (name: unknown): unknown => (isColumn(name) ? other(to.column) : name)
  const columnsIn = (list: unknown): unknown => (Array.isArray(list) ? list.map((one: unknown) => (isGroup(one) && 'column' in one ? { ...one, column: column(one.column) } : one)) : list)

  /** `finance.invoices.status`, and both sides of a link. */
  const place = (written: unknown): unknown =>
    typeof written !== 'string' ? written : written.split(/(\s*(?:->|=)\s*)/).map((part, at) => {
      if (at % 2 === 1) return part
      if (isTable(part)) return table(part) as string
      const cut = part.lastIndexOf('.')
      if (cut <= 0 || !isTable(part.slice(0, cut))) return part
      const name = part.slice(cut + 1)
      return isColumn(name) ? other(`${part.slice(0, cut)}.${writtenName(to.column!)}`) : from.column === null ? other(`${writtenTable(to.table)}.${name}`) : part
    }).join('')
  const source = (one: unknown): unknown => (isGroup(one) && one.kind === 'database' && 'place' in one ? { ...one, place: place(one.place) } : one)

  const next: Json = { ...content }
  if ('source' in next) next.source = Array.isArray(next.source) ? next.source.map(source) : source(next.source)
  const own = isTable(content.table)
  if ('table' in next) next.table = table(next.table)
  if (own && isGroup(content.fields)) {
    next.fields = Object.fromEntries(Object.entries(content.fields).map(([name, field]) => {
      if (!isGroup(field) || !isColumn(field.column ?? name)) return [name, field]
      // the column has the name of the field again, and nothing needs to say so
      const { column: _, ...rest } = field
      return [name, other(to.column === name ? rest : { ...rest, column: to.column })]
    }))
  }
  if (isGroup(content.call) && isTable(content.call.table)) {
    const { call } = content
    next.call = {
      ...call,
      table: table(call.table),
      ...(isGroup(call.columns) && { columns: Object.fromEntries(Object.entries(call.columns).map(([name, from_]) => [name, column(from_)])) }),
      ...('where' in call && { where: columnsIn(call.where) }),
      ...('order' in call && { order: columnsIn(call.order) }),
      ...(isGroup(call.person) && { person: { ...call.person, column: column(call.person.column) } }),
    }
  }
  return isOther ? next : null
}
