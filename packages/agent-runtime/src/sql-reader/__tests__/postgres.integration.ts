/** The reader and the drafts on a real PostgreSQL, with an account that may only read, one that may do too much, and a connection that breaks. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { join } from 'node:path'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, SqlFailed, draftFromDatabase, emptyProgress, linkName, placeDrafts, type DatabaseReader, type DraftProgress } from '@nexgile/agent-ontology/from-sql'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { openPostgres, type OpenedDatabase } from '../index.ts'

let database: TestDatabase
let admin: SQL
/** A role is there for the whole server, so its name is one of this run. */
const suffix = Bun.randomUUIDv7().slice(-10).replaceAll('-', '')
const password = Bun.randomUUIDv7()
const reads = `reads_${suffix}`
const writes = `writes_${suffix}`
const opened: OpenedDatabase[] = []
const urlOf = (user: string): string => { const url = new URL(database.url); url.username = user; url.password = password; return url.href }
const open = (url: string, more: { timeoutMs?: number } = {}): OpenedDatabase => { const one = openPostgres({ url, name: 'odd', ...more }); opened.push(one); return one }
let reader: DatabaseReader
let connection: OpenedDatabase['connection']
let rows: OpenedDatabase['rows']

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  admin = new SQL(database.url, { max: 2 })
  await admin.unsafe(await Bun.file(join(import.meta.dir, 'odd-company.sql')).text())
  await admin.unsafe(`
    create schema hidden; create table hidden.salaries (id integer primary key, amount numeric); create table sales.secret (id integer primary key);
    create table sales.events (event_id bigint not null, day date not null, customer_no varchar(12), primary key (event_id, day)) partition by range (day);
    create table sales.events_2025 partition of sales.events for values from ('2025-01-01') to ('2026-01-01');
    create table sales.events_2026 partition of sales.events for values from ('2026-01-01') to ('2027-01-01');
    insert into sales.events select n, date '2025-07-01' + n % 300, 'C-' || (1001 + n % 200) from generate_series(1, 400) n;
    create table sales.big (big_id integer primary key, customer_no varchar(12), rare_no varchar(12), mostly text);
    insert into sales.big select n, 'C-' || (1001 + n % 200), case when n = 77 then 'C-1005' end, repeat('x', 30) from generate_series(1, 230000) n;
    analyze;
    create role ${reads} login password '${password}'; create role ${writes} login password '${password}' createdb;
    grant usage on schema sales, archive, "Lager 2" to ${reads}; grant select on all tables in schema sales, archive, "Lager 2" to ${reads}; revoke select on sales.secret from ${reads};
    grant usage, create on schema sales to ${writes}; grant select, insert, delete on all tables in schema sales to ${writes}`)
  ;({ reader, connection, rows } = open(urlOf(reads)))
}, 60_000)

afterAll(async () => {
  for (const one of opened) await one.close()
  await admin.unsafe(`drop owned by ${reads}; drop owned by ${writes}; drop role ${reads}; drop role ${writes}`)
  await admin.close()
  await database.drop()
})

