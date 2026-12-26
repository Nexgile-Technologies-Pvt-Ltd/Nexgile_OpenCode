/** What comes out of a query that a person wrote, and which of it the read takes. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { ColumnDescription } from '../from-sql/describe.ts'

/** A column of the answer, in the words for the columns of a table. `type` says it more exactly, as far as the answer tells. */
export type QueryColumn = Pick<ColumnDescription, 'name' | 'kind' | 'items' | 'type'>

/** The name that two columns have, or `''` for a column without one: such an answer is refused, because nobody knows what is what. */
export const nameTwice = (columns: readonly string[]): string | undefined => columns.find((name, index) => name === '' || columns.indexOf(name) !== index)

/**
 * The column that gives each field of an output, by its place in the answer: the one with this name, or the only one whose name differs in
 * capitals alone, because PostgreSQL writes a name without quotes in small letters (`orderId` comes as `orderid`). A field that no column
 * gives, or for which there are several, is not in it. Of a name that is there twice (`nameTwice`), the first counts.
 */
export function columnsByField(fields: readonly string[], columns: readonly string[]): Map<string, number> {
  const found = new Map<string, number>()
  for (const field of fields) {
    const exact = columns.indexOf(field)
    const small = field.toLowerCase()
    const same = exact >= 0 ? [exact] : columns.flatMap((name, index) => (name.toLowerCase() === small && columns.indexOf(name) === index ? [index] : []))
    const isOnlyField = exact >= 0 || fields.filter((other) => other.toLowerCase() === small).length === 1
    if (same.length === 1 && isOnlyField) found.set(field, same[0]!)
  }
  return found
}

export type Taken = { kind: 'fields'; fields: { name: string; shape: DataSchema; isNeeded: boolean }[] } | { kind: 'first'; shape: DataSchema }

/** The fields that the rows of an output have, or one value for each row: that comes from the first column, whatever its name is. */
export function takenFrom(output: DataSchema): Taken {
  const row = output.type === 'array' ? output.items : output
  if (row.type !== 'object') return { kind: 'first', shape: row }
  return { kind: 'fields', fields: Object.entries(row.properties).map(([name, shape]) => ({ name, shape, isNeeded: row.required?.includes(name) ?? false })) }
}
