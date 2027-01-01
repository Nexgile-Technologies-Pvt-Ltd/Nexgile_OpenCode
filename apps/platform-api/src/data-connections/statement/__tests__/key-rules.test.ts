/** ONE-2 (#2442): every statement with which a key rule is looked for and proved goes through the statement check like one that somebody typed, for each kind of warehouse, and none reaches a hidden column. */
import { describe, expect, test } from 'bun:test'
import { keyQuestions, type KeyPlace } from '@nexgile/agent-ontology/across'
import type { SqlConnection, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { checkStatement, StatementRefused, type ShownTable, type Shows } from '../check.ts'
import { SYSTEM_KINDS, type SystemKind } from '../systems.ts'
import { withValues } from '../values.ts'

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const COLUMNS = [['KUNNR', 'text', 'varchar(10)'], ['MANDT', 'text', 'varchar(3)'], ['no', 'integer', 'bigint'], ['sheet', 'decimal', 'double precision'], ['made_at', 'moment', 'timestamp'], ['secret_no', 'text', 'varchar(20)']] as const
const table = (count: number, primaryKey: string[] | null): TableDescription => ({
  schema: 'sales', name: 'KNA1', kind: 'table', columns: COLUMNS.map(([name, kind, type]) => ({ name, kind, type, nullable: true })) as unknown as TableDescription['columns'],
  primaryKey, uniqueKeys: [], foreignKeys: [], rows: { count, how: 'statistics' }, readable: true,
})
const shows = (system: SystemKind, hidden: ShownTable['hidden']): Shows => ({
  system, schema: 'sales', schemas: ['sales'], tables: [{ path: [...(FRONT[system] ? [FRONT[system]] : []), 'sales', 'KNA1'], columns: COLUMNS.map(([name]) => name), hidden, isListed: false }],
})

/** Every kind of question about keys, as it goes to this system. */
async function statementsOf(system: SystemKind, columns: string[], more: Partial<KeyPlace> = {}, beside: readonly string[] = ['MANDT', 'no', 'sheet', 'made_at']): Promise<string[]> {
  const asked: string[] = []
  const connection: SqlConnection = {
    query: async (text, values) => {
      asked.push(withValues(system, text, values as string[]))
      return [{ rows: 0, empty: 0, long: 0, keys: 0, most: 0, shortest: 1, longest: 2 }]
    },
  }
  const ask = keyQuestions(connection, system)
  for (const key of [null, ['KUNNR']]) for (const part of [undefined, 1_000]) {
    const place: KeyPlace = { table: table(50_000_000, key), columns, ...(part === undefined ? {} : { part }), ...more }
    await ask.count(place)
    await ask.look(place, 2_000)
    await ask.keys(place, 10_000)
    await ask.keys(place, 10_000, { column: 0, in: ['4711', "' or 1=1 --"] })
    await ask.keys(place, 10_000, { column: 0, without: { from: '/' }, in: ['4711'] })
    await ask.keys(place, 10_000, { column: 0, without: { letters: 3 }, in: ['4711'] })
    // what stands in some rows, and the newest day: for the tables that hold the same things (ONE-1)
    await ask.rows({ table: place.table, columns }, [columns.map(() => '4711'), columns.map(() => "' or 1=1 --")], beside)
    // how many keys a rule makes the same, for all of them: first whether all look alike, and then by the rule
    await ask.joined(place, { ...(columns.length === 1 ? { strip: "C'-", strip_end: '/1' } : { join: '-' }), zeros: 'none' })
    await ask.joined(place, { ...(columns.length === 1 ? {} : { join: '-', by_field: { 1: { strip: 'K' } } }), capitals: true, strip: "'; --", after: '/', before: '*', only: 'letters_and_digits', zeros: 10, values: [{ from: "O'1", to: '\\2' }] })
    if (beside.includes('made_at')) await ask.newest(place.table, ['made_at'], '2026-12-31')
  }
  return asked
}

describe.each([...SYSTEM_KINDS])('the questions about keys on %s', (system) => {
  const passes = async (sql: string, hidden: ShownTable['hidden'] = new Map()): Promise<string | null> => {
    try {
      await checkStatement(sql, shows(system, hidden))
      return null
    } catch (error) {
      if (!(error instanceof StatementRefused)) throw error
      return `${error.code}: ${error.message}`
    }
  }

  test('all pass the statement check, with two columns, a condition and a day too', async () => {
    const all = [...await statementsOf(system, ['KUNNR']), ...await statementsOf(system, ['MANDT', 'no'], { when: { column: 'MANDT', equals: "1'0\\0" }, day: 'made_at' }), ...await statementsOf(system, ['sheet'])]
    // a very large table of these two gives its keys from a part of it, with a statement of its own
    expect(all).toHaveLength(['postgresql', 'sqlserver'].includes(system) ? 134 : 128)
    const not = new Set<string>()
    for (const sql of all) { const why = await passes(sql); if (why !== null) not.add(`${why}\n${sql}`) }
    expect([...not]).toEqual([])
  })

  test('a hidden column is no key, no condition and no day: the check refuses each of them', async () => {
    const hidden = new Map([['secret_no', 'nothing'], ['made_at', 'nothing']] as const)
    const all = [...await statementsOf(system, ['secret_no']), ...await statementsOf(system, ['KUNNR'], { when: { column: 'secret_no', equals: '1' } })]
    // of a table with a hidden column nobody takes a part by chance either, whatever is asked of it
    for (const sql of all) expect(await passes(sql, hidden)).toMatch(/sample/.test(sql) ? /^(hidden_column|unknown_part): / : /^hidden_column: /)
    const withDay = (await statementsOf(system, ['KUNNR'], { day: 'made_at' }, ['MANDT', 'made_at'])).filter((sql) => sql.includes('made_at'))
    expect(withDay.length).toBeGreaterThan(0)
    for (const sql of withDay) expect(await passes(sql, hidden)).not.toBeNull()
  })

  test('of a table with a hidden column the first rows are a part, which the check lets through', async () => {
    for (const sql of await statementsOf(system, ['KUNNR'], { part: 1_000, firstRows: true }, ['MANDT', 'no'])) expect(await passes(sql, new Map([['secret_no', 'nothing']]))).toBeNull()
  })
})
