/** USE-3 (#2467): a page that counts in the SQL of one database, and the number of the company map that says the same: who is offered it, what a try shows, and what the page is afterwards. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataPage, DataPageNumberBody } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { euros, INVOICES } from '../../across/__tests__/across-world.ts'
import { type KeptWorld, keptWorld, LOOK, MONDAY, NEXT_MONDAY, THURSDAY, turnoverOf } from './kept-world.ts'

let k: KeptWorld
let colleague: Person
beforeAll(async () => {
  k = await keptWorld()
  colleague = await k.person('colleague@a.test')
}, 180_000)
afterAll(() => k?.a.close(), 60_000)
beforeEach(() => k.clean())

/** The same sum over other rows than those of the map: somebody forgot the month. */
const OWN = 'select sum(amount) as total from sales.invoices'
const ALL = euros(INVOICES.reduce((sum, { cents }) => sum + cents, 0))
/** As the ERP writes it in an answer to SQL. */
const OF_ERP = `${ALL}.00`
/** A page of before there was a map: in the SQL of the ERP. */
async function ofToday({ title = 'Turnover last month', question = 'What did we send last month?', who = k.a.editor }: { title?: string; question?: string; who?: Person } = {}): Promise<DataPage> {
  const asked = await k.a.x.ask(k.a.erp.id, OWN, who)
  const { page } = await k.a.x.call(who, 'POST', k.at(), { id: Bun.randomUUIDv7(), title, look: { ...LOOK, question, valueColumn: 'total' }, asked: asked.id, checked: null }, 200)
  return page
}
const LAST: Omit<DataPageNumberBody, 'expectedVersion'> = { number: 'turnover', during: 'last month', by: null }
const use = (page: DataPage, body: Partial<DataPageNumberBody> = {}, who: Person = k.a.editor) => k.status(who, 'POST', k.at(page.id, '/number'), { expectedVersion: page.version, ...LAST, ...body })
const row = async (id: string) => ({ ...(await k.a.sql`select connection_id, statement, check_statement, note_ids::text[] as notes, version, source_ids::text[] as sources, kept->>'value' as value, title, created_by from data_pages where id = ${id}`)[0] })

/** What the audit log has of changes of this page. */
const changesOf = async ({ id }: DataPage): Promise<number> => (await k.a.x.audits(k.a.erp.id)).filter(({ action, details }) => action === 'data.page_changed' && (details as { page?: string }).page === id).length

