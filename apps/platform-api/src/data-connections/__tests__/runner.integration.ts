/** WIS-4 (#2366): the databases for the agents of a workspace: what a session gets, for whom, and what a line that breaks leaves behind. Against a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataConnection, DataQuestion } from '@nexgile/platform-client'
import { DATA_LINES_TYPE, RunnerData, RunnerDataLine } from '@nexgile/platform-client/internal'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { inLines } from '../runner-routes.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

const NOTHING = { databases: [], tables: null, named: null, notes: null, map: null }
const SLOW = 'select count(*) as n from orders a cross join orders b cross join (select id from orders limit 8) c'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
let board: DataConnection
/** A workspace of the editor, which nobody else was let into. */
let own: string
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  sales = await x.connected(shop.body({ name: 'sales', about: 'Orders and customers' }), { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }], limits: { seconds: 60, rows: 1_000, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: false } })
  board = await x.connected(shop.body({ name: 'board room' }), { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [x.P.owner.userId] } })
  own = await x.workspace()
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

const read = async (body: object, { workspace = own, orgId = x.A, person = x.P.editor }: { workspace?: string; orgId?: string; person?: Person } = {}): Promise<RunnerData> => {
  const res = await x.runner(workspace, { orgId })('data', { personId: person.userId, ...body })
  const text = await res.text()
  if (res.status !== 200) throw new Error(`data answered ${res.status} ${text.slice(0, 500)}`)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return RunnerData.parse(JSON.parse(text))
}
const lines = async (res: Response): Promise<RunnerDataLine[]> => {
  const text = await res.text()
  if (res.status !== 200) throw new Error(`data/ask answered ${res.status} ${text.slice(0, 500)}`)
  return text.trimEnd().split('\n').map((line) => RunnerDataLine.parse(JSON.parse(line)))
}
const question = (statement: string, more: object = {}) => ({ personId: x.P.editor.userId, id: Bun.randomUUIDv7(), sessionId: 'session-1', connection: 'sales', title: 'A question', statement, isEstimate: false, ...more })
const askIt = async (statement: string, { workspace = own, orgId = x.A, ...more }: { workspace?: string; orgId?: string } & Record<string, unknown> = {}) => (await lines(await x.runner(workspace, { orgId })('data/ask', question(statement, more)))).at(-1)!
const kept = async (id: string) => ((await x.w.t.admin`select state, reason, workspace_id as workspace, session_id as session, user_id as person from data_questions where id = ${id}`) as Array<Record<string, unknown>>).map((row) => ({ ...row }))[0]
async function until(what: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it did not happen in time')
    await Bun.sleep(25)
  }
}

describe('what a session sees', () => {
  test('is what its person may ask, without an address, an account or a password', async () => {
    const list = await read({ what: 'list' })
    expect(list).toEqual({ databases: [{ name: 'sales', about: 'Orders and customers', system: 'postgresql', state: 'ready', tables: 4, readAt: expect.any(String), limits: { seconds: 60, rows: 1_000, bytes: 1e14, dayBytes: 1e14, usedToday: expect.any(Number) } }], tables: null, named: null, notes: null, map: null })
    const all = JSON.stringify([list, await read({ what: 'describe', connection: 'SALES' }), await read({ what: 'describe', connection: 'sales', table: 'orders' })])
    for (const secret of [PASSWORD, shop.reader, shop.name, '127.0.0.1', 'board room']) expect(all).not.toContain(secret)
  })

  test('the tables with their words, those that hold what is looked for, and a table with its columns', async () => {
    const all = await read({ what: 'describe', connection: 'sales' })
    expect(all.tables).toMatchObject({ schemas: [{ name: 'sales', tables: 4 }], isMore: false })
    expect(all.tables!.items.map(({ name }) => name)).toEqual(['big', 'customers', 'orders', 'totals'])
    expect((await read({ what: 'describe', connection: 'sales', query: 'each order' })).tables!.items).toMatchObject([{ name: 'orders', about: 'One row for each order. Paid ones have a date.' }])
    for (const table of ['customers', 'sales.customers', 'Sales.CUSTOMERS']) {
      const { named, tables } = await read({ what: 'describe', connection: 'sales', table })
      expect(tables).toBeNull()
      expect(named).toMatchObject([{ schema: 'sales', name: 'customers', hidden: 2 }])
      expect(named![0]!.columns.map(({ name, shown }) => `${name}:${shown}`)).toEqual(expect.arrayContaining(['id:all', 'email:nothing', 'city:all']))
    }
    // of a schema that nobody opened, as one that is not there
    for (const table of ['people', 'hr.people', 'nowhere']) expect((await read({ what: 'describe', connection: 'sales', table })).named).toEqual([])
    expect(await read({ what: 'describe', connection: 'nobody knows it' })).toEqual(NOTHING)
  })

  test('a connection for one person is there for that person only, and not by its name either', async () => {
    const theirs = await x.workspace(x.P.owner)
    expect((await read({ what: 'list' }, { workspace: theirs, person: x.P.owner })).databases.map(({ name }) => name)).toEqual(['board room', 'sales'])
    expect(await read({ what: 'describe', connection: 'board room' })).toEqual(NOTHING)
    expect(await askIt('select 1 as one', { connection: 'board room' })).toEqual({ line: 'no', why: 'no_connection' })
    expect(await askIt('select 1 as one', { connection: 'nobody knows it' })).toEqual({ line: 'no', why: 'no_connection' })
  })
})

