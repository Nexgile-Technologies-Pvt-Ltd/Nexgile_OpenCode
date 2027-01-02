/**
 * A company replaces one of its systems (#2481): the same CRM on another server, and another CRM in the place of the old one, with other tables, other columns, other numbers of customers and other
 * words for the state of a complaint. What goes on goes on by itself, and everything else says why it gives no answer. No number is made half of the old system and half of the new one.
 */
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'
import { type GotByModel, type ModelSays, ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { countWords } from '../../watch/count-words.ts'
import { watchEnv } from '../../watch/env.ts'
import { COUNT_JOB, lookAfterRead, lookAtWhatIsDue, orderCounts } from '../../watch/jobs.ts'
import { accountNo, type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, CUSTOMERS, regionOf } from './across-world.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
const ALL = Array.from({ length: CUSTOMERS }, (_, at) => at + 1)
const OPEN = COMPLAINTS.filter(({ state }) => state === 'open').length
type Shop = Awaited<ReturnType<typeof openShop>>
let a: AcrossWorld
let there: Shop
/** By region, as the old CRM and the ERP say it. */
let turnover: (string | null)[][] | (string | null)[]
const model = new ScriptedChat()

beforeEach(async () => {
  a = await acrossWorld()
  there = await openShop()
  await a.write('number/open-complaints', { title: 'Open complaints', object: 'complaint', formula: 'count()', where: 'state == "open"' })
  await a.approve('number/open-complaints')
  await look()
  await minute()
  turnover = await asked(BY_REGION)
  expect(turnover).toHaveLength(2)
}, 60_000)
afterEach(async () => { await a?.close(); await there?.close() }, 60_000)
afterAll(() => model.close())

/** The same customers and complaints in another database. */
async function fill({ accounts, complaints, no, state }: { accounts: string; complaints: string; no: (n: number) => string; state: (word: string) => string }): Promise<void> {
  const { admin, reader } = there
  await admin.query(`create schema if not exists ${accounts.split('.')[0]}; create table ${accounts}; create table ${complaints}; grant usage on schema ${accounts.split('.')[0]} to ${reader}`)
  const [people, cases] = [accounts, complaints].map((one) => one.split(' ')[0]!)
  await admin.query(`grant select on ${people}, ${cases} to ${reader}`)
  await admin.query(`insert into ${people} select * from unnest($1::text[], $2::text[], $3::text[], $4::text[])`, [ALL.map(no), ALL.map((n) => `Customer ${n}`), ALL.map(regionOf), ALL.map((n) => `c${n}@shop.test`)])
  await admin.query(`insert into ${cases} select * from unnest($1::int[], $2::text[], $3::text[])`, [COMPLAINTS.map((_, at) => at + 1), COMPLAINTS.map(({ customer }) => no(customer)), COMPLAINTS.map((one) => state(one.state))])
  await admin.query('analyze')
}
const env = () => watchEnv(a.deps)
const look = () => lookAfterRead(env(), a.x.A, a.crm.id)
const pass = async (ms: number) => {
  a.x.w.clock.now += ms
  const until = new Date(a.x.w.clock.now + 400 * DAY)
  await a.sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
}
async function minute(): Promise<void> {
  await lookAtWhatIsDue(env())
  await orderCounts(env())
  const jobs = (await a.sql`update jobs set status = 'done', finished_at = now() where kind = ${COUNT_JOB} and status = 'queued' returning payload`) as unknown as Array<{ payload: { kind: string; id: string } }>
  for (const { payload } of jobs) if (payload.kind === 'object') await countWords(env(), a.x.A, payload.id, AbortSignal.timeout(30_000))
}
const moveTo = async (shop: Shop, more: Record<string, unknown> = {}) => {
  const { settings, secret } = shop.body({ name: 'CRM' })
  await a.x.change(a.crm.id, { place: { way: 'password', settings: { ...settings, ...more }, relaySystemId: null, secret } } as never)
}
const entries = async (): Promise<Array<{ name: string; state: string; digest: string }>> => (await a.map(a.admin, 'GET', '?limit=100')).entries.map(({ kind, id, state, digest }: any) => ({ name: `${kind}/${id}`, state, digest }))
const silent = async () => (await entries()).filter(({ state }) => state !== 'approved').map(({ name }) => name).toSorted()
const changes = async () => (await a.map(a.admin, 'GET', '/source-changes')).items.flatMap((one: any) => one.changes.map((change: any) => ({ ...change, source: one.source, mark: one.mark })))
const short = async () => (await changes()).map(({ code, table, column, was, state }: any) => [code, table.name, column, ...(code === 'word' ? [was] : []), state])
const asked = async (question: string) => { const { question: { state, reason, message }, answer } = await a.ask(question); return answer ? answer.rows : [state, reason, message] }
const HOW_MANY = "select count(*) from complaint where state = 'open'"

test('the same database on another server: nothing has to be done in the map, and until Cowork has looked at it every question says so', async () => {
  await fill({ accounts: 'sales.accounts (account_no text primary key, name text, region text, email text)', complaints: 'sales.complaints (id int primary key, account_no text, state text)', no: accountNo, state: (word) => word })
  // one that the company has closed since
  await there.admin.query(`update sales.complaints set state = 'closed' where id = (select min(id) from sales.complaints where state = 'open')`)
  const before = await entries()
  // the account of the old server is not known there
  await moveTo(there, { user: 'nobody_here' })
  for (const question of [HOW_MANY, 'select open_complaints from complaint', BY_REGION]) {
    const [state, reason, message] = await asked(question) as string[]
    expect([question, state, reason]).toEqual([question, 'refused', 'part'])
    expect(message).toStartWith('"CRM" gave no answer, so there is none to the whole question.')
    expect(message).not.toMatch(/renamed|taken out/)
  }
  await a.x.work(); await look()
  const [, , refused] = await asked(HOW_MANY) as string[]
  expect(refused).toStartWith('"CRM" gave no answer, so there is none to the whole question.')
  expect([await entries(), await short()]).toEqual([before, []])

  await moveTo(there)
  await a.sql`delete from data_source_load`
  await a.x.work(); await look()
  expect(await asked(HOW_MANY)).toEqual([[String(OPEN - 1)]])
  expect(await asked('select open_complaints from complaint')).toEqual([[String(OPEN - 1)]])
  expect(await asked(BY_REGION)).toEqual(turnover)
  await pass(DAY); await minute()
  expect([await entries(), await short()]).toEqual([before, []])
}, 120_000)

/** The model names these as the new ones. */
const finds = (names: Readonly<Record<string, string>>) => (got: GotByModel): ModelSays => {
  const { columns, tables } = JSON.parse(got.talk[0]!.slice('user: '.length)) as { columns: Array<{ gone: Array<{ id: string; column: string }> }>; tables: Array<{ id: string; table: string }> }
  const gone = [...tables.map(({ id, table }) => [id, table] as const), ...columns.flatMap((one) => one.gone.map(({ id, column }) => [id, column] as const))]
  return { text: JSON.stringify({ found: gone.flatMap(([id, name]) => (names[name] === undefined ? [] : [{ id, is: names[name], because: 'language' }])) }) }
}
async function answerAll(): Promise<void> {
  const all = await changes()
  await a.map(a.admin, 'POST', '/source-changes/crm', { mark: all[0].mark, answers: all.map(({ id }: any) => ({ id, is: 'same', fit: 0 })) })
}

test('another CRM in the place of the old one: what it needs is asked once for the tables, once for the columns, and the words and the numbers of customers that are others are said, and never counted as 0', async () => {
  await fill({ accounts: 'neu.kunden (kdnr text primary key, firma text, gebiet text, mail text)', complaints: 'neu.faelle (id int primary key, kdnr text, status text)', no: (n) => `K${900_000 + n}`, state: (word) => (word === 'open' ? 'offen' : 'zu') })
  const made = await a.x.api.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-flash'], defaultModel: 'deepseek-flash', workspaceScope: 'all', apiKey: 'made-up-key-of-a-test' })
  expect(made.status).toBe(201)
  await pass(DAY)
  await moveTo(there)
  await a.x.work(); await a.x.change(a.crm.id, { seen: { schemas: ['neu'], tables: [] } }); await a.x.work()
  await look()
  // a release can take a table away for some minutes, so a second look decides. Nobody gets a number meanwhile
  expect(await short()).toEqual([['gone', 'accounts', null, 'waiting'], ['gone', 'complaints', null, 'waiting']])
  expect((await asked(HOW_MANY))[0]).toBe('refused')
  await pass(HOUR); await a.x.call(a.admin, 'POST', `${a.x.at(a.crm.id)}/check`, undefined, 202); await a.x.work(); await look()
  expect(await silent()).toEqual(['link/complaint-account', 'number/open-complaints', 'object/account', 'object/complaint'])
  for (const question of [HOW_MANY, 'select open_complaints from complaint', BY_REGION]) expect([question, (await asked(question)).slice(0, 2)]).toEqual([question, ['refused', 'not_possible']])
  // what lies in the ERP alone goes on
  expect(await asked('select count(*) from invoice')).toEqual([[String(CUSTOMERS * 3)]])

  const NAMES = { 'sales.accounts': 'neu.kunden', 'sales.complaints': 'neu.faelle', account_no: 'kdnr', name: 'firma', region: 'gebiet', email: 'mail', state: 'status' }
  for (const round of ['the tables', 'the columns']) {
    model.reset(finds(NAMES))
    await a.map(a.admin, 'POST', '/source-changes/crm/repair', {})
    await answerAll()
    await look()
    expect([round, (await short()).length]).toEqual([round, round === 'the tables' ? 6 : 0])
  }
  expect([await silent(), model.asked.length]).toEqual([[], 1])
  // the names of the fields are those of before, and everything that was written with them goes on
  expect(await asked("select count(*) from complaint where state = 'offen'")).toEqual([[String(OPEN)]])
  // the numbers of its customers are others, so nothing finds its partner, and that is no 0
  expect((await asked(BY_REGION)).slice(0, 2)).toEqual(['refused', 'no_partner'])

  // "Open complaints" is 0 now. Somebody is asked before the next morning, without a press
  await pass(6 * 60_000); await minute()
  expect(await short()).toEqual([['word', 'faelle', 'status', 'open', 'asked']])
  await a.change('number/open-complaints', { where: 'state == "offen"' })
  await pass(6 * 60_000); await minute()
  expect([await short(), await asked('select open_complaints from complaint')]).toEqual([[], [[String(OPEN)]]])
  await a.change('thing/customer', { in: { crm: { object: 'account', key: 'account_no', strip: 'K900', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } } })
  expect(await asked(BY_REGION)).toEqual(turnover)
}, 120_000)

test('another CRM beside the old one: the tables move one after the other, and until the thing says so too it gives no answer and says why', async () => {
  await fill({ accounts: 'neu.kunden (kdnr text primary key, firma text, gebiet text, mail text)', complaints: 'neu.faelle (id int primary key, kdnr text, status text)', no: accountNo, state: (word) => word })
  const made = await a.source(there, 'New CRM')
  await a.x.change(made.id, { seen: { schemas: ['neu'], tables: [] } }); await a.x.work(); await lookAfterRead(env(), a.x.A, made.id)
  const text = { type: 'string', description: 'A text.', agents_may: ['show', 'group', 'join'] }
  const inNew = (field: string) => ({ ...text, column: field })
  await a.change('object/account', { table: 'neu.kunden', questions: { connection: 'new-crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }, fields: { account_no: inNew('kdnr'), name: inNew('firma'), region: inNew('gebiet'), email: inNew('mail') } })
  const [state, reason, message] = await asked(BY_REGION) as string[]
  expect([state, reason]).toEqual(['refused', 'not_possible'])
  expect(message).toStartWith('"Customer" gives no answer now. It says that its part "crm" is in the source "crm", and the table of "Account" is in "new-crm". Whoever looks after the map can correct it in "Customer".')
  // the table itself answers out of the new one, also beside the complaints that are still in the old one
  expect(await asked('select count(*) from account')).toEqual([[String(CUSTOMERS)]])
  expect(await asked(HOW_MANY)).toEqual([[String(OPEN)]])
  await a.change('thing/customer', { in: { crm: { source: 'new-crm', object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } } })
  expect(await asked(BY_REGION)).toEqual(turnover)
  // the old one can go: nothing of the customers hangs on it any more
  await a.change('object/complaint', { table: 'neu.faelle', questions: { connection: 'new-crm', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }, fields: { id: { type: 'integer', description: 'Its number.', agents_may: ['show', 'group'] }, account_no: inNew('kdnr'), state: inNew('status') } })
  await a.x.change(a.crm.id, { isPaused: true } as never)
  expect([await asked(BY_REGION), await asked(HOW_MANY), await asked('select open_complaints from complaint'), await silent()]).toEqual([turnover, [[String(OPEN)]], [[String(OPEN)]], []])
}, 120_000)
