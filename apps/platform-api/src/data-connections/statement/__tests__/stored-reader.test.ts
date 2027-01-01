/** DRF-1 (#2446): every statement with which the drafts of one source are tried goes through the statement check like one that somebody typed, for each kind of warehouse, and none reaches a hidden column. */
import { describe, expect, test } from 'bun:test'
import { type SqlConnection, storedReader, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { checkStatement, StatementRefused, type ShownTable, type Shows } from '../check.ts'
import { SYSTEM_KINDS, type SystemKind } from '../systems.ts'
import { withValues } from '../values.ts'

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const COLUMNS = [
  ['KUNNR', 'text', 'varchar(10)'], ['about', 'text', 'text'], ['no', 'integer', 'bigint'], ['sheet', 'decimal', 'double precision'], ['made_at', 'moment', 'timestamp'], ['day', 'date', 'date'], ['ok', 'boolean', 'boolean'],
  ['more', 'json', 'json'], ['id', 'uuid', 'uuid'], ['secret_no', 'text', 'varchar(20)'],
] as const
const table = (name: string, count: number | null): TableDescription => ({
  schema: 'sales', name, kind: count === null ? 'view' : 'table', primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count, how: 'statistics' }, readable: true,
  columns: COLUMNS.map(([column, kind, type]) => ({ name: column, kind, type, nullable: true, ...(type.includes('(') && { maxLength: 10 }) })),
})
const TABLES = [table('KNA1', 50_000_000), table('orders', 900), table('v_all', null)]
const shows = (system: SystemKind, hidden: ShownTable['hidden']): Shows => ({
  system, schema: 'sales', schemas: ['sales'], tables: TABLES.map(({ name }) => ({ path: [...(FRONT[system] ? [FRONT[system]] : []), 'sales', name], columns: COLUMNS.map(([column]) => column), hidden, isListed: false })),
})

/** Every kind of question of the reader, between every two sorts of columns. */
async function statementsOf(system: SystemKind, { columns = COLUMNS.map(([name]) => name).filter((name) => name !== 'secret_no') as string[], firstRows = false } = {}): Promise<string[]> {
  const asked: string[] = []
  let isFirst = false
  const connection: SqlConnection = {
    query: async (text, values) => {
      asked.push(withValues(system, text, values as string[]))
      // the first try says that the two do not fit together, so that the second way is written too
      isFirst = !isFirst
      if (isFirst && text.includes('telling')) throw new Error('not the same')
      return [{ looked: 0, picked: 0, values: 0, found: 0, telling: 0, different: 0, empty: 0, rows: 0, t0: 0, t1: 0 }]
    },
  }
  const reader = storedReader(connection, { name: 'crm', engine: system, tables: TABLES, firstRows: () => firstRows, areDifferent: (error) => (error as Error).message === 'not the same' })
  const places = TABLES.map(({ schema, name }) => ({ schema, name }))
  for (const from of [places[0]!, places[2]!]) for (const column of columns) {
    await reader.isKey({ ...from, columns: [column] })
    await reader.isKey({ ...from, columns: [column, 'no'] })
    await reader.examples(from, column, 30)
    for (const other of columns) {
      isFirst = false
      await reader.matches({ from: { ...from, columns: [column] }, to: { ...places[1]!, columns: [other] } })
      if (column !== other) continue
      isFirst = false
      await reader.matches({ from: { ...from, columns: [column, 'no'] }, to: { ...places[1]!, columns: [other, 'sheet'] }, when: { column: 'KUNNR', equals: "o' or 1=1 --\\" } })
      isFirst = false
      await reader.search({ from: { ...from, column }, to: [{ ...places[1]!, column: other }, { ...places[2]!, column: 'KUNNR' }] })
    }
  }
  return asked
}

describe.each([...SYSTEM_KINDS])('the questions about the tables of one source on %s', (system) => {
  const refusedOf = async (statements: string[], hidden: ShownTable['hidden'] = new Map()): Promise<Map<string, string>> => {
    const refused = new Map<string, string>()
    for (const sql of new Set(statements)) {
      try {
        await checkStatement(sql, shows(system, hidden))
      } catch (error) {
        if (!(error instanceof StatementRefused)) throw error
        refused.set(`${error.code}: ${error.message}`, sql)
      }
    }
    return refused
  }

  test('all pass the statement check, whatever the columns hold', async () => {
    const all = await statementsOf(system)
    expect(all.length).toBeGreaterThan(300)
    expect([...(await refusedOf(all))]).toEqual([])
  })

  test('of a table with a hidden column the first rows are a part, and the hidden column itself is refused', async () => {
    const hidden = new Map([['secret_no', 'nothing']] as const)
    expect([...(await refusedOf(await statementsOf(system, { columns: ['KUNNR', 'no'], firstRows: true }), hidden))]).toEqual([])
    const asked = await statementsOf(system, { columns: ['secret_no'], firstRows: true })
    for (const sql of new Set(asked)) expect([...(await refusedOf([sql], hidden)).keys()].join()).toStartWith('hidden_column: ')
  })
})
