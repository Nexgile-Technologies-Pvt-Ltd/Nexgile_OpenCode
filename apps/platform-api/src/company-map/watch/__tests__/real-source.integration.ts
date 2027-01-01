/**
 * CMP-8 with a database that answers: a column gets another name, somebody asks, and the same question says why there is no number. The whole service is there, as people use it; only the model is made
 * up. Nobody waits for the next look by the clock: a question that finds something gone has the database read, and the map looks at it at once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyMapDecided, CompanyMapEntry, type CompanyMapSourceChanges, type DataConnection } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type AskWorld, askWorld, count, COUNT, first } from '../../ask/__tests__/ask-world.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { watchEnv } from '../env.ts'
import { lookAfterRead } from '../jobs.ts'

let x: AskWorld
beforeAll(async () => {
  x = await askWorld()
  x.hooks.afterCheck = (orgId, connectionId) => lookAfterRead(watchEnv(x.app.deps), orgId, connectionId)
}, 120_000)
afterAll(() => x?.close(), 60_000)

const url = (rest: string) => `/api/v1/orgs/${x.A}/company-map${rest}`
const call = async (who: Person, method: string, path: string, body?: unknown, status = 200) => {
  const res = await x.app.call(who, method, url(path), body)
  expect([res.status, res.text.slice(0, 600)]).toEqual([status, expect.any(String)])
  return res.body as unknown
}
const entry = async (key: string) => CompanyMapEntry.parse(await call(x.P.admin, 'GET', `/entries/${key}`))
async function approved(kind: string, content: { id: string } & Record<string, unknown>): Promise<void> {
  const { entry: made } = CompanyMapDecided.parse(await call(x.P.editor, 'POST', '/entries', { kind, content }, 201))
  await call(x.P.admin, 'POST', `/entries/${kind}/${content.id}`, { decision: 'approve', seen: made.digest, revision: made.revision })
}
const changesOf = async (source: string): Promise<CompanyMapSourceChanges> => (await call(x.P.admin, 'GET', `/source-changes?source=${source}`) as { items: CompanyMapSourceChanges[] }).items[0]!
type Said = Awaited<ReturnType<AskWorld['x']['ask']>>
let checks = 0
/** The checks that wait are done while `run` goes on, as the worker does. */
async function withWorker<T>(run: () => Promise<T>): Promise<T> {
  let last: Promise<void> = Promise.resolve()
  const worker = setInterval(() => { last = last.then(() => x.work()).then((n) => { checks += n }).catch(() => undefined) }, 200)
  // a question has its answer a moment before the check that it waited for is counted
  try { return await run() } finally { clearInterval(worker); await last }
}

/** An order as the map says it, over the real table, and its turnover. */
async function shopInTheMap(name: string): Promise<{ shop: DataConnection; order: string; turnover: string }> {
  const shop = await x.connected(x.shop.body({ name }), { seen: { schemas: ['sales'], tables: [] } })
  await takeInWhatIsNew(sourcesEnv(x.app.deps))
  const source = { kind: 'database', ref: name, place: 'sales.orders' }
  const text = (title: string, more: object = {}) => ({ type: 'string', title, ...more })
  await approved('object', {
    id: `${name}-order`, title: 'Order', table: 'sales.orders', key: ['number'], source, questions: { connection: name, rows: [{ who: 'role:sales', all: true }] },
    fields: { number: { type: 'integer', title: 'Number', column: 'id' }, customer: { type: 'integer', title: 'Customer', column: 'customer_id' }, total: text('Total', { format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }), paid: text('Paid', { format: 'date-time', column: 'paid_at', agents_may: ['show', 'group'] }) },
  })
  await approved('number', { id: `${name}-turnover`, title: 'Turnover', description: 'The sum of all orders.', object: `${name}-order`, formula: 'sum(total)', unit: 'EUR', day: 'paid', source })
  await lookAfterRead(watchEnv(x.app.deps), x.A, shop.id)
  return { shop, order: `object/${name}-order`, turnover: `number/${name}-turnover` }
}

