/** DRF-1 (#2446): the questions of a draft to Salesforce, SAP, ServiceNow and Dynamics, for which DuckDB works the answers out (the databases are in stored-reader-tests.ts). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import { SqlFailed, type SqlConnection, storedReader, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { duck, fill } from '../../connectors/sql/apps/__tests__/duck.ts'

const column = (name: string, kind: TableDescription['columns'][number]['kind'], type: string) => ({ name, kind, type, nullable: true })
const table = (name: string, columns: TableDescription['columns']): TableDescription => ({ schema: 'crm', name, kind: 'table', columns, primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true })
const TABLES = [
  table('Account', [column('Code', 'text', 'string'), column('No', 'integer', 'long'), column('Kind', 'text', 'picklist'), column('Begins', 'date', 'date')]),
  table('Order', [column('Customer', 'text', 'string'), column('CustomerNo', 'text', 'string'), column('Kind', 'text', 'picklist')]),
]
const at = (name: string) => ({ schema: 'crm', name })
const code = (n: number) => `C-${String(n).padStart(6, '0')}`

let connection: DuckDBConnection
const query: SqlConnection['query'] = async (text, values = []) => (await connection.runAndReadAll(text, values as string[])).getRowObjectsJson() as Record<string, unknown>[]
beforeAll(async () => {
  connection = await duck()
  await connection.run('create schema crm')
  await fill(connection, {
    name: 'crm.Account', columns: [{ name: 'Code', type: 'VARCHAR' }, { name: 'No', type: 'BIGINT' }, { name: 'Kind', type: 'VARCHAR' }, { name: 'Begins', type: 'DATE' }],
    rows: Array.from({ length: 300 }, (_, n) => [code(n), String(n), n % 7 === 0 ? '' : 'ABC'[n % 3]!, '1900-01-01']),
  })
  await fill(connection, {
    name: 'crm.Order', columns: [{ name: 'Customer', type: 'VARCHAR' }, { name: 'CustomerNo', type: 'VARCHAR' }, { name: 'Kind', type: 'VARCHAR' }],
    rows: Array.from({ length: 900 }, (_, n) => [n % 50 === 0 ? '' : code(n % 330), n % 50 === 0 ? null : String(n % 330), n % 2 === 0 ? 'web' : "sh'op"]),
  })
})
afterAll(() => connection.closeSync())

describe.each(['salesforce', 'sap', 'servicenow', 'dynamics'] as const)('a draft asks %s', (engine) => {
  const reader = storedReader({ query }, { name: 'CRM', engine, tables: TABLES })
  test('for keys, links, values that are looked for, and examples', async () => {
    expect(await reader.isKey({ ...at('Account'), columns: ['Code'] })).toEqual({ rows: 300, different: 300, empty: 0, all: true })
    expect(await reader.isKey({ ...at('Order'), columns: ['Customer'] })).toMatchObject({ rows: 900, empty: 18 })
    expect(await reader.isKey({ ...at('Account'), columns: ['Begins'] })).toMatchObject({ rows: 300, different: 1 })
    expect(await reader.matches({ from: { ...at('Order'), columns: ['Customer'] }, to: { ...at('Account'), columns: ['Code'] } })).toEqual({ values: 330, found: 300, all: true, telling: 330 })
    expect(await reader.matches({ from: { ...at('Order'), columns: ['Customer'] }, to: { ...at('Account'), columns: ['Code'] }, when: { column: 'Kind', equals: "sh'op" } })).toMatchObject({ values: 165 })
    // a number in a field for texts
    expect(await reader.matches({ from: { ...at('Order'), columns: ['CustomerNo'] }, to: { ...at('Account'), columns: ['No'] } })).toMatchObject({ values: 330, found: 300 })
    expect(await reader.search({ from: { ...at('Order'), column: 'Customer' }, to: [{ ...at('Account'), column: 'Code' }, { ...at('Account'), column: 'Kind' }] })).toMatchObject({ values: 20, telling: 20, found: [expect.any(Number), 0] })
    expect(await reader.examples(at('Account'), 'Kind', 10)).toEqual(['A', 'B', 'C'])
    expect(await reader.examples(at('Account'), 'Begins', 10)).toEqual(['1900-01-01'])
    expect(await reader.examples(at('Account'), 'Code', 10)).toBeNull()
  })
  test('and a question that would need too many calls is one without an answer', async () => {
    const limited = storedReader({ query: () => Promise.reject(Object.assign(new SqlFailed('needs_calls', 'This needs 31 calls.'))) }, { name: 'CRM', engine, tables: TABLES })
    expect(await limited.isKey({ ...at('Account'), columns: ['Code'] })).toBeNull()
    expect(await limited.matches({ from: { ...at('Order'), columns: ['Customer'] }, to: { ...at('Account'), columns: ['Code'] } })).toBeNull()
  })
})
