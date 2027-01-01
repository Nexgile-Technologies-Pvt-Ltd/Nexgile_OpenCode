/**
 * ACR-8 (#2463): Salesforce, SAP, ServiceNow and Microsoft Dynamics as connections that a chat can ask, over the routes of the platform. Each is a made-up one with the same small company
 * (`packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts`), and a database with the same rows says what is right. What each of them answers in its corners is tested beside its reader.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DuckDBConnection } from '@duckdb/node-api'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { FakeDoor } from '../../../../../infra/dev/fake-door.ts'
import { shownRows, whole } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/compare.ts'
import { behindDoors, type AppConnection, CONNECTIONS } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { asked } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/duck.ts'
import { inWordsOf } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/random-questions.ts'
import { DATA_APPS, type DataApp, type DataConnection, type DataConnectionBody } from '@nexgile/platform-client'
import { RunnerData, RunnerDataLine } from '@nexgile/platform-client/internal'
import { MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld } from './data-world.ts'
import { bodyOf } from './systems-tests.ts'

const ZONE = 'Europe/Berlin'
let x: DataWorld
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
beforeAll(async () => {
  [x, apps, business] = await Promise.all([dataWorld(), startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
  await mapIsOn(true)
}, 120_000)
afterAll(async () => {
  await x?.close()
  await Promise.all([apps?.stop(), business?.stop()])
}, 60_000)

async function mapIsOn(isOn: boolean): Promise<void> {
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
}

interface AppWorld {
  made: AppConnection
  doors: FakeDoor[]
  all: DuckDBConnection
  body: DataConnectionBody
  /** A name or a statement in the words of the system. */
  said(sql: string): string
  stop(): Promise<void>
}
async function open(system: DataApp): Promise<AppWorld> {
  const made = await CONNECTIONS[system]({ apps, business }, { time_zone: ZONE })
  const { settings, doors, stop } = behindDoors(made)
  return {
    made, doors, all: await whole(made.tables, ZONE, made.ignoresCase, made.digits), body: bodyOf({ settings, password: made.password }, `${system} of sales`), stop,
    said: (sql) => inWordsOf(sql, made.names),
  }
}
/** Where its doors are, for another account of it. */
const behindDoorsOf = ({ body: { settings } }: AppWorld): object => Object.fromEntries(['host', 'port', 'tls', 'sign_in_url'].flatMap((name) => (settings[name] === undefined ? [] : [[name, settings[name]]])))
/** Made, checked, looked at where the system does not say what its account may change, and with everything to be seen but the income of a client. */
async function connected({ body, said }: AppWorld, name = body.name): Promise<DataConnection> {
  const { connection } = await x.call(x.P.admin, 'POST', x.at(), { ...body, name }, 201)
  await x.work()
  if ((await x.get(connection.id)).state === 'confirm') {
    await x.change(connection.id, { confirmsReading: true })
    await x.work()
  }
  const { catalogue } = await x.get(connection.id)
  expect(catalogue!.tables).toBeGreaterThanOrEqual(3)
  const [{ schema }] = (await x.call(x.P.admin, 'GET', `${x.at(connection.id)}/tables?limit=100`, undefined, 200)).items
  return x.change(connection.id, { seen: { schemas: [schema], tables: [] }, hidden: [{ schema: null, table: null, column: said('Revenue'), shown: 'nothing' }] })
}
const asksIn = (doors: readonly FakeDoor[]): string[] => doors.flatMap(({ seen }) => seen)
const callsAt = (doors: readonly FakeDoor[]): number => asksIn(doors).filter((one) => !/token/.test(one)).length
const usedToday = async (id: string): Promise<number> => (await x.get(id)).calls!.today!

