/**
 * ONE-2 (#2442), ONE-1 (#2441): a key rule is looked for in two sources in the name of one person. Each question goes the way that a typed one goes: their rights, hidden columns, the
 * limits and the record of questions. No key of a customer stands anywhere afterwards.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { findKeyRule, sayMeeting, sayRule, type KeyEnd, type KeyPlace } from '@nexgile/agent-ontology/across'
import type { DataConnection } from '@nexgile/platform-client'
import { dataWorld, type DataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import { MAP_FLAG } from '../../../data-connections/env.ts'
import { ApiError } from '../../../http/errors.ts'
import { type PersonSource, type Reader, sourceOfPerson } from '../source.ts'

type Shop = Awaited<ReturnType<typeof openShop>>
let [x, crmShop, erpShop]: [DataWorld, Shop, Shop] = [undefined!, undefined!, undefined!]
let [crm, erp]: [DataConnection, DataConnection] = [undefined!, undefined!]
let editor: Reader

const SEEN = { seen: { schemas: ['sales'], tables: [] } }
/** Numbers that are found in no id, no time and no count: the search at the end looks for them. */
const numbers = Array.from({ length: 1_600 }, (_, at) => 77_310_000 + at * 37)
const fill = async ({ admin, reader }: Shop, table: string, key: string, keys: readonly string[]) => {
  await admin.query(`create table sales.${table} ("${key}" text primary key, name text, iban text)`)
  await admin.query(`insert into sales.${table} select k, 'Somebody ' || n, 'DE00' || n from jsonb_array_elements_text($1::jsonb) with ordinality as t(k, n)`, [JSON.stringify(keys)])
  await admin.query(`grant select on sales.${table} to ${reader}; analyze sales.${table}`)
}

beforeAll(async () => {
  [x, crmShop, erpShop] = await Promise.all([dataWorld(), openShop(), openShop()])
  await Promise.all([
    fill(crmShop, 'clients', 'id', numbers.slice(0, 1_400).map((n) => `C-${n}`)),
    fill(erpShop, 'kna1', 'KUNNR', numbers.slice(200).map((n) => String(n).padStart(10, '0'))),
  ])
  crm = await x.connected(crmShop.body({ name: 'CRM' }), SEEN)
  erp = await x.connected(erpShop.body({ name: 'ERP' }), { ...SEEN, hidden: [{ schema: 'sales', table: 'kna1', column: 'iban', shown: 'nothing' }, { schema: 'sales', table: 'kna1', column: 'name', shown: 'last_four' }] })
  editor = { orgId: x.A, userId: x.P.editor.userId, manages: false }
}, 120_000)
afterAll(async () => { await x?.close(); await Promise.all([crmShop?.close(), erpShop?.close()]) }, 60_000)

const open = (reader: Reader, id: string, env = x.env) => sourceOfPerson(env, reader, id, { title: 'The map looks for the key of customers', signal: AbortSignal.timeout(60_000) })
const placeIn = (source: PersonSource, name: string, columns: string[]): KeyPlace => ({ table: source.tables.find((table) => table.name === name)!, columns })
const endOf = (source: PersonSource, name: string, column: string): KeyEnd => ({ ...placeIn(source, name, [column]), source: source.name, ask: source.ask })
const asked = async (id: string) => (await x.w.t.admin`select title, statement, state, reason, user_id as "userId", row_count as rows from data_questions where connection_id = ${id} order by asked_at, id`) as Array<{ title: string; statement: string; state: string; reason: string | null; userId: string; rows: number | null }>
const met = async (reader: Reader, left: string, right: string) => findKeyRule(endOf(await open(reader, left), 'clients', 'id'), endOf(await open(reader, right), 'kna1', 'KUNNR'))

