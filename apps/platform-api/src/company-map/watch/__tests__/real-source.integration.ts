/**
 * CMP-8 with a database that answers: a column gets another name, somebody asks, and the same question says why there is no number. The whole service is there, as people use it; only the model is made
 * up. Nobody waits for the next look by the clock: a question that finds something gone has the database read, and the map looks at it at once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyMapDecided, CompanyMapEntry, type CompanyMapSourceChanges, type DataConnection, type DataPage } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type AskWorld, askWorld, count, COUNT, first } from '../../ask/__tests__/ask-world.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { watchEnv } from '../env.ts'
import { idOfMeaning } from '../../notes/meanings.ts'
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
/** It counts past the map of its source: the model hears that once, and does it again all the same. */
const twice = (one: ReturnType<typeof count>) => [[one], [one]]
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
  const pause = async (id: string) => x.call(x.P.admin, 'PATCH', x.x.at(id), { expectedVersion: (await x.get(id)).version, isPaused: true }, 200)
  // the turnover of the test before is one too, and would be asked beside this one
  beforeEach(async () => { if (n > 0) await pause(at.shop.id); at = await shopInTheMap(`shop-${++n}`) }, 60_000)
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
    await pause(x.sales.id)
    const sql = 'select sum(total) as n from sales.orders'
    const asks = [count({ source: at.shop.name, sql, check_sql: 'select sum(part) as n from (select customer_id, sum(total) as part from sales.orders group by customer_id) parts', unit: 'EUR' })]
    await rename('total', 'gross')
    try {
      x.w.clock.now += 11_000
      x.model.reset(first(asks, asks))
      const begun = performance.now()
      const { answer, steps } = await withWorker(() => x.ask('What is our turnover?'))
      expect(answer).toMatchObject({ result: 'no', card: null, no: { why: 'changed', message: 'The column "total" of the table "sales.orders" is gone. It is probably called "gross" now.' } })
      expect(steps).toEqual(['count'])
      // the same question, and not one later
      expect(performance.now() - begun).toBeLessThan(10_000)
      expect(x.model.asked).toHaveLength(2)
      expect(await entry(at.turnover)).toMatchObject({ state: 'outdated' })
    } finally { await rename('gross', 'total') }
  }, 60_000)

  test('what is stopped gives no answer on the page Ask, on a page that somebody keeps and in a chat, and each of them says why', async () => {
    await pause(x.sales.id)
    const sql = 'select sum(total) as n from sales.orders'
    const asks = count({ source: at.shop.name, sql, check_sql: 'select sum(part) as n from (select customer_id, sum(total) as part from sales.orders group by customer_id) parts', unit: 'EUR' })
    const meaning = idOfMeaning(x.A, at.turnover)
    const pages = `/api/v1/orgs/${x.A}/data-pages`
    const look = { question: 'What is our turnover?', unit: 'EUR', period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'one table' }
    x.w.clock.now += 11_000
    x.model.reset(first(...twice(asks)))
    const before = (await withWorker(() => x.ask('What is our turnover?'))).answer!
    expect(before).toMatchObject({ result: 'card', card: { kind: 'number' } })
    const asked = await x.x.ask(at.shop.id, sql)
    const kept = ((await x.app.call(x.P.editor, 'POST', pages, { id: Bun.randomUUIDv7(), title: 'Turnover', asked: asked.id, checked: null, look, notes: [meaning] })).body as { page: DataPage }).page
    const open = async () => (await x.app.call(x.P.editor, 'POST', `${pages}/${kept.id}/answers`, {})).body as { card: unknown; no: { why: string; message: string } | null }
    expect((await open()).no).toBeNull()
    expect(kept.stopped).toBeUndefined()

    await rename('total', 'gross')
    try {
      x.w.clock.now += 11_000
      await withWorker(() => x.x.ask(at.shop.id, sql))
      expect(await entry(at.turnover)).toMatchObject({ state: 'outdated' })
      const no = { why: 'stopped', message: '“Turnover”: The column "total" of the table "sales.orders" is gone.' }
      const questions = await x.asked()
      // no model is paid for it, and the source is not asked
      x.model.reset(first(...twice(asks)))
      for (const question of ['What is our turnover?', 'turnover by month', 'How high was the turnover of Berlin in 2026?']) {
        const { answer } = await x.ask(question)
        expect(answer).toMatchObject({ result: 'no', card: null, no, connection: { name: at.shop.name } })
      }
      expect(x.model.asked).toHaveLength(0)
      // a question that goes on from one of them, and one in other words: the model is told, and whatever it does there is no number
      x.model.reset(first(...twice(count({ source: at.shop.name, sql: 'select sum(gross) as n from sales.orders', check_sql: null, no_check: 'one table', whole_question: 'What is our turnover in Berlin?' }))))
      expect((await x.ask('And in Berlin?', { follows: before.id })).answer).toMatchObject({ result: 'no', no })
      x.model.reset(first([['cannot_answer', { reasons: [{ why: 'missing' }], closest: [], stopped: meaning.slice(-12) }]]))
      expect((await x.ask('How much did we sell?')).answer).toMatchObject({ result: 'no', no })
      expect(x.model.asked[0]!.instructions).toContain('"Turnover": There is no answer for this now, and no number: The column "total" of the table "sales.orders" is gone.')
      x.model.reset(first(...twice(count({ source: at.shop.name, sql: 'select sum(gross) as n from sales.orders', check_sql: null, no_check: 'one table', notes: [meaning.slice(-12)] }))))
      expect((await x.ask('How much did we sell?')).answer).toMatchObject({ result: 'no', no })
      // the page says it without a press, shows the number of then as one of then, and counts none
      expect((await x.app.call(x.P.editor, 'GET', `${pages}/${kept.id}`)).body).toMatchObject({ page: { stopped: no, kept: { value: kept.kept!.value } } })
      expect(await open()).toMatchObject({ card: null, no })
      expect(await x.asked()).toBe(questions)
      // what has nothing to do with it is counted
      x.model.reset(first(...twice(count({ source: at.shop.name, sql: COUNT }))))
      expect((await x.ask('How many customers do we have?')).answer).toMatchObject({ result: 'card' })

      // it is the same: everything has its number again
      const source = await changesOf(at.shop.name)
      await call(x.P.admin, 'POST', `/source-changes/${source.source}`, { mark: source.mark, answers: [{ id: source.changes[0]!.id, is: 'same', fit: 0 }] })
      x.model.reset(first(...twice(count({ source: at.shop.name, sql: 'select sum(gross) as n from sales.orders', check_sql: null, no_check: 'one table' }))))
      expect((await x.ask('What is our turnover?')).answer).toMatchObject({ result: 'card', card: { value: before.card!.value } })
      expect((await x.app.call(x.P.editor, 'GET', `${pages}/${kept.id}`)).body).not.toHaveProperty('page.stopped')
      // its own statement still names the old column, and the source says so
      expect(await open()).toMatchObject({ card: null, no: { why: 'changed' } })
    } finally { await rename('gross', 'total') }
  }, 90_000)

  test('a mistake of the model alone is told to it, and nothing is said about a change', async () => {
    x.w.clock.now += 11_000
    x.model.reset(first(...twice(count({ source: at.shop.name, sql: 'select sum(nobody_knows_this) as n from sales.orders' })), [count({ source: at.shop.name, sql: COUNT })]))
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

describe('a column that can hold only some words', () => {
  test('a new word changes nothing; of one with another name the owner is asked, and the entry gives answers until somebody said it', async () => {
    await x.shop.admin.query(`
      create type sales.parcel_state as enum ('packed', 'sent');
      create table sales.parcels (id int primary key, state sales.parcel_state);
      insert into sales.parcels select n, (case when n <= 3 then 'packed' else 'sent' end)::sales.parcel_state from generate_series(1, 10) n;
      grant select on sales.parcels to ${x.shop.reader}`)
    const name = 'parcels'
    const shop = await x.connected(x.shop.body({ name }), { seen: { schemas: ['sales'], tables: [] } })
    await takeInWhatIsNew(sourcesEnv(x.app.deps))
    await approved('object', {
      id: 'parcel', title: 'Parcel', table: 'sales.parcels', key: ['id'], source: { kind: 'database', ref: name, place: 'sales.parcels' }, questions: { connection: name, rows: [{ who: 'role:sales', all: true }] },
      fields: { id: { type: 'integer', title: 'Number' }, state: { type: 'string', title: 'State', enum: ['packed', 'sent'], agents_may: ['show', 'group'] } },
    })
    const readAgain = async () => {
      x.w.clock.now += 61_000
      await x.call(x.P.admin, 'POST', `${x.x.at(shop.id)}/check`, {}, 202)
      await x.work()
      await lookAfterRead(watchEnv(x.app.deps), x.A, shop.id)
      return changesOf(name)
    }
    await readAgain()
    await x.shop.admin.query(`alter type sales.parcel_state add value 'lost'`)
    expect(await readAgain()).toMatchObject({ changes: [] })
    await x.shop.admin.query(`alter type sales.parcel_state rename value 'packed' to 'ready'`)
    const { changes: [change, ...more], mark } = await readAgain()
    expect(more).toEqual([])
    expect(change).toMatchObject({ code: 'type', column: 'state', was: `enum('packed', 'sent', 'lost')`, is: `enum('ready', 'sent', 'lost')`, state: 'asked', fits: [], until: expect.any(String) })
    const asked = await entry('object/parcel')
    expect([asked.state, asked.counts, asked.open.map(({ text }) => text).filter((text) => text.includes('State'))]).toEqual(['approved', true, [expect.stringContaining('can also hold "ready" and "lost" in the source now')]])
    await call(x.P.admin, 'POST', `/source-changes/${name}`, { mark, answers: [{ id: change!.id, is: 'right' }] })
    expect(await readAgain()).toMatchObject({ changes: [] })
  }, 60_000)
})
