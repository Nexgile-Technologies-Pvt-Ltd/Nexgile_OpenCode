/**
 * A link that somebody draws is tried against the data of two sources (GRF-2 #2452; docs/security/company-map.md: C2, S1, S2, O4): with the rights of this person in both of them, and no key of
 * a source in the answer, in the record of questions, in the audit log or in the map.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyMapLinkTried, type CompanyMapLinkTry, type DataConnection } from '@nexgile/platform-client'
import { dataWorld, type DataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { TRY_TITLE } from '../try-link.ts'

type Shop = Awaited<ReturnType<typeof openShop>>
let [x, crmShop, erpShop]: [DataWorld, Shop, Shop] = [undefined!, undefined!, undefined!]
let [crm, erp]: [DataConnection, DataConnection] = [undefined!, undefined!]
const SEEN = { seen: { schemas: ['sales'], tables: [] } }
/** Numbers that are found in no id, no time and no count: the search at the end looks for them. */
const numbers = Array.from({ length: 900 }, (_, at) => 88_420_000 + at * 41)

beforeAll(async () => {
  [x, crmShop, erpShop] = await Promise.all([dataWorld(), openShop(), openShop()])
  for (const key of ['cloud.company_map']) await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await x.w.deps.flags.refresh()
  // two claims for an order, and each ninth order is not there
  const claims = numbers.map((_, at) => ({ id: `K${at}`, order_ref: `00${numbers[at >> 1]! + ((at >> 1) % 9 === 8 ? 7 : 0)}`, note: 'made up' }))
  await crmShop.admin.query('create table sales.claims (id text primary key, order_ref text, secret_ref text, note text)')
  await crmShop.admin.query("insert into sales.claims select r->>'id', r->>'order_ref', r->>'order_ref', r->>'note' from jsonb_array_elements($1::jsonb) r", [JSON.stringify(claims)])
  await crmShop.admin.query('create table sales.stages (id int primary key, name text); insert into sales.stages values (1, \'new\')')
  await crmShop.admin.query(`grant select on sales.claims, sales.stages to ${crmShop.reader}; analyze sales.claims`)
  await erpShop.admin.query('create table sales.orders_of_erp (number bigint primary key, customer text, closed text)')
  await erpShop.admin.query("insert into sales.orders_of_erp select n::bigint, 'C' || (n::bigint % 50), 'x' from jsonb_array_elements_text($1::jsonb) n", [JSON.stringify(numbers)])
  await erpShop.admin.query(`grant select on sales.orders_of_erp to ${erpShop.reader}; analyze sales.orders_of_erp`)
  crm = await x.connected(crmShop.body({ name: 'CRM' }), { ...SEEN, hidden: [{ schema: 'sales', table: 'claims', column: 'secret_ref', shown: 'nothing' }] })
  erp = await x.connected(erpShop.body({ name: 'ERP' }), { seen: { schemas: ['sales'], tables: [] } })
}, 120_000)
afterAll(async () => { await x?.close(); await Promise.all([crmShop?.close(), erpShop?.close()]) }, 60_000)
beforeEach(() => { x.w.clock.now += 61_000 })

const claim = (more: Partial<CompanyMapLinkTry['from']['places'][number]> = {}): CompanyMapLinkTry['from'] => ({ title: 'Claim', isThing: false, places: [{ source: 'crm', table: 'sales.claims', columns: ['id', 'order_ref', 'note'], key: ['id'], ...more }] })
const order = (more: Partial<CompanyMapLinkTry['from']['places'][number]> = {}, isThing = true): CompanyMapLinkTry['from'] => ({ title: 'Order', isThing, places: [{ source: 'erp', table: 'orders_of_erp', columns: ['number', 'customer'], key: ['number'], ...more }] })
const send = (body: unknown, who: Person = x.P.editor, org = x.A) => x.w.call(who, 'POST', `/api/v1/orgs/${org}/company-map/graph/try-link`, body)
const attempt = async (body: CompanyMapLinkTry, who?: Person): Promise<CompanyMapLinkTried> => {
  const answer = await send(body, who)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return CompanyMapLinkTried.parse(answer.body)
}
const questions = async (id: string) => (await x.w.t.admin`select title, statement, state, user_id as "userId" from data_questions where connection_id = ${id} order by asked_at, id`) as unknown as Array<{ title: string; statement: string; state: string; userId: string }>

