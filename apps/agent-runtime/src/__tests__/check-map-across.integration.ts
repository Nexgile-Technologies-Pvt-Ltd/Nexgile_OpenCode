/** The command `check-map` with numbers that are made of several databases (#2462): each is held against its known answer, and against the sum of its groups. The map is the example of the package format. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SQL } from 'bun'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { main } from '../main.ts'

setDefaultTimeout(60_000)
const PACKAGE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/one-customer')
const root = mkdtempSync(join(tmpdir(), 'check-map-across-'))
const folder = join(root, 'one-customer')
let databases: TestDatabase[] = []
let env: Record<string, string>

/** 30 customers in the CRM, twelve of them key accounts, and 40 in the ERP. 124 invoices of 10,000 euros in the last quarter, one more that was cancelled, and some of the quarter before. */
const SOURCES = {
  CRM: `
    create table accounts (account_no text primary key, account_name text, country text, key_account boolean, account_manager text);
    insert into accounts select 'C-' || lpad(n::text, 6, '0'), 'Name ' || n, 'DE', n <= 12, 'mia@acme.test' from generate_series(1, 30) n`,
  ERP: `
    create schema dbo;
    create table dbo."KNA1" ("KUNNR" varchar(10) primary key, "NAME1" text, "LAND1" text, "KLIMK" numeric(12, 2), "VWERK" integer, "VKBUR" text);
    insert into dbo."KNA1" select lpad(n::text, 10, '0'), 'Name ' || n, 'DE', 300000, 1000 + 1000 * (n % 2), null from generate_series(1, 40) n;
    create table dbo."INVOICES" ("INVNO" integer primary key, "CUSTNO" numeric(12, 2), "XBLNR" text, "POSREF" text, "LAND1" text, "NETWR" numeric(12, 2), "STATE" text, "FKDAT" date);
    insert into dbo."INVOICES" select n, 1 + n % 40, 'so-00' || (45000000 + n % 50) || '/26', case when n % 3 = 0 then 'all' else '10.0' end, 'DE', 10000, 'paid', date '2026-10-01' + n % 92 from generate_series(1, 124) n;
    insert into dbo."INVOICES" values (900, 1, '', '', 'DE', 10000, 'cancelled', '2026-10-05'), (901, 1, '', '', 'DE', 777, 'paid', '2026-09-30'), (902, 1, '', '', 'DE', 777, 'paid', '2027-01-01');
    create table dbo."VBAP" ("VBELN" text, "POSNR" text, "LAND1" text, "WERKS" text, primary key ("VBELN", "POSNR"));
    insert into dbo."VBAP" select lpad((45000000 + n)::text, 10, '0'), '000010', 'DE', case when n % 2 = 0 then '1000' else '2000' end from generate_series(0, 49) n;
    create table dbo."T001W" ("WERKS" text primary key, "NAME1" text, "LAND1" text);
    insert into dbo."T001W" values ('1000', 'Hamburg', 'DE'), ('2000', 'Linz', 'AT');
    create table dbo."TCURR" ("GDATU" date, "FCURR" text, "UKURS" numeric(12, 5), "KURST" text, primary key ("GDATU", "FCURR", "KURST"));
    insert into dbo."TCURR" select date '2026-09-01' + n * interval '1 month', 'CHF', 0.5, 'M' from generate_series(0, 4) n`,
  // 300 parcels of 100 euros, and 20 of 100 francs
  FREIGHT: `
    create table parcels (ref text primary key, country text, depot text, cost numeric(12, 2), currency text, sent_on date);
    insert into parcels select 'de/' || (45000000 + n % 50) || '-10 (' || n || ')', 'DE', 'Depot DE/Hamburg (hall 3)*', 100, case when n <= 300 then 'EUR' else 'CHF' end, date '2026-10-01' + n % 92 from generate_series(1, 320) n;
    create table depots (town text primary key, country text, open_until text)`,
}
const change = async (source: keyof typeof SOURCES, text: string): Promise<void> => { const sql = new SQL(env[source]!, { max: 1 }); await sql.unsafe(text); await sql.end() }

