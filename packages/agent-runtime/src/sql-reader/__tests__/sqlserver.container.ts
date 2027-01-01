/** The reader and the drafts on a real SQL Server: `bun run test:sqlserver`. The same questions as in `postgres.integration.ts`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, SqlFailed, draftFromDatabase, emptyProgress, linkName, placeDrafts, type DatabaseReader, type DraftProgress } from '@nexgile/agent-ontology/from-sql'
import { companyScript, draftsAndChecks } from '../../ontology-checks/__tests__/blank-company.ts'
import { startSqlServer, type TestSqlServer } from '../../testing/sqlserver.ts'
import { openSqlServer, WrongAddress, type OpenedDatabase } from '../index.ts'
import { openDatabase } from '../../connectors/sql/index.ts'
import { rightSqlTests, sqlServerProblem } from './right-sql.ts'

const suffix = Bun.randomUUIDv7().slice(-10).replaceAll('-', '')
const database = `drafts_${suffix}`
const password = `${Bun.randomUUIDv7()}Aa`
const [reads, writes, onlyReads] = [`reads_${suffix}`, `writes_${suffix}`, `only_reads_${suffix}`]
const opened: OpenedDatabase[] = []
let server: TestSqlServer
/** 14 is SQL Server 2017, 15 is 2019, 16 is 2022 and 17 is 2025. */
let version: number
let reader: DatabaseReader
let connection: OpenedDatabase['connection']
let rows: OpenedDatabase['rows']
const urlOf = (user: string): string => server.urlOf(database, { user, password })
const open = (url: string, more: { timeoutMs?: number } = {}): OpenedDatabase => { const one = openSqlServer({ url, name: 'odd', ...more }); opened.push(one); return one }

beforeAll(async () => {
  server = await startSqlServer()
  version = Number((await server.script('master', "select cast(serverproperty('ProductMajorVersion') as int) as version"))[0]!.version)
  await server.script('master', `create database [${database}] collate Latin1_General_CI_AS\nGO\ncreate login [${reads}] with password = '${password}'; create login [${writes}] with password = '${password}'; create login [${onlyReads}] with password = '${password}'`)
  await server.script(database, await Bun.file(join(import.meta.dir, 'odd-company-sqlserver.sql')).text())
  await server.script(database, `
    create user [${reads}] for login [${reads}]; create user [${writes}] for login [${writes}]; create user [${onlyReads}] for login [${onlyReads}];
    grant select, view definition on schema::sales to [${reads}]; grant select on schema::archive to [${reads}]; grant select on schema::[Lager 2] to [${reads}];
    grant select on schema::sales to [${onlyReads}]; grant select on schema::archive to [${onlyReads}]; grant select on schema::[Lager 2] to [${onlyReads}];
    create table sales.secret (id int primary key); deny select on sales.secret to [${reads}];
    create table sales.big (big_id int primary key, customer_no varchar(12), rare_no varchar(12), mostly char(100) not null default '');
    insert into sales.big (big_id, customer_no, rare_no) select n, concat('C-', 1001 + n % 200), case when n = 77 then 'C-1005' end from dbo.numbers(230000);
    create table sales.imports (line varchar(20), person varchar(20), ticket varchar(36)); insert into sales.imports select n, n, 'x' from dbo.numbers(20); insert into sales.imports values ('none', 'none', 'none');
    grant select, insert, delete on schema::sales to [${writes}]; grant execute on sales.close_order to [${writes}]; grant create table to [${writes}]`)
  ;({ reader, connection, rows } = open(urlOf(reads)))
}, 180_000)

afterAll(async () => {
  for (const one of opened) await one.close()
  await server?.script('master', `alter database [${database}] set single_user with rollback immediate; drop database [${database}]; drop login [${reads}]; drop login [${writes}]; drop login [${onlyReads}]`)
  await server?.stop()
}, 60_000)

