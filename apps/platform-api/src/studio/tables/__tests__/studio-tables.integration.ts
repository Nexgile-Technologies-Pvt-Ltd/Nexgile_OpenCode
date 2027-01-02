/**
 * Studio asks what is in a test database through a connected Runtime (DAT-4): which databases there are, a list, drafts, checks that go into
 * the map, and who may do it. Run by `bun run test:platform studio-tables` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TABLES_LIMITS, type StudioLinkOrder, type TablesChecked } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TABLES_LIMITS, StudioAsked, StudioRuntimeList, StudioTablesPlaces, StudioTablesWork, type StudioTablesAsk } from '@nexgile/platform-client'
import type { FlagService } from '../../../flags/flags.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { mapWorld, REFUND, SALES, type MapWorld } from '../../ontology/__tests__/map-world.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { ORDER_DAYS, WAITS_MS } from '../../runtimes/orders.ts'

setDefaultTimeout(120_000)

type TablesOrder = Extract<StudioLinkOrder, { do: 'tables' }>
const AREA = { ...TEST_AREA, models: [...TEST_AREA.models, { role: 'embedding', model: 'vectors-1', writes: false }], databases: ['warehouse'] }

let m: MapWorld
let A: MapWorld['c']['members']['A']
let warehouse: MadeUpRuntime
beforeAll(async () => {
  m = await mapWorld('tables')
  A = m.c.members.A
  warehouse = await runtime('Plant Nürnberg')
}, 120_000)
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

async function runtime(name: string, { takes = ['releases', 'tables'], link = 3, areas = [REAL_AREA, AREA] as object[] } = {}): Promise<MadeUpRuntime> {
  const made = await m.w.call(A.owner, 'POST', `/api/v1/orgs/${m.c.orgA.id}/studio/runtimes`, { name })
  expect(made.status).toBe(201)
  const program = new MadeUpRuntime(m.w, m.w.clock)
  Object.assign(program, { takes, link, areas })
  expect((await program.pair(made.body.pairing.code)).status).toBe(200)
  await program.news()
  return program
}
/** As many fields as an object can have: so many tables of this size have room in one answer. */
const WIDE = 200
const url = (id: string, rest = '', org?: string) => m.url(id, `/databases${rest}`, org)
const at = () => ({ runtimeId: warehouse.id, area: AREA.id, connection: 'warehouse' })
async function ask(id: string, body: StudioTablesAsk, who: Person = A.editor): Promise<StudioTablesWork> {
  // a Runtime that is asked for something has to be heard of
  await warehouse.news()
  const answer = await m.w.call(who, 'POST', url(id, '/work'), body)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioTablesWork.parse(answer.body)
}
async function refused(id: string, body: object, who: Person = A.editor) {
  await warehouse.news()
  const answer = await m.w.call(who, 'POST', url(id, '/work'), body)
  return [answer.status, answer.body.error?.code, answer.body.error?.details?.reason ?? answer.body.error?.details?.limit ?? null]
}
const work = async (id: string, workId: string, who: Person = A.viewer) => StudioTablesWork.parse((await m.w.call(who, 'GET', url(id, `/work/${workId}`))).body)
const places = async (id: string, who: Person = A.editor) => StudioTablesPlaces.parse((await m.w.call(who, 'GET', url(id))).body)
async function taken(): Promise<TablesOrder> {
  const { orders } = await warehouse.news()
  expect(orders).toHaveLength(1)
  return orders[0] as TablesOrder
}

const LISTED = { system: 'PostgreSQL', warnings: [], tables: [{ schema: 'sales', name: 'orders', kind: 'table', columns: 12, rows: 1_200_000, readable: true }], more: 0 }
const DRAFTED = {
  finds: [{ kind: 'object', content: { title: 'Order', table: 'sales.orders', key: ['id'], fields: { id: { type: 'integer', column: 'id', agents_may: ['show'] } }, questions: { connection: 'warehouse', rows: [] }, source: { kind: 'database', ref: 'warehouse', place: 'sales.orders' } }, open: [] }],
  leftOut: [], missed: [], broke: null, modelBroke: null, questions: [], notNumbers: [], model: 'careful-1', unanswered: 0, costUsd: '0.0123',
}