describe('which page is offered a number', () => {
  test('one whose title, question or words name it, and only for whoever may change the page', async () => {
    const page = await ofToday()
    expect(page.connection).toEqual({ id: k.a.erp.id, name: 'ERP' })
    expect(page.mapNumbers).toEqual([{ id: 'turnover', title: 'Turnover' }])
    expect((await k.pageOf(page.id, k.a.admin)).mapNumbers).toEqual([{ id: 'turnover', title: 'Turnover' }])
    expect('mapNumbers' in (await k.pageOf(page.id, colleague))).toBe(false)
    expect((await ofToday({ title: 'Last month', question: 'How high were the turnovers?' })).mapNumbers).toHaveLength(1)
    expect((await ofToday({ title: 'Invoices', question: 'What did we send last month?' })).mapNumbers).toBeUndefined()
    // one over the map has it already
    expect((await k.keep()).mapNumbers).toBeUndefined()
  })

  test('the longest name first, also by what people say for it, and none that does not count yet', async () => {
    await k.a.write('number/turnover-north', { title: 'Turnover of the north', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'sent_on' })
    await k.a.write('number/invoiced', { title: 'Invoiced', also: ['billed amount'], object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'sent_on' })
    const page = await ofToday({ title: 'Turnover of the north', question: 'What is the billed amount?' })
    expect(page.mapNumbers?.map(({ id }) => id)).toEqual(['turnover'])
    for (const key of ['number/turnover-north', 'number/invoiced']) await k.a.approve(key)
    expect((await k.pageOf(page.id)).mapNumbers?.map(({ id }) => id)).toEqual(['turnover-north', 'invoiced', 'turnover'])
    await k.a.sql`delete from company_map_entries where entry_id in ('turnover-north', 'invoiced')`
    await k.a.sql`delete from company_map_texts where entry_id in ('turnover-north', 'invoiced')`
  })

  test('what the answer itself passed by stands first, and a number that rests on a table which was stopped is none', async () => {
    await k.a.write('number/north-again', { title: 'Turnover up north', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'sent_on' })
    await k.a.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()' })
    for (const key of ['number/north-again', 'number/complaints']) await k.a.approve(key)
    try {
      const page = await ofToday({ title: 'Turnover up north', question: 'And how many complaints?' })
      const offered = async () => (await k.pageOf(page.id)).mapNumbers?.map(({ id }) => id)
      expect(await offered()).toEqual(['north-again', 'complaints', 'turnover'])
      await k.a.sql`update data_pages set kept = jsonb_set(kept::jsonb, '{notTaken}', '{"numbers": [{"id": "turnover", "title": "Turnover"}], "why": null}') where id = ${page.id}`
      expect(await offered()).toEqual(['turnover', 'north-again', 'complaints'])
      const { revision } = await k.a.map(k.a.admin, 'GET', '/entries/object/complaint')
      await k.a.map(k.a.admin, 'POST', '/entries/object/complaint', { decision: 'stop', revision, note: 'It is wrong.' })
      expect(await offered()).toEqual(['turnover', 'north-again'])
      expect((await use(page, { number: 'complaints' })).code).toBe(400)
    } finally {
      await k.a.approve('object/complaint')
      await k.a.sql`delete from company_map_entries where entry_id in ('north-again', 'complaints')`
      await k.a.sql`delete from company_map_texts where entry_id in ('north-again', 'complaints')`
    }
  })

  test('nothing is said while the map is switched off, and the page is the one of always', async () => {
    const page = await ofToday()
    await k.a.flag(COMPANY_MAP_FLAG, false)
    try {
      const { mapNumbers: _, mapVersion: __, ...before } = page
      expect(await k.pageOf(page.id)).toEqual(before as DataPage)
      const refused = await use(page)
      expect([refused.code, refused.said.error.code]).toEqual([403, 'feature_disabled'])
    } finally {
      await k.a.flag(COMPANY_MAP_FLAG, true)
    }
  })
})