const drafts = async (one: DatabaseReader, more: { progress?: DraftProgress; save?: (progress: DraftProgress) => void; exampleValues?: boolean } = {}) => {
  const tables = (await one.list()).filter(({ name }) => !['big', 'imports'].includes(name))
  const found = await draftFromDatabase({ reader: one, tables, ...more })
  return { found, ...(await placeDrafts(EMPTY_MAP, one, found, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')) }
}
const linksOf = (map: BusinessMap): string[] => map.entries.filter((one) => one.kind === 'link').map(({ content }) => (content.source as { place: string }).place).sort()

describe('an account that may only read', () => {
  test('is told that it is right', async () => {
    expect(await reader.account()).toEqual({ name: reads, tooMuch: [] })
  })

  test('cannot write; and what an account with more rights writes is taken back', async () => {
    const wants = async (one: OpenedDatabase['connection'], text: string) => { try { await one.query(text, []); return 'done' } catch (error) { return error instanceof SqlFailed ? error.code : String(error) } }
    const companies = async () => (await server.script(database, 'select count(*) as n from sales.companies'))[0]!.n
    expect(await wants(connection, `insert into sales.companies values (999, 'x')`)).toBe('229')
    expect(await wants(connection, `delete from sales.companies`)).toBe('229')
    expect(await wants(open(urlOf(writes)).connection, `insert into sales.companies values (999, 'x')`)).toBe('done')
    expect(await companies()).toBe(50)
  })

  test('sees the tables with their rows, and knows which it may not read', async () => {
    const list = await reader.list()
    expect(list.map((one) => `${one.schema}.${one.name}`)).toEqual(['Lager 2.Artikel', 'Lager 2.Lieferungen', 'archive.customers', 'sales.big', 'sales.companies', 'sales.customers', 'sales.customers_bak_2019', 'sales.imports', 'sales.no_rows', 'sales.open_orders', 'sales.open_orders_of_companies', 'sales.order', 'sales.order_lines', 'sales.persons', 'sales.prices', 'sales.secret', 'sales.tickets'])
    expect(list.filter((one) => !one.readable).map((one) => one.name)).toEqual(['secret'])
    expect(list.find((one) => one.name === 'customers' && one.schema === 'sales')).toEqual({ schema: 'sales', name: 'customers', kind: 'table', columns: 8, rows: { count: 200, how: 'statistics' }, readable: true, comment: 'Companies that buy from us.' })
    expect(list.find((one) => one.name === 'open_orders')).toMatchObject({ kind: 'view', rows: { count: null, how: 'unknown' } })
  })

  test('gets no values of a table that it may not read, and no error', async () => {
    const from = { schema: 'sales', name: 'secret', columns: ['id'] }
    const to = { schema: 'sales', name: 'persons', columns: ['person_no'] }
    expect(await reader.matches({ from, to })).toBeNull()
    expect(await reader.matches({ from: to, to: from })).toBeNull()
    expect(await reader.isKey({ schema: 'sales', name: 'secret', columns: ['id'] })).toBeNull()
    expect(await reader.examples({ schema: 'sales', name: 'secret' }, 'id', 5)).toBeNull()
    expect(await reader.search({ from: { schema: 'sales', name: 'persons', column: 'person_no' }, to: [{ schema: 'sales', name: 'secret', column: 'id' }] })).toBeNull()
  })
})

test('an account that may do too much is told so, in sentences', async () => {
  expect(await open(urlOf(writes)).reader.account()).toEqual({ name: writes, tooMuch: ['The account may change the rows of 12 tables, such as sales.big.', 'The account may run 1 procedure, which can change something.', 'The account may make new tables in this database.'] })
  expect((await open(server.urlOf(database)).reader.account()).tooMuch).toEqual(['The account is an administrator of the server (sysadmin): it may read, change and delete everything, also in other databases.'])
})

describe('the description of a table', () => {
  test('has its types, checks, comments and keys', async () => {
    const { tables, notRead } = await reader.describe([{ schema: 'sales', name: 'order' }, { schema: 'sales', name: 'order_lines' }, { schema: 'sales', name: 'customers' }, { schema: 'Lager 2', name: 'Artikel' }, { schema: 'sales', name: 'never' }])
    const [order, lines, customers, article] = ['order', 'order_lines', 'customers', 'Artikel'].map((name) => tables.find((one) => one.name === name)!)
    const kinds = (one: typeof order) => Object.fromEntries(one!.columns.map((column) => [column.name, column.kind]))
    expect(kinds(order)).toEqual({ order_no: 'integer', customer_no: 'text', billing_customer_id: 'integer', status: 'text', channel: 'text', 'Größe (cm)': 'decimal', select: 'boolean', 'odd ] name]s': 'text', parent_order_no: 'integer', partner_id: 'integer', partner_type: 'integer', shape: 'other', total: 'integer' })
    expect(order!.columns.find((column) => column.name === 'status')!.choices).toEqual(['open', 'shipped', 'closed'])
    expect(order!.columns.find((column) => column.name === 'channel')!.choices).toEqual(['web', 'phone', "it's (new)"])
    expect(order!.columns.find((column) => column.name === 'total')).toMatchObject({ big: true, type: 'decimal(18,0)' })
    expect(lines).toMatchObject({ primaryKey: ['order_no', 'line_no'], foreignKeys: [{ name: 'fk_line_order', columns: ['order_no'], to: { schema: 'sales', name: 'order' }, toColumns: ['order_no'] }] })
    expect(lines!.columns.find((column) => column.name === 'quantity')).not.toHaveProperty('choices')
    expect(customers).toMatchObject({ primaryKey: ['id'], uniqueKeys: [['customer_no']], comment: 'Companies that buy from us.', columns: [{ name: 'id', counted: true, nullable: false }, { name: 'customer_no', type: 'varchar(12)', maxLength: 12 }, { type: 'nvarchar(80)', maxLength: 80 }, { nullable: true }, { name: 'country', kind: 'text', maxLength: 2, type: 'char(2)' }, { comment: 'The most that may be open, in the currency of the country.' }, { kind: 'moment' }, { kind: 'binary' }] })
    expect(kinds(article)).toEqual({ 'Artikel-Nr': 'text', Bezeichnung: 'text', Foto: 'binary', Daten: 'text', Gewicht: 'decimal' })
    expect(notRead).toEqual([{ table: { schema: 'sales', name: 'never' }, why: 'gone', message: 'There is no table "sales.never" any more, or the account may not see it.' }])
    expect(await reader.describe([])).toEqual({ tables: [], notRead: [] })
  })
})

test('an account with the right to read and no other one learns the same about each column, except its choices', async () => {
  const [all, own] = [await reader.list(), open(urlOf(onlyReads)).reader]
  const known = (await reader.describe(all)).tables.filter(({ name }) => name !== 'secret')
  const seen = new Map((await own.describe(all)).tables.map((one) => [`${one.schema}.${one.name}`, one.columns]))
  expect(known.flatMap(({ columns }) => columns.filter(({ choices }) => choices)).length).toBeGreaterThan(1)
  for (const { schema, name, columns } of known) expect({ table: name, columns: seen.get(`${schema}.${name}`) }).toEqual({ table: name, columns: columns.map(({ choices: _, ...one }) => one) })
})

describe('counting values', () => {
  const customers = { schema: 'sales', name: 'customers', columns: ['customer_no'] }
  const persons = { schema: 'sales', name: 'persons', columns: ['person_no'] }

  test('gives numbers and no value', async () => {
    expect(await reader.matches({ from: { schema: 'sales', name: 'order', columns: ['customer_no'] }, to: customers })).toEqual({ values: 206, found: 196, all: true, telling: 206 })
    expect(await reader.matches({ from: { schema: 'sales', name: 'order', columns: ['partner_id'] }, to: persons, when: { column: 'partner_type', equals: '1' } })).toEqual({ values: 40, found: 40, all: true, telling: 0 })
    expect(await reader.matches({ from: { schema: 'sales', name: 'order', columns: ['partner_id'] }, to: persons, when: { column: 'partner_type', equals: "1' or 1=1 --" } })).toEqual({ values: 0, found: 0, all: true, telling: 0 })
    expect(await reader.isKey({ schema: 'sales', name: 'tickets', columns: ['ticket_id'] })).toEqual({ rows: 60, different: 60, empty: 0, all: true })
    expect(await reader.isKey({ schema: 'sales', name: 'order', columns: ['parent_order_no'] })).toMatchObject({ rows: 500, different: 71, empty: 430 })
    expect(await reader.isKey({ schema: 'sales', name: 'no_rows', columns: ['id', 'customer_id'] })).toEqual({ rows: 0, different: 0, empty: 0, all: true })
  })

  test('compares a number with a text that is sometimes none, two orders of letters, and long texts', async () => {
    const from = { schema: 'sales', name: 'imports' }
    expect(await reader.matches({ from: { ...from, columns: ['person'] }, to: persons })).toEqual({ values: 21, found: 20, all: true, telling: 0 })
    expect(await reader.matches({ from: { ...persons }, to: { ...from, columns: ['person'] } })).toEqual({ values: 80, found: 20, all: true, telling: 0 })
    expect(await reader.search({ from: { ...from, column: 'person' }, to: [{ schema: 'sales', name: 'persons', column: 'person_no' }, { schema: 'sales', name: 'customers', column: 'customer_no' }] })).toMatchObject({ values: 20 })
    expect(await reader.matches({ from: { schema: 'sales', name: 'order_lines', columns: ['article'] }, to: { schema: 'Lager 2', name: 'Artikel', columns: ['Artikel-Nr'] } })).toEqual({ values: 90, found: 90, all: true, telling: 90 })
    expect(await reader.search({ from: { schema: 'sales', name: 'order_lines', column: 'article' }, to: [{ schema: 'Lager 2', name: 'Artikel', column: 'Artikel-Nr' }, { schema: 'sales', name: 'customers', column: 'customer_no' }] })).toEqual({ values: 20, found: [20, 0], telling: 20 })
    expect(await reader.matches({ from: { schema: 'Lager 2', name: 'Artikel', columns: ['Bezeichnung'] }, to: { schema: 'sales', name: 'companies', columns: ['title'] } })).toEqual({ values: 90, found: 0, all: true, telling: 90 })
    expect(await reader.isKey({ schema: 'Lager 2', name: 'Artikel', columns: ['Bezeichnung'] })).toMatchObject({ rows: 90, different: 90 })
  })

  test('counts the values that are no accident: letters and digits together, or an address', async () => {
    const values = ['WH-01', 'ÄÖ-12', 'Kim-7', 'kim@example.test', 'A1', 'north', '10001', '@home', 'WH-01']
    await server.script(database, `create table sales.codes (code nvarchar(40), n int); insert into sales.codes values ${values.map((value) => `(N'${value}', 1000)`).join(', ')}`)
    const codes = { schema: 'sales', name: 'codes' }
    expect(await reader.matches({ from: { ...codes, columns: ['code'] }, to: { ...codes, columns: ['code'] } })).toEqual({ values: 8, found: 8, all: true, telling: 4 })
    expect(await reader.matches({ from: { ...codes, columns: ['n', 'code'] }, to: { ...codes, columns: ['n', 'code'] } })).toMatchObject({ values: 8, telling: 4 })
    expect(await reader.search({ from: { ...codes, column: 'code' }, to: [{ ...codes, column: 'code' }] })).toEqual({ values: 8, found: [8], telling: 4 })
    await server.script(database, 'drop table sales.codes')
  })

  test('of a large table looks at a sample, says so, and still finds the one value of a column that is nearly always empty', async () => {
    const big = (column: string) => ({ from: { schema: 'sales', name: 'big', columns: [column] }, to: customers })
    expect(await reader.matches(big('customer_no'))).toEqual({ values: 200, found: 200, all: false, telling: 200 })
    expect(await reader.matches(big('rare_no'))).toMatchObject({ values: 1, found: 1 })
  })

  test('that takes too long is ended at the server, and the reader goes on', async () => {
    const hurried = open(urlOf(reads), { timeoutMs: 300 })
    const start = performance.now()
    let error: unknown
    try { await hurried.connection.query("waitfor delay '00:00:20'", []) } catch (caught) { error = caught }
    expect(error).toMatchObject({ name: 'SqlFailed', code: 'timeout' })
    expect(performance.now() - start).toBeLessThan(3_000)
    expect(await hurried.reader.account()).toMatchObject({ name: reads })
    expect((await server.script('master', `select count(*) as n from sys.dm_exec_requests r join sys.dm_exec_sessions s on s.session_id = r.session_id where s.login_name = '${reads}'`))[0]!.n).toBe(0)
  })

  test('does not wait for a table that somebody else holds, and nobody waits for it', async () => {
    const holder = server.script(database, `begin transaction; update sales.companies set title = 'held'; waitfor delay '00:00:02'; rollback`)
    await Bun.sleep(500)
    const start = performance.now()
    expect(await reader.isKey({ schema: 'sales', name: 'companies', columns: ['company_no'] })).toMatchObject({ rows: 50 })
    expect(performance.now() - start).toBeLessThan(1_000)
    await holder
  })

  test('example values come as texts, and none when there are too many', async () => {
    expect(await reader.examples({ schema: 'sales', name: 'order' }, 'status', 5)).toEqual(['closed', 'open', 'shipped'])
    expect(await reader.examples({ schema: 'sales', name: 'order' }, 'order_no', 5)).toBeNull()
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

describe('a system that never writes null', () => {
  test('has a blank text where nobody has filled anything in: that leads nowhere wrong and is no second one of a key, and a zero is a value', async () => {
    await server.script(database, `
      create table sales.returns (return_no varchar(10) primary key, payer nvarchar(10) not null default '', first_one char(10) not null default '', remark text not null default '', place int not null default 0);
      insert into sales.returns select concat('R', n), case when n % 5 = 0 then concat('C-', 1001 + n % 200) else replicate(' ', n % 3) end, case when n % 20 = 0 then concat('R', n - 1) else '' end, case when n > 90 then 'seen' else '' end, 0 from dbo.numbers(100)`)
    try {
      const { tables: [customers, returns] } = await reader.describe([{ schema: 'sales', name: 'customers' }, { schema: 'sales', name: 'returns' }])
      const from = (column: string) => ({ table: returns!, columns: [column] })
      expect(await rows.partners({ from: from('payer'), to: { table: customers!, columns: ['customer_no'] }, show: ['return_no'] })).toEqual({ ok: true, value: { rows: 20, all: true, found: 20, several: 0, without: [], withSeveral: [] } })
      expect(await rows.partners({ from: from('first_one'), to: from('return_no'), show: [] })).toMatchObject({ value: { rows: 5, found: 5 } })
      expect(await rows.partners({ from: from('remark'), to: from('remark'), show: [] })).toMatchObject({ value: { rows: 10, found: 10, several: 10 } })
      expect(await rows.twice({ ...from('first_one'), show: ['first_one'] })).toEqual({ ok: true, value: { rows: 100, all: true, twice: 0, empty: 95, examples: [] } })
      expect(await rows.twice({ ...from('place'), show: ['place'] })).toEqual({ ok: true, value: { rows: 100, all: true, twice: 100, empty: 0, examples: [['0']] } })
      expect(await rows.fill({ table: returns!, columns: ['payer', 'first_one', 'remark', 'place'], times: [], today: '2026-12-26' })).toMatchObject({ value: { empty: [80, 95, 90, 0] } })
      const one = { schema: 'sales', name: 'returns' }
      expect(await reader.matches({ from: { ...one, columns: ['payer'] }, to: { schema: 'sales', name: 'customers', columns: ['customer_no'] } })).toMatchObject({ values: 20, found: 20 })
      expect(await reader.search({ from: { ...one, column: 'first_one' }, to: [{ ...one, column: 'return_no' }] })).toMatchObject({ values: 5, found: [5] })
      expect(await reader.isKey({ ...one, columns: ['first_one'] })).toEqual({ rows: 100, different: 6, empty: 95, all: true })
      expect(await reader.examples(one, 'remark', 5)).toEqual(['seen'])
    } finally {
      await server.script(database, 'drop table sales.returns')
    }
  })

  test('gets the same drafts and the same results from the checks as one with null in the same places', async () => {
    const company = `company_${suffix}`
    await server.script('master', `create database [${company}] collate Latin1_General_CI_AS`)
    try {
      for (const seed of [1640, 1641, 1642, 1643, 1644, 1645]) {
        const seen = []
        for (const blanks of [false, true]) {
          await server.script(company, `drop table if exists partners, orders, labels;\n${companyScript(seed, ['varchar(12)', 'text', 'nvarchar(40)', 'char(12)'], blanks)}`)
          const one = openSqlServer({ url: server.urlOf(company), name: 'erp' })
          try { seen.push(await draftsAndChecks(one, await one.reader.list())) } finally { await one.close() }
        }
        expect(seen[1]).toEqual(seen[0]!)
        expect(Object.keys(seen[0]!.checks).length).toBeGreaterThan(1)
      }
    } finally {
      await server.script('master', `alter database [${company}] set single_user with rollback immediate; drop database [${company}]`)
    }
  }, 120_000)
})

test('a view that is broken is left out with the reason and without a value of a row, and all others are drafted', async () => {
  await server.script(database, [
    'create view sales.v_zero as select n / (n - n) as id, 1 as state from dbo.numbers(2)',
    'create view sales.v_text as select cast(customer_no as int) as customer_no from sales.customers',
    'create table sales.prices_of_2019 (id int, price int); insert into sales.prices_of_2019 values (1, 1)',
    'create view sales.v_changed as select id as customer_id, price from sales.prices_of_2019',
    'drop table sales.prices_of_2019',
  ].join('\nGO\n'))
  try {
    const { found, map } = await drafts(reader)
    expect(found.leftOut.filter((one) => one.why === 'failed').map(({ table, message }) => [table, message])).toEqual([
      ['sales.v_changed', 'The database cannot read it: something that it uses is not there (208).'],
      ['sales.v_text', 'The database cannot read it: a value in it does not fit (245).'],
      ['sales.v_zero', 'The database cannot read it: it divides by zero (8134).'],
    ])
    expect(linksOf(map)).toContain('sales.tickets.customer_id = sales.customers.id')
    expect(JSON.stringify(found)).not.toMatch(/C-1\d{3}/)
  } finally {
    await server.script(database, 'drop view sales.v_zero, sales.v_text, sales.v_changed')
  }
})

describe('drafts from this database', () => {
  const EXPECTED = [
    'Lager 2.Lieferungen.(order_no, line_no) = sales.order_lines.(order_no, line_no)',
    'Lager 2.Lieferungen.order_no = sales.order.order_no',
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
    'sales.prices.article = Lager 2.Artikel.Artikel-Nr',
    'sales.tickets.customer_id = sales.customers.id',
  ]

  test('have the same links as those from PostgreSQL, and no other', async () => {
    const { map, found, questions } = await drafts(reader)
    expect(linksOf(map)).toEqual(EXPECTED)
    expect(found.leftOut.map((one) => [one.table, one.why])).toEqual([['sales.customers_bak_2019', 'copy'], ['sales.secret', 'unreadable']])
    expect(questions.map((one) => one.place)).toEqual(['sales.secret'])
    expect(JSON.stringify(map)).not.toMatch(/C-1\d{3}|@acme\.test|Customer \d|Person \d/)
  })

  test('hold a table that the account may not read, when a foreign key ties it to one that it may read', async () => {
    await server.script(database, `create table sales.salaries (salary_no int primary key, person_no int not null references sales.persons (person_no), amount decimal(10,2)); deny select on sales.salaries to [${reads}]`)
    try {
      const { map, found, questions } = await drafts(reader)
      expect(linksOf(map)).toEqual([...EXPECTED, 'sales.salaries.person_no = sales.persons.person_no'].sort())
      const { content, open: asked } = map.entries.find((one) => one.content.table === 'sales.salaries')!
      expect([content.key, Object.keys(content.fields as object)]).toEqual([['salary_no'], ['salary_no', 'person_no', 'amount']])
      expect(asked!.map((one) => one.code)).toContain('unreadable')
      expect(found.leftOut.map((one) => one.table)).toEqual(['sales.customers_bak_2019', 'sales.secret'])
      expect(questions.map((one) => one.place).sort()).toEqual(['sales.secret'])
    } finally {
      await server.script(database, 'drop table sales.salaries')
    }
  })

  test('are the same after the connection broke in the middle, and only what is missing is asked again', async () => {
    const whole = await drafts(reader)
    let saved = JSON.stringify(emptyProgress())
    let asks = 0
    const victim = open(urlOf(reads))
    const cut = async () => { await server.script('master', (await server.script('master', `select string_agg(concat('kill ', session_id), '; ') as text from sys.dm_exec_sessions where login_name = '${reads}'`))[0]!.text as string) }
    let failed: unknown
    const breaking: DatabaseReader = { ...victim.reader, matches: async (question) => { if (++asks === 5) { const running = victim.connection.query("waitfor delay '00:00:20'", []).then(() => null, (error: unknown) => error); await Bun.sleep(300); await cut(); throw await running } return await victim.reader.matches(question) } }
    try { await drafts(breaking, { save: (progress) => { saved = JSON.stringify(progress) } }) } catch (error) { failed = error }
    expect(failed).toBeInstanceOf(ConnectionLost)
    const progress = JSON.parse(saved) as DraftProgress
    const before = Object.keys(progress.matches)
    expect(progress.tables.length).toBeGreaterThan(10)
    expect(before.length).toBeGreaterThan(1)
    const asked: string[] = []
    // Its other connections were cut in the same moment, and the network says so a moment later. Then the same connection opens again by itself
    await Bun.sleep(500)
    const again = await drafts({ ...victim.reader, matches: async (question) => { asked.push(linkName(question)); return await victim.reader.matches(question) } }, { progress })
    expect(asked.filter((one) => before.includes(one))).toEqual([])
    expect(again.map).toEqual(whole.map)
  }, 60_000)
})

describe('SQL that somebody else wrote', () => {
  rightSqlTests('sqlserver', () => async (text) => {
    try { await server.script('master', `set parseonly on\nGO\n${text}`); return null } catch (error) { return sqlServerProblem(error) }
  }, { newer: () => (version < 16 ? /datetrunc|json_object|json_array|ignore nulls|greatest|least|trim\(both|is (?:not )?distinct from/ : undefined), later: /\|\||substring\(a, 2\)|current_date / })
})

describe('an address', () => {
  test('that nobody answers, or whose account or certificate is wrong, is said as such, without the password', async () => {
    const wrong = async (change: (url: URL) => void) => { const url = new URL(urlOf(reads)); change(url); try { await open(url.href).reader.list(); return null } catch (error) { expect(Bun.inspect(error)).not.toContain(password); return error } }
    expect(await wrong((url) => { url.port = '1' })).toBeInstanceOf(ConnectionLost)
    expect(await wrong((url) => { url.username = 'nobody' })).toMatchObject({ name: 'SqlFailed', code: '18456', message: "Login failed for user 'nobody'." })
    expect(await wrong((url) => { url.searchParams.delete('trustServerCertificate') })).toBeInstanceOf(ConnectionLost)
  })

  test('with a word that nobody knows is refused', () => {
    expect(() => openSqlServer({ url: 'sqlserver://a:b@127.0.0.1/x?trustservercertificate=true', name: 'x' })).toThrow(WrongAddress)
    expect(() => openSqlServer({ url: 'sqlserver://a:b@127.0.0.1/x?encrypt=no', name: 'x' })).toThrow('"encrypt" in the address of the database is true or false.')
    expect(openDatabase({ url: 'db2://a:b@127.0.0.1/x', name: 'x' })).toBeNull()
    expect(openDatabase({ url: 'mysql://a:b@127.0.0.1/x', name: 'x' })?.reader.engine).toBe('mysql')
    expect(openDatabase({ url: 'mssql://a:b@127.0.0.1/x', name: 'x' })?.reader.engine).toBe('sqlserver')
    expect(openDatabase({ url: 'postgresql://a:b@127.0.0.1/x', name: 'x' })?.reader.engine).toBe('postgresql')
  })
})
