/**
 * ACR-5 (#2460): a statement with a rule about rows gives on a database with everybody's rows what the same one gives without a rule on a database in which the others are not.
 * Two real PostgreSQL databases, and statements made by chance, so nobody had to think of each way around.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import pg from 'pg'
import { checkStatement, type Shows, type ShownTable } from '../check.ts'
import type { OnlyRows } from '../rows.ts'
import { randomStatement } from './random-statements.ts'

const COLUMNS: Record<string, Record<string, string>> = {
  orders: { id: 'integer', customer_id: 'integer', total: 'numeric', region: 'text', note: 'text' },
  customers: { id: 'integer', name: 'text', city: 'text', region: 'text' },
  lines: { id: 'integer', order_id: 'integer', x: 'integer' },
}
const rows: OnlyRows = { column: { name: 'region', type: 'text', values: ['North', 'East'], anyCase: false } }
/** PostgreSQL looks at the cheapest condition first, and with a `lower` in ours that is the one of the statement, if nothing holds it back. */
const slowRows: OnlyRows = { column: { ...rows.column!, values: ['East'], anyCase: true } }
const shows = (isBound: boolean, rule: OnlyRows = rows): Shows => ({
  system: 'postgresql', schema: 'sales', schemas: ['sales'],
  tables: Object.entries(COLUMNS).map(([name, columns]): ShownTable => ({ path: ['sales', name], columns: Object.keys(columns), types: new Map(Object.entries(columns)), hidden: new Map(), isListed: false, ...(isBound && name !== 'lines' ? { rows: rule } : {}) })),
})

let all: pg.Client
let mine: pg.Client
const ends: Array<() => Promise<unknown>> = []
const open = async (): Promise<pg.Client> => {
  const database = await createTestDatabase({ migrate: false, report: false })
  const client = new pg.Client({ connectionString: database.url })
  await client.connect()
  ends.push(async () => { await client.end(); await database.drop() })
  // the zeros and the odd words stand in the rows of others
  await client.query(`
    create schema sales;
    create table sales.orders as select n as id, 1 + n % 23 as customer_id, case when r.region in ('North', 'East') then (n % 11) + 1 else n % 3 end::numeric as total, r.region, case when n % 5 = 0 then null when n % 7 = 0 then '' when n % 3 = 0 then 'Köln' else 'paid' end as note
      from generate_series(1, 60) n, lateral (select (array['North', 'South', 'north', 'East', null, 'West', ''])[1 + n % 7] as region) r;
    create table sales.customers as select n as id, case when n % 4 = 0 then null else 'Customer ' || n end as name, case when n % 2 = 0 then 'Köln' else 'Bonn' end as city, (array['North', 'South', 'East', 'north', null])[1 + n % 5] as region from generate_series(1, 25) n;
    create table sales.lines as select n as id, 1 + n % 70 as order_id, n % 6 as x from generate_series(1, 50) n;
    create index on sales.orders (total); create index on sales.orders (region); set statement_timeout = '10s'`)
  return client
}
beforeAll(async () => {
  ;[all, mine] = await Promise.all([open(), open()])
  for (const table of ['orders', 'customers']) await mine.query(`delete from sales.${table} where region is null or region not in ('North', 'East')`)
  await Promise.all([all, mine].map((client) => client.query('analyze')))
}, 60_000)
afterAll(() => Promise.all(ends.map((end) => end())), 60_000)

const given = async (client: pg.Client, sql: string): Promise<string> => {
  try {
    const { rows: found } = await client.query({ text: sql, rowMode: 'array' })
    return JSON.stringify((found as unknown[][]).map((row) => JSON.stringify(row)).sort())
  } catch (error) {
    return `error ${(error as { code?: string }).code}`
  }
}

test('600 statements made by chance give what they give on a database without the rows of others', async () => {
  const differ: string[] = []
  const counts = { rows: 0, nothing: 0, errors: 0 }
  for (let seed = 1; seed <= 600; seed++) {
    const statement = randomStatement('postgresql', seed, { divides: seed % 2 === 0 })
    const bound = (await checkStatement(statement, shows(true))).sql
    const [a, b] = await Promise.all([given(all, bound), given(mine, (await checkStatement(statement, shows(false))).sql)])
    counts[a.startsWith('error') ? 'errors' : a === '[]' ? 'nothing' : 'rows']++
    if (a !== b) differ.push(`${seed}: ${statement}\n  ${a.slice(0, 200)}\n  ${b.slice(0, 200)}`)
  }
  expect(differ.slice(0, 3)).toEqual([])
  // most of them say something, and few are wrong in themselves
  expect(counts.rows).toBeGreaterThan(300)
  expect(counts.errors).toBeLessThan(60)
}, 120_000)

test('the same statements without the rule are others, so the two databases can be told apart', async () => {
  let differ = 0
  for (let seed = 1; seed <= 60; seed++) {
    const { sql } = await checkStatement(randomStatement('postgresql', seed), shows(false))
    if ((await given(all, sql)) !== (await given(mine, sql))) differ++
  }
  expect(differ).toBeGreaterThan(25)
}, 60_000)

test('an error says nothing about the row of somebody else', async () => {
  const sql = async (isBound: boolean, statement: string) => (await checkStatement(statement, shows(isBound, slowRows))).sql
  for (const statement of ['select id from orders where 1 / total > 0', "select id from orders where case when note = 'Köln' then 1 / total else 1 end > 0", 'select sum(1 / total) from orders', "select id from orders where cast(case when region = 'South' then 'x' else '1' end as integer) = 1"]) {
    expect({ statement, open: (await given(all, await sql(false, statement))).startsWith('error') }).toEqual({ statement, open: true })
    expect({ statement, got: (await given(all, await sql(true, statement))).startsWith('error') }).toEqual({ statement, got: false })
  }
})

test('what the statement wants stands in the list too, so an index finds it', async () => {
  await all.query("insert into sales.orders select 1000 + n, 1, n, 'North', 'x' from generate_series(1, 60000) n; analyze sales.orders")
  const { sql } = await checkStatement('select id from orders where total = 59999', shows(true))
  const { rows: plan } = await all.query(`explain ${sql}`)
  expect(JSON.stringify(plan)).toMatch(/Index Scan/)
})