describe('a question of a session', () => {
  test('gets its rows as the page does, and stands in the record with the person, the workspace and the chat', async () => {
    const id = Bun.randomUUIDv7()
    const answer = await askIt(`select id, total, "order" from orders where id in (1, 3) order by id`, { id, title: 'Two orders' })
    expect(answer).toMatchObject({ line: 'answer', answer: { id, state: 'ok', reason: null, rows: { columns: [{ name: 'id', kind: 'integer' }, { name: 'total', kind: 'decimal' }, { name: 'order', kind: 'text' }], rows: [['1', '1.50', 'o1'], ['3', '4.50', null]], isCut: false } } })
    expect(await kept(id)).toEqual({ state: 'ok', reason: null, workspace: own, session: 'session-1', person: x.P.editor.userId })
    const { items } = await x.call(x.P.editor, 'GET', `/api/v1/orgs/${x.A}/workspaces/${own}/data-questions?sessionId=session-1`, undefined, 200)
    expect(items).toMatchObject([{ id, title: 'Two orders', workspace: { id: own }, sessionId: 'session-1', person: { id: x.P.editor.userId } }])
    const list = `/api/v1/orgs/${x.A}/workspaces/${own}/data-questions`
    expect((await x.call(x.P.editor, 'GET', `${list}?sessionId=session-2`, undefined, 200)).items).toEqual([])
    // whoever is not in the workspace gets no word of what is asked there, and somebody who may ask nothing any more neither
    await x.call(x.P.admin, 'GET', list, undefined, 403)
    await x.call(x.outsider, 'GET', list, undefined, 404)
    await x.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${own}, ${x.A}, ${x.P.viewer.userId}, 'viewer')`
    await x.call(x.P.viewer, 'GET', list, undefined, 403)
    // two who work there: each sees what the connection is open for, whoever asked
    await x.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${own}, ${x.A}, ${x.P.owner.userId}, 'editor')`
    await askIt('select id from hr.people', { connection: 'board room', personId: x.P.owner.userId })
    expect((await x.call(x.P.owner, 'GET', list, undefined, 200)).items.map((one: DataQuestion) => one.connection.name)).toEqual(['board room', 'sales'])
    expect((await x.call(x.P.editor, 'GET', list, undefined, 200)).items.map((one: DataQuestion) => one.connection.name)).toEqual(['sales'])
    const first = await x.call(x.P.owner, 'GET', `${list}?limit=1`, undefined, 200)
    expect((await x.call(x.P.owner, 'GET', `${list}?limit=1&cursor=${first.nextCursor}`, undefined, 200)).items).toMatchObject([{ id }])
    expect((await x.audits(sales.id)).at(-1)).toMatchObject({ action: 'data.asked', outcome: 'success', details: { question: id, workspace: own, state: 'ok', rows: 2 } })
    // the runner sends it once more, because it does not know whether it came
    expect(await askIt('select 2 as two', { id })).toMatchObject({ line: 'answer', answer: { id, state: 'ok', rows: null } })
  })

  test('that would change something, or that nobody may see, says why', async () => {
    expect(await askIt('delete from orders')).toMatchObject({ line: 'answer', answer: { state: 'refused', reason: 'writes', rows: null } })
    expect(await askIt('select salary from hr.people')).toMatchObject({ line: 'answer', answer: { state: 'refused', reason: 'no_table', rows: null } })
    const { answer } = (await askIt('select email from customers')) as { answer: { state: string; message: string } }
    expect(answer).toMatchObject({ state: 'refused', reason: 'hidden_column' })
  })

  test('can be only how much it would read, and nothing is read or written down', async () => {
    const id = Bun.randomUUIDv7()
    const said = await askIt('select * from orders', { id, isEstimate: true })
    expect(said).toMatchObject({ line: 'estimate', estimate: { reason: null, tables: ['sales.orders'] } })
    expect((said as { estimate: { statedBytes: number } }).estimate.statedBytes).toBeGreaterThan(0)
    expect((await kept(id)) === undefined).toBe(true)
    await x.change(sales.id, { limits: { ...sales.limits, bytes: 1_000_000 } })
    expect(await askIt('select * from big', { isEstimate: true })).toMatchObject({ line: 'estimate', estimate: { reason: 'bytes' } })
    expect(await askIt('select * from big')).toMatchObject({ line: 'answer', answer: { state: 'over_limit', reason: 'bytes', rows: null } })
    await x.change(sales.id, { limits: sales.limits })
  })
})

