/**
 * DRF-2 (#2447): a number is found and tried in the name of one person, with their rights. What their own rows give together nobody reads, whoever sees fewer rows gets no value, what somebody asked in a
 * chat is not told to a colleague, and where a right, a source or the switch goes away in the middle it stops as every draft does.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import { answersOf, questionsOf } from '../numbers/places.ts'
import { type DraftWorld, draftWorld } from './draft-world.ts'
import { CRM, ERP, KNOWN, LAST, orders } from './numbers-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: CRM, erp: ERP } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())
afterEach(async () => { await w.w.t.admin`drop trigger if exists test_now on data_questions`; await w.w.t.admin`delete from data_questions`; await w.w.t.admin`delete from data_pages` })

const drafted = async (who = w.P.editor, sources = ['erp']): Promise<CompanyMapDraftRun> => { const { id } = await w.start({ model: null, sources }, who); await w.work(id); return w.get(id, who) }
const byPlace = ({ numbers }: Pick<CompanyMapDraftRun, 'numbers'>) => new Map(numbers.map((one): [string, CompanyMapDraftNumber] => [`${one.places[0]!.name?.replace('sales.', '') ?? one.places[0]!.kind}.${one.places[0]!.column ?? '*'}`, one]))
const rule = (name: string, sees: 'own' | 'all') => ({ schema: 'sales', name, sees, column: sees === 'own' ? 'rep' : null, is: sees === 'own' ? 'field' as const : null, field: sees === 'own' ? 'rep' : null })
const rules = (tables: ReturnType<typeof rule>[]) => w.change(w.erp.id, { rows: { by: tables.length === 0 ? 'everyone' : 'column', tables } })
const inErp = (not: readonly string[]) => ERP.tables.filter((name) => !not.includes(name))
/** At the moment in which this statement goes out, something happens in the database of the platform. */
async function when(statement: string, then: string): Promise<void> {
  await w.w.t.admin.unsafe(`create or replace function test_now() returns trigger language plpgsql security definer as $$ begin if new.statement like '%${statement}%' then ${then}; end if; return new; end $$`)
  await w.w.t.admin.unsafe('create trigger test_now after insert on data_questions for each row execute function test_now()')
}
const numbersOfMap = async () => (await w.entries()).filter(({ key }) => key.startsWith('number/')).map(({ key }) => key)