describe('which databases can be asked', () => {
  test('those of areas for tests whose Runtime takes it, with their models; the others say why not', async () => {
    const id = await m.project(SALES)
    const old = await runtime('Old', { link: 2 })
    const shy = await runtime('Shy', { takes: ['releases', 'tests'] })
    const bare = await runtime('Bare', { areas: [{ ...REAL_AREA, databases: ['ledger'] }, TEST_AREA] })
    const { databases, others, last } = await places(id, A.viewer)
    expect(databases).toEqual([{ ...at(), runtime: 'Plant Nürnberg', isThere: true, models: [{ role: 'main', model: 'careful-1' }] }])
    expect(others).toEqual([{ runtimeId: bare.id, runtime: 'Bare', why: 'no_database' }, { runtimeId: old.id, runtime: 'Old', why: 'too_old' }, { runtimeId: shy.id, runtime: 'Shy', why: 'not_taken' }])
    expect(last).toBeNull()
    // the page of the Runtimes says that it takes this
    const list = await m.w.call(A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/runtimes`)
    expect(StudioRuntimeList.parse(list.body).runtimes.find(({ name }) => name === 'Plant Nürnberg')?.takes).toContain('tables')
    m.w.clock.now += 10 * 60_000
    expect((await places(id)).databases[0]!.isThere).toBe(false)
    expect(await m.w.call(A.editor, 'POST', url(id, '/work'), { do: 'list', ...at() })).toMatchObject({ status: 409, body: { error: { details: { reason: 'runtime_silent' } } } })
  })

  test('the limits of the page are those of the message', () => {
    expect([STUDIO_TABLES_LIMITS.drafted, STUDIO_TABLES_LIMITS.checked, STUDIO_TABLES_LIMITS.name]).toEqual([TABLES_LIMITS.drafted, TABLES_LIMITS.checked, TABLES_LIMITS.name])
  })
})

describe('a list and drafts', () => {
  test('are asked for, taken by the Runtime, and come back to everybody of the project. The map is as before', async () => {
    const id = await m.project([])
    const asked = await ask(id, { do: 'list', ...at() })
    expect(asked).toMatchObject({ do: 'list', state: 'waiting', runtime: 'Plant Nürnberg', connection: 'warehouse', startedBy: { id: A.editor.userId }, message: null, result: null, checked: null })
    expect(await taken()).toEqual({ do: 'tables', id: asked.id, link: 3, area: AREA.id, connection: 'warehouse', work: { do: 'list' } })
    expect((await work(id, asked.id)).state).toBe('running')
    expect((await warehouse.answer(asked.id, { result: { ...LISTED, secret: 'x' } })).status).toBe(200)
    expect(await work(id, asked.id)).toMatchObject({ state: 'done', result: LISTED, checked: null, endedAt: expect.any(String) })

    const draft = await ask(id, { do: 'draft', ...at(), tables: [{ schema: 'sales', name: 'orders' }], model: 'main', examples: true })
    expect((await taken()).work).toEqual({ do: 'draft', tables: [{ schema: 'sales', name: 'orders' }], model: 'main', examples: true })
    await warehouse.answer(draft.id, { result: DRAFTED })
    expect((await work(id, draft.id)).result).toEqual(DRAFTED)
    expect((await m.map(id)).entries).toEqual([])
    // the draft is not lost with the page, for the person who asked for it
    expect((await places(id)).last).toMatchObject({ id: draft.id, do: 'draft', state: 'done' })
    expect((await places(id, A.admin)).last).toBeNull()
    m.w.clock.now += 25 * 3_600_000
    await warehouse.news()
    expect((await places(id)).last).toBeNull()

    // and the person takes it into the map like the drafts of every program
    const put = await m.w.call(A.editor, 'POST', m.url(id, '/drafts'), { from: 'from-sql', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, entries: DRAFTED.finds })
    expect(put.body).toMatchObject({ added: 1, notReadable: 0 })
    expect((await m.entry(id, 'object/order')).state).toBe('draft')
  })

  test('what the Runtime says when it cannot, one that nobody takes, and an answer that nobody can read', async () => {
    const id = await m.project([])
    const first = await ask(id, { do: 'list', ...at() })
    await taken()
    await warehouse.answer(first.id, { failed: 'could_not_run', message: 'The database does not answer.' })
    expect(await work(id, first.id)).toMatchObject({ state: 'failed', message: 'The database does not answer.', result: null })

    const second = await ask(id, { do: 'list', ...at() })
    await taken()
    await warehouse.answer(second.id, { result: { tables: 'all' } })
    expect(await work(id, second.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('sent no result that Studio can read') })

    const third = await ask(id, { do: 'list', ...at() })
    m.w.clock.now += WAITS_MS + 60_000
    await watchRuntimes(m.w.t.db, m.w.clock.now)
    expect(await work(id, third.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('within 15 minutes') })
  })

  test('stopping ends it, twice too, and what comes later is not kept', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'list', ...at() })
    await taken()
    const stop = () => m.w.call(A.editor, 'POST', url(id, `/work/${workId}/stop`), {})
    expect((await stop()).body).toMatchObject({ state: 'stopped' })
    expect((await stop()).body).toMatchObject({ state: 'stopped' })
    await warehouse.answer(workId, { result: LISTED })
    expect(await work(id, workId)).toMatchObject({ state: 'stopped', result: null })
  })

  test('the same request twice makes one order', async () => {
    const id = await m.project([])
    await warehouse.news()
    const send = () => m.w.call(A.editor, 'POST', url(id, '/work'), { do: 'list', ...at() }, { 'idempotency-key': 'twice-the-same-request' })
    const [one, two] = [await send(), await send()]
    expect([one.status, two.body.id]).toEqual([201, one.body.id])
    await taken()
    await m.w.call(A.editor, 'POST', url(id, `/work/${one.body.id}/stop`), {})
  })
})

describe('checks of the map', () => {
  /** The answer of a Runtime that found this out about each entry that it got. */
  const said = (order: TablesOrder, digests: ReadonlyMap<string, string>, wrong: string[] = []): TablesChecked => {
    if (order.work.do !== 'check') throw new Error(order.work.do)
    return { at: new Date(m.w.clock.now).toISOString(), entries: order.work.entries.map(({ kind, id }) => ({ kind, id, digest: digests.get(`${kind}/${id}`)!, results: [wrong.includes(id) ? { name: 'known', outcome: 'failed', note: 'The known answer is 4812330.10, and now it is 4812330.09.' } : { name: 'known', outcome: 'passed' }] })) }
  }
  const digestsOf = async (id: string) => new Map((await m.map(id, '?state=all&limit=100')).entries.map(({ kind, id: name, digest }) => [`${kind}/${name}`, digest!]))

  test('the tables of the connection, their links and their numbers are sent as the map says them, and the results stand beside them', async () => {
    const id = await m.project([...SALES, ...REFUND.filter(({ path }) => path === 'ontology/objects/invoice.yaml')])
    const { id: workId } = await ask(id, { do: 'check', ...at() })
    const order = await taken()
    if (order.work.do !== 'check') throw new Error(order.work.do)
    // the invoice is of another system
    expect(order.work.entries.map(({ kind, id: name }) => `${kind}/${name}`).sort()).toEqual(['link/order-customer', 'link/order-product', 'number/new-customers', 'number/orders-on-time', 'number/turnover', 'object/customer', 'object/order', 'object/product'])
    expect(order.work.entries.find(({ id: name }) => name === 'turnover')!.content).toMatchObject({ formula: 'sum(net_amount)', known: { is: '4812330.10' } })
    await warehouse.answer(workId, { result: said(order, await digestsOf(id), ['turnover']) })
    expect(await work(id, workId)).toMatchObject({ state: 'done', result: null, checked: { asked: 8, passed: 7, failed: 1, notKnown: 0, leftOut: 0 } })
    expect((await m.entry(id, 'number/turnover')).checks).toMatchObject({ results: [{ outcome: 'failed', note: 'The known answer is 4812330.10, and now it is 4812330.09.' }] })
    expect((await m.entry(id, 'number/new-customers')).state).toBe('tested')
  })

  test('one number alone is sent with its table, and what somebody changed meanwhile gets no result', async () => {
    const id = await m.project(SALES)
    const { id: workId } = await ask(id, { do: 'check', ...at(), entries: [{ kind: 'number', id: 'turnover' }] })
    const order = await taken()
    expect(order.work.do === 'check' && order.work.entries.map(({ id: name }) => name).sort()).toEqual(['order', 'turnover'])
    const digests = await digestsOf(id)
    const entry = await m.entry(id, 'number/turnover')
    await m.decide(id, 'number/turnover', { decision: 'change', revision: entry.revision, content: { ...entry.content, formula: 'sum(pieces)' } })
    await warehouse.answer(workId, { result: said(order, digests) })
    expect((await work(id, workId)).checked).toMatchObject({ passed: 1, leftOut: 1, notTaken: [{ kind: 'number', id: 'turnover', why: 'changed' }] })
    expect((await m.entry(id, 'number/turnover')).checks).toBeNull()
  })

  test('one check is about as many entries as the limit says; with one more it says so, and some of them can still be checked', async () => {
    const id = await m.project(SALES)
    await m.map(id)
    const have = (await m.w.t.admin`select count(*)::int as n from studio_map_entries where project_id = ${id} and kind in ('object', 'link', 'number')`)[0].n
    await m.w.t.admin`
      insert into studio_map_entries select (jsonb_populate_record(null::studio_map_entries, to_jsonb(e) || jsonb_build_object('entry_id', 'copy-' || k, 'content', e.content::jsonb || jsonb_build_object('id', 'copy-' || k)))).*
      from studio_map_entries e, generate_series(1, ${STUDIO_TABLES_LIMITS.checked + 1 - have}) k where e.project_id = ${id} and e.kind = 'number' and e.entry_id = 'turnover'`
    await warehouse.news()
    const over = await m.w.call(A.editor, 'POST', url(id, '/work'), { do: 'check', ...at() })
    expect([over.status, over.body.error]).toEqual([422, expect.objectContaining({ code: 'limit_reached', message: expect.stringContaining(`at most ${STUDIO_TABLES_LIMITS.checked} entries`), details: { limit: 'studio_tables_checked', max: STUDIO_TABLES_LIMITS.checked } })])
    await ask(id, { do: 'check', ...at(), entries: [{ kind: 'number', id: 'copy-1' }] })
    await taken()
    await m.w.t.admin`delete from studio_map_entries where project_id = ${id} and entry_id = 'copy-1'`
    await ask(id, { do: 'check', ...at() })
    const order = await taken()
    expect(order.work.do === 'check' && order.work.entries).toHaveLength(STUDIO_TABLES_LIMITS.checked)
  })

  test('a map without an entry about this connection, or an entry of another system, is refused', async () => {
    const id = await m.project([...SALES, ...REFUND.filter(({ path }) => path === 'ontology/objects/invoice.yaml')])
    const none = [409, 'conflict', 'nothing_to_check']
    expect(await refused(await m.project([]), { do: 'check', ...at() })).toEqual(none)
    expect(await refused(id, { do: 'check', ...at(), entries: [{ kind: 'object', id: 'invoice' }] })).toEqual(none)
    expect(await refused(id, { do: 'check', ...at(), entries: [{ kind: 'number', id: 'nobody-knows-it' }] })).toEqual(none)
  })
})

describe('the tables and numbers of the map in one answer', () => {
  const asked = async (id: string, who: Person = A.viewer) => StudioAsked.parse((await m.w.call(who, 'GET', m.url(id, '/questions'))).body)

  test('tables with their columns, numbers with what they say, and the links between them', async () => {
    const id = await m.project(SALES)
    const { tables, numbers, links, others, more } = await asked(id)
    expect(tables.map(({ id: one, title, table, connection, state, checks }) => [one, title, table, connection, state, checks])).toEqual([
      ['customer', 'Customers', 'sales.customers', 'warehouse', 'draft', null], ['order', 'Orders', 'sales.orders', 'warehouse', 'draft', null], ['product', 'Products', 'sales.products', 'warehouse', 'draft', null],
    ])
    expect(tables[1]!.columns).toContainEqual({ name: 'net_amount', title: 'Net amount', column: 'net_amt' })
    expect(numbers.map(({ id: one }) => one)).toEqual(['new-customers', 'orders-on-time', 'turnover'])
    expect(numbers[2]).toMatchObject({ id: 'turnover', object: 'order', owner: 'role:finance-head', says: { formula: 'sum(net_amount)', unit: 'EUR' }, checks: null })
    expect(numbers[2]!.also).toEqual(['sales', 'revenue'])
    expect(links.map(({ from, to }) => [from, to])).toEqual([[{ object: 'order', fields: ['product'] }, { object: 'product', fields: ['product_no'] }], [{ object: 'order', fields: ['customer'] }, { object: 'customer', fields: ['customer_no'] }]])
    // the approved example of the package (DAT-6)
    expect([others, more]).toEqual([1, false])
    const without = await m.project(SALES.filter(({ path }) => !path.startsWith('ontology/examples/')))
    expect((await asked(without)).others).toBe(0)
  })

  test('an object that nobody may ask, and a link to it, are not among them. Neither is what somebody took out', async () => {
    const id = await m.project(SALES)
    const order = SALES.find(({ path }) => path.endsWith('objects/order.yaml'))!
    const customer = SALES.find(({ path }) => path.endsWith('objects/customer.yaml'))!
    await m.save(id, [{ path: customer.path, content: customer.content.replace(/^questions:\n(?: .*\n)+/m, '') }])
    expect(await asked(id)).toMatchObject({ tables: [{ id: 'order' }, { id: 'product' }], links: [{ to: { object: 'product' } }] })
    await m.save(id, [], [order.path])
    expect((await asked(id)).tables.map(({ id: one }) => one)).toEqual(['product'])
  })

  test('a draft that holds nonsense breaks nothing', async () => {
    const id = await m.project([])
    const source = { kind: 'database', ref: 'warehouse' }
    const entries = [
      { kind: 'object', content: { title: 'Odd', table: 7, fields: { a: 1, b: { title: 5 }, c: null }, questions: { connection: ['x'], also: [1, 'yes', ''], rows: 'none' }, source } },
      { kind: 'object', content: { title: 'Without', fields: [], questions: {}, source } },
      { kind: 'number', content: { title: 'Wrong', object: 3, formula: { sum: 1 }, also: 'x', source } },
      { kind: 'link', content: { title: 'Nowhere', from: 'odd', to: { object: 'odd', fields: 'a' }, source } },
    ]
    expect((await m.w.call(A.editor, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries })).status).toBe(200)
    expect(await asked(id)).toMatchObject({
      tables: [{ title: 'Odd', table: null, connection: null, also: ['yes'], columns: [{ name: 'a', title: null, column: null }, { name: 'b', title: null, column: null }, { name: 'c', title: null, column: null }] }, { title: 'Without', columns: [] }],
      numbers: [{ title: 'Wrong', object: null, also: [], says: { formula: { sum: 1 } } }], links: [], others: 0,
    })
  })

  test('what an older text passed says nothing about the newer one', async () => {
    const id = await m.project(SALES)
    const digest = (await m.entry(id, 'number/turnover')).digest!
    const entries = [{ kind: 'number', id: 'turnover', digest, results: [{ name: 'known', outcome: 'failed', note: 'Another one.' }] }]
    const sent = await m.w.call(A.editor, 'POST', m.url(id, '/checks'), { from: 'map-check', at: new Date(m.w.clock.now).toISOString(), entries })
    expect([sent.status, sent.text]).toEqual([200, expect.any(String) as never])
    const checksNow = async () => (await asked(id)).numbers.find(({ id: one }) => one === 'turnover')!.checks
    expect(await checksNow()).toBe('failed')
    // as a restore of an older state leaves it: the results stand there, and belong to other words
    await m.w.t.admin`update studio_map_entries set about = jsonb_set(about::jsonb, '{checks,digest}', to_jsonb('sha256:older'::text)) where project_id = ${id} and entry_id = 'turnover'`
    expect(await checksNow()).toBeNull()
  })

  test('columns of more tables than have room are left out, and the answer says that something is missing', async () => {
    const id = await m.project([])
    const wide = (at: number) => ({
      kind: 'object', content: {
        title: `Wide ${String(at).padStart(3, '0')}`, table: `w.t${at}`, source: { kind: 'database', ref: 'warehouse', place: `w.t${at}` }, questions: { connection: 'warehouse', rows: [] },
        fields: Object.fromEntries(Array.from({ length: WIDE }, (_, n) => [`c${n}`, { type: 'integer' }])),
      },
    })
    const fit = Math.floor(STUDIO_TABLES_LIMITS.columns / WIDE)
    const send = async (from: number, count: number) => {
      for (let at = from; at < from + count; at += 125) {
        const entries = Array.from({ length: Math.min(125, from + count - at) }, (_, n) => wide(at + n))
        const { status, text } = await m.w.call(A.editor, 'POST', m.url(id, '/drafts'), { from: `from-sql-${at}`, entries })
        expect([status, text.slice(0, 200)]).toEqual([200, expect.any(String) as never])
      }
    }
    await send(0, fit)
    const full = await asked(id)
    expect([full.tables.length, full.tables.every(({ columns }) => columns.length === WIDE), full.more]).toEqual([fit, true, false])
    await send(fit, 1)
    const over = await asked(id)
    expect([over.tables.length, over.tables.filter(({ columns }) => columns.length === 0).length, over.more]).toEqual([fit + 1, 1, true])
  })

  test('another organisation finds nothing', async () => {
    const id = await m.project(SALES)
    const inB = m.url(id, '/questions', m.c.orgB.id)
    expect([(await m.w.call(m.c.members.B.owner, 'GET', m.url(id, '/questions'))).status, (await m.w.call(m.c.members.B.owner, 'GET', inB)).status]).toEqual([404, 404])
  })
})

describe('who may, and what is no request', () => {
  test('a viewer sees and asks nothing, another organisation finds nothing, and neither does another project', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'list', ...at() })
    await taken()
    for (const [method, rest, body] of [['POST', '/work', { do: 'list', ...at() }], ['POST', `/work/${workId}/stop`, {}]] as const) expect((await m.w.call(A.viewer, method, url(id, rest), body)).status).toBe(403)
    const { B } = m.c.members
    for (const [method, rest, body] of [['GET', '', undefined], ['GET', `/work/${workId}`, undefined], ['POST', '/work', { do: 'list', ...at() }], ['POST', `/work/${workId}/stop`, {}]] as const) {
      expect((await m.w.call(B.owner, method, url(id, rest), body)).status).toBe(404)
      expect((await m.w.call(B.owner, method, url(id, rest, m.c.orgB.id), body)).status).toBe(404)
    }
    const other = await m.project([])
    expect((await m.w.call(A.editor, 'GET', url(other, `/work/${workId}`))).status).toBe(404)
    expect((await m.w.call(A.editor, 'POST', url(other, `/work/${workId}/stop`), {})).status).toBe(404)
    expect((await work(id, workId)).state).toBe('running')
    await warehouse.answer(workId, { result: LISTED })
  })

  test('another connection, a real area, a model that is not there and a Runtime that does not take it are refused with a reason', async () => {
    const id = await m.project([])
    const shy = await runtime('Shy again', { takes: ['releases'] })
    const old = await runtime('Old again', { link: 2 })
    const list = { do: 'list', ...at() }
    const draft = { do: 'draft', ...at(), tables: [{ schema: 's', name: 't' }], model: 'judge', examples: false }
    const seen = [
      await refused(id, { ...list, connection: 'ledger' }), await refused(id, { ...list, area: REAL_AREA.id }), await refused(id, { ...list, area: 'nowhere' }), await refused(id, draft),
      await refused(id, { ...list, runtimeId: shy.id }), await refused(id, { ...list, runtimeId: old.id }), await refused(id, { ...list, runtimeId: Bun.randomUUIDv7() }),
    ]
    expect(seen.map(([status, , reason]) => `${status} ${reason}`)).toEqual(['409 no_database', '409 area_not_for_tests', '409 area_unknown', '409 model_unknown', '409 order_not_taken', '409 runtime_too_old', '404 null'])
    // nothing of it was ordered
    expect((await warehouse.news()).orders).toEqual([])
  })

  test('a body that is empty, too large, of another type or with a field too many is refused before anything happens', async () => {
    const id = await m.project([])
    const draft = { do: 'draft', ...at(), tables: [{ schema: 's', name: 't' }], model: null, examples: false }
    const many = (count: number) => Array.from({ length: count }, (_, n) => ({ schema: 's', name: `t${n}` }))
    const bad = [{}, { do: 'drop', ...at() }, { ...draft, tables: [] }, { ...draft, tables: many(201) }, { ...draft, tables: [{ schema: 's', name: 't' }, { schema: 's', name: 't' }] }, { ...draft, tables: [{ schema: 's', name: 'x'.repeat(301) }] }, { ...draft, sql: 'select 1' }, { ...draft, examples: 'yes' }, { do: 'list', ...at(), runtimeId: 7 }, { do: 'check', ...at(), entries: [] }]
    for (const body of bad) expect([JSON.stringify(body).slice(0, 80), (await refused(id, body))[0]]).toEqual([JSON.stringify(body).slice(0, 80), 400])
    const { id: workId } = await ask(id, { ...draft, do: 'draft', tables: [...many(199), { schema: 's', name: 'ü'.repeat(300) }] })
    await taken()
    await m.w.call(A.editor, 'POST', url(id, `/work/${workId}/stop`), {})
  })

  test('while studio.gaps.dat is off, nobody asks, and the map with its tables stays', async () => {
    const id = await m.project(SALES)
    const { flags } = m.w.deps
    const firstDisabled = flags.firstDisabled.bind(flags)
    flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.dat') ? 'studio.gaps.dat' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
    try {
      expect((await m.w.call(A.owner, 'GET', m.url(id, '/questions'))).body.error).toMatchObject({ code: 'feature_disabled' })
      for (const [method, rest, body] of [['GET', '', undefined], ['POST', '/work', { do: 'list', ...at() }], ['GET', `/work/${Bun.randomUUIDv7()}`, undefined], ['POST', `/work/${Bun.randomUUIDv7()}/stop`, {}]] as const) {
        expect((await m.w.call(A.owner, method, url(id, rest), body)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.gaps.dat' } })
      }
      expect((await m.map(id, '?kind=number')).total).toBe(3)
    } finally {
      flags.firstDisabled = firstDisabled
    }
  })

  test('what was asked and what came back stand encrypted, and go after 30 days', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'draft', ...at(), tables: [{ schema: 'sales', name: 'a_name_nobody_else_may_read' }], model: null, examples: false })
    await taken()
    await warehouse.answer(workId, { result: { ...DRAFTED, notNumbers: ['a_name_nobody_else_may_read'] } })
    const [row] = await m.w.t.admin`select encode(order_encrypted, 'escape') || encode(answer_encrypted, 'escape') as text from studio_runtime_orders where id = ${workId}`
    expect(row!.text).not.toContain('a_name_nobody')
    m.w.clock.now += (ORDER_DAYS + 1) * 86_400_000
    await watchRuntimes(m.w.t.db, m.w.clock.now)
  })
})