describe('for nobody else', () => {
  test('a person without the right, one who is not in the workspace, one of another organisation, and a token of another one', async () => {
    const [admins, theirs] = [await x.workspace(x.P.admin), await x.workspace(x.outsider, x.c.orgB.id)]
    const nobody: Array<[string, { workspace?: string; orgId?: string; person: Person }]> = [
      ['a viewer', { person: x.P.viewer }],
      ['not in the workspace', { workspace: admins, person: x.P.editor }],
      ['of another organisation', { person: x.outsider }],
      ['an editor in the workspace of others', { workspace: theirs, orgId: x.c.orgB.id, person: x.P.editor }],
      ['the owner of the other one', { workspace: theirs, orgId: x.c.orgB.id, person: x.outsider }],
    ]
    for (const [name, { person, ...at }] of nobody) {
      expect([name, await read({ what: 'list' }, { ...at, person })]).toEqual([name, NOTHING])
      expect([name, await read({ what: 'describe', connection: 'sales' }, { ...at, person })]).toEqual([name, NOTHING])
      const id = Bun.randomUUIDv7()
      expect([name, (await askIt('select 1 as one', { ...at, personId: person.userId, id })).line]).toEqual([name, 'no'])
      expect((await kept(id)) === undefined, name).toBe(true)
    }
    // a role that a person had when the turn began counts no more
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`
    expect(await read({ what: 'list' })).toEqual(NOTHING)
    expect(await askIt('select 1 as one')).toEqual({ line: 'no', why: 'no_right' })
    await x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`
    expect((await read({ what: 'list' })).databases).toHaveLength(1)
  })

  test('the switch of the organisation closes it at once', async () => {
    await x.flag(false)
    expect(await read({ what: 'list' })).toEqual(NOTHING)
    expect(await askIt('select 1 as one')).toEqual({ line: 'no', why: 'off' })
    await x.flag(true, { orgIds: [x.c.orgB.id], percent: 0 })
    expect(await read({ what: 'list' })).toEqual(NOTHING)
    await x.flag(true)
    expect((await read({ what: 'list' })).databases).toHaveLength(1)
  })

  test('a body that is not right is refused with the name of the field', async () => {
    const wrong: Array<['data' | 'data/ask', object, string]> = [
      ['data', { what: 'list' }, 'personId'], ['data', { what: 'list', personId: null }, 'personId'], ['data', { what: 'all', personId: x.P.editor.userId }, 'what'], ['data', { what: 'list', personId: x.P.editor.userId, more: 1 }, 'more'],
      ['data', { what: 'describe', personId: x.P.editor.userId }, 'connection'], ['data/ask', { ...question('select 1'), id: 'x' }, 'id'], ['data/ask', question(''), 'statement'], ['data/ask', question('x'.repeat(50_001)), 'statement'],
      ['data/ask', { ...question('select 1'), sessionId: undefined }, 'sessionId'], ['data/ask', { ...question('select 1'), orgId: x.A }, 'orgId'],
    ]
    for (const [path, body, field] of wrong) {
      const res = await x.runner(own)(path, body)
      expect([field, res.status]).toEqual([field, 400])
      expect(await res.text()).toContain(field)
    }
    expect((await x.runner(own)('data/ask', question('select 1', { statement: 'x'.repeat(1_100_000) }))).status).toBe(413)
    const signedOut = await x.api.request('/internal/v1/runner/data', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ what: 'list', personId: x.P.editor.userId }) })
    expect(signedOut.status).toBe(401)
  })
})