describe('who sees only some rows', () => {
  test('gets a number without a value, and nowhere stands what their own rows give', async () => {
    const people = `/api/v1/orgs/${w.A}/data-people`
    const { version } = ((await w.x.call(w.P.admin, 'GET', `${people}?limit=100`, undefined, 200)).items as Array<{ id: string; version: number }>).find(({ id }) => id === w.P.editor.userId)!
    await w.x.call(w.P.admin, 'PUT', `${people}/${w.P.editor.userId}`, { expectedVersion: version, fields: { rep: ['editor@a.test'] } }, 200)
    await rules([rule('sales_orders', 'own'), ...inErp(['sales_orders']).map((name) => rule(name, 'all'))])
    try {
      const run = await drafted()
      const all = byPlace(run)
      expect(all.get('v_sales_month.UMSATZ_EUR')).toMatchObject({ state: 'proposed', formula: 'sum(net)', tried: { value: null, there: null, isSame: null, percent: null }, notTried: 'own_rows' })
      expect(all.get('v_margin_alt.MARGE_EUR')).toMatchObject({ state: 'asks', differs: null, notTried: 'own_rows' })
      // the deliveries are open to everybody, and their number is held against its view
      expect(all.get('v_delivery_month.LIEFERUNGEN')).toMatchObject({ tried: { ...LAST, value: KNOWN.LIEFERUNGEN, there: KNOWN.LIEFERUNGEN, isSame: true } })
      const own = (from: string, to: string, of: (one: (typeof orders)[number]) => number) => (orders.filter((one) => one.rep === 'editor@a.test' && one.ordered_on >= from && one.ordered_on <= to).reduce((sum, one) => sum + of(one), 0) / 100).toFixed(2).replace(/\.?0+$/, '')
      const real = (one: (typeof orders)[number]) => (one.state === 'cancelled' ? 0 : one.net)
      const kept = JSON.stringify(await w.w.t.admin`select work from (select to_jsonb(r) as work from company_draft_runs r union all select to_jsonb(k) from company_draft_work k union all select to_jsonb(e) from company_map_entries e) as everything`)
      expect(kept).toContain(KNOWN.LIEFERUNGEN)
      for (const secret of [own('0000', '9999', real), own(LAST.from, LAST.to, real), own('0000', '9999', (one) => one.net), KNOWN.UMSATZ_EUR, KNOWN.MARGE_EUR]) expect([secret, kept.includes(secret)]).toEqual([secret, false])
    } finally { await rules([]) }
  }, 90_000)

  test('since today reads no value of yesterday, and still that both were the same', async () => {
    const run = await drafted(w.P.admin)
    const seen = async (who: typeof w.P.admin) => { const all = byPlace(await w.get(run.id, who)); return ['v_delivery_month.LIEFERUNGEN', 'v_sales_month.UMSATZ_EUR'].map((name) => all.get(name)!.tried) }
    const delivered = { ...LAST, value: KNOWN.LIEFERUNGEN, there: KNOWN.LIEFERUNGEN, isSame: true, percent: 0 }
    const sold = { ...LAST, value: KNOWN.UMSATZ_EUR, there: KNOWN.UMSATZ_EUR, isSame: true, percent: 0 }
    const hidden = { value: null, there: null }
    expect(await seen(w.P.editor)).toEqual([delivered, sold])
    // from now on each one sees their own orders, and nobody has said who sees the deliveries: that is for whoever looks after the database
    await rules([rule('sales_orders', 'own'), ...inErp(['sales_orders', 'deliveries']).map((name) => rule(name, 'all'))])
    try {
      expect(await seen(w.P.editor)).toEqual([{ ...delivered, ...hidden }, { ...sold, ...hidden }])
      expect(await seen(w.P.admin)).toEqual([delivered, { ...sold, ...hidden }])
    } finally { await rules([]) }
  }, 90_000)
})

test('a column that is hidden is in no number, also behind a view', async () => {
  await w.change(w.erp.id, { hidden: [{ schema: 'sales', table: 'sales_orders', column: 'cost', shown: 'nothing' }] })
  try {
    const run = await drafted()
    // the views over this table are closed with it, and what is left is counted without it
    expect(run.numbers.filter(({ formula }) => formula?.includes('cost'))).toEqual([])
    expect(JSON.stringify([run, await w.entries()])).not.toMatch(/MARGE|\bcost\b/)
    expect(byPlace(run).get('v_delivery_month.LIEFERUNGEN')).toMatchObject({ state: 'proposed', tried: { value: KNOWN.LIEFERUNGEN } })
  } finally { await w.change(w.erp.id, { hidden: [] }) }
}, 90_000)

