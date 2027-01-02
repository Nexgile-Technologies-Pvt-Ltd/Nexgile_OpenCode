/**
 * ACR-8 (#2463), ACR-3 (#2458): one question over an ERP and a system that is no database: Salesforce, SAP, ServiceNow or Microsoft Dynamics. The same rows in one database say what is right. The
 * number of a customer is the one of the system, and the ERP writes "D-" in front of it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import type { FakeDoor } from '../../../../../../infra/dev/fake-door.ts'
import { shownRows, whole } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/compare.ts'
import { type AppConnection, behindDoors, CONNECTIONS } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { idOf as inDynamics } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/dynamics-world.ts'
import { asked, fill } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/duck.ts'
import { company, inWordsOf } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/random-questions.ts'
import { idOf as inSalesforce } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/salesforce-world.ts'
import { idOf as inServiceNow } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/servicenow-world.ts'
import { DATA_APPS, type DataApp, type DataConnection } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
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
/** As `CONNECTIONS` has it, and its eight people are called 5 to 12: a number that somebody keeps as a text. */
const IDS = { salesforce: inSalesforce, servicenow: inServiceNow, dynamics: inDynamics, sap: undefined } as const
const withNumbers = (system: DataApp) => company(3, 320, IDS[system]).map((table) => (table.name === 'Person' ? { ...table, rows: table.rows.map(([id, _, city], at) => [id!, String(at + 5), city!]) } : table))

interface AppWorld {
  made: AppConnection
  crm: DataConnection
  /** The rows of both, in one place. */
  all: DuckDBConnection
  doors: readonly FakeDoor[]
  /** What came to the doors of the system. */
  seen(): string[]
  stop(): Promise<void>
}
let x: DataWorld
let deps!: AppDeps
let erpShop: Awaited<ReturnType<typeof openShop>>
let erp: DataConnection
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
const worlds = {} as Record<DataApp, AppWorld>

