/** What the reader and the drafts have to do on MySQL, MariaDB and Oracle: the same questions as in `sqlserver.container.ts`, about the same made-up company. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, SqlFailed, draftFromDatabase, emptyProgress, linkName, placeDrafts, type DatabaseReader, type DraftProgress, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { companyScript, draftsAndChecks } from '../../ontology-checks/__tests__/blank-company.ts'
import { openAdmin, startDatabase, type Admin, type TestDatabase, type TestSystem } from '../../testing/databases.ts'
import { WrongAddress, type OpenedDatabase } from '../index.ts'
import { openDatabase } from '../../connectors/sql/index.ts'
import { mysqlProblem, oracleProblem, rightSqlTests } from './right-sql.ts'
import { makeOddCompany, type OddCompany } from '../../testing/odd-company.ts'

export interface ReaderSpecials {
  /** The code with which a write is refused. */
  readOnly: string
  /** What a wrong password is told with. */
  noLogin: { code: string; message: unknown }
  types: { name: string; total: string }
  tooMuch: { writes: string[]; admin: string }
  /** Views that no longer work: how they are made, and what is said about them. */
  broken: Record<string, { select: (company: OddCompany) => string; message: string }>
  working(company: OddCompany): Promise<number>
  kill(company: OddCompany): Promise<void>
  /** Changes a row and keeps it for two seconds. */
  hold(company: OddCompany): string
  other: { protocol: string; error: string }
  textTypes: string[]
}

const LINKS = [
  'lager 2.lieferungen.(order_no, line_no) = sales.order_lines.(order_no, line_no)',
  'lager 2.lieferungen.order_no = sales.order.order_no',
  'sales.no_rows.customer_id = sales.customers.id',
  'sales.open_orders.customer_no = sales.customers.customer_no',
  'sales.open_orders.order_no = sales.order.order_no',
  'sales.open_orders_of_companies.order_no = sales.order.order_no',
  'sales.order.billing_customer_id = sales.customers.id',
  'sales.order.customer_no = sales.customers.customer_no',
  'sales.order.parent_order_no = sales.order.order_no',
  'sales.order.partner_id = sales.companies.company_no when partner_type = 2',
  'sales.order.partner_id = sales.persons.person_no when partner_type = 1',
  'sales.order_lines.article = lager 2.artikel.artikel-nr',
  'sales.order_lines.order_no = sales.order.order_no',
  'sales.prices.article = lager 2.artikel.artikel-nr',
  'sales.tickets.customer_id = sales.customers.id',
]

