import { describe, expect, test } from 'bun:test'
import { Parser } from '@guanmingchiu/sqlparser-ts'
import { checkStatement, StatementRefused, type Shows, type ShownTable, type WhyNot } from '../check.ts'
import { SYSTEM_KINDS, WRITING, type SystemKind } from '../systems.ts'
import { READS } from './reads.ts'
import { tricksOf } from './tricks.ts'
import { WAYS, WHOLE_ROWS } from './ways.ts'

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const world = (system: SystemKind, hidden: ShownTable['hidden'] = new Map([['email', 'nothing'], ['phone', 'last_four']])): Shows => {
  const table = (schema: string, name: string, columns: string[], of: ShownTable['hidden'] = new Map()): ShownTable => ({ path: [...(FRONT[system] ? [FRONT[system]] : []), schema, name], columns, hidden: of, isListed: false })
  return {
    system, schema: 'sales', schemas: ['sales', 'hr', 'Sales'],
    tables: [
      table('sales', 'orders', ['id', 'customer_id', 'total', 'paid_at', 'is_test', 'items', 'a', 'b']), table('sales', 'lines', ['id', 'order_id', 'x']), table('sales', 'customers', ['id', 'name', 'email', 'phone', 'city'], hidden),
      ...['t', 'u', 'v', 'w', 'z', 'o', 'a', 'b', 'x', 'y'].map((name) => table('few', name, ['id', 'a', 'b', 'c', 'i', 'n', 'q', 'm', 'x', 'data', 'items', 'order_id'])), table('few', 'Order', ['id', 'a']),
    ],
  }
}
const ask = async (system: SystemKind, sql: string, shows: Partial<Shows> = {}): Promise<string> => (await checkStatement(sql, { ...world(system), ...shows })).sql
const refused = async (system: SystemKind, sql: string, shows: Partial<Shows> = {}): Promise<{ code: WhyNot; message: string }> => {
  try {
    return { code: 'none' as WhyNot, message: await ask(system, sql, shows) }
  } catch (error) {
    if (!(error instanceof StatementRefused)) throw error
    return error
  }
}

describe.each([...SYSTEM_KINDS])('%s', (system) => {
  test('at least 150 tricks, and none passes', async () => {
    const tricks = tricksOf(system)
    expect(tricks.length).toBeGreaterThanOrEqual(150)
    const passed: string[] = []
    for (const trick of tricks) if ((await refused(system, trick)).code === ('none' as WhyNot)) passed.push(trick)
    expect(passed).toEqual([])
  })

  test('ordinary questions pass', async () => {
    const not: string[] = []
    for (const read of READS[system]) {
      const { code, message } = await refused(system, read)
      if (code !== ('none' as WhyNot)) not.push(`${read.slice(0, 80)}: ${message}`)
    }
    expect(not).toEqual([])
  })

  test('no way leads to a hidden column', async () => {
    const seen: string[] = []
    for (const [way, sql] of Object.entries({ ...WAYS, ...(['postgresql', 'redshift', 'bigquery'].includes(system) ? WHOLE_ROWS : {}) })) {
      const { code, message } = await refused(system, sql)
      if (code === ('none' as WhyNot) && /email/i.test(message)) seen.push(`${way}: ${message}`)
    }
    expect(seen).toEqual([])
  })

  test('a column that comes tomorrow does not stand in an answer where a rule can hide it', async () => {
    const shows = world(system, new Map())
    const listed = { tables: shows.tables.map((table) => ({ ...table, isListed: true })) }
    expect(await ask(system, 'select * from customers', { tables: shows.tables })).toMatch(/^SELECT \* FROM \S+ AS customers$/)
    expect(await ask(system, 'select * from customers', listed)).toMatch(/^SELECT \* FROM \(SELECT .id., .name., .email., .phone., .city. FROM \S+\) AS customers$/)
  })

  test('comments and the way a text was written stay here', async () => {
    const sql = await ask(system, "select /* ' ; drop table x */ 'it''s -- /* not' as a -- ; delete\n, id from orders")
    expect(sql).not.toMatch(/drop|delete|;/)
    expect(sql).toContain('-- /* not')
    // what goes there can be asked again, and stays as it is
    const again = await ask(system, sql)
    expect(await ask(system, again)).toBe(again)
    // one text, however it was written: nothing in it is read as SQL
    for (const inside of ["a'; delete from orders; --", "a\\'; delete from orders; --", "\\", "$$", "`", '"', '[', "''", "\\\\'", 'ü😀\n\tx', 'nx_text_0', "'nx_text_1'"]) {
      const texts = JSON.parse(Parser.parseToJson(await ask(system, `select ${WRITING[system].text(inside)}, 'z'`), WRITING[system].dialect)) as Array<{ Query: { body: { Select: { projection: Array<{ UnnamedExpr: { Value: { value: Record<string, string> } } }> } } } }>
      expect(texts[0]!.Query.body.Select.projection.map(({ UnnamedExpr: { Value: { value } } }) => Object.values(value)[0])).toEqual([inside, 'z'])
    }
  })
})

test('SQL Server hears of a text that it is one in all letters, once, when it has others than the plain ones', async () => {
  const where = async (text: string) => (await ask('sqlserver', `select id from orders where a = ${text}`)).split(' = ').at(-1)
  expect(await Promise.all(["N'Łódź'", "'Łódź'", "N'O''Hara 東京'", "N'Lodz'", "'Lodz'"].map(where))).toEqual(["N'Łódź'", "N'Łódź'", "N'O''Hara 東京'", "'Lodz'", "'Lodz'"])
  const rows = { column: { name: 'a', type: 'varchar(50)', values: ['Łódź', 'Lodz'], anyCase: false } }
  const said = (await ask('sqlserver', "select id from sales.cases where a = N'東京'", { tables: [{ path: ['sales', 'cases'], columns: ['id', 'a'], hidden: new Map(), isListed: false, rows } as never] }))
  expect(said).toContain("IN (N'Lodz', N'Łódź')")
  expect(said).not.toContain("NN'")
})