describe('a try', () => {
  test('shows the number of the map, and changes nothing', async () => {
    const page = await ofToday()
    const before = await row(page.id)
    expect(page.kept).toMatchObject({ value: OF_ERP, connection: 'ERP' })
    const { code, said } = await use(page)
    expect([code, said.no]).toEqual([200, null])
    expect(said.card).toMatchObject({ kind: 'number', value: turnoverOf(11), unit: 'EUR', period: 'Last month, 2026-11-01 to 2026-11-30', question: 'Turnover', check: { state: 'none' } })
    expect([said.page.version, said.page.connection, said.page.kept.value]).toEqual([page.version, page.connection, OF_ERP])
    expect(await row(page.id)).toEqual(before)
    expect(await changesOf(page)).toBe(0)
  })

  test('by months, by a field of another source, and over everything that is there', async () => {
    const page = await ofToday()
    const months = (await use(page, { during: 'this year', by: 'month' })).said
    expect(months.card.points.labels).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
    expect(months.card.points.series[0].values).toEqual(Array.from({ length: 12 }, (_, at) => turnoverOf(at + 1)))
    expect([months.card.value, months.card.unit]).toEqual([turnoverOf(12), 'EUR'])
    const regions = (await use(page, { during: null, by: 'customer.region' })).said
    expect([regions.no, regions.card.points.labels.toSorted()]).toEqual([null, ['North', "South's"]])
    expect(regions.card.connection).toMatch(/CRM.*ERP|ERP.*CRM/)
    expect((await use(page, { during: null })).said.card.value).toBe(ALL)
  })

  test('a field that is called like the number itself keeps both apart', async () => {
    await k.a.write('number/state', { title: 'State', object: 'complaint', formula: 'count()' })
    await k.a.approve('number/state')
    try {
      const { code, said } = await use(await ofToday(), { number: 'state', during: null, by: 'complaint.state' })
      expect([code, said.no]).toEqual([200, null])
      expect(said.card.points.labels.toSorted()).toEqual(['closed', 'open'])
      expect(said.card.points.series[0].values.every((value: string) => Number(value) > 0)).toBe(true)
    } finally {
      await k.a.sql`delete from company_map_entries where entry_id = 'state'`
      await k.a.sql`delete from company_map_texts where entry_id = 'state'`
    }
  })

  test('without its source there is no number, and the reason says which one', async () => {
    const page = await ofToday()
    await k.a.set(k.a.crm, { audience: { of: 'people', people: [colleague.userId] } })
    // a field that lies in a source which is closed for them is no field
    const closed = await use(page, { by: 'customer.region' })
    expect([closed.code, closed.text.includes('CRM')]).toEqual([400, false])
    expect((await use(page)).said.card.value).toBe(turnoverOf(11))
    await k.a.erpShop.admin.query(`alter role ${k.a.erpShop.reader} nologin; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${k.a.erpShop.reader}'`)
    try {
      const { code, said } = await use(page, { keep: true })
      expect([code, said.card, said.no.message]).toEqual([200, null, expect.stringContaining('ERP')])
      expect([said.page.version, said.page.connection]).toEqual([page.version, page.connection])
    } finally {
      await k.a.erpShop.admin.query(`alter role ${k.a.erpShop.reader} login`)
    }
  })
})