describe('while a question runs', () => {
  const running = async () => Number((await shop.admin.query(`select count(*) from pg_stat_activity where state = 'active' and usename = $1`, [shop.reader])).rows[0].count)

  test('lines come, and the answer is the last one', async () => {
    let end!: (line: RunnerDataLine) => void
    const stream = inLines(() => new Promise<RunnerDataLine>((resolve) => { end = resolve }), { signal: new AbortController().signal, log: x.w.deps.logger, everyMs: 20 })
    const text = new Response(stream).text()
    await Bun.sleep(110)
    end({ line: 'no', why: 'off' })
    const all = (await text).trimEnd().split('\n')
    expect(all.length).toBeGreaterThanOrEqual(4)
    expect(all.slice(0, -1).every((line) => line === '{"line":"wait"}')).toBe(true)
    expect(all.at(-1)).toBe('{"line":"no","why":"off"}')
    const res = await x.runner(own)('data/ask', question('select 1 as one'))
    expect(res.headers.get('content-type')).toBe(DATA_LINES_TYPE)
    expect((await lines(res)).map(({ line }) => line)).toEqual(['wait', 'answer'])
  })

  test('something that nobody thought of is said as a failure, without its words', async () => {
    const stream = inLines(async () => { throw new Error('secret words') }, { signal: new AbortController().signal, log: x.w.deps.logger })
    expect(await new Response(stream).text()).toBe('{"line":"wait"}\n{"line":"no","why":"failed"}\n')
  })

  test('the runner that goes away stops it at the database, and the record says it', async () => {
    const id = Bun.randomUUIDv7()
    const res = await x.runner(own)('data/ask', question(SLOW, { id }))
    const reader = res.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"line":"wait"}\n')
    await until(async () => (await running()) === 1)
    await reader.cancel()
    await until(async () => (await running()) === 0 && (await kept(id))?.state === 'stopped')
    expect(await kept(id)).toMatchObject({ state: 'stopped', reason: 'stopped' })
    expect(await askIt('select 1 as one')).toMatchObject({ answer: { state: 'ok' } })
  }, 30_000)

  test('a person who is let out of the workspace gets no rows any more', async () => {
    const theirs = await x.workspace()
    const id = Bun.randomUUIDv7()
    const answer = askIt(SLOW, { workspace: theirs, id })
    await until(async () => (await running()) === 1)
    await x.w.t.admin`delete from workspace_access where workspace_id = ${theirs}`
    expect(await answer).toMatchObject({ line: 'answer', answer: { state: 'stopped', reason: 'stopped', rows: null } })
    await until(async () => (await running()) === 0)
  }, 30_000)

  test('a workspace that is deleted in the middle gets no rows, and none after it', async () => {
    const theirs = await x.workspace()
    const id = Bun.randomUUIDv7()
    const answer = askIt(SLOW, { workspace: theirs, id })
    await until(async () => (await running()) === 1)
    await x.w.t.admin`update workspaces set state = 'deleting', desired_state = 'deleted' where id = ${theirs}`
    expect(await answer).toMatchObject({ line: 'answer', answer: { state: 'stopped', reason: 'stopped', rows: null } })
    await until(async () => (await running()) === 0)
    expect(await kept(id)).toMatchObject({ state: 'stopped' })
    expect(await askIt('select 1 as one', { workspace: theirs })).toEqual({ line: 'no', why: 'no_right' })
    expect(await read({ what: 'list' }, { workspace: theirs })).toEqual(NOTHING)
  }, 30_000)
})