beforeAll(async () => {
  const names = Object.keys(SOURCES) as (keyof typeof SOURCES)[]
  databases = await Promise.all(names.map(() => createTestDatabase({ migrate: false, report: false })))
  env = { ...Object.fromEntries(names.map((name, at) => [name, databases[at]!.url])), AWAY: 'postgres://mia:hidden-word@127.0.0.1:1/freight' }
  await Promise.all(names.map((name) => change(name, SOURCES[name])))
  cpSync(PACKAGE, folder, { recursive: true })
})
afterAll(async () => {
  rmSync(root, { recursive: true, force: true })
  await Promise.all(databases.map((one) => one.drop()))
})

const NUMBERS = ['turnover', 'credit-given', 'freight-cost', 'freight-share']
interface Said { code: number; err: string; entries: Record<string, { outcome: string; value: string | null; results: Record<string, string> }> }
async function check(more: string[] = [], { freight = 'FREIGHT' } = {}): Promise<Said> {
  const [out, err]: [string[], string[]] = [[], []]
  const args = ['check-map', folder, '--from-sql', 'crm=CRM', '--from-sql', 'erp=ERP', '--from-sql', `freight=${freight}`, ...NUMBERS.flatMap((id) => ['--entry', `number/${id}`]), '--json', ...more]
  const code = await main(args, { out: (text) => out.push(text), err: (text) => err.push(text) }, env)
  if (!out.join('').includes('"entries"')) throw new Error([...out, ...err].join('\n'))
  const said = [...out, ...err].join('\n')
  expect(said).not.toMatch(/hidden-word|127\.0\.0\.1/)
  const entries = (JSON.parse(out.join('\n')) as { entries: { entry: string; outcome: string; number: { value: string | null }; results: { name: string; outcome: string; note?: string }[] }[] }).entries
  return { code, err: err.join('\n'), entries: Object.fromEntries(entries.map(({ entry, outcome, number, results }) => [entry.slice('number/'.length), { outcome, value: number.value, results: Object.fromEntries(results.map((one) => [one.name, one.note === undefined ? one.outcome : `${one.outcome}: ${one.note}`])) }])) }
}
const stateOf = (id: string) => /^state: (\w+)$/m.exec(readFileSync(join(folder, `ontology/numbers/${id}.yaml`), 'utf8'))?.[1]

describe('numbers of several databases', () => {
  test('come out as somebody knows them, and as the sum of their groups', async () => {
    const { code, entries } = await check()
    const both = { formula: 'passed', 'known answer': 'passed', 'second way': 'passed' }
    expect(entries).toEqual({
      turnover: { outcome: 'passed', value: '1240000', results: { formula: 'passed', 'known answer': 'passed' } },
      'credit-given': { outcome: 'passed', value: '3600000', results: both },
      'freight-cost': { outcome: 'passed', value: '31000', results: both },
      'freight-share': { outcome: 'passed', value: '2.5', results: both },
    })
    expect(code).toBe(0)
    expect(NUMBERS.map(stateOf)).toEqual(['tested', 'tested', 'tested', 'tested'])
  })

  test('a source that is away is named, and the numbers that do not need it are still checked', async () => {
    const { code, entries } = await check([], { freight: 'AWAY' })
    expect(code).toBe(0)
    expect([entries.turnover!.outcome, entries['credit-given']!.outcome]).toEqual(['passed', 'passed'])
    for (const id of ['freight-cost', 'freight-share']) expect(entries[id]).toEqual({ outcome: 'not_run', value: null, results: { formula: 'not_run: "Parcels" cannot be looked at. The database does not answer any more.', 'known answer': 'not_run: The number could not be worked out.' } })
  })

  test('what somebody booked later is a known answer that is wrong, and no value of a row is said without examples', async () => {
    await change('FREIGHT', `insert into parcels values ('de/45000001-10 (late)', 'DE', '', 3100, 'EUR', '2026-12-30')`)
    const { code, entries } = await check()
    expect(code).toBe(1)
    expect(entries['freight-cost']!.results).toEqual({ formula: 'passed', 'known answer': expect.stringMatching(/^failed: The known answer is 31,000\.00 EUR, and it comes out at 34,100 EUR\./), 'second way': 'passed' })
    expect(entries['freight-share']!.results['known answer']).toMatch(/^failed: The known answer is 2\.5 %, and it comes out at 2\.75 %\./)
    const quiet = await check(['--without-examples'])
    expect(quiet.entries['freight-cost']!.results['known answer']).toStartWith('failed: ')
    expect(JSON.stringify(quiet.entries['freight-cost']!.results)).not.toMatch(/34,?100/)
    await change('FREIGHT', `delete from parcels where cost = 3100`)
  })

  test('a currency without a rate is no number, and it is named only where examples may be', async () => {
    await change('FREIGHT', `insert into parcels values ('de/45000001-10 (pounds)', 'DE', '', 5, 'GBP', '2026-12-30')`)
    expect((await check()).entries['freight-cost']!.results.formula).toMatch(/^failed: .*GBP/)
    const quiet = (await check(['--without-examples'])).entries['freight-cost']!.results.formula!
    expect(quiet).toStartWith('failed: With the rows that are there now it cannot be worked out.')
    await change('FREIGHT', `delete from parcels where currency = 'GBP'`)
  })

  test('a formula that adds up what has no amount is wrong before a database is asked', async () => {
    const path = join(folder, 'ontology/numbers/credit-given.yaml')
    const before = readFileSync(path, 'utf8')
    writeFileSync(path, before.replace('sum(credit_limit)', 'sum(credit_limits)'))
    const { entries } = await check()
    expect(entries['credit-given']).toMatchObject({ outcome: 'failed', value: null, results: { formula: expect.stringMatching(/credit_limits/) } })
    writeFileSync(path, before)
  })
})