describe('a link is tried', () => {
  test('the field and its rule are found in two sources, and how many find a partner', async () => {
    const found = await attempt({ from: claim(), to: order() })
    if (!found.ok) throw new Error(JSON.stringify(found))
    expect(found.link.count.looked).toBeGreaterThan(200)
    expect(found.link).toMatchObject({ holds: 'from', place: 0, columns: ['order_ref'], many: 'from', count: { several: 0, empty: 0 } })
    expect(found.link.rule).toEqual({ zeros: 'none' })
    const { one, none, looked } = found.link.count
    expect(one + none).toBe(looked)
    expect(Math.abs(one / looked - 8 / 9)).toBeLessThan(0.08)
    for (const { id } of [crm, erp]) {
      const all = await questions(id)
      expect(all.length).toBeGreaterThan(0)
      for (const question of all) expect(question).toMatchObject({ title: TRY_TITLE, userId: x.P.editor.userId, state: 'ok' })
    }
  }, 60_000)

  test('what somebody chooses is tried as they chose it, drawn the other way round too, and a field that fits nothing says so', async () => {
    const chosen = await attempt({ from: order(), to: claim(), chosen: { holds: 'to', place: 0, columns: ['order_ref'], rule: { zeros: 'none' } } })
    expect(chosen).toMatchObject({ ok: true, link: { holds: 'to', columns: ['order_ref'], many: 'to', rule: { zeros: 'none' } } })
    const wrong = await attempt({ from: claim(), to: order(), chosen: { holds: 'from', place: 0, columns: ['note'] } })
    // it is tried as they chose it, and the count says what it is worth
    expect(wrong).toMatchObject({ ok: true, link: { columns: ['note'], count: { looked: 1, one: 0, none: 1 } } })
  }, 60_000)

  test('of a thing that has several rows for one key only the first counts, and what a part says about its rows is no rule', async () => {
    const ask = (more: object): CompanyMapLinkTry => ({ from: order(), to: { ...claim({ key: ['order_ref'], rule: { zeros: 'none' }, ...more }), isThing: true }, chosen: { holds: 'from', place: 0, columns: ['number'] } })
    expect(await attempt(ask({ isFirst: true }))).toMatchObject({ ok: true, link: { many: 'none', count: { several: 0 } } })
    expect(await attempt(ask({}))).toMatchObject({ ok: true, link: { many: 'to', count: { one: 0 } } })
    expect((await send(ask({ rule: { zeros: 'none', first_by: 'note' } }))).status).toBe(400)
  }, 60_000)

  test('two lists in two sources need a thing, and within one source they do not', async () => {
    expect(await attempt({ from: claim(), to: order({}, false) })).toMatchObject({ ok: false, why: 'two_sources' })
    expect(await attempt({ from: claim(), to: { title: 'Stage', isThing: false, places: [{ source: 'crm', table: 'stages', columns: ['id'], key: ['id'] }] } })).toMatchObject({ ok: false })
  }, 60_000)
})