const drafts = async (one: DatabaseReader, more: { progress?: DraftProgress; save?: (progress: DraftProgress) => void; exampleValues?: boolean } = {}) => {
  const tables = await one.list()
  const found = await draftFromDatabase({ reader: one, tables, ...more })
  return { found, ...(await placeDrafts(EMPTY_MAP, one, found, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')) }
}
const linksOf = (map: BusinessMap): string[] => map.entries.filter((one) => one.kind === 'link').map(({ content }) => (content.source as { place: string }).place).sort()

describe('an account that may only read', () => {
  test('is told that it is right', async () => {
    expect(await reader.account()).toEqual({ name: reads, tooMuch: [] })
  })

  test('cannot write, neither by its rights nor by its transaction', async () => {
    const wants = async (one: OpenedDatabase['connection'], text: string) => { try { await one.query(text, []); return 'done' } catch (error) { return error instanceof SqlFailed ? error.code : String(error) } }
    expect(await wants(connection, `insert into sales.companies values (999, 'x')`)).toMatch(/^(?:25006|42501)$/)
    // This account has the right, and the transaction still holds it back
    const other = open(urlOf(writes)).connection
    expect(await wants(other, `insert into sales.companies values (999, 'x')`)).toBe('25006')
    expect(await wants(other, `create table sales.mine (id integer)`)).toBe('25006')
    // A second command behind the first one, which would end the transaction, is not run
    expect(await wants(other, `select 1; commit; insert into sales.companies values (999, 'x')`)).toBe('42601')
    expect((await admin.unsafe(`select count(*)::int as n from sales.companies`))[0].n).toBe(50)
  })

  test('sees every table with the rows that the database believes, and knows which it may not read', async () => {
    const list = await reader.list()
    expect(list.map((one) => `${one.schema}.${one.name}`)).toEqual(['Lager 2.Artikel', 'Lager 2.Lieferungen', 'archive.customers', 'hidden.salaries', 'sales.big', 'sales.companies', 'sales.customers', 'sales.customers_bak_2019', 'sales.events', 'sales.no_rows', 'sales.open_orders', 'sales.open_orders_of_companies', 'sales.order', 'sales.order_lines', 'sales.persons', 'sales.secret', 'sales.tickets'])
    expect(list.filter((one) => !one.readable).map((one) => one.name)).toEqual(['salaries', 'secret'])
    expect(list.find((one) => one.name === 'customers' && one.schema === 'sales')).toEqual({ schema: 'sales', name: 'customers', kind: 'table', columns: 7, rows: { count: 200, how: 'statistics' }, readable: true, comment: 'Companies that buy from us.' })
    // The rows of a partitioned table are those of its parts, and the parts are no tables of their own
    expect(list.find((one) => one.name === 'events')).toMatchObject({ rows: { count: 400 }, columns: 3 })
    expect(list.find((one) => one.name === 'open_orders')).toMatchObject({ kind: 'view', rows: { count: null, how: 'unknown' } })
  })

  test('gets no values of a table that it may not read, and no error', async () => {
    const from = { schema: 'sales', name: 'secret', columns: ['id'] }
    const to = { schema: 'sales', name: 'persons', columns: ['person_no'] }
    expect(await reader.matches({ from, to })).toBeNull()
    expect(await reader.matches({ from: to, to: from })).toBeNull()
    expect(await reader.isKey({ schema: 'hidden', name: 'salaries', columns: ['id'] })).toBeNull()
    expect(await reader.examples({ schema: 'hidden', name: 'salaries' }, 'amount', 5)).toBeNull()
    expect(await reader.search({ from: { schema: 'sales', name: 'persons', column: 'person_no' }, to: [{ schema: 'sales', name: 'secret', column: 'id' }] })).toBeNull()
  })
})

test('an account that may do too much is told so, in sentences', async () => {
  expect(await open(urlOf(writes)).reader.account()).toEqual({ name: writes, tooMuch: ['The account may change the rows of 11 tables, such as sales.big.', 'The account may make new tables in 1 schema.', 'The account may make new databases.'] })
  expect((await open(database.url).reader.account()).tooMuch).toEqual(['The account is a superuser: it may read, change and delete everything, also in other databases of this server.'])
})

describe('the description of a table', () => {
  test('has its types, checks, comments and keys', async () => {
    const { tables, notRead } = await reader.describe([{ schema: 'sales', name: 'order' }, { schema: 'sales', name: 'order_lines' }, { schema: 'sales', name: 'customers' }, { schema: 'Lager 2', name: 'Artikel' }, { schema: 'sales', name: 'never' }])
    const [order, lines, customers, article] = ['order', 'order_lines', 'customers', 'Artikel'].map((name) => tables.find((one) => one.name === name)!)
    const kinds = (one: typeof order) => Object.fromEntries(one!.columns.map((column) => [column.name, column.kind]))
    expect(kinds(order)).toEqual({ order_no: 'integer', customer_no: 'text', billing_customer_id: 'integer', status: 'text', channel: 'text', 'Größe (cm)': 'decimal', select: 'boolean', tags: 'list', parent_order_no: 'integer', partner_id: 'integer', partner_type: 'integer' })
    expect(order!.columns.find((column) => column.name === 'status')!.choices).toEqual(['open', 'shipped', 'closed'])
    expect(order!.columns.find((column) => column.name === 'channel')!.choices).toEqual(['web', 'phone', "it's (new)"])
    expect(order!.columns.find((column) => column.name === 'tags')!.items).toBe('text')
    expect(lines).toMatchObject({ primaryKey: ['order_no', 'line_no'], foreignKeys: [{ columns: ['order_no'], to: { schema: 'sales', name: 'order' }, toColumns: ['order_no'] }] })
    expect(customers).toMatchObject({ primaryKey: ['id'], uniqueKeys: [['customer_no']], comment: 'Companies that buy from us.', columns: [{ name: 'id', counted: true, nullable: false }, { name: 'customer_no', maxLength: 12 }, {}, { nullable: true }, { name: 'country', kind: 'text', maxLength: 2 }, {}, { kind: 'moment' }] })
    expect(kinds(article)).toEqual({ 'Artikel-Nr': 'text', Bezeichnung: 'text', Foto: 'binary', Maße: 'json', Gewicht: 'decimal' })
    expect(notRead).toEqual([{ table: { schema: 'sales', name: 'never' }, why: 'gone', message: 'There is no table "sales.never" any more.' }])
  })

  test('says when rules for rows hide some of them from this account, and only then', async () => {
    await admin.unsafe(`create table sales.moves (id integer primary key, who text); insert into sales.moves values (1, '${reads}'), (2, 'somebody'); alter table sales.moves enable row level security;
      create policy own on sales.moves for select using (who = current_user); grant select on sales.moves to ${reads}`)
    const moves = [{ schema: 'sales', name: 'moves' }]
    expect((await reader.describe(moves)).tables[0]).toMatchObject({ readable: true, someRowsOnly: true })
    expect((await reader.describe([{ schema: 'sales', name: 'order' }])).tables[0]).not.toHaveProperty('someRowsOnly')
    // The account that owns the server sees every row
    expect((await open(database.url).reader.describe(moves)).tables[0]).not.toHaveProperty('someRowsOnly')
    await admin.unsafe('drop table sales.moves')
  })

  test('goes by the rules that hold for this account: those for others, those that let everything through, and those behind a view', async () => {
    const group = `group_${suffix}`
    await admin.unsafe(`create role ${group}; grant ${group} to ${reads}; create schema ruled; grant usage on schema ruled to ${reads}`)
    /** What the account gets of 10 rows, of which 5 are even. `more`: what stands over the table. */
    const places: Record<string, { rules: string[]; seen: number; more?: string }> = {
      for_me: { rules: [`for select to ${reads} using (id % 2 = 0)`], seen: 5 },
      for_all: { rules: ['using (id % 2 = 0)'], seen: 5 },
      for_my_group: { rules: [`for select to ${group} using (id % 2 = 0)`], seen: 5 },
      for_others: { rules: [`for select to ${writes} using (true)`], seen: 0 },
      none: { rules: [], seen: 0 },
      open: { rules: [`for select to ${reads} using (true)`], seen: 10 },
      open_or: { rules: ['using (id % 2 = 0)', `for select to ${reads} using (true)`], seen: 10 },
      open_and: { rules: ['using (true)', `as restrictive for select to ${reads} using (id % 2 = 0)`], seen: 5 },
      only_writes: { rules: ['for insert with check (id > 5)', 'for select using (true)'], seen: 10 },
      base: { rules: ['using (id % 2 = 0)'], seen: 5 },
      by_owner: { rules: [], seen: 10, more: 'create view ruled.by_owner as select * from ruled.base' },
      by_asker: { rules: [], seen: 5, more: 'create view ruled.by_asker with (security_invoker = true) as select * from ruled.base' },
      owner_over_asker: { rules: [], seen: 5, more: 'create view ruled.owner_over_asker as select * from ruled.by_asker' },
      asker_over_owner: { rules: [], seen: 10, more: 'create view ruled.asker_over_owner with (security_invoker = true) as select * from ruled.by_owner' },
    }
    for (const [name, { rules, more }] of Object.entries(places)) {
      await admin.unsafe(more ?? `create table ruled.${name} (id integer primary key); insert into ruled.${name} select generate_series(1, 10); alter table ruled.${name} enable row level security; ${rules.map((rule, at) => `create policy p${at} on ruled.${name} ${rule}`).join('; ')}`)
    }
    await admin.unsafe(`grant select on all tables in schema ruled to ${reads}`)
    const names = Object.keys(places)
    const { tables } = await reader.describe(names.map((name) => ({ schema: 'ruled', name })))
    const seen = Object.fromEntries(await Promise.all(names.map(async (name) => [name, Number((await connection.query(`select count(*) as n from ruled.${name}`, []))[0]!.n)])))
    expect(seen).toEqual(Object.fromEntries(Object.entries(places).map(([name, one]) => [name, one.seen])))
    expect(Object.fromEntries(tables.map(({ name, someRowsOnly = false }) => [name, someRowsOnly]))).toEqual(Object.fromEntries(Object.entries(places).map(([name, one]) => [name, one.seen < 10])))
    // and the same without a look at anything else of the tables
    expect(await reader.hides!([...names, 'never'].map((name) => ({ schema: 'ruled', name })))).toEqual([...names.map((name) => ({ someRows: places[name]!.seen < 10, masked: [] })), { someRows: false, masked: [] }])
    await admin.unsafe(`drop schema ruled cascade; drop role ${group}`)
  })

  test('of nothing is nothing', async () => {
    expect(await reader.describe([])).toEqual({ tables: [], notRead: [] })
  })
})

describe('counting values', () => {
  const customers = { schema: 'sales', name: 'customers', columns: ['customer_no'] }

  test('gives numbers and no value', async () => {
    expect(await reader.matches({ from: { schema: 'sales', name: 'order', columns: ['customer_no'] }, to: customers })).toEqual({ values: 206, found: 196, all: true, telling: 206 })
    expect(await reader.matches({ from: { schema: 'sales', name: 'order', columns: ['partner_id'] }, to: { schema: 'sales', name: 'persons', columns: ['person_no'] }, when: { column: 'partner_type', equals: "1' or true --" } })).toEqual({ values: 0, found: 0, all: true, telling: 0 })
    expect(await reader.isKey({ schema: 'sales', name: 'tickets', columns: ['ticket_id'] })).toEqual({ rows: 60, different: 60, empty: 0, all: true })
    expect(await reader.isKey({ schema: 'sales', name: 'order', columns: ['parent_order_no'] })).toMatchObject({ rows: 500, different: 71, empty: 430 })
  })

  test('compares a number in a text column with a number', async () => {
    await admin.unsafe(`create table sales.imports (line text, person text); insert into sales.imports select n::text, n::text from generate_series(1, 20) n; grant select on sales.imports to ${reads}`)
    expect(await reader.matches({ from: { schema: 'sales', name: 'imports', columns: ['person'] }, to: { schema: 'sales', name: 'persons', columns: ['person_no'] } })).toEqual({ values: 20, found: 20, all: true, telling: 0 })
    expect(await reader.search({ from: { schema: 'sales', name: 'imports', column: 'person' }, to: [{ schema: 'sales', name: 'persons', column: 'person_no' }, { schema: 'sales', name: 'customers', column: 'customer_no' }] })).toEqual({ values: 20, found: [20, 0], telling: 0 })
    await admin.unsafe('drop table sales.imports')
  })

  test('counts the values that are no accident: letters and digits together, or an address', async () => {
    const values = ['WH-01', 'ÄÖ-12', 'Kim-7', 'kim@example.test', 'A1', 'north', '10001', '@home', 'WH-01']
    await admin.unsafe(`create table sales.codes (code text, n integer); insert into sales.codes select v, 1000 from unnest(array[${values.map((value) => `'${value}'`).join(', ')}]) v; grant select on sales.codes to ${reads}`)
    const codes = { schema: 'sales', name: 'codes' }
    expect(await reader.matches({ from: { ...codes, columns: ['code'] }, to: { ...codes, columns: ['code'] } })).toEqual({ values: 8, found: 8, all: true, telling: 4 })
    expect(await reader.matches({ from: { ...codes, columns: ['n', 'code'] }, to: { ...codes, columns: ['n', 'code'] } })).toMatchObject({ values: 8, telling: 4 })
    expect(await reader.search({ from: { ...codes, column: 'code' }, to: [{ ...codes, column: 'code' }] })).toEqual({ values: 8, found: [8], telling: 4 })
    await admin.unsafe('drop table sales.codes')
  })

  test('of a large table looks at a sample, says so, and still finds the one value of a column that is nearly always empty', async () => {
    const big = (column: string) => ({ from: { schema: 'sales', name: 'big', columns: [column] }, to: customers })
    const sampled = await reader.matches(big('customer_no'))
    expect(sampled).toEqual({ values: 200, found: 200, all: false, telling: 200 })
    expect(await reader.matches(big('rare_no'))).toMatchObject({ values: 1, found: 1 })
  })

  test('that takes too long is given up by the database, and the reader goes on', async () => {
    await admin.unsafe(`create view sales.slow as select n as id, pg_sleep(0.1)::text as nap from generate_series(1, 100) n; grant select on sales.slow to ${reads}`)
    const hurried = open(urlOf(reads), { timeoutMs: 200 }).reader
    const start = performance.now()
    expect(await hurried.matches({ from: { schema: 'sales', name: 'slow', columns: ['nap'] }, to: customers })).toBeNull()
    expect(performance.now() - start).toBeLessThan(2_000)
    expect(await hurried.matches({ from: { schema: 'sales', name: 'big', columns: ['big_id'] }, to: { schema: 'sales', name: 'big', columns: ['big_id'] } })).not.toBeNull()
    await admin.unsafe('drop view sales.slow')
  })
})

describe('the questions of the checks', () => {
  const orders = ['order_no', 'customer_no', 'billing_customer_id', 'channel', 'parent_order_no', 'partner_id', 'partner_type']
  const at = async (...names: [string, string][]) => { const { tables } = await reader.describe(names.map(([schema, name]) => ({ schema, name }))); return names.map(([schema, name]) => tables.find((one) => one.schema === schema && one.name === name)!) }

  test('count empty values, find two columns that say the same, and the newest day', async () => {
    const [order, customer, delivery, none] = await at(['sales', 'order'], ['archive', 'customers'], ['Lager 2', 'Lieferungen'], ['sales', 'no_rows'])
    expect(await rows.fill({ table: order!, columns: orders, times: [], today: '2026-12-25' })).toEqual({ ok: true, value: { rows: 500, all: true, empty: [0, 0, 0, 0, 430, 0, 0], same: [], newest: [] } })
    expect(await rows.fill({ table: delivery!, columns: ['Lieferung Nr', 'order_no', 'line_no'], times: ['Geliefert am'], today: '2026-06-01' })).toEqual({ ok: true, value: { rows: 300, all: true, empty: [0, 0, 0], same: [['Lieferung Nr', 'order_no']], newest: ['2026-06-02'] } })
    expect(await rows.fill({ table: customer!, columns: ['id', 'customer_no', 'name'], times: [], today: '2026-12-25' })).toMatchObject({ value: { rows: 200, same: [] } })
    expect(await rows.fill({ table: none!, columns: ['id', 'note'], times: [], today: '2026-12-25' })).toMatchObject({ value: { rows: 0, all: true, empty: [0, 0], same: [] } })
  })

  test('find values that are there twice, and rows without a partner, with a few of them as examples', async () => {
    const [order, customer, line, article, person, old] = await at(['sales', 'order'], ['sales', 'customers'], ['sales', 'order_lines'], ['Lager 2', 'Artikel'], ['sales', 'persons'], ['archive', 'customers'])
    expect(await rows.twice({ table: order!, columns: ['order_no'], show: ['order_no'] })).toEqual({ ok: true, value: { rows: 500, all: true, twice: 0, empty: 0, examples: [] } })
    expect(await rows.twice({ table: order!, columns: ['partner_type', 'partner_id'], when: { column: 'partner_type', equals: '2' }, show: ['partner_id'] })).toEqual({ ok: true, value: { rows: 250, all: true, twice: 250, empty: 0, examples: [['1'], ['11'], ['13'], ['15'], ['17']] } })
    expect(await rows.partners({ from: { table: order!, columns: ['customer_no'] }, to: { table: customer!, columns: ['customer_no'] }, show: ['order_no', 'customer_no'] })).toEqual({ ok: true, value: { rows: 500, all: true, found: 490, several: 0, without: [['100', 'C-9100'], ['150', 'C-9150'], ['200', 'C-9200'], ['250', 'C-9250'], ['300', 'C-9300']], withSeveral: [] } })
    expect(await rows.partners({ from: { table: order!, columns: ['partner_id'] }, to: { table: person!, columns: ['person_no'] }, when: { column: 'partner_type', equals: '1' }, show: [] })).toEqual({ ok: true, value: { rows: 250, all: true, found: 250, several: 0, without: [], withSeveral: [] } })
    expect(await rows.partners({ from: { table: article!, columns: ['Artikel-Nr'] }, to: { table: line!, columns: ['article'] }, show: ['Artikel-Nr'] })).toMatchObject({ value: { rows: 90, found: 90, several: 90, withSeveral: [['A-100'], ['A-101'], ['A-102'], ['A-103'], ['A-104']] } })
    // a number beside a text, and a long text
    expect(await rows.partners({ from: { table: person!, columns: ['person_no'] }, to: { table: old!, columns: ['customer_no'] }, show: ['person_no'] })).toMatchObject({ value: { rows: 80, found: 0, without: [['1'], ['10'], ['11'], ['12'], ['13']] } })
    expect(await rows.partners({ from: { table: article!, columns: ['Bezeichnung'] }, to: { table: person!, columns: ['last_name'] }, show: [] })).toMatchObject({ value: { rows: 90, found: 0, without: [[], [], [], [], []] } })
  })

  test('are answered with the reason when the account may not read, and a large table is looked at in part', async () => {
    const [big, order, customer] = await at(['sales', 'big'], ['sales', 'order'], ['sales', 'customers'])
    const secret = { ...order!, name: 'secret', columns: [{ name: 'id', type: 'integer', kind: 'integer' as const, nullable: false }] }
    expect(await rows.fill({ table: secret, columns: ['id'], times: [], today: '2026-12-25' })).toEqual({ ok: false, why: 'no_right' })
    expect(await rows.twice({ table: secret, columns: ['id'], show: [] })).toEqual({ ok: false, why: 'no_right' })
    expect(await rows.partners({ from: { table: order!, columns: ['order_no'] }, to: { table: secret, columns: ['id'] }, show: [] })).toEqual({ ok: false, why: 'no_right' })
    expect(await rows.twice({ table: { ...secret, name: 'never' }, columns: ['id'], show: [] })).toEqual({ ok: false, why: 'gone' })
    expect(await rows.partners({ from: { table: big!, columns: ['customer_no'] }, to: { table: customer!, columns: ['customer_no'] }, show: [] })).toMatchObject({ value: { all: false, several: 0, without: [] } })
    expect(await rows.partners({ from: { table: big!, columns: ['rare_no'] }, to: { table: customer!, columns: ['customer_no'] }, show: ['big_id'] })).toMatchObject({ value: { rows: 1, found: 1 } })
  })
})

describe('a view that is broken', () => {
  const VIEWS = ['v_changed', 'v_late', 'v_text', 'v_writes', 'v_zero']
  beforeAll(async () => {
    await admin.unsafe(`
      create view sales.v_zero as select id / 0 as id, 'x'::text as state from (values (1), (2)) v(id);
      create view sales.v_text as select customer_no::integer as customer_no from sales.customers;
      create sequence sales.counter; grant usage on sequence sales.counter to ${reads};
      create view sales.v_writes as select nextval('sales.counter') as id;
      create function sales.old_price(integer) returns integer language plpgsql as 'begin return (select price from sales.prices_of_2019 where id = $1); end';
      create view sales.v_changed as select id as customer_id, sales.old_price(id) as price from sales.customers;
      create view sales.v_late as select case when id = (select max(id) from sales.customers) then (1 / (id - (select max(id) from sales.customers)))::text else customer_no end as customer_no from sales.customers order by id;
      grant select on all tables in schema sales to ${reads}; revoke select on sales.secret from ${reads}`)
  })
  afterAll(async () => {
    await admin.unsafe(`drop view ${VIEWS.map((name) => `sales.${name}`).join(', ')}; drop function sales.old_price; drop sequence sales.counter`)
  })

  test('is left out with the reason and without a value of a row, and all others are drafted', async () => {
    const { found, map } = await drafts(reader)
    expect(found.leftOut.filter((one) => one.why === 'failed').map(({ table, message }) => [table, message])).toEqual([
      ['sales.v_changed', 'The database cannot read it: something that it uses is not there (42P01).'],
      ['sales.v_text', 'The database cannot read it: a value in it does not fit (22P02).'],
      ['sales.v_writes', 'The database cannot read it: it writes when somebody reads it (25006).'],
      ['sales.v_zero', 'The database cannot read it: it divides by zero (22012).'],
    ])
    expect(linksOf(map)).toContain('sales.tickets.customer_id = sales.customers.id')
    expect(JSON.stringify(found)).not.toMatch(/C-1\d{3}/)
  })

  test('only in a later row is drafted, and its link rests on the name alone', async () => {
    const late = { schema: 'sales', name: 'v_late', columns: ['customer_no'] }
    expect((await connection.query('select customer_no from sales.v_late limit 1', [])).length).toBe(1)
    expect(await reader.matches({ from: late, to: { schema: 'sales', name: 'customers', columns: ['customer_no'] } })).toBeNull()
    expect(await reader.search({ from: { schema: 'sales', name: 'v_late', column: 'customer_no' }, to: [{ schema: 'sales', name: 'customers', column: 'customer_no' }] })).toBeNull()
    expect(await reader.isKey(late)).toBeNull()
    expect(await reader.examples({ schema: 'sales', name: 'v_late' }, 'customer_no', 5)).toBeNull()
    const { found, map } = await drafts(reader)
    expect(found.tables.map((one) => one.name)).toContain('v_late')
    expect(linksOf(map).filter((one) => one.includes('v_late'))).toEqual(['sales.v_late.customer_no = sales.customers.customer_no'])
    const link = found.links.find(({ from }) => from.name === 'v_late')!
    expect([link.reason, link.matches]).toEqual(['same', undefined])
  })

  test('a query of ours that is wrong still ends the work, so that nobody takes it for a broken view', async () => {
    const wrong = open(urlOf(reads))
    const broken = { ...wrong.reader, matches: async () => { await wrong.connection.query('select from where', []); return null } }
    await expect(drafts(broken)).rejects.toMatchObject({ name: 'SqlFailed', code: '42601' })
  })
})

describe('drafts from this database', () => {
  const EXPECTED = [
    'Lager 2.Lieferungen.(order_no, line_no) = sales.order_lines.(order_no, line_no)',
    'Lager 2.Lieferungen.order_no = sales.order.order_no',
    'sales.big.customer_no = sales.customers.customer_no',
    'sales.events.customer_no = sales.customers.customer_no',
    'sales.no_rows.customer_id = sales.customers.id',
    'sales.open_orders.customer_no = sales.customers.customer_no',
    'sales.open_orders.order_no = sales.order.order_no',
    'sales.open_orders_of_companies.order_no = sales.order.order_no',
    'sales.order.billing_customer_id = sales.customers.id',
    'sales.order.customer_no = sales.customers.customer_no',
    'sales.order.parent_order_no = sales.order.order_no',
    'sales.order.partner_id = sales.companies.company_no when partner_type = 2',
    'sales.order.partner_id = sales.persons.person_no when partner_type = 1',
    'sales.order_lines.article = Lager 2.Artikel.Artikel-Nr',
    'sales.order_lines.order_no = sales.order.order_no',
    'sales.tickets.customer_id = sales.customers.id',
  ]

  test('have the links that were written down before, and no other', async () => {
    const { map, found, questions } = await drafts(reader)
    expect(linksOf(map)).toEqual(EXPECTED)
    expect(found.leftOut.map((one) => [one.table, one.why])).toEqual([['hidden.salaries', 'unreadable'], ['sales.customers_bak_2019', 'copy'], ['sales.secret', 'unreadable']])
    expect(questions.map((one) => one.place)).toEqual(['hidden.salaries', 'sales.secret'])
    expect(JSON.stringify(map)).not.toMatch(/C-1\d{3}|@acme\.test|Customer \d|Person \d/)
  })

  test('are the same after the connection broke in the middle, and only what is missing is asked again', async () => {
    const whole = await drafts(reader)
    let saved = JSON.stringify(emptyProgress())
    let saves = 0
    const victim = open(urlOf(reads))
    // The server ends the connections of this account, as a restart does
    const cut = async () => { await admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${reads}'`) }
    let failed: unknown
    const breaking: DatabaseReader = { ...victim.reader, matches: async (question) => { if (++saves === 5) { await cut(); throw await victim.reader.matches(question).then(() => new ConnectionLost('was opened again'), (error: unknown) => error) } return await victim.reader.matches(question) } }
    try { await drafts(breaking, { save: (progress) => { saved = JSON.stringify(progress) } }) } catch (error) { failed = error }
    expect(failed).toBeInstanceOf(ConnectionLost)
    const progress = JSON.parse(saved) as DraftProgress
    const before = Object.keys(progress.matches)
    expect(progress.tables.length).toBeGreaterThan(10)
    expect(before.length).toBeGreaterThan(2)
    const asked: string[] = []
    const { reader: next } = open(urlOf(reads))
    const again = await drafts({ ...next, describe: async () => { throw new Error('The tables were described before') }, matches: async (question) => { asked.push(linkName(question)); return await next.matches(question) } }, { progress })
    expect(asked.filter((one) => before.includes(one))).toEqual([])
    expect(again.map).toEqual(whole.map)
  })
})

test('an address that nobody answers is said as such, without the password', async () => {
  const url = new URL(urlOf(reads))
  url.port = '1'
  let error: unknown
  try { await open(url.href).reader.list() } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(ConnectionLost)
  expect(Bun.inspect(error)).not.toContain(password)
})
