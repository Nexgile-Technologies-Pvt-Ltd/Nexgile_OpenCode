/** `nexgile-agents map check` with several databases at once (ONE-2): a link that leads to a thing in another one, one of them that is away, and a clock for each. What it says about a thing itself: `command-line-check.integration.ts`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { SQL } from 'bun'
import { cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { buildMapCommand, type MapCommand } from './map-command.ts'

setDefaultTimeout(60_000)
const PACKAGE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/one-customer')
let [databases, command]: [TestDatabase[], MapCommand] = [[], undefined!]
let env: Record<string, string>

/** Customers 1,003, 1,010, 1,017 … in the way of each system. The ERP does not know the first ten, and has five that nobody else knows. */
const CRM = `
  create table accounts (account_no text primary key, account_name text, country text, key_account boolean, account_manager text);
  insert into accounts select 'C-' || lpad((1003 + 7 * n)::text, 6, '0'), 'Name ' || n, 'DE', false, null from generate_series(1, 150) n`
const ERP = `
  create schema dbo;
  create table dbo."KNA1" ("KUNNR" varchar(10) primary key, "NAME1" text, "LAND1" text, "KLIMK" numeric(12, 2), "VWERK" integer, "VKBUR" text);
  insert into dbo."KNA1" select lpad((1003 + 7 * n)::text, 10, '0'), 'Name ' || n, 'DE', 10, 1000, null from generate_series(11, 155) n;
  create table dbo."INVOICES" ("INVNO" integer primary key, "CUSTNO" numeric(12, 2), "XBLNR" text, "POSREF" text, "LAND1" text, "NETWR" numeric(12, 2), "STATE" text, "FKDAT" date);
  insert into dbo."INVOICES" select n, 1003 + 7 * (11 + n % 140), '', '', 'DE', 5, 'open', '2026-12-01' from generate_series(1, 600) n`
const SUPPORT = `
  create schema support;
  create table support.clients (ref text primary key, new_ref text, name text, country text, happy integer, since date not null);
  insert into support.clients select case when n % 2 = 0 then 'c' else 'C ' end || (1003 + 7 * n), null, 'Name ' || n, 'DE', 4, '2024-01-01' from generate_series(1, 60) n`

beforeAll(async () => {
  ;[databases, command] = await Promise.all([Promise.all([CRM, ERP, SUPPORT].map(() => createTestDatabase({ migrate: false, report: false }))), buildMapCommand()])
  await Promise.all([CRM, ERP, SUPPORT].map(async (text, at) => { const sql = new SQL(databases[at]!.url, { max: 1 }); await sql.unsafe(text); await sql.end() }))
  env = { CRM: databases[0]!.url, ERP: databases[1]!.url, SUPPORT: databases[2]!.url, AWAY: 'postgres://mia:hidden-word@127.0.0.1:1/erp' }
  cpSync(PACKAGE, command.folder, { recursive: true })
})
afterAll(async () => {
  command?.remove()
  await Promise.all(databases.map((one) => one.drop()))
})
const THREE = ['--from-sql', 'crm=CRM', '--from-sql', 'erp=ERP', '--from-sql', 'support=SUPPORT']
const check = (...args: string[]) => command.call(['map', 'check', command.folder, ...args], env)
const stateOf = (path: string) => /^state: (\w+)$/m.exec(command.files()[path]!)?.[1]

test('a thing in three databases and a link to it: how many meet, and nothing of a key', async () => {
  const { exit, out, error } = await check(...THREE, '--entry', 'thing/customer', '--entry', 'link/invoice-customer', '--without-examples', '--json')
  expect(error).not.toContain('hidden')
  expect(exit).toBe(0)
  const { entries } = JSON.parse(out) as { entries: { entry: string; outcome: string; results: { name: string; note?: string }[]; thing?: Record<string, object> }[] }
  const thing = entries.find(({ entry }) => entry === 'thing/customer')!
  expect([thing.outcome, thing.thing]).toMatchObject(['passed', { crm: { keys: 150, same: 0, asked: null, found: null }, erp: { keys: 145, same: 0, asked: 145, found: 140 }, support: { keys: 60, same: 0, asked: 60, found: 60 } }])
  expect(entries.find(({ entry }) => entry === 'link/invoice-customer')).toMatchObject({ outcome: 'passed', link: { rows: 140, found: 140 } })
  for (let n = 1; n <= 155; n++) expect(out).not.toContain(String(1003 + 7 * n))
  // what was found stands beside it, with its day. An approval is for a person: the one in the example is of no content that is there
  expect([stateOf('ontology/things/customer.yaml'), stateOf('ontology/links/invoice-customer.yaml')]).toEqual(['tested', 'tested'])
  const map = JSON.parse(command.files()['.nexgile-map.json']!) as { entries: { kind: string; content: { id: string }; checks?: { at: string; results: { outcome: string }[] } }[] }
  const checks = map.entries.find(({ kind, content }) => kind === 'thing' && content.id === 'customer')!.checks!
  expect(checks.at).toMatch(/^20\d\d-\d\d-\d\dT/)
  expect(checks.results.map(({ outcome }) => outcome)).toEqual(['passed', 'passed'])
})

test('one of them is away: its name and one sentence, and the others are still compared', async () => {
  const { exit, out, error } = await check('--from-sql', 'crm=CRM', '--from-sql', 'erp=AWAY', '--from-sql', 'support=SUPPORT', '--entry', 'thing/customer')
  expect(exit).toBe(0)
  expect(out).toContain('common key, not known: "erp": "Customers of the ERP" cannot be looked at. The database does not answer any more.')
  expect(out).toContain('partners, not known: Nobody could look at "erp".')
  expect(out + error).not.toMatch(/hidden-word|127\.0\.0\.1/)
})

test('a clock for each database, and what the command says to a wrong one', async () => {
  expect(await check(...THREE, '--time-zone', 'UTC', '--time-zone', 'erp=Europe/Berlin', '--entry', 'thing/customer')).toMatchObject({ exit: 0 })
  for (const [args, says] of [
    [[...THREE, '--time-zone', 'shop=Europe/Berlin'], '--time-zone names "shop", and no --from-sql has that name.'],
    [[...THREE, '--time-zone', 'erp=Berlin'], '"Berlin" is no time zone.'],
    [[...THREE, '--time-zone', 'UTC', '--time-zone', 'Europe/Berlin'], '--time-zone is there twice. For several databases write erp=Europe/Berlin.'],
    [['--time-zone', 'erp=Europe/Berlin', '--cases', 'cases.csv'], '--time-zone belongs to --from-sql.'],
  ] as const) {
    const { exit, error } = await check(...args)
    expect([exit, error]).toEqual([2, expect.stringContaining(says)])
  }
})