describe('with the rights of whoever draws it', () => {
  const same = (one: CompanyMapLinkTried) => JSON.stringify(one)
  test('a source that is not for them, and one that nobody has, get the same answer, and no question goes out', async () => {
    await x.change(erp.id, { audience: { of: 'people', people: [] } })
    try {
      const before = (await questions(erp.id)).length
      const closed = await attempt({ from: claim(), to: order() })
      const nobody = await attempt({ from: claim(), to: order({ source: 'no-such-source' }) })
      expect(closed).toEqual({ ok: false, why: 'no_way', source: 'erp', because: null })
      expect(same(nobody).replace('no-such-source', 'erp')).toBe(same(closed))
      expect((await questions(erp.id)).length).toBe(before)
    } finally { await x.change(erp.id, { audience: { of: 'everyone', people: [] } }) }
  }, 60_000)

  test('a hidden column and a closed table are not there, and a hidden column is never what joins', async () => {
    const hidden = await attempt({ from: claim({ columns: ['id', 'secret_ref'] }), to: order() })
    expect(hidden).toMatchObject({ ok: false })
    expect(JSON.stringify(hidden)).not.toContain('secret_ref')
    const chosen = await attempt({ from: claim({ columns: ['id', 'secret_ref'] }), to: order(), chosen: { holds: 'from', place: 0, columns: ['secret_ref'] } })
    const unknown = await attempt({ from: claim({ columns: ['id', 'nothing_ref'] }), to: order(), chosen: { holds: 'from', place: 0, columns: ['nothing_ref'] } })
    expect(chosen).toEqual(unknown)
    await x.change(erp.id, { seen: { schemas: [], tables: [] } })
    try {
      expect(await attempt({ from: claim(), to: order() })).toEqual({ ok: false, why: 'no_table', source: 'erp', because: null })
      expect(await attempt({ from: claim(), to: order({ table: 'no_such_table' }) })).toEqual({ ok: false, why: 'no_table', source: 'erp', because: null })
    } finally { await x.change(erp.id, SEEN) }
  }, 60_000)

  test('without the right, from outside, for a token and with a wrong body nobody is asked', async () => {
    const before = [(await questions(crm.id)).length, (await questions(erp.id)).length]
    const body = { from: claim(), to: order() }
    expect((await send(body, x.P.viewer)).status).toBe(403)
    expect((await send(body, x.outsider)).status).toBe(404)
    expect((await x.w.call(null, 'POST', `/api/v1/orgs/${x.A}/company-map/graph/try-link`, body)).status).toBe(401)
    for (const wrong of [{}, { from: claim() }, { ...body, sql: 'select 1' }, { ...body, from: { ...claim(), places: [] } }, { ...body, from: claim({ rule: { zeros: 'many' } }) }, { ...body, chosen: { holds: 'both', place: 0, columns: ['id'] } }, { ...body, chosen: { holds: 'from', place: 0, columns: ['id'], rule: { run: 'drop table' } } }]) {
      expect([JSON.stringify(wrong).slice(0, 60), (await send(wrong)).status]).toEqual([expect.any(String), 400])
    }
    // the place of a table that is not in the list
    expect(await attempt({ ...body, chosen: { holds: 'from', place: 7, columns: ['order_ref'] } })).toMatchObject({ ok: false })
    expect([(await questions(crm.id)).length, (await questions(erp.id)).length]).toEqual(before)
  }, 60_000)

  test('a source that does not answer says why, without what its database said', async () => {
    await x.change(erp.id, { isPaused: true })
    try { expect(await attempt({ from: claim(), to: order() })).toMatchObject({ ok: false, why: 'not_asked', source: 'ERP' }) } finally { await x.change(erp.id, { isPaused: false }) }
  }, 60_000)
})

test('a name of a table or a column is never part of a command', async () => {
  const bad = `claims"; drop table sales.claims; --`
  expect(await attempt({ from: claim({ table: bad }), to: order() })).toMatchObject({ ok: false, why: 'no_table' })
  expect(await attempt({ from: claim({ columns: [`order_ref"; drop table sales.claims; --`] }), to: order() })).toMatchObject({ ok: false })
  expect((await crmShop.admin.query('select count(*)::int as n from sales.claims')).rows).toEqual([{ n: 900 }])
}, 60_000)

test('no key of a source stands anywhere afterwards: not in the record, the audit log, the map or an answer', async () => {
  const tables = (await x.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as unknown as Array<{ name: string }>
  for (const { name } of tables) {
    const rows = (await x.w.t.admin.unsafe(`select row_to_json(t)::text as text from "${name}" t limit 5000`)) as unknown as Array<{ text: string }>
    for (const { text } of rows) expect([name, numbers.slice(0, 300).find((n) => text.includes(String(n)))]).toEqual([name, undefined])
  }
}, 120_000)
