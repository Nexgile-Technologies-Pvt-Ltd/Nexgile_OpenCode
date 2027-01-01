/** Columns for which a database shows an account something else in the place of the value, where its catalogue does not say so (docs/agents/databases.md). */
import { asNumber, SqlFailed, type SqlConnection } from './connection.ts'
import type { ColumnDescription, TableDescription } from './describe.ts'

/** So many rows are looked at. */
export const MASK_ROWS = 1_000
const NOT_COUNTED: ReadonlySet<ColumnDescription['kind']> = new Set(['binary', 'json', 'list', 'other'])

export interface MaskLook {
  quoted(name: string): string
  /** A column in a form that can be counted, or null when it has none. */
  value(column: ColumnDescription): string | null
  /** `MASK_ROWS` rows with these columns. */
  rows(columns: string): string
}

/**
 * SQL Server and Oracle hide a value only in what comes back, and work with the real one until then. What they make of it is hidden too, but not always in the same way: of 20 hidden amounts one of them counts
 * 0 with `count(amount)` and 20 with a sum over `case`, and the other one the other way round. Of a column that is shown as it is, both are the same. So numbers say it, and no value is read.
 */
export async function withMasks(connection: SqlConnection, table: TableDescription, look: MaskLook): Promise<TableDescription> {
  const asked = table.columns.flatMap((column) => {
    const value = NOT_COUNTED.has(column.kind) ? null : look.value(column)
    return value === null ? [] : [{ column, value }]
  })
  if (asked.length === 0) return table
  const counts = asked.map((_, at) => `count(r.v${at}) as ${look.quoted(`c${at}`)}, sum(case when r.v${at} is null then 0 else 1 end) as ${look.quoted(`s${at}`)}`)
  try {
    const [row = {}] = await connection.query(`select ${counts.join(', ')} from (${look.rows(asked.map(({ value }, at) => `${value} as v${at}`).join(', '))}) r`, [])
    const masked = new Set(asked.filter((_, at) => asNumber(row[`c${at}`]) !== asNumber(row[`s${at}`])).map(({ column }) => column.name))
    return masked.size === 0 ? table : { ...table, columns: table.columns.map((column) => (masked.has(column.name) ? { ...column, masked: 'shown' as const } : column)) }
  } catch (error) {
    // a view that is slow, or a column that the account may not read: nothing is known about its masks then, and everything else about it is
    if (error instanceof SqlFailed) return table
    throw error
  }
}