const QUESTIONS = [
  'select count(*) from Opportunity',
  'select StageName, count(*) as n, sum(Amount) as worth from Opportunity where CloseDate >= DATE \'2026-02-01\' group by StageName',
  'select a.Region__c, sum(d.Amount) from Opportunity d join Account a on a.Id = d.AccountId group by a.Region__c',
  'select Name, Amount from Opportunity where Amount > 500 order by Amount desc nulls last, Name limit 7',
  'select count(*) from Opportunity where cast(CreatedDate as date) between DATE \'2026-06-01\' and DATE \'2026-06-30\'',
  'select count(*) from Account a where not exists (select 1 from Opportunity d where d.AccountId = a.Id)',
  'select min(Amount), max(Amount), count(Amount) from Opportunity where StageName = \'Won\'',
  'select count(distinct AccountId) from Opportunity where Amount is not null',
]

describe.each(DATA_APPS.map((system) => [system] as const))('%s', (system) => {
  let world: AppWorld
  let sales: DataConnection
  beforeAll(async () => {
    world = await open(system)
    sales = await connected(world)
  }, 60_000)
  afterAll(async () => world?.stop())

  test('is checked, its objects are its tables, and its secret is in no answer', async () => {
    expect(sales.proof!.steps.map(({ name, state }) => [name, state])).toEqual([['reached', 'yes'], ['certificate', 'not_tested'], ['sign_in', 'yes'], ['can_read', 'yes'], ['no_write', system === 'sap' ? 'not_tested' : 'yes']])
    expect([sales.state, sales.proof!.onlyReads, sales.confirmed === null, sales.calls]).toEqual(['ready', system !== 'sap', system !== 'sap', { question: 20, day: 2_000, today: expect.any(Number) }])
    const { items } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/tables?limit=100`, undefined, 200)
    expect((items as Array<{ name: string }>).map(({ name }) => name)).toEqual(expect.arrayContaining(['Account', 'Opportunity', 'Person'].map(world.said)))
    const { text } = await x.api.call(x.P.admin, 'GET', x.at(sales.id))
    for (const value of Object.values(world.body.secret)) expect(text).not.toContain(value)
    // for whoever only asks: the limits, and not how much the others have used
    const theirs = await x.get(sales.id, x.P.editor)
    expect([theirs.calls, theirs.confirmed, theirs.settings]).toEqual([{ question: 20, day: 2_000, today: null }, null, null])
  })

  test('gives the answers of a database with the same rows, and the record says how many calls each took', async () => {
    // whoever asks first after a while opens the connection too, and its rights are looked at with that
    expect((await x.ask(sales.id, 'select 1')).state).toBe('ok')
    for (const sql of QUESTIONS) {
      const expected = await asked(world.all, sql)
      const seen = callsAt(world.doors)
      const before = await usedToday(sales.id)
      const { answer, ...question } = await x.ask(sales.id, world.said(sql))
      expect([sql, question.state, question.message]).toEqual([sql, 'ok', null])
      expect([sql, ...shownRows(answer!.rows, world.made.ignoresCase, false)]).toEqual([sql, ...shownRows(expected.rows, world.made.ignoresCase, false)])
      // what the made-up one was asked for it is what the record says and what the day has lost
      const calls = callsAt(world.doors) - seen
      expect([sql, question.calls, (await usedToday(sales.id)) - before]).toEqual([sql, calls, calls])
      expect(calls).toBeGreaterThan(0)
      expect(calls).toBeLessThanOrEqual(20)
    }
    const { items } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions?limit=100`, undefined, 200)
    expect(items.length).toBeGreaterThanOrEqual(QUESTIONS.length)
  }, 60_000)

  test('shows a hidden field in no way: not in a filter, a sum, an order, a join or the words of a mistake', async () => {
    const revenue = world.said('Revenue')
    const rows = world.made.tables.find(({ name }) => name === 'Account')!
    const at = rows.fields.findIndex(({ name }) => name === 'Revenue')
    const values = rows.rows.flatMap((row) => (row[at] !== null && Math.abs(Number(row[at])) > 100 ? [String(row[at])] : []))
    expect(values.length).toBeGreaterThan(20)
    const ways = [
      `select Revenue from Account`, `select sum(Revenue) from Account`, `select max(a.Revenue) from Account a`, `select count(*) from Account where Revenue > 1000`, `select Name from Account order by Revenue desc`, `select Name from Account where Id in (select Id from Account where Revenue > 0)`,
      `select a.Name from Account a join Account b on a.Revenue = b.Revenue`, `select case when Revenue > 1000 then 'big' end from Account`, `select cast(Revenue as date) from Account`, `select x from (select Revenue as x from Account) y`, `select "${revenue}" from Account`, `select ${revenue.toUpperCase()} from Account`,
      `select a from Account a`, `select to_json(a) from Account a`, `select columns('.*') from Account`, `select * replace (Revenue as Name) from Account`, `select count(*) from Account group by Revenue`, `select row_number() over (order by Revenue) from Account`, `select * from Account a natural join Account b`, `select Account.Revenue from Account`,
      `select 1 / (Revenue - Revenue) from Account`, `select error(Revenue) from Account`, `select * from Account`, `select * from (select * from Account) x`, `with a as (select * from Account) select * from a`,
    ].map(world.said)
    const states: Record<string, number> = {}
    for (const statement of ways) {
      const { answer, state, reason, message } = await x.ask(sales.id, statement, x.P.owner)
      const text = JSON.stringify([answer?.rows, message])
      expect([statement, values.filter((value) => text.includes(`"${value}"`) || text.includes(`"${Number(value)}`))]).toEqual([statement, []])
      states[state === 'ok' ? 'ok' : reason!] = (states[state === 'ok' ? 'ok' : reason!] ?? 0) + 1
      if (answer) expect(answer.columns.map(({ name }) => name.toLowerCase())).not.toContain(revenue.toLowerCase())
    }
    expect(states.hidden_column).toBeGreaterThan(14)
    expect(states.ok).toBeGreaterThan(1)
    expect(states.database ?? 0).toBe(0)
  }, 60_000)

  test('never changes anything: a statement that would is refused, and the system was only asked with GET', async () => {
    for (const statement of ['delete from Opportunity', 'update Opportunity set Amount = 0', "insert into Opportunity (Id) values ('x')", 'drop table Opportunity', 'select 1; delete from Opportunity', "copy Opportunity to '/tmp/x'", "select * from read_text('/etc/hostname')", "attach '/tmp/x' as y"]) {
      const { state, calls } = await x.ask(sales.id, world.said(statement))
      expect([statement, state, calls]).toEqual([statement, 'refused', 0])
    }
    expect(asksIn(world.doors).filter((one) => !one.startsWith('GET ') && !/^POST [^ ]*token/.test(one))).toEqual([])
  })

  test('asks no more calls than a question may take, and says so before a record is read', async () => {
    await x.change(sales.id, { calls: { question: 1, day: 2_000 } })
    const { state, reason, message, calls, answer } = await x.ask(sales.id, world.said('select Name, Amount from Opportunity'))
    expect([state, reason, answer]).toEqual(['over_limit', 'calls', null])
    expect(message).toMatch(/^This question needs (?:2 calls to .+ It was not asked\.|more than 1 call to .+\.) The connection allows 1 call for one question, /)
    expect(calls).toBeLessThanOrEqual(1)
    const { estimate } = await x.call(x.P.editor, 'POST', `${x.at(sales.id)}/estimates`, { statement: world.said('select Name, Amount from Opportunity where Amount > 1') }, 200)
    expect(estimate.reason).toBe('calls')
    await x.change(sales.id, { calls: { question: 20, day: 2_000 } })
    const again = (await x.call(x.P.editor, 'POST', `${x.at(sales.id)}/estimates`, { statement: world.said('select Name, Amount from Opportunity') }, 200)).estimate
    expect([again.reason, again.calls > 1]).toEqual([null, true])
  })

  test('with a wrong secret says that the account was refused, and not with which one', async () => {
    const [name] = Object.keys(world.body.secret) as [string]
    const { connection } = await x.call(x.P.admin, 'POST', x.at(), { ...world.body, name: `${system} refused`, secret: { ...world.body.secret, [name]: 'not-the-one' } }, 201)
    await x.work()
    const { state, proof } = await x.get(connection.id)
    expect([state, proof!.steps.find((step) => step.state === 'no')?.name]).toEqual(['failing', 'sign_in'])
    expect(JSON.stringify(proof)).not.toContain('not-the-one')
  })

  test('an account that may write closes the connection', async () => {
    if (system === 'sap') return
    const other = await open(system)
    try {
      const { settings, password } = { ...other.made, ...(await other.made.mayWrite!()) }
      const body = bodyOf({ settings: { ...settings, ...(behindDoorsOf(other)) }, password }, `${system} that writes`)
      const { connection } = await x.call(x.P.admin, 'POST', x.at(), body, 201)
      await x.work()
      const { state, proof, confirmed } = await x.get(connection.id)
      expect([state, proof!.onlyReads, proof!.steps.at(-1)!.state, confirmed]).toEqual(['failing', false, 'no', null])
      expect((await x.ask(connection.id, 'select 1', x.P.admin)).reason).toBe('not_ready')
      // nobody can talk it away
      const no = await x.call(x.P.admin, 'PATCH', x.at(connection.id), { expectedVersion: (await x.get(connection.id)).version, confirmsReading: true }, 409)
      expect(no.error.details.reason).toBe('nothing_to_confirm')
    } finally {
      await other.stop()
    }
  })

  test('with the company map switched off it is not there, is not asked and is not checked; what was made is kept', async () => {
    const workspace = await x.workspace()
    const runner = x.runner(workspace)
    const databases = async () => RunnerData.parse(await (await runner('data', { personId: x.P.editor.userId, what: 'list' })).json()).databases.map(({ name }) => name)
    expect(await databases()).toContain(sales.name)
    await mapIsOn(false)
    try {
      expect((await x.call(x.P.admin, 'GET', x.at(), undefined, 200)).items.map(({ id }: DataConnection) => id)).not.toContain(sales.id)
      const seen = asksIn(world.doors).length
      for (const [method, path, body] of [
        ['GET', '', undefined], ['GET', '/tables', undefined], ['GET', '/questions', undefined], ['POST', '/check', undefined], ['DELETE', '', undefined], ['PATCH', '', { expectedVersion: sales.version, about: 'x' }],
        ['POST', '/questions', { title: 'x', statement: 'select 1' }], ['POST', '/estimates', { statement: 'select 1' }],
      ] as const) expect([method, path, (await x.api.call(x.P.admin, method, `${x.at(sales.id)}${path}`, body)).status]).toEqual([method, path, 404])
      const made = await x.call(x.P.admin, 'POST', x.at(), { ...world.body, name: 'one more' }, 403)
      expect(made.error.details.flag).toBe(MAP_FLAG)
      expect(await databases()).not.toContain(sales.name)
      const lines = (await (await runner('data/ask', { personId: x.P.editor.userId, id: Bun.randomUUIDv7(), sessionId: 'ses_1', connection: sales.name, statement: 'select 1', isEstimate: false })).text()).trim().split('\n').map((line) => RunnerDataLine.parse(JSON.parse(line)))
      expect(lines.at(-1)).toEqual({ line: 'no', why: 'no_connection' })
      await x.w.t.admin`update data_connections set next_check_at = now() - interval '1 day' where id = ${sales.id}`
      await x.due()
      expect([await x.work(), asksIn(world.doors).length]).toEqual([0, seen])
    } finally {
      await mapIsOn(true)
    }
    await x.due()
    expect(await x.work()).toBe(1)
    expect((await x.get(sales.id)).state).toBe('ready')
  })
})