describe('a column with another name in a database that answers', () => {
  let at: Awaited<ReturnType<typeof shopInTheMap>>
  let n = 0
  beforeEach(async () => { at = await shopInTheMap(`shop-${++n}`) }, 60_000)
  const rename = (from: string, to: string) => x.shop.admin.query(`alter table sales.orders rename column "${from}" to "${to}"`)

  test('a typed question says that the column is gone, the database is read at once, and the entries over it give no answer from then on', async () => {
    const SUM = 'select sum(total) as turnover from sales.orders'
    expect((await x.x.ask(at.shop.id, SUM)).state).toBe('ok')
    await rename('total', 'gross')
    try {
      x.w.clock.now += 11_000
      const before = checks
      // three at the same moment: it is read once, and each of them says it
      const [no, ...others] = await withWorker(() => Promise.all([1, 2, 3].map(() => x.x.ask(at.shop.id, SUM)))) as [Said, ...Said[]]
      expect(others.map(({ message }) => message)).toEqual([no.message, no.message])
      expect(no).toMatchObject({ state: 'failed', reason: 'no_column', answer: null })
      const why = 'The column "total" of the table "sales.orders" is gone.'
      expect(no.message).toBe(`${why} It is probably called "gross" now.`)
      // the record has the same sentence, and one check was enough
      expect(checks).toBe(before + 1)
      for (const key of [at.order, at.turnover]) expect(await entry(key)).toMatchObject({ state: 'outdated', outdated: { reason: why } })
      const source = await changesOf(at.shop.name)
      expect(source.changes).toMatchObject([{ code: 'gone', column: 'total', isLikely: true, fits: [{ column: 'gross' }] }])

      // somebody says what it is, and the entries count again over the new name
      await call(x.P.admin, 'POST', `/source-changes/${source.source}`, { mark: source.mark, answers: [{ id: source.changes[0]!.id, is: 'same', fit: 0 }] })
      expect(await entry(at.order)).toMatchObject({ state: 'approved', content: { fields: { total: { column: 'gross' } } } })
      expect(await entry(at.turnover)).toMatchObject({ state: 'approved' })
      // the next check finds nothing to say
      x.w.clock.now += 11_000
      expect((await x.x.ask(at.shop.id, 'select sum(gross) as turnover from sales.orders')).state).toBe('ok')
      await lookAfterRead(watchEnv(x.app.deps), x.A, at.shop.id)
      expect(await entry(at.order)).toMatchObject({ state: 'approved' })
    } finally { await rename('gross', 'total') }
  }, 60_000)

  test('a question to the map waits until the source was read again, and the same question says what is gone', async () => {
    await x.call(x.P.admin, 'PATCH', x.x.at(x.sales.id), { expectedVersion: (await x.get(x.sales.id)).version, isPaused: true }, 200)
    const sql = 'select sum(total) as n from sales.orders'
    const asks = [count({ source: at.shop.name, sql, check_sql: 'select sum(part) as n from (select customer_id, sum(total) as part from sales.orders group by customer_id) parts', unit: 'EUR' })]
    await rename('total', 'gross')
    try {
      x.w.clock.now += 11_000
      x.model.reset(first(asks))
      const begun = performance.now()
      const { answer, steps } = await withWorker(() => x.ask('What is our turnover?'))
      expect(answer).toMatchObject({ result: 'no', card: null, no: { why: 'changed', message: 'The column "total" of the table "sales.orders" is gone. It is probably called "gross" now.' } })
      expect(steps).toEqual(['count'])
      // the same question, and not one later
      expect(performance.now() - begun).toBeLessThan(10_000)
      expect(x.model.asked).toHaveLength(1)
      expect(await entry(at.turnover)).toMatchObject({ state: 'outdated' })
    } finally { await rename('gross', 'total') }
  }, 60_000)

  test('a mistake of the model alone is told to it, and nothing is said about a change', async () => {
    x.w.clock.now += 11_000
    x.model.reset(first([count({ source: at.shop.name, sql: 'select sum(nobody_knows_this) as n from sales.orders' })], [count({ source: at.shop.name, sql: COUNT })]))
    const { answer } = await withWorker(() => x.ask('How many customers have bought something?'))
    expect(answer).toMatchObject({ result: 'card' })
    expect(await entry(at.turnover)).toMatchObject({ state: 'approved' })
  }, 60_000)

  test('a mistake in a statement has nothing read again, and neither does a name that a person typed wrong', async () => {
    x.w.clock.now += 11_000
    const before = checks
    for (const statement of ['select sum(totall) from sales.orders', 'select nobody_knows_this from sales.orders']) {
      const no = await withWorker(() => x.x.ask(at.shop.id, statement))
      expect(no).toMatchObject({ state: 'failed', reason: 'no_column' })
      expect(no.message).toStartWith('The database has no such column')
      expect(no.message).not.toContain('changed')
    }
    expect(await x.work()).toBe(0)
    expect(checks).toBe(before)
  }, 60_000)

  test('a table that is gone, and one that the account may not read any more, say that it can be either', async () => {
    const { admin, reader } = x.shop
    const why = 'The table "sales.orders" is gone, or the account of the connection may not see it any more.'
    for (const [away, back, said] of [
      ['alter table sales.orders rename to orders_old', 'alter table sales.orders_old rename to orders', `${why} It is probably called "sales.orders_old" now.`],
      [`revoke select on sales.orders from ${reader}`, `grant select on sales.orders to ${reader}`, why],
      [`revoke select on sales.orders from ${reader}; grant select (id, customer_id, paid_at) on sales.orders to ${reader}`, `grant select on sales.orders to ${reader}`, 'The account of the connection may not read the column "total" of the table "sales.orders" any more.'],
    ] as const) {
      x.w.clock.now += 11_000
      await admin.query(away)
      try {
        const no = await withWorker(() => x.x.ask(at.shop.id, 'select sum(total) as n from sales.orders'))
        expect([no.state, no.message, no.answer]).toEqual(['failed', said, null])
      } finally { await admin.query(back) }
      x.w.clock.now += 11_000
      await x.x.call(x.P.admin, 'POST', `${x.x.at(at.shop.id)}/check`, {}, 202)
      await x.work()
      expect((await x.x.ask(at.shop.id, 'select count(total) as n from sales.orders')).state).toBe('ok')
    }
  }, 60_000)

  test('what Cowork hides is in no sentence: not the new name of a hidden column, and not a table that nobody chose', async () => {
    const { admin, reader } = x.shop
    await admin.query(`create table sales.people (id int primary key, mail text, phone text); grant select on sales.people to ${reader}`)
    try {
      const closed = await x.connected(x.shop.body({ name: `closed-${n}` }), { seen: { schemas: [], tables: [{ schema: 'sales', name: 'people' }] }, hidden: [{ schema: 'sales', table: 'people', column: 'phone', shown: 'nothing' }] })
      x.w.clock.now += 11_000
      // both get another name at once, so the one that is new can be that of the hidden column
      await admin.query('alter table sales.people rename column mail to contact; alter table sales.people rename column phone to secret_line')
      const no = await withWorker(() => x.x.ask(closed.id, 'select count(mail) as n from sales.people'))
      expect(no.message).toBe('The column "mail" of the table "sales.people" is gone.')
      x.w.clock.now += 11_000
      await admin.query('alter table sales.people rename to people_of_2027')
      const gone = await withWorker(() => x.x.ask(closed.id, 'select count(*) as n from sales.people'))
      expect(gone.message).not.toContain('people_of_2027')
    } finally { await admin.query('drop table if exists sales.people; drop table if exists sales.people_of_2027') }
  }, 60_000)
})
