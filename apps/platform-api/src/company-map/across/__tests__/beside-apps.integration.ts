/**
 * What a program asks beside a question, of Salesforce, SAP, ServiceNow and Microsoft Dynamics: the same rows stand in a database too, and the answer says the same over both (#2424).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import type { FakeDoor } from '../../../../../../infra/dev/fake-door.ts'
import type { AppField, Cell } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/app.ts'
import { behindDoors, CONNECTIONS } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import * as dynamics from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/dynamics-world.ts'
import type { MadeUpTable } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/made-up-app.ts'
import { inWordsOf } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/random-questions.ts'
import * as salesforce from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/salesforce-world.ts'
import * as serviceNow from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/servicenow-world.ts'
import { DATA_APPS, type DataApp } from '@nexgile/platform-client'
import { type DataWorld, dataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import { bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { MAP_FLAG } from '../../../data-connections/env.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { companyMapHandlers } from '../../routes.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { type AskedAcross, askAcross } from '../ask.ts'

const ZONE = 'Europe/Berlin'
const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const may = (...agents_may: string[]) => ({ agents_may })
const IDS: Readonly<Record<DataApp, (table: 'Account' | 'Opportunity', at: number) => string>> = { salesforce: salesforce.idOf, dynamics: dynamics.idOf, servicenow: serviceNow.idOf, sap: (table, at) => `${table[0]}${at}` }

const NAMES = ['Lumen', 'Lumen', 'Nordlicht', 'Ostlicht', 'Kern', 'Falk', 'Brandt', 'Seidel']
const PHONES = ['030 1', '030 2', 'n/a', 'n/a', '030 3', null, '030 4', '030 5']
const field = (name: string, type: AppField['type'], more: Partial<AppField> = {}): AppField => ({ name, type, said: type, about: null, ...more })
/** Papers of eight customers: each has invoices, a credit note and the plan for its year. */
function tablesOf(idOf: (table: 'Account' | 'Opportunity', at: number) => string): MadeUpTable[] {
  const key = { keepsCase: true }
  const papers = NAMES.flatMap((_, customer): Cell[][] => [
    ['Actual', 'Invoice', '100.00', '2026-02-10'], ['Actual', 'Invoice', '250.00', '2026-05-10'], ['Actual', 'Credit note', '40.00', '2026-06-01'], ['Budget', 'Invoice', '900.00', '2026-01-01'],
  ].map((row) => [idOf('Account', customer), ...row]))
  return [
    { schema: 'main', name: 'Account', about: null, key: ['Id'], fields: [field('Id', 'text', key), field('Name', 'text'), field('Region__c', 'text')], rows: NAMES.map((name, at) => [idOf('Account', at), name, PHONES[at]!]) },
    {
      schema: 'main', name: 'Opportunity', about: null, key: ['Id'], rows: papers.map((row, at) => [idOf('Opportunity', at), ...row]),
      fields: [field('Id', 'text', key), field('AccountId', 'text', { ...key, to: [{ table: 'Account', field: 'Id' }] }), field('Name', 'text'), field('StageName', 'text'), field('Amount', 'decimal', { digits: [18, 2] }), field('CloseDate', 'day')],
    },
  ]
}

let x: DataWorld
let deps!: AppDeps
let shop: Awaited<ReturnType<typeof openShop>>
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
const named = {} as Record<DataApp, { schema: string; customers: string; papers: string; column(name: string): string }>
const worlds = {} as Record<DataApp, { doors: readonly FakeDoor[]; stop(): Promise<void> }>

