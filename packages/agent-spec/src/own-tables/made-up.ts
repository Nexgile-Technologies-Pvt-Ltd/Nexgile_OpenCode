/**
 * Rows that a test makes up for the tables that agents may ask: `start: { warehouse: { order: [{ order_no: O-1, net: "100.50" }] } }`. The business object
 * says what each value is, by the name of its field, and the question of an agent is worked out over these rows as over a table from a file. No database is
 * asked (docs/agents/tests.md, "The rows that have to come back").
 */
import { compare, parseExact, round } from '../expr/number.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { BusinessObject } from '../schema/objects.ts'
import type { MadeUpRow, MadeUpRows, RowsBack } from '../schema/test-rows.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { ColumnType } from '../schema/workflows.ts'
import { writeTable } from './csv.ts'
import { columnTypeOf, fitsColumn, type TableFields } from './table.ts'

/** The connections whose tables a test can make up: those of a database, and those that came as files with the package. */
const WITH_ROWS: ReadonlySet<string> = new Set(['sql', 'tables'])

/** The connections for which this test has rows of its own, each with them. */
export function madeUpRows({ connections }: Pick<AgentPackage, 'connections'>, { start = {} }: Pick<PackageTest, 'start'>): Map<string, MadeUpRows> {
  const known = connections?.connections ?? {}
  return new Map(Object.entries(start).flatMap(([name, rows]) => (Object.hasOwn(known, name) && WITH_ROWS.has(known[name]!.kind) && areRows(rows) ? [[name, rows]] : [])))
}

/** Of a system that begins with something else, the place where it is made says what it takes. */
export const areRows = (value: unknown): value is MadeUpRows => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((rows) => Array.isArray(rows))

/** What a cell can hold of these fields. A list or an object has no place in a cell, and nobody can ask about it. */
export const cellFields = (fields: BusinessObject['fields']): TableFields => Object.fromEntries(Object.entries(fields).flatMap(([name, { column: _, ...field }]) => (columnTypeOf(field as never) === null ? [] : [[name, field]]))) as TableFields

/** As it stands in the file of a table. */
const cellOf = (value: MadeUpRow[string] | undefined): string | null => (value === undefined || value === null ? null : String(value))

/** The rows as the text of a table with the names of the fields in its first line. */
export function fileOfRows(fields: TableFields, rows: readonly MadeUpRow[]): string {
  const names = Object.keys(fields)
  return writeTable(names, rows.map((row) => names.map((name) => cellOf(Object.hasOwn(row, name) ? row[name] : null))), Number.MAX_SAFE_INTEGER)[0]!
}

export type MadeUpProblem = { row: number } & (
  | { why: 'no_row' }
  | { why: 'no_field'; field: string }
  | { why: 'value'; field: string; shown: string; type: ColumnType }
  | { why: 'empty_key'; field: string }
  | { why: 'same_key'; first: number; key: readonly string[] }
)

/** What does not fit of the rows for one business object. The first row is 0. */
export function problemsOfRows({ fields: all, key }: Pick<BusinessObject, 'fields' | 'key'>, rows: readonly MadeUpRow[]): MadeUpProblem[] {
  const fields = cellFields(all)
  const problems: MadeUpProblem[] = []
  const seen = new Map<string, number>()
  for (const [row, one] of rows.entries()) {
    // what a file holds: nobody has looked at it before
    if (typeof one !== 'object' || one === null || Array.isArray(one)) {
      problems.push({ row, why: 'no_row' })
      continue
    }
    for (const [field, value] of Object.entries(one)) {
      const text = cellOf(value)
      const type = Object.hasOwn(fields, field) ? columnTypeOf(fields[field]!)! : null
      if (type === null) problems.push({ row, why: 'no_field', field })
      else if (text !== null && !fitsColumn(type, text)) problems.push({ row, why: 'value', field, shown: [...text].slice(0, 40).join(''), type })
    }
    if (key.length === 0) continue
    const missing = key.find((name) => cellOf(Object.hasOwn(one, name) ? one[name] : null) === null)
    if (missing !== undefined) {
      problems.push({ row, why: 'empty_key', field: missing })
      continue
    }
    const own = JSON.stringify(key.map((name) => cellOf(one[name])))
    const first = seen.get(own)
    if (first === undefined) seen.set(own, row)
    else problems.push({ row, why: 'same_key', first, key })
  }
  return problems
}

/** Without zeros in front: `007` is a number of a customer. */
const NUMBER = /^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,30})?$/

/** Whether a value that a question gave is the one that a test wants. A number is compared with as many decimals as the test writes: 33.33 for 33.3333333333. */
export function isWanted(wanted: RowsBack[number][number], found: string | null): boolean {
  const text = cellOf(wanted)
  if (text === found || text === null || found === null) return text === found
  if (!NUMBER.test(text) || !NUMBER.test(found)) return false
  const [one, other] = [parseExact(text)!, parseExact(found)!]
  return compare(one, round(other, text.split('.')[1]?.length ?? 0)) === 0
}