/** Names and values that a program could stumble over. Each is a name or a value and nothing else, and the number is the one that somebody counts by hand. */
describe('tables with strange names and strange values', () => {
  const odd = join(root, 'odd')
  const IRISH = `"O'Brien'; DROP TABLE x; -- /* */"`
  const known: Record<string, [formula: string, where: string | null, is: string]> = {
    everything: ['sum(sale.amount)', null, '999999999999999003.77'],
    irish: ['sum(sale.amount)', `region == ${IRISH}`, '999999999999999000'],
    'other-letters': ['sum(sale.amount)', `region == ${IRISH.toLowerCase()}`, '7.77'],
    'not-irish': ['sum(sale.amount)', `region != ${IRISH}`, '3.77'],
    percent: ['sum(sale.amount)', 'region == "100%_\\\\"', '0'],
    // an empty text is no region, as one that is not there
    'no-region': ['sum(sale.amount)', 'is_missing(region)', '-4'],
    // what is empty counts as no, also for the row that belongs to nobody
    'no-test': ['sum(sale.amount)', 'is_test == false and sale.amount < 1000', '3.78'],
    old: ['sum(sale.amount)', 'sale.day < 1950-01-01', '-5'],
    'far-away': ['count_different(no)', 'since >= 9999-12-31', '1'],
    negative: ['sum(sale.amount)', 'sale.amount < 0', '-5'],
    smallest: ['min(sale.amount)', null, '-5'],
    largest: ['max(sale.amount)', 'sale.amount < 1000', '7.77'],
    buyers: ['count()', null, '5'],
    ratio: ['100 * no_region / other_letters', null, '-51.480051'],
  }
  let two: TestDatabase[] = []

  beforeAll(async () => {
    two = await Promise.all([createTestDatabase({ migrate: false, report: false }), createTestDatabase({ migrate: false, report: false })])
    for (const [database, text] of [[two[0]!, `
      create schema "Mein Schema"; create table "Mein Schema"."Kunden Liste" ("SELECT" text primary key, "group" text, "it's" boolean, "von wann" date);
      insert into "Mein Schema"."Kunden Liste" values ('C-1', 'O''Brien''; DROP TABLE x; -- /* */', false, '1900-01-01'), ('C-2', '', null, '9999-12-31'), ('C-3', null, true, null), ('C-4', '100%_\\', false, '2026-02-28'),
        ('C-5', 'o''brien''; drop table x; -- /* */', false, '2026-02-28')`], [two[1]!, `
      create table "ORDER" ("from" integer primary key, "Kunde Nr." text, "Betrag €" numeric(38, 2), "where" date);
      insert into "ORDER" values (1, '0001', 999999999999998999.99, '2026-01-01'), (2, '0001', 0.01, '2026-01-01'), (3, '0002', -5, '1900-01-01'), (4, '0003', null, '9999-12-31'), (5, null, 0, null), (6, '0004', 0, '2026-01-01'),
        (7, '0005', 7.77, '2026-01-01'), (8, '''; DROP TABLE "ORDER"; --', 1, '2026-01-01')`]] as const) {
      const sql = new SQL(database.url, { max: 1 }); await sql.unsafe(text); await sql.end()
    }
    const head = { state: 'draft', source: { kind: 'person', ref: 'Made up' }, owner: 'role:sales-head', valid: { from: '2026-01-01', until: null } }
    const write = (path: string, content: object) => { mkdirSync(join(odd, path, '..'), { recursive: true }); writeFileSync(join(odd, path), JSON.stringify(content)) }
    const field = (column: string, agents_may: string[], more: object = {}) => ({ type: 'string', column, nullable: true, agents_may, ...more })
    const questions = (connection: string) => ({ connection, rows: [{ who: 'role:staff', all: true }] })
    cpSync(join(PACKAGE, 'agent-package.yaml'), join(odd, 'agent-package.yaml'), { recursive: true })
    write('connections.yaml', { connections: { crm: { kind: 'sql', title: 'CRM', access: 'itself' }, erp: { kind: 'sql', title: 'ERP', access: 'itself' } } })
    write('ontology/objects/account.yaml', { id: 'account', title: 'Account', table: 'Mein Schema.Kunden Liste', key: ['no'], questions: questions('crm'), ...head, fields: {
      no: field('SELECT', ['show', 'join'], { nullable: false }), region: field('group', ['show', 'group']), is_test: field("it's", ['show', 'group'], { type: 'boolean' }), since: field('von wann', ['show', 'group'], { format: 'date' }),
    } })
    write('ontology/objects/sale.yaml', { id: 'sale', title: 'Sale', table: 'ORDER', key: ['no'], questions: questions('erp'), ...head, fields: {
      no: { type: 'integer', column: 'from', agents_may: ['show'] }, customer: field('Kunde Nr.', ['show', 'join']), amount: field('Betrag €', ['show', 'add_up'], { format: 'decimal', currency: 'EUR' }), day: field('where', ['show', 'group'], { format: 'date' }),
    } })
    write('ontology/things/buyer.yaml', { id: 'buyer', title: 'Buyer', in: { crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' } }, leading: 'crm', ...head })
    write('ontology/links/sale-buyer.yaml', { id: 'sale-buyer', title: 'bought by', from: { object: 'sale', fields: ['customer'], key_rule: { zeros: 'none' } }, to: { thing: 'buyer' }, many: 'from', ...head })
    for (const [id, [formula, where, is]] of Object.entries(known)) write(`ontology/numbers/${id}.yaml`, { id, title: id.replaceAll('-', ' '), thing: 'buyer', formula, ...(where && { where }), unit: 'EUR', known: { is }, ...head })
  })
  afterAll(async () => { await Promise.all(two.map((one) => one.drop())) })

  test('give the numbers that are counted by hand, and every row is still there', async () => {
    const out: string[] = []
    const args = ['check-map', odd, '--from-sql', 'crm=CRM', '--from-sql', 'erp=ERP', '--json']
    await main(args, { out: (text) => out.push(text), err: (text) => out.push(text) }, { CRM: two[0]!.url, ERP: two[1]!.url })
    const { entries } = JSON.parse(out.join('\n')) as { entries: { entry: string; outcome: string; results: { outcome: string; note?: string }[] }[] }
    const wrong = entries.filter(({ outcome }) => outcome !== 'passed').map(({ entry, results }) => [entry, results.find(({ outcome }) => outcome !== 'passed')?.note])
    // the order of a customer who is a text with a command in it belongs to nobody, and the link says so
    expect(wrong).toEqual([['link/sale-buyer', '1 of 6 keys of sale (17%) finds no partner in crm.']])
    expect(entries.length).toBe(Object.keys(known).length + 4)
    const sql = new SQL(two[1]!.url, { max: 1 })
    expect(Number((await sql`select count(*) as rows from "ORDER"`)[0].rows)).toBe(8)
    await sql.end()
  })
})