describe('the page that takes it', () => {
  test('keeps its address, its title, whoever made it and its schedules, and asks the map from then on', async () => {
    const page = await ofToday()
    const order = await k.order(page, { goesTo: { to: 'me' } })
    await k.order(page, {}, colleague)
    const { code, said } = await use(page, { keep: true })
    expect([code, said.no, said.card.value]).toEqual([200, null, turnoverOf(11)])
    expect(said.page).toMatchObject({
      id: page.id, title: page.title, createdBy: page.createdBy, connection: null, sources: [{ id: k.a.erp.id, name: 'ERP' }], version: page.version + 1, othersSchedules: 1, checkStatement: null,
      statement: "SELECT turnover() FROM invoice WHERE during('last month')", kept: { value: turnoverOf(11), unit: 'EUR' },
    })
    expect(said.page.mySchedules.map(({ id }: { id: string }) => id)).toEqual([order.id])
    expect([said.page.mapNumbers, said.page.changes]).toEqual([undefined, undefined])
    expect(said.page.mapVersion).toMatchObject({ at: expect.stringMatching(/^2026-12-3[01]T/) })
    expect(await k.a.x.audits(k.a.erp.id)).toContainEqual(expect.objectContaining({ action: 'data.page_changed', outcome: 'success', details: { connection: 'ERP', page: page.id, fields: ['number'], number: 'turnover' } }))
    const uses = await k.a.sql`select kind, entry_id as id from company_map_uses where part = 'answer' and target_id = ${page.id} order by kind, entry_id`
    expect(uses.map(({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`)).toEqual(['number/turnover', 'object/invoice'])
    // whoever could open it opens it, with the number of the map
    expect((await k.open(page.id, colleague)).card.value).toBe(turnoverOf(11))
    // and hears what changes in it
    await k.changeAt('2027-01-02T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, 'Twice')
    const after = await k.open(page.id)
    expect([after.card.value, after.page.changes.map(({ id }: { id: string }) => id)]).toEqual([turnoverOf(12, 2), ['turnover']])
    await k.changeAt(THURSDAY, 'number/turnover', { formula: 'sum(amount)' })
  })

  test('the next Monday sends the number of the map, once', async () => {
    const page = await ofToday()
    const order = await k.order(page)
    await k.to(MONDAY)
    await k.work()
    expect((await k.told()).map(({ payload }) => (payload as { value?: string }).value)).toHaveLength(1)
    const now = await k.pageOf(page.id)
    expect((await use(now, { keep: true })).code).toBe(200)
    await k.to(NEXT_MONDAY)
    await k.work()
    const told = await k.told()
    expect(told.map(({ type }) => type)).toEqual(['data.answer', 'data.answer'])
    expect(JSON.stringify(told[1]!.payload)).toContain(turnoverOf(12))
    expect((await k.schedule(page, order.id)).runs.map(({ state }) => state)).toEqual(['sent', 'sent'])
  })

  test('a time before the first row of the source has no number, so nobody takes a 0 for it, and the page stays as it is', async () => {
    const page = await ofToday()
    for (const keep of [false, true]) {
      const { code, said } = await use(page, { keep, during: 'last year' })
      expect([code, said]).toMatchObject([200, { card: null, no: { why: 'no_rows', message: expect.stringContaining('is of 2026-01-15') }, page: { version: page.version } }])
    }
    expect((await row(page.id)).version).toBe(page.version)
    expect(await changesOf(page)).toBe(0)
  })

  test('two at the same moment: one of them takes it, and the other one hears that the page is another one', async () => {
    const page = await ofToday()
    const both = await Promise.all([use(page, { keep: true }), use(page, { keep: true, during: 'this year' }, k.a.admin)])
    expect(both.map(({ code }) => code).toSorted()).toEqual([200, 409])
    expect((await row(page.id)).version).toBe(page.version + 1)
    expect(await changesOf(page)).toBe(1)
  })

  test('numbers that somebody keeps of the question of before do not come into the page of now', async () => {
    const page = await ofToday()
    const release = await k.a.hold(k.a.erpShop)
    const keeps = k.status(k.a.editor, 'POST', k.at(page.id, '/answers'), { keep: true })
    try {
      await k.a.sql`select pg_sleep(0.5)`
      // as if the page had become one of the map while the ERP still works on the old question
      await k.a.sql`update data_pages set statement = 'SELECT turnover() FROM invoice', connection_id = null, source_ids = ${`{${k.a.erp.id}}`}::uuid[], version = version + 1 where id = ${page.id}`
    } finally {
      await release()
    }
    const { code, said } = await keeps
    expect([code, said.card, said.no.why]).toEqual([200, null, 'changed'])
    expect((await row(page.id)).value).toBe(OF_ERP)
  })
})

describe('who may not, and what is no such number', () => {
  test('somebody else, a viewer, another organisation and a page of the map', async () => {
    const page = await ofToday()
    for (const keep of [false, true]) {
      expect((await use(page, { keep }, colleague)).code).toBe(403)
      expect((await use(page, { keep }, k.a.viewer)).code).toBe(403)
      expect((await use(page, { keep }, k.a.x.outsider)).code).toBe(404)
      expect((await use({ ...page, version: page.version + 1 }, { keep })).code).toBe(409)
      expect((await use(await k.keep(), { keep })).code).toBe(409)
    }
    expect((await row(page.id)).version).toBe(page.version)
  })

  test('each part of the body that does not fit is named, before any source is asked', async () => {
    const page = await ofToday()
    await k.a.sql`delete from data_questions`
    const wrong: Array<[object, string]> = [
      [{ number: 'nothing-like-it' }, 'body.number'], [{ number: 'Turnover; drop' }, 'body.number'], [{ during: 'since ever' }, 'body.during'], [{ by: 'hour' }, 'body.by'], [{ by: 'customer.shoe_size' }, 'body.by'],
      // one line for each customer
      [{ by: 'customer.account_no' }, 'body.by'], [{ expectedVersion: 0 }, 'body.expectedVersion'], [{ statement: 'select 1' }, 'body.statement'],
    ]
    for (const [body, path] of wrong) {
      const { code, said } = await use(page, body as Partial<DataPageNumberBody>)
      expect([body, code, said.error.details?.[0]?.path]).toEqual([body, 400, path])
    }
    expect((await k.a.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(0)
  })
})
