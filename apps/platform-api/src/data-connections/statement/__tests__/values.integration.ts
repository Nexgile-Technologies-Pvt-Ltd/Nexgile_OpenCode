/** ONE-2 (#2442): PostgreSQL reads a value that was written into the question as the same text that would have stood beside it, and a key rule counts the same either way. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { keyQuestions, type KeyPlace } from '@nexgile/agent-ontology/across'
import type { SqlConnection, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { SQL } from 'bun'
import { checkStatement, type Shows } from '../check.ts'
import { withValues } from '../values.ts'

const sql = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
const VALUES = ['a\u200b\u0001\u2066\t\u2003\u00e9\u{1f600}', "' or 1=1 --", '\\', "E'\\n'", '$1 ?', '\u0661\u00df', '']
const NAME = 'customers of values'
const shows: Shows = { system: 'postgresql', schema: 'pg_temp', schemas: ['pg_temp'], tables: [{ path: ['pg_temp', NAME], columns: ['no'], hidden: new Map(), isListed: false }] }
const table: TableDescription = {
  schema: 'pg_temp', name: NAME, kind: 'table', columns: [{ name: 'no', kind: 'text', type: 'text', nullable: true }] as unknown as TableDescription['columns'],
  primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: 6, how: 'statistics' }, readable: true,
}

beforeAll(async () => {
  // it lives as long as this connection
  await sql.unsafe(`create temporary table "${NAME}" (no text)`)
  for (const no of ['C-0042', 'c-42', 'C-4\u200b2', '\u0664\u0662', 'C-43', 'C-00043']) await sql.unsafe(`insert into pg_temp."${NAME}" values ($1)`, [no])
})
afterAll(() => sql.close(), 60_000)

test('each value is the same text', async () => {
  const asked = withValues('postgresql', `select ${VALUES.map((_, at) => `$${at + 1} as v${at}`).join(', ')}`, VALUES)
  expect(Object.values((await sql.unsafe(asked))[0] as Record<string, string>)).toEqual(VALUES)
})

test('a value stands in the same order as a text of the column, whatever order the column has', async () => {
  const names = ["d'Or", 'dor', 'Dora', "O'Neil", 'kern', 'Zorn', 'anna', 'a\\b', 'Öz', 'a\u200bb']
  await sql.unsafe('create temporary table ordered (usual text, bytes text collate "C", own text collate "de-x-icu")')
  for (const name of names) await sql.unsafe('insert into pg_temp.ordered values ($1, $1, $1)', [name])
  for (const column of ['usual', 'bytes', 'own']) {
    const sorted = (await sql.unsafe(`select ${column} as name from pg_temp.ordered order by ${column}`)).map(({ name }: { name: string }) => name)
    expect(sorted).toHaveLength(names.length)
    for (const [at, name] of sorted.entries()) {
      const { same, behind } = (await sql.unsafe(withValues('postgresql', `select count(*) filter (where ${column} in ($1, 'nobody'))::int as same, count(*) filter (where ${column} > $1)::int as behind from pg_temp.ordered`, [name])))[0]
      expect({ column, name, same, behind }).toEqual({ column, name, same: 1, behind: names.length - 1 - at })
    }
  }
})

test('a key rule counts the same, with its texts beside the question and written into it, behind the statement check', async () => {
  const beside: SqlConnection = { query: async (text, values) => await sql.unsafe(text, values as string[]) }
  const inside: SqlConnection = { query: async (text, values) => await sql.unsafe((await checkStatement(withValues('postgresql', text, values as string[]), shows)).sql) }
  const place: KeyPlace = { table, columns: ['no'] }
  for (const connection of [beside, inside]) {
    expect(await keyQuestions(connection, 'postgresql').joined(place, { capitals: true, strip: 'C-', zeros: 'none' })).toEqual({ ok: true, value: { rows: 6, same: 4 } })
    expect(await keyQuestions(connection, 'postgresql').joined(place, { strip: 'X-' })).toEqual({ ok: true, value: { rows: 6, same: 0 } })
  }
})