describe('kept answers and questions in chats', () => {
  const FALSE_NAME = 'Cancelled orders'
  const page = async (statement: string) => { const id = Bun.randomUUIDv7(); await w.w.t.admin`
    insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
    values (${w.A}, ${id}, ${w.erp.id}, ${FALSE_NAME}, ${statement}, '{}'::jsonb, 'kept', '{}'::jsonb, ${'0'.repeat(64)}, now(), ${w.P.admin.userId}, now(), now())`; return id }
  const asks = async (who: string, statement: string, more: { chat?: string | null; state?: string } = {}) => w.w.t.admin`
    insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, asked_at, seen_at, session_id)
    values (${w.A}, ${Bun.randomUUIDv7()}, ${w.erp.id}, 'ERP', ${who}, 'A question', ${statement}, ${more.state ?? 'ok'}, now(), now(), ${more.chat === undefined ? 'a-chat' : more.chat})`
  const CANCELLED = `select to_char(ordered_on, 'YYYY-MM') as month, count(*) as "STORNOS" from sales.sales_orders where state = 'cancelled' group by 1`
  const LOST = `select sum(net) as "LOST_EUR" from sales.sales_orders where state = 'cancelled' and ordered_on >= date '${LAST.from}' and ordered_on <= date '${LAST.to}'`
  const lost = orders.filter(({ state, ordered_on }) => state === 'cancelled' && ordered_on >= LAST.from && ordered_on <= LAST.to)

  test('a kept answer is a place, and its page is a way there for whoever may open it', async () => {
    const id = await page(CANCELLED)
    const run = await drafted()
    expect(byPlace(run).get('answer.STORNOS')).toMatchObject({ state: 'proposed', formula: 'count()', where: 'state == "cancelled"', day: 'ordered_on', places: [{ kind: 'answer', answer: id, name: null }], tried: { ...LAST, value: String(lost.length), there: String(lost.length), isSame: true } })
    expect(run.steps.find((step) => step.do === 'numbers')).toMatchObject({ others: 1 })
    await w.w.t.admin`delete from data_pages`
    expect((await w.get(run.id)).numbers.find(({ places }) => places[0]!.kind === 'answer')!.places[0]).toMatchObject({ kind: 'answer', answer: null })
  }, 90_000)

  test('what was asked three times in chats is one; what a program asked, once, or what failed is none', async () => {
    for (let n = 0; n < 3; n++) await asks(w.P.editor.userId, LOST)
    for (let n = 0; n < 3; n++) { await asks(w.P.editor.userId, LOST.replace('sum(net) as "LOST_EUR"', 'max(net) as "HIGHEST"'), { chat: null }); await asks(w.P.editor.userId, LOST.replace('LOST_EUR', 'FAILED_EUR'), { state: 'failed' }) }
    await asks(w.P.editor.userId, LOST.replace('sum(net) as "LOST_EUR"', 'min(net) as "LOWEST"'))
    const run = await drafted()
    const found = byPlace(run)
    expect(found.get('question.LOST_EUR')).toMatchObject({ state: 'proposed', formula: 'sum(net)', where: expect.stringContaining('state == "cancelled"'), places: [{ kind: 'question', times: 3, answer: null, name: null }] })
    expect([...found.keys()].filter((name) => name.startsWith('question.'))).toEqual(['question.LOST_EUR'])
  }, 90_000)

  test('whoever does not look after the databases hears nothing of what others asked, and an Admin hears what and never who', async () => {
    for (let n = 0; n < 3; n++) await asks(w.P.owner.userId, LOST)
    expect([...byPlace(await drafted()).keys()].filter((name) => name.startsWith('question.'))).toEqual([])
    await w.empty()
    const run = await drafted(w.P.admin)
    expect(byPlace(run).get('question.LOST_EUR')).toMatchObject({ places: [{ times: 3 }] })
    expect(JSON.stringify(run) + JSON.stringify(await w.entries())).not.toContain(w.P.owner.userId)
  }, 90_000)

  test('once a system is not for them any more, neither what they asked it nor a kept answer is there', async () => {
    for (let n = 0; n < 3; n++) await asks(w.P.editor.userId, LOST)
    await page(CANCELLED)
    const source = { connectionId: w.erp.id }
    const found = (who: { userId: string }, role: 'editor' | 'admin' = 'editor') => { const viewer = { userId: who.userId, standing: { role }, isPerson: true }; return w.env.db.withOrg(w.A, async (tx) => [(await questionsOf(tx, viewer, source)).length, (await answersOf(tx, viewer, source)).length]) }
    expect(await found(w.P.editor)).toEqual([1, 1])
    await w.change(w.erp.id, { audience: { of: 'people', people: [w.P.admin.userId] } })
    try { expect([await found(w.P.editor), await found(w.P.admin, 'admin')]).toEqual([[0, 0], [1, 1]]) } finally { await w.change(w.erp.id, { audience: { of: 'everyone', people: [] } }) }
  }, 90_000)
})