export function readerTests(system: TestSystem, specials: ReaderSpecials): void {
  let server: TestDatabase
  let company: OddCompany
  let reader: DatabaseReader
  let connection: OpenedDatabase['connection']
  let rows: OpenedDatabase['rows']
  const opened: OpenedDatabase[] = []
  const open = (url: string, more: { timeoutMs?: number } = {}): OpenedDatabase => { const one = openDatabase({ url, name: 'odd', ...more })!; opened.push(one); return one }
  beforeAll(async () => {
    server = await startDatabase(system)
    company = await makeOddCompany(system, server)
    ;({ reader, connection, rows } = open(company.urlOf('reads')))
  }, 240_000)
  afterAll(async () => {
    for (const one of opened) await one.close()
    await company?.close()
    await server?.stop()
  }, 60_000)

  const at = (schema: string, name: string) => ({ schema: company.schema(schema), name: company.n(name) })
  const all = (schema: string, name: string, ...columns: string[]) => ({ ...at(schema, name), columns: columns.map(company.n) })
  const one = (schema: string, name: string, column: string) => ({ ...at(schema, name), column: company.n(column) })
  const plain = <T>(value: T): T => company.plain(value)
  const tables = async (...names: [string, string][]): Promise<TableDescription[]> => { const { tables: found } = await reader.describe(names.map(([schema, name]) => at(schema, name))); return names.map(([schema, name]) => found.find((table) => table.schema === company.schema(schema) && table.name === company.n(name))!) }
  const drafts = async (from: DatabaseReader, more: { progress?: DraftProgress; save?: (progress: DraftProgress) => void } = {}) => {
    const listed = (await from.list()).filter(({ schema, name }) => ['sales', 'Lager 2', 'archive'].map(company.schema).includes(schema) && ![company.n('big'), company.n('imports')].includes(name))
    const found = await draftFromDatabase({ reader: from, tables: listed, ...more })
    return { found, ...(await placeDrafts(EMPTY_MAP, from, found, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')) }
  }
  const linksOf = (map: BusinessMap): string[] => map.entries.filter(({ kind }) => kind === 'link').map(({ content }) => plain((content.source as { place: string }).place)).sort()
  const slow = () => `select sum(${['a', 'b', 'c', 'd', 'e'].map((as) => `sqrt(${as}.id)`).join(' * ')}) as n from ${['a', 'b', 'c', 'd', 'e'].map((as) => `${company.t('sales', 'customers')} ${as}`).join(', ')}`

  describe('an account that may only read', () => {
    test('is told that it is right', async () => {
      expect(plain(await reader.account())).toEqual({ name: expect.stringMatching(/^reads(@%)?$/), tooMuch: [] })
    })

    test('cannot write, and neither can an account with more rights', async () => {
      const wants = async (from: OpenedDatabase, text: string) => { try { await from.connection.query(text, []); return 'done' } catch (error) { return error instanceof SqlFailed ? error.code : String(error) } }
      const writes = open(company.urlOf('writes'))
      const other = company.t('sales', 'companies')
      const reads = open(company.urlOf('reads'))
      for (const text of [`insert into ${other} values (999, 'x')`, `delete from ${other}`]) {
        expect(await wants(writes, text)).toBe(specials.readOnly)
        expect(await wants(reads, text)).not.toBe('done')
      }
      expect(Object.values((await company.admin.run(`select count(*) as n from ${other}`))[0]!)).toEqual([50])
    })

    test('sees the tables with their rows, and knows which it may not read', async () => {
      const own = ['sales', 'Lager 2', 'archive'].map(company.schema)
      const list = (await reader.list()).filter(({ schema }) => own.includes(schema))
      expect(list.map(({ schema, name }) => plain(`${schema}.${name}`)).sort()).toEqual(['archive.customers', 'lager 2.artikel', 'lager 2.lieferungen', ...['big', 'companies', 'customers', 'customers_bak_2019', 'imports', 'no_rows', 'open_orders', 'open_orders_of_companies', 'order', 'order_lines', 'persons', 'prices', 'secret', 'tickets'].map((name) => `sales.${name}`)])
      expect(list.filter(({ readable }) => !readable).map(({ name }) => plain(name))).toEqual(['secret'])
      expect(list.find(({ name, schema }) => name === company.n('customers') && schema === company.schema('sales'))).toEqual({ ...at('sales', 'customers'), kind: 'table', columns: 8, rows: { count: 200, how: 'statistics' }, readable: true, comment: 'Companies that buy from us.' })
      expect(list.find(({ name }) => name === company.n('open_orders'))).toMatchObject({ kind: 'view', rows: { count: null, how: 'unknown' } })
    })

    test('gets no values of a table that it may not read, and no error', async () => {
      const [secret, persons] = [all('sales', 'secret', 'id'), all('sales', 'persons', 'person_no')]
      expect(await reader.matches({ from: secret, to: persons })).toBeNull()
      expect(await reader.matches({ from: persons, to: secret })).toBeNull()
      expect(await reader.isKey(secret)).toBeNull()
      expect(await reader.examples(secret, company.n('id'), 5)).toBeNull()
      expect(await reader.search({ from: one('sales', 'persons', 'person_no'), to: [one('sales', 'secret', 'id')] })).toBeNull()
    })
  })

  test('an account that may do too much is told so, in sentences', async () => {
    expect(plain(await open(company.urlOf('writes')).reader.account())).toEqual({ name: expect.stringMatching(/^writes(@%)?$/), tooMuch: specials.tooMuch.writes.map((text) => text.toLowerCase()) })
    expect((await open(company.urlOf('admin')).reader.account()).tooMuch).toEqual([specials.tooMuch.admin])
  })

  test('a table has its types, checks, comments and keys', async () => {
    const { tables: found, notRead } = await reader.describe([at('sales', 'order'), at('sales', 'order_lines'), at('sales', 'customers'), at('Lager 2', 'Artikel'), at('sales', 'never')])
    const [order, lines, customers, article] = ['order', 'order_lines', 'customers', 'Artikel'].map((name) => found.find((table) => table.name === company.n(name))!) as [TableDescription, TableDescription, TableDescription, TableDescription]
    const kinds = (table: TableDescription) => Object.fromEntries(table.columns.map((column) => [plain(column.name), column.kind]))
    const column = (table: TableDescription, name: string) => table.columns.find((each) => each.name === company.n(name))!
    expect(kinds(order)).toEqual({ order_no: 'integer', customer_no: 'text', billing_customer_id: 'integer', status: 'text', channel: 'text', 'größe (cm)': 'decimal', select: 'boolean', [system === 'oracle' ? "odd ' name]s" : 'odd ` name]s']: 'text', parent_order_no: 'integer', partner_id: 'integer', partner_type: 'integer', shape: 'other', total: 'integer' })
    expect(column(order, 'status').choices).toEqual(['open', 'shipped', 'closed'])
    expect(column(order, 'channel').choices).toEqual(['web', 'phone', "it's (new)"])
    expect(column(order, 'total')).toMatchObject({ big: true, type: specials.types.total })
    expect(column(order, 'partner_type').comment).toBe('1 = person, 2 = company')
    expect(plain(lines)).toMatchObject({ primaryKey: ['order_no', 'line_no'], foreignKeys: [{ name: 'fk_line_order', columns: ['order_no'], to: { schema: 'sales', name: 'order' }, toColumns: ['order_no'] }] })
    expect(column(lines, 'quantity')).not.toHaveProperty('choices')
    expect(customers).toMatchObject({ primaryKey: [company.n('id')], uniqueKeys: [[company.n('customer_no')]], comment: 'Companies that buy from us.' })
    expect(column(customers, 'id')).toMatchObject({ counted: true, nullable: false })
    expect(column(customers, 'name')).toMatchObject({ type: specials.types.name, maxLength: 80, nullable: false })
    expect(column(customers, 'email').nullable).toBe(true)
    expect(column(customers, 'credit_limit')).toMatchObject({ kind: 'decimal', comment: 'The most that may be open, in the currency of the country.' })
    expect([column(customers, 'updated_at').kind, column(customers, 'row_no').kind]).toEqual(['moment', 'binary'])
    expect(kinds(article)).toEqual({ 'artikel-nr': 'text', bezeichnung: 'text', foto: 'binary', gewicht: 'decimal' })
    expect(notRead.map(({ table, why, message }) => [plain(table.name), why, plain(message)])).toEqual([['never', 'gone', 'there is no table "sales.never" any more, or the account may not see it.']])
    expect(await reader.describe([])).toEqual({ tables: [], notRead: [] })
  })

  test('names that a person writes are found as the system means them', async () => {
    const { schema, n } = company
    const found = await reader.find([[schema('sales'), n('order')], [schema('sales'), n('secret')], [schema('sales'), 'never'], [n('order')], ['a', 'b', 'c']])
    expect(found.slice(0, 3)).toEqual([{ ...at('sales', 'order'), readable: true }, { ...at('sales', 'secret'), readable: false }, null])
    // on MySQL, the address names the database of a table without one. On Oracle it is the account itself, which has none
    expect(found.slice(3)).toEqual([system === 'oracle' ? null : { ...at('sales', 'order'), readable: true }, null])
  })

  describe('counting values', () => {
    test('gives numbers and no value', async () => {
      const [customers, persons, order] = [all('sales', 'customers', 'customer_no'), all('sales', 'persons', 'person_no'), (column: string) => all('sales', 'order', column)]
      expect(await reader.matches({ from: order('customer_no'), to: customers })).toEqual({ values: 206, found: 196, all: true, telling: 206 })
      const when = (equals: string) => ({ column: company.n('partner_type'), equals })
      expect(await reader.matches({ from: order('partner_id'), to: persons, when: when('1') })).toEqual({ values: 40, found: 40, all: true, telling: 0 })
      expect(await reader.matches({ from: order('partner_id'), to: persons, when: when("1' or 1=1 --") })).toEqual({ values: 0, found: 0, all: true, telling: 0 })
      expect(await reader.isKey(all('sales', 'tickets', 'ticket_id'))).toEqual({ rows: 60, different: 60, empty: 0, all: true })
      expect(await reader.isKey(order('parent_order_no'))).toMatchObject({ rows: 500, different: 71, empty: 430 })
      expect(await reader.isKey(all('sales', 'no_rows', 'id', 'customer_id'))).toEqual({ rows: 0, different: 0, empty: 0, all: true })
    })

    test('compares a number with a text that is sometimes none, two orders of letters, and long texts', async () => {
      const [person, persons] = [all('sales', 'imports', 'person'), all('sales', 'persons', 'person_no')]
      expect(await reader.matches({ from: person, to: persons })).toEqual({ values: 21, found: 20, all: true, telling: 0 })
      expect(await reader.matches({ from: persons, to: person })).toEqual({ values: 80, found: 20, all: true, telling: 0 })
      expect(await reader.search({ from: one('sales', 'imports', 'person'), to: [one('sales', 'persons', 'person_no'), one('sales', 'customers', 'customer_no')] })).toMatchObject({ values: 20 })
      expect(await reader.matches({ from: all('sales', 'order_lines', 'article'), to: all('Lager 2', 'Artikel', 'Artikel-Nr') })).toEqual({ values: 90, found: 90, all: true, telling: 90 })
      expect(await reader.search({ from: one('sales', 'order_lines', 'article'), to: [one('Lager 2', 'Artikel', 'Artikel-Nr'), one('sales', 'customers', 'customer_no')] })).toEqual({ values: 20, found: [20, 0], telling: 20 })
      expect(await reader.matches({ from: all('Lager 2', 'Artikel', 'Bezeichnung'), to: all('sales', 'companies', 'title') })).toEqual({ values: 90, found: 0, all: true, telling: 90 })
      expect(await reader.isKey(all('Lager 2', 'Artikel', 'Bezeichnung'))).toMatchObject({ rows: 90, different: 90 })
    })

    test('counts the values that are no accident: letters and digits together, or an address', async () => {
      await company.admin.run(`create table ${company.t('sales', 'codes')} (code ${company.types.text(40)}, n ${company.types.int})`)
      await company.grantRead('sales', 'codes')
      await company.insert('sales', 'codes', ['WH-01', 'ÄÖ-12', 'Kim-7', 'kim@example.test', 'A1', 'north', '10001', '@home', 'WH-01'].map((value) => [value, 1000]))
      const codes = (...columns: string[]) => all('sales', 'codes', ...columns)
      expect(await reader.matches({ from: codes('code'), to: codes('code') })).toEqual({ values: 8, found: 8, all: true, telling: 4 })
      expect(await reader.matches({ from: codes('n', 'code'), to: codes('n', 'code') })).toMatchObject({ values: 8, telling: 4 })
      expect(await reader.search({ from: one('sales', 'codes', 'code'), to: [one('sales', 'codes', 'code')] })).toEqual({ values: 8, found: [8], telling: 4 })
    })

    test('of a large table looks at a part, says so, and still finds the one value of a column that is nearly always empty', async () => {
      const big = (column: string) => ({ from: all('sales', 'big', column), to: all('sales', 'customers', 'customer_no') })
      expect(await reader.matches(big('customer_no'))).toEqual({ values: 200, found: 200, all: false, telling: 200 })
      expect(await reader.matches(big('rare_no'))).toMatchObject({ values: 1, found: 1 })
    }, 20_000)

    test('that takes too long is ended at the server, and the reader goes on', async () => {
      const hurried = open(company.urlOf('reads'), { timeoutMs: 700 })
      await hurried.connection.query(`select count(*) as n from ${company.t('sales', 'customers')}`, [])
      const start = performance.now()
      let error: unknown
      try { await hurried.connection.query(slow(), []) } catch (caught) { error = caught }
      expect(error).toMatchObject({ name: 'SqlFailed' })
      expect(performance.now() - start).toBeLessThan(4_000)
      expect(await hurried.reader.matches({ from: all('sales', 'tickets', 'customer_id'), to: all('sales', 'customers', 'id') })).toMatchObject({ values: 60 })
      // on a busy machine a server takes a moment to end what it was told to end. By itself this query works for minutes
      for (const end = performance.now() + 5_000; performance.now() < end && (await specials.working(company)) > 0; ) await Bun.sleep(100)
      expect(await specials.working(company)).toBe(0)
    }, 20_000)

    test('does not wait for a row that somebody else holds, and nobody waits for it', async () => {
      const other = await company.another()
      const holds = other.run(specials.hold(company))
      await Bun.sleep(500)
      const start = performance.now()
      expect(await reader.isKey(all('sales', 'companies', 'company_no'))).toMatchObject({ rows: 50 })
      expect(performance.now() - start).toBeLessThan(1_000)
      await holds
      await other.close()
    }, 20_000)

    test('example values come as texts, and none when there are too many', async () => {
      expect(await reader.examples(at('sales', 'order'), company.n('status'), 5)).toEqual(['closed', 'open', 'shipped'])
      expect(await reader.examples(at('sales', 'order'), company.n('order_no'), 5)).toBeNull()
    })
  })

  describe('the questions of the checks', () => {
    const c = (...names: string[]) => names.map(company.n)
    const today = '2026-12-25'

    test('count empty values, find two columns that say the same, and the newest day', async () => {
      const [order, customer, delivery, none] = await tables(['sales', 'order'], ['archive', 'customers'], ['Lager 2', 'Lieferungen'], ['sales', 'no_rows'])
      expect(await rows.fill({ table: order!, columns: c('order_no', 'customer_no', 'billing_customer_id', 'channel', 'parent_order_no', 'partner_id', 'partner_type'), times: [], today })).toEqual({ ok: true, value: { rows: 500, all: true, empty: [0, 0, 0, 0, 430, 0, 0], same: [], newest: [] } })
      expect(await rows.fill({ table: delivery!, columns: c('Lieferung Nr', 'order_no', 'line_no'), times: ['Geliefert am'], today: '2026-06-01' })).toEqual({ ok: true, value: { rows: 300, all: true, empty: [0, 0, 0], same: [c('Lieferung Nr', 'order_no') as [string, string]], newest: ['2026-06-02'] } })
      expect(await rows.fill({ table: customer!, columns: c('id', 'customer_no', 'name'), times: [], today })).toMatchObject({ value: { rows: 200, same: [] } })
      expect(await rows.fill({ table: none!, columns: c('id', 'note'), times: [], today })).toMatchObject({ value: { rows: 0, all: true, empty: [0, 0], same: [] } })
    })

    test('find values that are there twice, and rows without a partner, with a few of them as examples', async () => {
      const [order, customer, line, article, person, old] = (await tables(['sales', 'order'], ['sales', 'customers'], ['sales', 'order_lines'], ['Lager 2', 'Artikel'], ['sales', 'persons'], ['archive', 'customers'])) as [TableDescription, TableDescription, TableDescription, TableDescription, TableDescription, TableDescription]
      const when = (equals: string) => ({ column: company.n('partner_type'), equals })
      expect(await rows.twice({ table: order, columns: c('order_no'), show: c('order_no') })).toEqual({ ok: true, value: { rows: 500, all: true, twice: 0, empty: 0, examples: [] } })
      expect(await rows.twice({ table: order, columns: c('partner_type', 'partner_id'), when: when('2'), show: c('partner_id') })).toEqual({ ok: true, value: { rows: 250, all: true, twice: 250, empty: 0, examples: [['1'], ['11'], ['13'], ['15'], ['17']] } })
      expect(await rows.partners({ from: { table: order, columns: c('customer_no') }, to: { table: customer, columns: c('customer_no') }, show: c('order_no', 'customer_no') })).toEqual({ ok: true, value: { rows: 500, all: true, found: 490, several: 0, without: [['100', 'C-9100'], ['150', 'C-9150'], ['200', 'C-9200'], ['250', 'C-9250'], ['300', 'C-9300']], withSeveral: [] } })
      expect(await rows.partners({ from: { table: order, columns: c('partner_id') }, to: { table: person, columns: c('person_no') }, when: when('1'), show: [] })).toEqual({ ok: true, value: { rows: 250, all: true, found: 250, several: 0, without: [], withSeveral: [] } })
      expect(await rows.partners({ from: { table: article, columns: ['Artikel-Nr'] }, to: { table: line, columns: c('article') }, show: ['Artikel-Nr'] })).toMatchObject({ value: { rows: 90, found: 90, several: 90, withSeveral: [['A-100'], ['A-101'], ['A-102'], ['A-103'], ['A-104']] } })
      // a number beside a text, and a long text
      expect(await rows.partners({ from: { table: person, columns: c('person_no') }, to: { table: old, columns: c('customer_no') }, show: c('person_no') })).toMatchObject({ value: { rows: 80, found: 0, without: [['1'], ['10'], ['11'], ['12'], ['13']] } })
      expect(await rows.partners({ from: { table: article, columns: ['Bezeichnung'] }, to: { table: person, columns: c('last_name') }, show: [] })).toMatchObject({ value: { rows: 90, found: 0, without: [[], [], [], [], []] } })
    })

    test('are answered with the reason when the account may not read, and a large table is looked at in part', async () => {
      const [big, order, customer] = (await tables(['sales', 'big'], ['sales', 'order'], ['sales', 'customers'])) as [TableDescription, TableDescription, TableDescription]
      const secret = { ...order, name: company.n('secret'), columns: [{ name: company.n('id'), type: 'int', kind: 'integer' as const, nullable: false }] }
      expect(await rows.fill({ table: secret, columns: c('id'), times: [], today })).toEqual({ ok: false, why: 'no_right' })
      expect(await rows.twice({ table: secret, columns: c('id'), show: [] })).toEqual({ ok: false, why: 'no_right' })
      expect(await rows.partners({ from: { table: order, columns: c('order_no') }, to: { table: secret, columns: c('id') }, show: [] })).toEqual({ ok: false, why: 'no_right' })
      // MySQL says of a table that is gone the same as of one that the account may not read, when its rights are for tables
      expect(await rows.twice({ table: { ...secret, name: 'never' }, columns: c('id'), show: [] })).toMatchObject({ ok: false, why: system === 'oracle' ? 'gone' : expect.stringMatching(/^(gone|no_right)$/) })
      expect(await rows.partners({ from: { table: big, columns: c('customer_no') }, to: { table: customer, columns: c('customer_no') }, show: [] })).toMatchObject({ value: { all: false, several: 0, without: [] } })
      expect(await rows.partners({ from: { table: big, columns: c('rare_no') }, to: { table: customer, columns: c('customer_no') }, show: c('big_id') })).toMatchObject({ value: { rows: 1, found: 1 } })
    }, 30_000)
  })

  describe('a system that never writes null', () => {
    test('has a blank text where nobody has filled anything in: that leads nowhere wrong and is no second one of a key, and a zero is a value', async () => {
      const { text, letters, long, int } = company.types
      // to Oracle a text without a sign is nothing at all, so its programs write a space
      const nothing = system === 'oracle' ? ' ' : ''
      await company.admin.run(`create table ${company.t('sales', 'returns')} (return_no ${text(10)} primary key, payer ${text(10)}, first_one ${letters(10)}, remark ${long}, place ${int} default 0 not null)`)
      await company.grantRead('sales', 'returns')
      await company.insert('sales', 'returns', Array.from({ length: 100 }, (_, index) => index + 1).map((i) => [`R${i}`, i % 5 === 0 ? `C-${1001 + (i % 200)}` : ' '.repeat(system === 'oracle' ? 1 + (i % 3) : i % 3), i % 20 === 0 ? `R${i - 1}` : nothing, i > 90 ? 'seen' : nothing, 0]))
      const [customers, returns] = (await tables(['sales', 'customers'], ['sales', 'returns'])) as [TableDescription, TableDescription]
      const from = (column: string) => ({ table: returns, columns: c(column) })
      expect(await rows.partners({ from: from('payer'), to: { table: customers, columns: c('customer_no') }, show: c('return_no') })).toEqual({ ok: true, value: { rows: 20, all: true, found: 20, several: 0, without: [], withSeveral: [] } })
      expect(await rows.partners({ from: from('first_one'), to: from('return_no'), show: [] })).toMatchObject({ value: { rows: 5, found: 5 } })
      expect(await rows.partners({ from: from('remark'), to: from('remark'), show: [] })).toMatchObject({ value: { rows: 10, found: 10, several: 10 } })
      expect(await rows.twice({ ...from('first_one'), show: c('first_one') })).toEqual({ ok: true, value: { rows: 100, all: true, twice: 0, empty: 95, examples: [] } })
      expect(await rows.twice({ ...from('place'), show: c('place') })).toEqual({ ok: true, value: { rows: 100, all: true, twice: 100, empty: 0, examples: [['0']] } })
      expect(await rows.fill({ table: returns, columns: c('payer', 'first_one', 'remark', 'place'), times: [], today: '2026-12-26' })).toMatchObject({ value: { empty: [80, 95, 90, 0] } })
      expect(await reader.matches({ from: all('sales', 'returns', 'payer'), to: all('sales', 'customers', 'customer_no') })).toMatchObject({ values: 20, found: 20 })
      expect(await reader.search({ from: one('sales', 'returns', 'first_one'), to: [one('sales', 'returns', 'return_no')] })).toMatchObject({ values: 5, found: [5] })
      expect(await reader.isKey(all('sales', 'returns', 'first_one'))).toEqual({ rows: 100, different: 6, empty: 95, all: true })
      expect(await reader.examples(at('sales', 'returns'), company.n('remark'), 5)).toEqual(['seen'])
    })
    const c = (...names: string[]) => names.map(company.n)

    test('gets the same drafts and the same results from the checks as one with null in the same places', async () => {
      const place = `blanks_${company.schema('x').slice(2)}`.toLowerCase()
      const isOracle = system === 'oracle'
      await company.admin.run(isOracle ? `create user ${place} identified by "${company.password}" quota unlimited on users` : `create database ${place} character set utf8mb4; grant select on ${place}.* to '${company.user('reads')}'@'%'`)
      if (isOracle) await company.admin.run(`grant create session to ${place}`)
      const address = company.urlOf('reads', (url) => { if (isOracle) url.username = place; else url.pathname = `/${place}` })
      const here = async (): Promise<void> => { if (isOracle) await company.admin.run(`alter session set current_schema = ${place}`); else await company.admin.run(`use ${place}`) }
      const own: OpenedDatabase[] = []
      try {
        await here()
        for (const seed of [1640, 1641, 1642, 1643]) {
          const seen = []
          for (const blanks of [false, true]) {
            for (const table of ['partners', 'orders', 'labels']) await company.admin.run(isOracle ? `drop table if exists ${table} purge` : `drop table if exists ${table}`)
            for (const statement of companyScript(seed, specials.textTypes, blanks).split(/;\s*\n?/).filter((one) => one.trim() !== '')) await company.admin.run(isOracle ? inOracle(statement) : statement)
            const last = openDatabase({ url: address, name: 'erp' })!
            own.push(last)
            const { tables: found, ...others } = await draftsAndChecks(last, (await last.reader.list()).filter(({ schema }) => schema.toLowerCase() === place))
            // a server may guess how many rows there are
            seen.push({ ...others, tables: found.map((table) => ({ ...table, rows: null })) })
          }
          expect(seen[1]).toEqual(seen[0]!)
          expect(Object.keys(seen[0]!.checks).length).toBeGreaterThan(1)
        }
      } finally {
        for (const last of own) await last.close()
        await company.admin.run(isOracle ? 'alter session set current_schema = system' : 'use information_schema')
        await company.drop(isOracle ? `drop user ${place} cascade` : `drop database ${place}`)
      }
    }, 120_000)
  })

  test('a view that is broken is left out with the reason and without a value of a row, and all others are drafted', async () => {
    const { t, admin, types } = company
    await admin.run(`create table ${t('sales', 'prices_of_2019')} (id ${types.int}, price ${types.int})`)
    for (const [name, { select }] of Object.entries(specials.broken)) {
      await admin.run(`create view ${t('sales', name)} as ${select(company)}`)
      await company.grantRead('sales', name)
    }
    await admin.run(`drop table ${t('sales', 'prices_of_2019')}`)
    try {
      const { found, map } = await drafts(reader)
      expect(found.leftOut.filter(({ why }) => why === 'failed').map(({ table, message }) => [plain(table), message]).sort()).toEqual(Object.entries(specials.broken).map(([name, { message }]) => [`sales.${name}`, message]).sort())
      expect(linksOf(map)).toContain('sales.tickets.customer_id = sales.customers.id')
      expect(JSON.stringify(found)).not.toMatch(/C-1\d{3}/)
    } finally {
      for (const name of Object.keys(specials.broken)) await admin.run(`drop view ${t('sales', name)}`)
    }
  }, 60_000)

  describe('drafts from this database', () => {
    test('have the same links as those from PostgreSQL, and no other, and the checks try them', async () => {
      await company.admin.run(`drop table ${company.t('sales', 'codes')}`)
      await company.admin.run(`drop table ${company.t('sales', 'returns')}`)
      const { map, found, questions } = await drafts(reader)
      expect(linksOf(map)).toEqual(LINKS)
      expect(found.leftOut.map(({ table, why }) => [plain(table), why])).toEqual([['sales.customers_bak_2019', 'copy'], ['sales.secret', 'unreadable']])
      expect(questions.map(({ place }) => plain(place))).toEqual(['sales.secret'])
      expect(JSON.stringify(map)).not.toMatch(/C-1\d{3}|@acme\.test|Customer \d|Person \d/)
      const results = await checkMap({ map, databases: new Map([['odd', { reader, rows }]]), today: '2026-12-25' })
      const outcomes = [...results.values()].flatMap((result) => (result as { checks?: { result: string }[] }).checks ?? []).map(({ result }) => result)
      expect(results.size).toBeGreaterThan(20)
      expect(outcomes.filter((outcome) => outcome === 'not_known')).toEqual([])
    }, 60_000)

    test('are the same after the connection broke in the middle, and only what is missing is asked again', async () => {
      const whole = await drafts(reader)
      let saved = JSON.stringify(emptyProgress())
      let asks = 0
      const victim = open(company.urlOf('reads'))
      let failed: unknown
      const breaking: DatabaseReader = {
        ...victim.reader,
        async matches(question) {
          if (++asks !== 5) return await victim.reader.matches(question)
          const running = victim.connection.query(slow(), []).then(() => null, (error: unknown) => error)
          await Bun.sleep(500)
          await specials.kill(company)
          throw await running
        },
      }
      try { await drafts(breaking, { save: (progress) => { saved = JSON.stringify(progress) } }) } catch (error) { failed = error }
      expect(failed).toBeInstanceOf(ConnectionLost)
      const progress = JSON.parse(saved) as DraftProgress
      const before = Object.keys(progress.matches)
      expect(progress.tables.length).toBeGreaterThan(10)
      expect(before.length).toBeGreaterThan(1)
      const asked: string[] = []
      // the same connection opens again by itself
      const again = await drafts({ ...victim.reader, matches: async (question) => { asked.push(linkName(question)); return await victim.reader.matches(question) } }, { progress })
      expect(asked.filter((name) => before.includes(name))).toEqual([])
      expect(again.map).toEqual(whole.map)
    }, 60_000)
  })

  describe('SQL that somebody else wrote', () => {
    let admin: Admin
    beforeAll(async () => {
      admin = await openAdmin(system, server)
      // without a database, MariaDB says so before it says what is wrong with the text
      if (system !== 'oracle') await admin.run('use mysql')
    })
    afterAll(async () => { await admin?.close() })
    const problemOf = async (done: Promise<unknown>) => { try { await done; return null } catch (error) { return (system === 'oracle' ? oracleProblem : mysqlProblem)(error) } }
    // a semicolon at the end belongs to the program with which a person asks an Oracle, not to the statement
    if (system === 'oracle') rightSqlTests(system, () => (text) => problemOf(admin.prepare(text.trim().replace(/;$/, ''))), { run: (sql) => problemOf(admin.run(sql)) })
    // the containers hold the oldest version that a connection takes, and the check reads what the newest one does
    else rightSqlTests(system, () => (text) => problemOf(admin.prepare(text)), { newer: system === 'mysql' ? /by (?:rollup|cube) \(| qualify | tablesample / : /\) u \(|^delete from t as/, ...(system === 'mysql' && { later: /by grouping sets| materialized / }) })
  })

  describe('an address', () => {
    test('that nobody answers, or whose account is wrong, is said as such, without the password', async () => {
      const wrong = async (change: (url: URL) => void) => { try { await open(company.urlOf('reads', change)).reader.list(); return null } catch (error) { expect(Bun.inspect(error)).not.toContain(company.password); return error } }
      expect(await wrong((url) => { url.port = '1' })).toBeInstanceOf(ConnectionLost)
      expect(await wrong((url) => { url.username = 'nobody' })).toMatchObject({ name: 'SqlFailed', ...specials.noLogin })
      expect(await wrong((url) => { url.protocol = specials.other.protocol })).toMatchObject({ message: specials.other.error })
    }, 30_000)

    test('that says something that nobody knows is refused, before anything is asked', () => {
      const refused = (text: string) => { try { openDatabase({ url: `${system}://${text}`, name: 'x' }); return null } catch (error) { expect(error).toBeInstanceOf(WrongAddress); expect((error as Error).message).not.toContain('hidden'); return (error as Error).message } }
      expect(refused('a:hidden@127.0.0.1/x?ssl=true')).toContain('"ssl"')
      expect(refused('a:hidden@127.0.0.1/x?encrypt=no')).toBe('"encrypt" in the address of the database is true or false.')
      expect(refused('a:hidden@127.0.0.1/')).not.toBeNull()
      expect(refused('127.0.0.1/x')).not.toBeNull()
      expect(refused('a:hidden@127.0.0.1/x')).toBeNull()
    })
  })
}

/** The tables of `companyScript` in the words of Oracle. */
const inOracle = (statement: string): string =>
  statement
    .replace(/\btext\b/g, 'clob')
    .replace(/^insert into (\w+) values (.*)$/s, (_, table: string, values: string) => `insert into ${table} ${[...values.matchAll(/\(([^)]*)\)/g)].map(([, row]) => `select ${row} from dual`).join(' union all ')}`)