beforeAll(async () => {
  [x, erpShop, apps, business] = await Promise.all([dataWorld({}, (given) => { deps = given; return companyMapHandlers(given) }), openShop(), startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
  const sql = x.w.t.admin
  await sql`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()

  for (const system of DATA_APPS) {
    const made = await CONNECTIONS[system]({ apps, business }, { time_zone: ZONE }, withNumbers(system))
    const all = await whole(made.tables, ZONE, made.ignoresCase, made.digits)
    const accounts = made.tables.find(({ name }) => name === 'Account')!
    const numbers = accounts.rows.map(([id]) => `D-${id}`)
    // three invoices for most customers, one for nobody whom the system knows
    const invoices = Array.from({ length: 100 }, (_, at): string[] => [String(at + 1), at === 50 ? 'D-unknown' : numbers[(at * 7) % 33]!, ((1_001 + at * 37) / 100).toFixed(2), `2026-${String(1 + (at % 12)).padStart(2, '0')}-15`])
    await erpShop.admin.query(`
      create table sales.debtors_${system} (customer_no text primary key, "limit" numeric(20, 2));
      create table sales.invoices_${system} (no int primary key, customer_no text, amount numeric(20, 2), sent_on date);
      grant select on sales.debtors_${system}, sales.invoices_${system} to ${erpShop.reader}`)
    await erpShop.admin.query(`insert into sales.debtors_${system} select no, 1000 from unnest($1::text[]) no`, [numbers])
    await erpShop.admin.query(`insert into sales.invoices_${system} select * from unnest($1::int[], $2::text[], $3::numeric[], $4::date[])`, [0, 1, 2, 3].map((at) => invoices.map((row) => row[at])))
    await fill(all, { name: 'Invoice', columns: [{ name: 'no', type: 'INTEGER' }, { name: 'customer', type: 'VARCHAR' }, { name: 'amount', type: 'DECIMAL(20, 2)' }, { name: 'sent_on', type: 'DATE' }], rows: invoices.map(([no, customer, ...more]) => [no!, customer!.slice(2), ...more]) })

    const { settings, doors, stop } = behindDoors(made)
    const { connection: { id } } = await x.call(x.P.admin, 'POST', x.at(), bodyOf({ settings, password: made.password }, system), 201)
    await x.work()
    if ((await x.get(id)).state === 'confirm') { await x.change(id, { confirmsReading: true }); await x.work() }
    const [{ schema }] = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)).items
    const crm = await x.change(id, { seen: { schemas: [schema], tables: [] }, hidden: [{ schema: null, table: null, column: inWordsOf('Revenue', made.names), shown: 'nothing' }] })
    worlds[system] = { made, crm, all, doors, seen: () => doors.flatMap(({ seen }) => seen), stop }
  }
  await erpShop.admin.query('analyze')
  erp = await x.connected(erpShop.body({ name: 'ERP' }))
  await takeInWhatIsNew(sourcesEnv(deps))
  for (const system of DATA_APPS) for (const [key, content] of Object.entries(entriesOf(system))) await write(key, content)
}, 240_000)
afterAll(async () => {
  await x?.close()
  await Promise.all([...Object.values(worlds).map(({ stop }) => stop()), erpShop?.close(), apps?.stop(), business?.stop()])
}, 60_000)

/** What the company map says: where each of them lies, and that the customer of one is the debtor of the other. */
function entriesOf(system: DataApp): Record<string, Record<string, unknown>> {
  const { made: { names }, crm } = worlds[system]
  const column = (name: string) => ({ column: inWordsOf(name, names) })
  const text = (name?: string) => ({ type: 'string', description: 'A text.', ...may('show', 'group', 'join'), ...(name !== undefined && column(name)) })
  const amount = { type: 'string', format: 'decimal', currency: 'EUR', description: 'With tax.', ...may('show', 'add_up') }
  const day = { type: 'string', format: 'date', description: 'A day.', ...may('show', 'group') }
  const lies = (connection: string) => ({ connection, time_zone: ZONE, rows: [{ who: 'role:sales', all: true }] })
  const schema = crm.seen.schemas[0]!
  return {
    [`object/account-${system}`]: { title: 'Account', table: `${schema}.${inWordsOf('Account', names)}`, key: ['number'], questions: lies(system), fields: { number: text('Id'), name: text('Name'), region: text('Region__c'), revenue: { ...amount, ...may('show', 'group', 'add_up'), ...column('Revenue') } } },
    [`object/deal-${system}`]: { title: 'Deal', table: `${schema}.${inWordsOf('Opportunity', names)}`, key: ['number'], questions: lies(system), fields: { number: text('Id'), account: text('AccountId'), stage: text('StageName'), worth: { ...amount, ...column('Amount') }, closes: { ...day, ...column('CloseDate') } } },
    [`object/person-${system}`]: { title: 'Person', table: `${schema}.${inWordsOf('Person', names)}`, key: ['number'], questions: lies(system), fields: { number: text('Id'), name: text('Name') } },
    [`object/debtor-${system}`]: { title: 'Debtor', table: `sales.debtors_${system}`, key: ['customer_no'], questions: lies('erp'), fields: { customer_no: text(), limit: amount } },
    [`object/invoice-${system}`]: { title: 'Invoice', table: `sales.invoices_${system}`, key: ['no'], questions: lies('erp'), fields: { no: { type: 'integer', description: 'Its number.', ...may('show', 'group') }, customer_no: text(), amount, sent_on: day } },
    [`thing/customer-${system}`]: { title: 'Customer', in: { [system]: { object: `account-${system}`, key: 'number' }, erp: { object: `debtor-${system}`, key: 'customer_no', strip: 'D-' } }, leading: system, leads: {} },
    [`link/deal-${system}`]: { title: 'is with', from: { object: `deal-${system}`, fields: ['account'] }, to: { object: `account-${system}`, fields: ['number'] }, many: 'from' },
    [`link/invoice-${system}`]: { title: 'is for', from: { object: `invoice-${system}`, fields: ['customer_no'] }, to: { object: `debtor-${system}`, fields: ['customer_no'] }, many: 'from' },
  }
}
async function write(key: string, content: Record<string, unknown>): Promise<void> {
  const [kind, id] = key.split('/')
  const at = `/api/v1/orgs/${x.A}/company-map/entries`
  await x.call(x.P.editor, 'POST', at, { kind, content: { id, ...HEAD, ...content } }, 201)
  const { digest: seen, revision } = await x.call(x.P.admin, 'GET', `${at}/${key}`, undefined, 200)
  await x.call(x.P.admin, 'POST', `${at}/${key}`, { decision: 'approve', seen, revision }, 200)
}
const ask = (question: string, who: Person = x.P.editor): Promise<AskedAcross> =>
  askAcross(x.env, { orgId: x.A, id: Bun.randomUUIDv7(), userId: who.userId, workspaceId: null, sessionId: null, title: 'A question over two sources', question }, new AbortController().signal)

/** Each in the words of the map, and as it would be asked if all rows were in one database. */
const QUESTIONS: ReadonlyArray<readonly [about: string, map: (system: DataApp) => string, whole: string]> = [
  ['a sum by a field of the other source', (s) => `select c.region, sum(i.amount) as turnover from "invoice-${s}" i join "customer-${s}" c on c.customer_no = i.customer_no group by c.region`, 'select min(c.Region__c), sum(i.amount) from Invoice i join Account c on c.Id = i.customer group by lower(c.Region__c)'],
  [
    'a sum of those of whom the system says something', (s) => `select sum(i.amount) as turnover from "invoice-${s}" i join "customer-${s}" c on c.customer_no = i.customer_no where exists (select 1 from "deal-${s}" d where d.account = c.number and d.stage = 'Won')`,
    "select sum(i.amount) from Invoice i join Account c on c.Id = i.customer where exists (select 1 from Opportunity d where d.AccountId = c.Id and d.StageName = 'Won')",
  ],
  [
    'a list with a name of one and a number of the other', (s) => `select i.no, c.name, i.amount from "invoice-${s}" i join "customer-${s}" c on c.customer_no = i.customer_no where i.sent_on >= '2026-10-01' order by i.no`,
    "select i.no, c.Name, i.amount from Invoice i join Account c on c.Id = i.customer where i.sent_on >= DATE '2026-10-01' order by i.no",
  ],
  ['only the system', (s) => `select count(*) as n, sum(d.worth) as worth from "deal-${s}" d where d.closes >= '2026-06-30'`, "select count(*), sum(Amount) from Opportunity where CloseDate >= DATE '2026-06-30'"],
]

describe.each(DATA_APPS.map((system) => [system] as const))('%s and the ERP', (system) => {
  test.each(QUESTIONS)('%s: the same as over one database with all rows', async (_, map, same) => {
    const { all, made, seen } = worlds[system]
    const before = seen().length
    const { question, answer } = await ask(map(system))
    expect([question.state, question.message]).toEqual(['ok', null])
    expect(seen().length).toBeGreaterThan(before)
    const inOrder = / order by /.test(same)
    // "Berlin" and "BERLIN" are one line. In most of these systems they are one region anyway, and where they are not the answer says that they were put together
    const isByRegion = / group by /.test(same)
    const ignoresCase = made.ignoresCase || isByRegion
    expect(shownRows(answer!.rows, ignoresCase, inOrder)).toEqual(shownRows((await asked(all, same)).rows, ignoresCase, inOrder))
    expect(answer!.notes.filter((note) => note.endsWith('such as "Berlin" and "BERLIN", and each of them is in one line with the others here.'))).toHaveLength(isByRegion && !made.ignoresCase ? 1 : 0)
  }, 60_000)

  test.each([1, 2, 3, 4, 5, 6, 7])('the first %d regions are those of the whole list: what is written in two ways counts together, and nothing of the others is in a line without a name', async (most) => {
    const { all } = worlds[system]
    for (const [asks, same] of [
      [`select c.region, sum(i.amount) as turnover from "invoice-${system}" i join "customer-${system}" c on c.customer_no = i.customer_no group by c.region order by turnover desc limit ${most}`, 'select min(c.Region__c), sum(i.amount) as n from Invoice i join Account c on c.Id = i.customer group by lower(c.Region__c)'],
      [`select a.region, count(*) as customers from "account-${system}" a group by a.region order by customers desc, a.region limit ${most}`, 'select min(Region__c), count(*) as n from Account group by lower(Region__c)'],
    ] as const) {
      const { question, answer } = await ask(asks)
      expect([question.state, question.message]).toEqual(['ok', null])
      const lines = (await asked(all, `${same} order by n desc, lower(min(${same.includes('c.Region__c') ? 'c.' : ''}Region__c)) nulls last limit ${most}`)).rows
      expect([asks, shownRows(answer!.rows, true, true)]).toEqual([asks, shownRows(lines, true, true)])
    }
  }, 60_000)

  test('numbers that it keeps as texts: nobody is told that 9, 8 and 7 are the highest of 12 (#2561)', async () => {
    const cut = await ask(`select p.name from "person-${system}" p order by p.name desc limit 3`)
    expect([cut.question.state, cut.question.reason, cut.question.message]).toEqual(['refused', 'not_possible', expect.stringContaining('"name" of "Person" holds numbers, and the source keeps them as texts.')])
    expect((await ask(`select p.name from "person-${system}" p order by p.name desc`)).answer!.rows).toEqual(['12', '11', '10', '9', '8', '7', '6', '5'].map((name) => [name]))
  })

  test('the calls stand in the record, at most 20 for each question to the system, and no key and no row', async () => {
    const { question, answer } = await ask(QUESTIONS[0]![1](system))
    const sent = (await x.w.t.admin`select connection_name as name, state, calls, statement from data_questions where across_id = ${question.id} order by asked_at`) as unknown as Array<{ name: string; state: string; calls: number | null; statement: string }>
    const [ours, theirs] = [sent.filter(({ name }) => name === system), sent.filter(({ name }) => name === 'ERP')]
    expect([ours.length > 0, theirs.length > 0, sent.every(({ state }) => state === 'ok')]).toEqual([true, true, true])
    for (const { calls } of ours) { expect(calls).toBeGreaterThan(0); expect(calls).toBeLessThanOrEqual(20) }
    expect(theirs.map(({ calls }) => calls)).toEqual(theirs.map(() => null))
    expect(question.parts.flatMap(({ name, calls }) => (name === system ? [calls!] : [])).reduce((sum, calls) => sum + calls, 0)).toBe(ours.reduce((sum, { calls }) => sum + calls!, 0))
    const kept = JSON.stringify([sent, question])
    for (const [turnover] of answer!.rows.map((row) => row.slice(1))) expect(kept).not.toContain(`"${turnover}"`)
    for (const [id] of worlds[system].made.tables.find(({ name }) => name === 'Account')!.rows.slice(0, 33)) expect(kept).not.toContain(`'${id}'`)
  })

  test('a hidden field is not there, in a list, a sum and a condition, and the ERP is not asked either', async () => {
    const before = worlds[system].seen().length
    const turnover = `from "invoice-${system}" i join "customer-${system}" c on c.customer_no = i.customer_no`
    for (const question of [`select c.name, c.revenue ${turnover}`, `select c.revenue, sum(i.amount) as a ${turnover} group by c.revenue`, `select sum(c.revenue) as r from "customer-${system}" c`, `select sum(i.amount) as a ${turnover} where c.revenue > 5`]) {
      const { question: { id, state, message }, answer } = await ask(question)
      expect([answer, state]).toEqual([null, 'refused'])
      expect(message).toContain(`"${inWordsOf('Revenue', worlds[system].made.names)}" of ${inWordsOf('Account', worlds[system].made.names)} is hidden`)
      // at most the refusal itself stands in the record
      const sent = (await x.w.t.admin`select connection_name as name, state from data_questions where across_id = ${id}`) as unknown as Array<{ name: string; state: string }>
      expect(sent.filter((one) => one.name !== system || one.state !== 'refused')).toEqual([])
    }
    expect(worlds[system].seen()).toHaveLength(before)
  })

  test('for whoever may not ask the system its objects are not there, and the message is the one for a name that nobody ever wrote', async () => {
    const question = `select sum(i.amount) as a from "invoice-${system}" i join "account-${system}" c on c.number = i.customer_no`
    const before = worlds[system].seen().length
    await x.change(worlds[system].crm.id, { audience: { of: 'people', people: [x.P.admin.userId] } })
    try {
      const [{ question: closed, answer }, { question: unknown }] = [await ask(question), await ask(question.replace(`account-${system}`, `nobody-${system}`))]
      expect([answer, closed.state]).toEqual([null, 'refused'])
      expect(closed.message!.replaceAll(`"account-${system}"`, `"nobody-${system}"`)).toBe(unknown.message!)
      expect((await ask(QUESTIONS[0]![1](system))).answer).toBeNull()
      expect(worlds[system].seen()).toHaveLength(before)
      expect((await ask(QUESTIONS[0]![1](system), x.P.admin)).answer).not.toBeNull()
    } finally {
      await x.change(worlds[system].crm.id, { audience: { of: 'everyone', people: [] } })
    }
  })
})

/** From now on, the question with this number to the system waits for longer than a small one beside an answer may take. Gives what ends it. */
function lateAt({ doors, seen }: AppWorld, at: number): () => void {
  const from = seen().length
  for (const door of doors) Object.defineProperty(door, 'waitMs', { configurable: true, get: () => (seen().length - from === at ? 6_000 : 0) })
  return () => { for (const door of doors) Object.defineProperty(door, 'waitMs', { configurable: true, writable: true, value: 0 }) }
}
test('all values of the column come too late: each way of writing keeps its own line, the answer says so, and nothing is in a line without a name', async () => {
  const { seen } = worlds.sap
  const asks = 'select a.region, count(*) as customers from "account-sap" a group by a.region order by a.region limit 4'
  // the first question reads what the tables look like, too
  await ask(asks)
  const from = seen().length
  const soon = await ask(asks)
  // the list, all values of its column, and the list once more
  const ends = lateAt(worlds.sap, (seen().length - from - 1) / 2 + 1)
  try {
    const { answer } = await ask(asks)
    expect(soon.answer!.rows.map(([region]) => region)).toEqual(['100%', 'Berlin', 'Bern', 'C:\\Ulm\\'])
    expect(answer!.rows.map(([region]) => region)).toEqual(['100%', 'BERLIN', 'Berlin', 'Bern'])
    expect(Number(answer!.rows[1]![1]) + Number(answer!.rows[2]![1])).toBe(Number(soon.answer!.rows[1]![1]))
    expect(answer!.notes.filter((note) => note.endsWith('such as "Berlin" and "BERLIN", and each of them has a line of its own here.'))).toHaveLength(1)
  } finally {
    ends()
  }
}, 60_000)

test('nobody can look whether a text holds numbers: the first lines stay as they came, and the answer says so', async () => {
  const { seen } = worlds.sap
  const asks = 'select p.name from "person-sap" p order by p.name desc limit 3'
  await ask(asks)
  const from = seen().length
  await ask(asks)
  // the list, and all values of its column
  const ends = lateAt(worlds.sap, (seen().length - from) / 2 + 1)
  try {
    const { question, answer } = await ask(asks)
    expect([question.state, answer?.rows]).toEqual(['ok', [['9'], ['8'], ['7']]])
    expect(answer!.notes).toContain('"name" of "Person" is sorted as a text here, and nobody could look whether it holds numbers. As texts, "9" comes after "10", so other lines can be the first ones.')
  } finally {
    ends()
  }
}, 60_000)

test('the system gives no answer: there is no number, and the sentence names it', async () => {
  const { salesforce } = worlds
  const turnover = QUESTIONS[0]![1]('salesforce')
  await salesforce.stop()
  const { question, answer } = await ask(turnover)
  expect([answer, question.state]).toEqual([null, 'failed'])
  expect(question.message).toContain('salesforce')
}, 60_000)