beforeAll(async () => {
  [x, shop, apps, business] = await Promise.all([dataWorld({}, (given) => { deps = given; return companyMapHandlers(given) }), openShop(), startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
  const sql = x.w.t.admin
  await sql`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
  const places: Array<{ id: string; connection: string; customers: string; papers: string; column(name: string): string }> = []
  for (const system of DATA_APPS) {
    const tables = tablesOf(IDS[system])
    const made = await CONNECTIONS[system]({ apps, business }, { time_zone: ZONE }, tables)
    const { settings, doors, stop } = behindDoors(made)
    worlds[system] = { doors, stop }
    const { connection: { id } } = await x.call(x.P.admin, 'POST', x.at(), bodyOf({ settings, password: made.password }, system), 201)
    await x.work()
    if ((await x.get(id)).state === 'confirm') { await x.change(id, { confirmsReading: true }); await x.work() }
    const [{ schema }] = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)).items
    await x.change(id, { seen: { schemas: [schema], tables: [] } })
    named[system] = { schema, customers: inWordsOf('Account', made.names), papers: inWordsOf('Opportunity', made.names), column: (name) => inWordsOf(name, made.names) }
    places.push({ id: system, connection: system, customers: `${schema}.${inWordsOf('Account', made.names)}`, papers: `${schema}.${inWordsOf('Opportunity', made.names)}`, column: (name) => inWordsOf(name, made.names) })
  }
  await shop.admin.query(`
    create table sales.customers_db (id text primary key, name text, phone text); create table sales.papers_db (id text primary key, customer text, scenario text, kind text, amount numeric(18, 2), day date);
    grant select on sales.customers_db, sales.papers_db to ${shop.reader}`)
  const [customers, papers] = tablesOf((table, at) => `${table[0]}${at}`)
  for (const row of customers!.rows) await shop.admin.query('insert into sales.customers_db values ($1, $2, $3)', [...row])
  for (const row of papers!.rows) await shop.admin.query('insert into sales.papers_db values ($1, $2, $3, $4, $5::numeric, $6::date)', [...row])
  await shop.admin.query('analyze')
  await x.connected(shop.body({ name: 'ERP' }))
  const OWN: Readonly<Record<string, string>> = { Id: 'id', Name: 'name', Region__c: 'phone', AccountId: 'customer', StageName: 'kind', Amount: 'amount', CloseDate: 'day' }
  places.push({ id: 'db', connection: 'erp', customers: 'sales.customers_db', papers: 'sales.papers_db', column: (name) => OWN[name]! })
  await takeInWhatIsNew(sourcesEnv(deps))
  for (const { id, connection, customers: accounts, papers: documents, column } of places) {
    const lies = { connection, time_zone: ZONE, rows: [{ who: 'role:sales', all: true }] }
    const text = (title: string, name: string) => ({ type: 'string', title, description: 'A text.', ...may('show', 'group'), column: name })
    const key = (title: string, name: string) => ({ ...text(title, name), ...may('show', 'group', 'join') })
    await write('object', `customer-${id}`, { title: `Customer ${id}`, table: accounts, key: ['number'], questions: lies, fields: { number: key('Number', column('Id')), name: text('Name', column('Name')), phone: text('Phone number', column('Region__c')) } })
    await write('object', `paper-${id}`, { title: `Paper ${id}`, table: documents, key: ['number'], questions: lies, fields: {
      number: key('Number', column('Id')), customer: key('Customer', column('AccountId')), scenario: text('Scenario', id === 'db' ? 'scenario' : column('Name')), document_type: text('Kind of document', column('StageName')),
      amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount', description: 'Without tax.', ...may('show', 'add_up'), column: column('Amount') }, issued_on: { type: 'string', format: 'date', title: 'Issued on', description: 'A day.', ...may('show', 'group'), column: column('CloseDate') },
    } })
    await write('link', `paper-${id}`, { title: 'is for', from: { object: `paper-${id}`, fields: ['customer'] }, to: { object: `customer-${id}`, fields: ['number'] }, many: 'from' })
  }
}, 240_000)
afterAll(async () => {
  await x?.close()
  await Promise.all([...Object.values(worlds).map(({ stop }) => stop()), shop?.close(), apps?.stop(), business?.stop()])
}, 60_000)

async function write(kind: string, id: string, content: Record<string, unknown>): Promise<void> {
  const at = `/api/v1/orgs/${x.A}/company-map/entries`
  await x.call(x.P.editor, 'POST', at, { kind, content: { id, ...HEAD, ...content } }, 201)
  const { digest: seen, revision } = await x.call(x.P.admin, 'GET', `${at}/${kind}/${id}`, undefined, 200)
  await x.call(x.P.admin, 'POST', `${at}/${kind}/${id}`, { decision: 'approve', seen, revision }, 200)
}
const ask = (question: string): Promise<AskedAcross> =>
  askAcross(x.env, { orgId: x.A, id: Bun.randomUUIDv7(), userId: x.P.editor.userId, workspaceId: null, sessionId: null, title: 'A question', question }, new AbortController().signal)

/** How many questions stand in the record of a system, the small ones among them. */
const recorded = async (system: DataApp): Promise<number> => (await x.w.t.admin<Array<{ n: number }>>`select count(*)::int as n from data_questions where connection_name = ${system}`)[0]!.n
/** What is only known of an app, or only of a table that somebody fills, is not compared. */
const saidOf = ({ answer }: AskedAcross, id: string): string[] =>
  answer!.notes.filter((note) => !/ was asked (?:once|\d+ times) and gave |^The newest |^No row of .+ in the last 12 months, /.test(note)).map((note) => note.replaceAll(` ${id}"`, '"'))

const QUESTIONS: ReadonlyArray<readonly [about: string, sql: string, says: RegExp | null]> = [
  ['credit notes without a minus', `select sum(amount) as turnover from "paper-S" where scenario = 'Actual'`, /without a minus, whatever "Kind of document" of "Paper" says: "Invoice" 16 and "Credit note" 8\.$/],
  ['the plan beside what came', `select sum(amount) as turnover from "paper-S" where document_type = 'Invoice'`, /over every "Scenario" of "Paper", and the same can be in it more than once: "Actual" 16 and "Budget" 8\.$/],
  ['both, a line for each customer', `select customer, sum(amount) as turnover from "paper-S" group by customer`, /"Actual" 24 and "Budget" 8\.$/],
  ['a line for each month, and none of them mixes them', `select date_trunc('month', issued_on) as month, sum(amount) as turnover from "paper-S" group by month order by month`, null],
  ['neither, when the question chooses', `select sum(amount) as turnover from "paper-S" where document_type = 'Invoice' and scenario = 'Actual'`, null],
  ['two customers with one name', `select c.name, sum(p.amount) as turnover from "paper-S" p join "customer-S" c on c.number = p.customer where p.scenario = 'Actual' and p.document_type = 'Invoice' group by c.name`, /the same for several of them, "Lumen" 2, and/],
  ['"n/a" for a phone number', `select count(*) as n from "customer-S" where phone is not null`, /only fill an empty field, "n\/a" 2, and/],
]
const on = (sql: string, id: string): string => sql.replaceAll('-S"', `-${id}"`)
describe.each(DATA_APPS.map((system) => [system] as const))('%s', (system) => {
  test.each(QUESTIONS)('%s: the answer says the same as over a database', async (_, sql, says) => {
    const [there, here] = [await ask(on(sql, system)), await ask(on(sql, 'db'))]
    expect([there.question.state, there.question.message, here.question.state]).toEqual(['ok', null, 'ok'])
    // one of them gives a number of its own to each customer
    if (!sql.startsWith('select customer')) expect(there.answer!.rows.map((row) => row.map(String))).toEqual(here.answer!.rows.map((row) => row.map(String)))
    expect(saidOf(there, system)).toEqual(saidOf(here, 'db'))
    expect(saidOf(there, system).filter((note) => says?.test(note))).toHaveLength(says === null ? 0 : 1)
  })
  test('"invoice" beside "Invoice": who takes both for the same is not asked about it', async () => {
    const sql = `select count(*) as n from "paper-S" where document_type = 'invoice'`
    const before = await recorded(system)
    const { answer } = await ask(on(sql, system))
    if (system === 'sap') return expect([answer!.rows, saidOf({ answer } as AskedAcross, system)]).toEqual([[['0']], saidOf(await ask(on(sql, 'db')), 'db')])
    expect([answer!.rows, (await recorded(system)) - before]).toEqual([[['24']], 1])
  })
  test('the small ones take at most half of what one question may, and none when the day has few left', async () => {
    const connection = async () => (await x.call(x.P.admin, 'GET', x.at(), undefined, 200)).items.find(({ name }: { name: string }) => name === system)
    const { id, calls } = await connection()
    const sql = on(QUESTIONS[2]![1], system)
    const askedNow = async () => {
      const before = await recorded(system)
      const found = await ask(sql)
      expect([found.question.state, found.question.message]).toEqual(['ok', null])
      return { said: saidOf(found, system).filter((note) => QUESTIONS[2]![2]!.test(note)).length, asked: (await recorded(system)) - before, took: found.question.parts[0]!.calls! }
    }
    const { said, asked, took } = await askedNow()
    expect([said, asked > 2, took >= 1]).toEqual([1, true, true])
    try {
      // the small ones have three calls, and the first question after a change asks what the fields are called, too
      await x.change(id, { calls: { question: 6, day: 2_000 } })
      expect((await askedNow()).asked).toBeLessThanOrEqual(1 + 3)
      await x.change(id, { calls: { question: 20, day: (await connection()).calls.today + 22 } })
      const late = await askedNow()
      expect([late.said, late.asked]).toEqual([0, 1])
    } finally {
      await x.change(id, { calls: { question: calls.question, day: calls.day } })
    }
  })
  test('who may not see the kind of a document, or gets only some rows, hears nothing of the others, and nobody stands in the audit log as refused', async () => {
    const denied = async () => Number((await x.w.t.admin`select count(*) as n from audit_events where action = 'data.asked' and outcome = 'denied'`)[0]!.n)
    const connection = (await x.call(x.P.admin, 'GET', x.at(), undefined, 200)).items.find(({ name }: { name: string }) => name === system)
    const { schema, customers, papers, column } = named[system]
    const before = await denied()
    const notesOf = async (sql: string) => { const found = await ask(on(sql, system)); expect([found.question.state, found.question.message]).toEqual(['ok', null]); return { rows: found.answer!.rows, said: saidOf(found, system).join(' ') } }
    try {
      await x.change(connection.id, { hidden: [{ schema: null, table: null, column: column('StageName'), shown: 'nothing' }] })
      const hidden = await notesOf(QUESTIONS[0]![1])
      expect(hidden.rows).toEqual([['3120']])
      expect(hidden.said).not.toMatch(/Credit note|Invoice/)
      // two of the eight customers, each with two invoices and a credit note
      await x.change(connection.id, { hidden: [], rows: { by: 'column', tables: [{ schema, name: papers, sees: 'own', column: column('AccountId'), is: 'field', field: 'customer' }, { schema, name: customers, sees: 'own', column: column('Id'), is: 'field', field: 'customer' }] } })
      const people = `/api/v1/orgs/${x.A}/data-people`
      const { version } = (await x.call(x.P.admin, 'GET', `${people}?limit=100`, undefined, 200)).items.find(({ id }: { id: string }) => id === x.P.editor.userId)
      await x.call(x.P.admin, 'PUT', `${people}/${x.P.editor.userId}`, { expectedVersion: version, fields: { customer: [IDS[system]('Account', 0), IDS[system]('Account', 1)] } }, 200)
      const own = await notesOf(QUESTIONS[0]![1])
      expect(own.rows).toEqual([['780']])
      expect(own.said).toContain('"Invoice" 4 and "Credit note" 2.')
    } finally {
      await x.change(connection.id, { hidden: [], rows: { by: 'everyone', tables: [] } })
    }
    expect(await denied()).toBe(before)
  })
})
