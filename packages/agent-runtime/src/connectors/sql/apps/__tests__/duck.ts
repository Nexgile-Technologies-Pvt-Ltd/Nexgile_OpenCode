/** The engine of these tests: DuckDB in this process, where the product has it in a process of its own. */
import { DuckDBConnection, DuckDBInstance, DuckDBTimestampTZValue } from '@duckdb/node-api'
import { SqlFailure } from '../../failure.ts'
import type { ColumnKind } from '../../values.ts'
import type { Cell } from '../app.ts'
import type { EngineTable, WorkOut } from '../engine.ts'

// The product's process writes each moment in UTC, wherever the machine stands
DuckDBTimestampTZValue.timezoneOffsetInMinutes = 0

const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const KINDS: ReadonlyArray<readonly [form: RegExp, kind: ColumnKind]> = [
  [/^(?:BIGINT|INTEGER|SMALLINT|TINYINT|HUGEINT|U\w*INT\w*)$/, 'integer'], [/^DECIMAL/, 'decimal'], [/^(?:DOUBLE|FLOAT)$/, 'float'], [/^BOOLEAN$/, 'boolean'], [/^DATE$/, 'date'],
  [/^TIMESTAMP WITH TIME ZONE$/, 'moment'], [/^TIMESTAMP/, 'local_moment'], [/^TIME/, 'clock'],
]

export async function duck(zone = 'UTC'): Promise<DuckDBConnection> {
  const connection = await (await DuckDBInstance.create(':memory:', { autoinstall_known_extensions: 'false', autoload_known_extensions: 'false', threads: '2' })).connect()
  await connection.run(`SET TimeZone = ${inText(zone)}`)
  return connection
}
export async function fill(connection: DuckDBConnection, { name, columns, rows }: EngineTable): Promise<void> {
  await connection.run(`CREATE TABLE ${name.split('.').map(quoted).join('.')} (${columns.map((column) => `${quoted(column.name)} ${column.type}`).join(', ')})`)
  for (let at = 0; at < rows.length; at += 500) await connection.run(`INSERT INTO ${name.split('.').map(quoted).join('.')} VALUES ${rows.slice(at, at + 500).map((row) => `(${row.map((cell) => (cell === null ? 'NULL' : inText(cell))).join(', ')})`).join(', ')}`)
}
export async function asked(connection: DuckDBConnection, sql: string): Promise<{ columns: Array<{ name: string; kind: ColumnKind }>; rows: Cell[][] }> {
  const answer = await connection.runAndReadAll(sql)
  const names = answer.columnNames()
  return {
    columns: answer.columnTypes().map((type, at) => ({ name: names[at]!, kind: KINDS.find(([form]) => form.test(String(type)))?.[1] ?? 'text' })),
    rows: answer.getRows().map((row) => row.map((value) => (value === null ? null : typeof value === 'object' ? (value as object).toString() : String(value)))),
  }
}

export const workOut: WorkOut = async ({ sql, tables, limit, zone }) => {
  const connection = await duck(zone)
  try {
    for (const table of tables) await fill(connection, table)
    const { columns, rows } = await asked(connection, sql)
    return { columns, rows: rows.slice(0, limit), more: rows.length > limit }
  } catch (error) {
    throw new SqlFailure('refused', 'bad_query', `${String(error)}\n${sql}`)
  } finally {
    connection.closeSync()
  }
}