describe('a key rule, in the name of one person', () => {
  test('is found over two sources with a limit of 1,000 rows for an answer, and each question stands in the record as theirs', async () => {
    const meeting = await met(editor, crm.id, erp.id)
    if (!meeting.ok) throw new Error(JSON.stringify(meeting))
    expect([sayRule(meeting.lead), sayRule(meeting.other)]).toEqual(['take "C-" off', 'no zeros in front'])
    // 1,200 of 1,400 have a partner. Only a part was compared, and nobody was asked for more than the connection gives
    expect(meeting.proof).toMatchObject({ all: false, lead: { rows: 1_400, keys: 1_400, same: 0, sameOf: 1_400 }, other: { rows: 1_400, keys: 1_400, same: 0, sameOf: 1_400 } })
    for (const side of [meeting.proof.lead, meeting.proof.other]) { expect(side.looked).toBeGreaterThan(100); expect(side.looked).toBeLessThan(1_000) }
    expect(sayMeeting(meeting, { lead: 'CRM', other: 'ERP' }).join(' ')).toContain('Not every key was compared, but the same part on both sides')
    for (const { id } of [crm, erp]) {
      const questions = await asked(id)
      expect(questions.length).toBeGreaterThanOrEqual(4)
      for (const one of questions) expect(one).toMatchObject({ state: 'ok', userId: editor.userId, title: 'The map looks for the key of customers' })
      expect(questions.some(({ statement }) => statement.includes('$1') && /values were asked with it and are not written down/.test(statement))).toBe(true)
      expect((await x.audits(id)).filter(({ action }) => action === 'data.asked')).toHaveLength(questions.length)
    }
  }, 60_000)

  test('two organisations at the same moment: each gets its own, and nothing of the other', async () => {
    const shop = await openShop()
    try {
      // the same table there, with one customer twice without the zeros
      await fill(shop, 'clients', 'id', [...numbers.slice(0, 500).map((n) => `C-${n}`), 'C-077310000'])
      await fill(shop, 'kna1', 'KUNNR', [...numbers.slice(0, 500).map((n) => String(n).padStart(10, '0')), `${numbers[0]}`])
      const [B, owner] = [x.c.orgB.id, x.outsider]
      const { connection } = await x.call(owner, 'POST', x.at('', B), shop.body({ name: 'CRM' }), 201)
      await x.work()
      const now = await x.call(owner, 'GET', x.at(connection.id, B), undefined, 200)
      await x.call(owner, 'PATCH', x.at(connection.id, B), { expectedVersion: now.connection.version, ...SEEN }, 200)
      const theirs: Reader = { orgId: B, userId: owner.userId, manages: true }
      const [ours, others] = await Promise.all([met(editor, crm.id, erp.id), met(theirs, connection.id, connection.id)])
      expect(ours).toMatchObject({ ok: true, proof: { lead: { rows: 1_400 } } })
      expect(others).toMatchObject({ ok: false, why: 'joins', proof: { lead: { rows: 501 } } })
      // neither can name a source of the other one
      await expect(open(theirs, crm.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(open(editor, connection.id)).rejects.toMatchObject({ code: 'not_found' })
    } finally { await shop.close() }
  }, 90_000)

  test('without a person nothing is asked', async () => {
    const before = (await asked(crm.id)).length
    for (const reader of [undefined, null, {}, { orgId: x.A }, { orgId: x.A, userId: '' }]) {
      await expect(open(reader as unknown as Reader, crm.id)).rejects.toBeInstanceOf(ApiError)
    }
    expect((await asked(crm.id)).length).toBe(before)
  })

  test('a source that is open for some people only is not there for the others, and one that is closed while it is looked at says so', async () => {
    const closed = await x.connected(crmShop.body({ name: 'closed' }), { ...SEEN, audience: { of: 'people', people: [x.P.editor.userId] } })
    const viewer: Reader = { orgId: x.A, userId: x.P.viewer.userId, manages: false }
    await expect(open(viewer, closed.id)).rejects.toMatchObject({ code: 'not_found' })
    const source = await open(editor, closed.id)
    await x.change(closed.id, { audience: { of: 'people', people: [x.P.owner.userId] } })
    const meeting = await findKeyRule(endOf(source, 'clients', 'id'), endOf(await open(editor, erp.id), 'kna1', 'KUNNR'))
    expect(meeting).toEqual({ ok: false, why: 'not_asked', source: 'closed', because: 'no_right' })
    await x.change(closed.id, { audience: { of: 'everyone', people: [] }, isPaused: true })
    expect(await findKeyRule(endOf(source, 'clients', 'id'), endOf(await open(editor, erp.id), 'kna1', 'KUNNR'))).toEqual({ ok: false, why: 'not_asked', source: 'closed', because: 'lost' })
  }, 60_000)

  test('a hidden column is no column of the source, and whoever names it gets no answer', async () => {
    const source = await open(editor, erp.id)
    const kna1 = source.tables.find(({ name }) => name === 'kna1')!
    // one that is shown in part is none either: two keys with the same end would be one
    expect(kna1.columns.map(({ name }) => name)).toEqual(['KUNNR'])
    expect(source.tables.map(({ schema }) => schema)).not.toContain('hr')
    expect(source.firstRows!(kna1)).toBe(true)
    const place: KeyPlace = { table: { ...kna1, columns: [...kna1.columns, { name: 'iban', kind: 'text', type: 'text', nullable: true }] }, columns: ['iban'] }
    expect(await source.ask.keys(place, 100)).toEqual({ ok: false, why: 'no_right' })
  }, 30_000)

  // PRV-4 (#2479): whoever sees only some rows of a table asks a list of them, in which no index helps. A list that is read once for each value keeps the database of a company busy for seconds
  test('values are looked for in a table of which somebody sees only some rows, and it is read once for all of them', async () => {
    const shop = await openShop()
    const { admin, reader } = shop
    const mapIs = async (isOn: boolean) => {
      await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await x.w.deps.flags.refresh()
    }
    await admin.query(`
      create schema own; create table own.customers (code text primary key, owner text); create table own.orders (id int primary key, customer text);
      insert into own.customers select 'C-' || n, case when n % 2 = 0 then '${x.P.editor.email}' else 'somebody@acme.test' end from generate_series(1, 2000) n;
      insert into own.orders select n, 'C-' || (1 + n % 2400) from generate_series(1, 6000) n;
      alter table own.customers enable row level security; create policy own_rows on own.customers using (owner = current_setting('nexgile.person', true));
      grant usage on schema own to ${reader}; grant select on all tables in schema own to ${reader}; analyze own.customers, own.orders;`)
    try {
      await mapIs(true)
      const all = (name: string) => ({ schema: 'own', name, column: null, is: null, field: null })
      const connection = await x.connected(shop.body({ name: 'Own rows' }), { seen: { schemas: ['own'], tables: [] }, rows: { by: 'database', tables: [{ ...all('customers'), sees: 'own' }, { ...all('orders'), sees: 'all' }] } })
      const { reader: questions } = await open(editor, connection.id)
      const [from, to] = [{ schema: 'own', name: 'orders' }, { schema: 'own', name: 'customers' }]
      // 1,001 different ones are taken, and she sees every other customer
      const found = await questions.matches({ from: { ...from, columns: ['customer'] }, to: { ...to, columns: ['code'] } })
      expect(found).toMatchObject({ values: 1_001, all: false })
      expect(found!.found).toBeGreaterThan(300)
      expect(found!.found).toBeLessThan(700)
      expect((await questions.search({ from: { ...from, column: 'customer' }, to: [{ ...to, column: 'code' }, { ...to, column: 'owner' }] }))!.found[1]).toBe(0)
      // what a session has read is counted when it ends
      await admin.query('select pg_terminate_backend(pid, 5000) from pg_stat_activity where usename = $1', [reader])
      const [{ rows }] = (await admin.query(`select (seq_tup_read + coalesce(idx_tup_fetch, 0))::int as rows from pg_stat_user_tables where schemaname = 'own' and relname = 'customers'`)).rows as [{ rows: number }]
      // all of them for each value would be two million
      expect(rows).toBeGreaterThan(2_000)
      expect(rows).toBeLessThan(40_000)
    } finally {
      await mapIs(false)
      await shop.close()
    }
  }, 60_000)

  test('an answer with more rows than the connection gives is no answer, and a limit that is used up says so', async () => {
    const small = await x.connected(crmShop.body({ name: 'small' }), SEEN)
    await x.change(small.id, { limits: { ...small.limits, rows: 50 } })
    const source = await open(editor, small.id)
    expect(source.ask.most).toBe(50)
    expect(await source.ask.keys(placeIn(source, 'clients', ['id']), 100)).toEqual({ ok: false, why: 'too_much' })
    // and who asks by the limit gets a rule all the same
    expect(await findKeyRule(endOf(source, 'clients', 'id'), endOf(await open(editor, erp.id), 'kna1', 'KUNNR'))).toMatchObject({ ok: true, proof: { all: false, lead: { same: 0, sameOf: 1_400 } } })
  }, 60_000)

  // it has to be the last one: everything that the others asked is there then
  test('no key of a customer stands in the record, in the log or in another table', async () => {
    const source = await open(editor, crm.id)
    expect(await source.ask.rows(placeIn(source, 'clients', ['id']), [[`C-${numbers[5]}`]], ['name'])).toMatchObject({ ok: true, value: [{ key: [`C-${numbers[5]}`] }] })
    const known = new RegExp(numbers.map(String).join('|'))
    const tables = (await x.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
    expect(tables.length).toBeGreaterThan(50)
    const found: string[] = []
    for (const { name } of tables) {
      const [row] = (await x.w.t.admin.unsafe(`select string_agg(t::text, ' ') as all from public."${name.replaceAll('"', '""')}" t`)) as Array<{ all: string | null }>
      if (known.test(row?.all ?? '')) found.push(name)
    }
    for (const line of [...x.w.logs(), ...x.api.logs()]) if (known.test(JSON.stringify(line))) found.push('a log')
    expect(found).toEqual([])
  }, 60_000)
})
