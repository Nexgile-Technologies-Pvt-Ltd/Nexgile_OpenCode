/** The key rules of the map, and days that a system keeps in digits, in the engine that works the answers out for the systems that are no database (ACR-8). It needs no server, so it is among the usual tests. */
import { appRows } from '@nexgile/agent-ontology/checks'
import type { ColumnDescription, DatabaseReader, SqlConnection, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { QUOTIENT } from '@nexgile/data-across/join'
import { inText } from '../../connectors/sql/apps/text.ts'
import { asked, duck } from '../../connectors/sql/apps/__tests__/duck.ts'
import { inTheMiddleTests } from './in-the-middle-tests.ts'
import { keptInTests } from './kept-in-tests.ts'
import { insideTests } from './inside-tests.ts'
import { rateTests } from './rate-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import type { MeaningsServer } from './meanings-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'
import { workingDaysTests } from './working-days-tests.ts'

const KINDS: ReadonlyArray<readonly [RegExp, ColumnDescription['kind']]> = [[/INT(?:EGER)?$/, 'integer'], [/^(?:DECIMAL|DOUBLE|FLOAT)/, 'decimal'], [/^DATE$/, 'date'], [/^UUID$/, 'uuid']]

const place = async (): Promise<MeaningsServer> => {
  const engine = await duck()
  // the values of a question stand in the statement of such a system, as the session writes them
  const query = async (sql: string, values: readonly unknown[]): Promise<Record<string, unknown>[]> => {
    const { columns, rows } = await asked(engine, sql.replace(/\$(\d+)/g, (_, at: string) => inText(String(values[Number(at) - 1]))))
    return rows.map((row) => Object.fromEntries(row.map((value, at) => [columns[at]!.name, value])))
  }
  const connection = { query, service: { ask: () => Promise.reject(new Error('not for keys')) } } as unknown as SqlConnection
  const describe = async (wanted: readonly { schema: string; name: string }[]) => ({
    notRead: [],
    tables: await Promise.all(wanted.map(async (table) => ({
      ...table, kind: 'table', rows: { count: 40, how: 'counted' }, primaryKey: null, uniqueKeys: [], foreignKeys: [], readable: true,
      columns: (await query(`select column_name as name, data_type as type from duckdb_columns() where schema_name = ${inText(table.schema)} and table_name = ${inText(table.name)} order by column_index`, [])).map(({ name, type }) => ({ name, type, kind: KINDS.find(([form]) => form.test(String(type)))?.[1] ?? 'text', nullable: true })),
    }) as unknown as TableDescription)),
  })
  return {
    url: () => ({ reader: { describe, find: (names: readonly string[][]) => Promise.resolve(names.map(([schema, name]) => ({ schema, name, readable: true }))), engine: 'dynamics', name: 'crm' } as unknown as DatabaseReader, rows: appRows('dynamics')(connection), connection, close: () => Promise.resolve() }),
    schema: 'main', run: (statement) => engine.run(statement), close: () => Promise.resolve(engine.closeSync()),
  }
}

keySqlTests('dynamics', place, 600)
writtenDaysTests('sap', place)
keptInTests('sap', place)
// with the division that the process of the answers has
const withQuotient = async () => { const server = await place(); await server.run(QUOTIENT); return server }
rateTests('sap', withQuotient)
insideTests('sap', place)
workingDaysTests('sap', place)
inTheMiddleTests('sap', withQuotient)