describe('in the middle of it', () => {
  test('a right is taken away: nothing more is asked, and no number is in the map', async () => {
    await when('v_margin_alt', `update memberships set role = 'viewer' where user_id = '${w.P.editor.userId}'`)
    try {
      const { id } = await w.start({ model: null, sources: ['erp'] })
      // the question that was on its way is stopped, and the next look finds no right any more
      expect(await w.work(id)).toBe('waiting')
      const before = await w.asked()
      await w.w.t.admin`update company_draft_runs set next_try_at = next_try_at - interval '2 hours'`
      expect([await w.work(id), await w.asked()]).toEqual(['failed', before])
      const [last] = await w.w.t.admin`select statement from data_questions order by asked_at desc, id desc limit 1`
      expect(last!.statement).toContain('v_margin_alt')
      expect(await numbersOfMap()).toEqual([])
      await w.w.t.admin`update memberships set role = 'editor' where user_id = ${w.P.editor.userId}`
      expect(await w.get(id)).toMatchObject({ state: 'failed', why: 'no_right', numbers: [] })
    } finally { await w.w.t.admin`update memberships set role = 'editor' where user_id = ${w.P.editor.userId}` }
  }, 90_000)

  test('somebody presses Stop: the same', async () => {
    await when('v_margin_alt', `update company_draft_runs set state = 'stopped', ended_at = now(), held_by = null, held_until = null, next_try_at = null where org_id = '${w.A}'`)
    const { id } = await w.start({ model: null, sources: ['erp'] })
    await w.work(id)
    expect(await w.get(id)).toMatchObject({ state: 'stopped', numbers: [] })
    expect(await numbersOfMap()).toEqual([])
  }, 90_000)

  test('the source is away: it waits, goes on, and asks nothing a second time that it knows', async () => {
    const { id } = await w.start({ model: null, sources: ['erp'] })
    const away = new AbortController()
    await when('v_delivery_month', 'perform 1')
    // the source lets nobody in from the third number on
    const watch = (async () => { while (!away.signal.aborted) { if ((await w.w.t.admin`select 1 from data_questions where statement like '%v_margin%' limit 1`).length > 0) { await w.erpShop.admin.query(`alter role ${w.erpShop.reader} nologin`); w.env.sessions.close(); return } await Bun.sleep(5) } })()
    try { expect(['waiting', 'asking']).toContain(await w.work(id)) } finally { away.abort(); await watch; await w.erpShop.admin.query(`alter role ${w.erpShop.reader} login`) }
    await w.w.t.admin`update company_draft_runs set next_try_at = next_try_at - interval '2 hours'`
    await w.halfAMinute()
    await w.work(id)
    const run = await w.get(id)
    expect(run.state).toBe('asking')
    expect(byPlace(run).get('v_sales_month.UMSATZ_EUR')).toMatchObject({ state: 'proposed', tried: { value: KNOWN.UMSATZ_EUR, isSame: true } })
    expect((await w.w.t.admin`select count(*)::int as n from data_questions where state = 'ok' and statement like '%UMSATZ_EUR%'`)[0]!.n).toBe(1)
  }, 90_000)

  test('the switch is off: no number is asked, and nothing of it is read', async () => {
    const { id } = await w.start({ model: null, sources: ['erp'] })
    const before = await w.asked()
    await w.flag('cloud.company_map', false)
    try {
      await w.due()
      expect([await w.asked(), (await w.call(w.P.editor, 'GET', `/${id}`)).status]).toEqual([before, 403])
    } finally { await w.flag('cloud.company_map', true) }
  }, 60_000)
})

test('each question stands in the record with the name of whoever started it', async () => {
  const run = await drafted()
  const rows = await w.w.t.admin`select distinct user_id::text as who, title from data_questions where statement like '%v_sales_month%' or statement like '%sales_orders%'` as Array<{ who: string; title: string }>
  expect([run.numbers.length > 0, rows.length > 0, new Set(rows.map(({ who }) => who))]).toEqual([true, true, new Set([w.P.editor.userId])])
  expect(run.asked.sources).toBeGreaterThan(15)
  // somebody of another company, in their own and in this one
  const other = w.c.members.B.owner
  expect([(await w.call(other, 'GET', `/${run.id}`, undefined, w.c.orgB.id)).status, (await w.call(other, 'GET', `/${run.id}`)).status]).toEqual([404, 404])
}, 60_000)
