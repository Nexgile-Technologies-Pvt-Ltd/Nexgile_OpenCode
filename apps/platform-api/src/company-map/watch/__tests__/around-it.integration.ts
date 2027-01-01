/** Ways around what CMP-8 (#2440) keeps, tried on purpose: tokens, bodies that are broken or too large, names that are SQL, and an organisation with 500 people. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyMapSourceChanges, CompanyMapSourceChangesList } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { COMPANY_MAP_FLAG } from '../../flag.ts'
import { type Columns, CUSTOMER, CUSTOMERS, INVOICE, INVOICES, type MadeUpTable, renamed, type WatchWorld, watchWorld } from './watch-world.ts'

let w: WatchWorld
let erp: string
let count = 0
const DAY = 86_400_000

beforeAll(async () => { w = await watchWorld('around-it') }, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
beforeEach(async () => {
  count += 1
  await w.clear()
  await w.sql`delete from notifications`
  erp = await w.source(`ERP ${count}`)
  await w.addApproved(`object/invoice-${count}`, INVOICE(erp))
  await w.addApproved(`object/customer-${count}`, CUSTOMER(erp))
  await w.addApproved(`number/turnover-${count}`, { object: `invoice-${count}`, formula: 'sum(amount)', day: 'day' })
  await w.tells(erp, tables())
  await w.look()
  w.pass(DAY)
}, 60_000)

const tables = (invoices: Columns = INVOICES, customers: Columns = CUSTOMERS): MadeUpTable[] => [{ name: 'invoices', columns: invoices }, { name: 'customers', columns: customers }]
const gone = async (to: string) => { await w.tells(erp, tables(renamed(INVOICES, { amount: to }))); await w.look() }
const own = (list: CompanyMapSourceChangesList): CompanyMapSourceChanges => list.items.find(({ source }) => source === erp)!
const now = async (who: Person = w.admin) => own((await w.w.call(who, 'GET', w.url('/source-changes'))).body as CompanyMapSourceChangesList)
const same = (one: CompanyMapSourceChanges) => ({ mark: one.mark, answers: [{ id: one.changes[0]!.id, is: 'same' as const, fit: 0 }] })

test('a token sees what its person sees when it has the right for it, and never answers, reads again or asks the agent', async () => {
  await gone('total')
  const withScopes = async (kind: 'personal' | 'service', scopes: string[]) => {
    const at = new Date(w.w.clock.now)
    const { token } = await w.inA((tx) => insertToken(tx, { kind, userId: kind === 'personal' ? w.admin.userId : null, name: `t-${Math.random()}`, scopes: scopes as never, serviceRole: kind === 'service' ? 'admin' : null, createdBy: w.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + DAY) }))
    return (method: string, path: string, body?: unknown) => w.w.call(null, method, w.url(path), body, { authorization: `Bearer ${token}` })
  }
  const body = same(await now())
  for (const kind of ['personal', 'service'] as const) {
    const all = await withScopes(kind, ['org:read', 'company_map:read', 'company_map:write'])
    const list = await all('GET', '/source-changes')
    expect([kind, list.status, (list.body as CompanyMapSourceChangesList).may]).toEqual([kind, 200, { answer: false, look: false }])
    for (const [path, sent] of [[`/source-changes/${erp}`, body], [`/source-changes/${erp}/repair`, {}], [`/source-changes/${erp}/look`, {}]] as const) {
      const no = await all('POST', path, sent)
      expect([kind, path, [401, 403].includes(no.status)]).toEqual([kind, path, true])
    }
    const narrow = await (await withScopes(kind, ['org:read']))('GET', '/source-changes')
    expect([kind, narrow.status, narrow.headers.get('www-authenticate')]).toEqual([kind, 403, 'Bearer error="insufficient_scope", scope="company_map:read"'])
    expect(narrow.text).not.toMatch(/invoices|amount|ERP/)
  }
  expect((await w.entry(`number/turnover-${count}`)).state).toBe('outdated')
})

test('a body that is empty, broken, in another encoding, of another type or too large changes nothing, and the answer says which', async () => {
  await gone('total')
  const good = same(await now())
  const send = async (path: string, raw: string | Uint8Array<ArrayBuffer>, type = 'application/json') => {
    const res = await w.w.fetch(`${BASE}${w.url(path)}`, { method: 'POST', headers: { ...authHeaders(w.admin, new URL(BASE).origin), 'content-type': type }, body: raw })
    return { status: res.status, text: await res.text() }
  }
  const utf16 = new Uint8Array(new Uint16Array([...JSON.stringify(good)].map((one) => one.charCodeAt(0))).buffer)
  const at = `/source-changes/${erp}`
  const wrong: Array<[string, string | Uint8Array<ArrayBuffer>, number, string?]> = [
    ['nothing', '', 400], ['half of it', JSON.stringify(good).slice(0, 40), 400], ['a list', '[]', 400], ['null', 'null', 400], ['UTF-16', utf16, 400],
    ['bytes that are no text', new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), 400], ['a form', 'mark=1', 415, 'application/x-www-form-urlencoded'],
    ['5 MB', JSON.stringify({ ...good, mark: 'x'.repeat(5_000_000) }), 413],
    ['10,000 answers', JSON.stringify({ mark: good.mark, answers: Array.from({ length: 10_000 }, (_, n) => ({ id: `c${n}`, is: 'right' })) }), 400],
    ['a fit that is none', JSON.stringify({ ...good, answers: [{ ...good.answers[0], fit: 1e9 }] }), 400],
  ]
  for (const [what, raw, status, type] of wrong) {
    const got = await send(at, raw, type)
    expect([what, got.status]).toEqual([what, status])
    expect(got.text.length).toBeLessThan(4_000)
  }
  // the two that hold nothing take nothing
  for (const path of [`${at}/repair`, `/source-changes/${erp}/look`]) for (const [raw, status] of [['{"more":1}', 400], ['[1]', 400], [JSON.stringify({ x: 'x'.repeat(5_000_000) }), 413]] as const) expect([path, (await send(path, raw)).status]).toEqual([path, status])
  expect((await w.entry(`number/turnover-${count}`)).state).toBe('outdated')
  expect((await w.w.call(w.admin, 'POST', w.url(at), good)).status).toBe(200)
})

test('a column whose new name is SQL, markup or a word of SQL is a name like any other: it stands there as it is, and is taken as it is', async () => {
  const names = [`total"; drop table company_map_texts; --`, `/* ' */ or 1=1`, '<img src=x onerror=alert(1)>', 'select', 'Total Amount', `it's ${'a'.repeat(48)}`]
  for (const name of names) {
    await gone(name)
    const seen = await now()
    expect([name, seen.changes.length, seen.changes[0]?.fits[0]?.column]).toEqual([name, 1, name])
    expect((await w.w.call(w.admin, 'POST', w.url(`/source-changes/${erp}`), same(seen))).status).toBe(200)
    const entry = await w.entry(`object/invoice-${count}`)
    expect([name, entry.state, (entry.content.fields as Record<string, { column?: string }>).amount!.column]).toEqual([name, 'approved', name])
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    expect((await w.w.call(w.admin, 'POST', w.url(`/source-changes/${erp}`), same(await now()))).status).toBe(200)
    w.pass(DAY)
  }
  expect((await w.entry(`number/turnover-${count}`)).state).toBe('approved')
})

test('500 people: whoever is responsible hears it once, and where nobody is whoever may approve; nobody else does, and the look takes no longer than a moment', async () => {
  await w.sql.unsafe(`
    insert into users (id, primary_email, display_name, last_sign_in_at) select gen_random_uuid(), 'many-' || i || '@load.test', i::text, now() from generate_series(1, 500) i;
    insert into memberships (org_id, user_id, role, invited_by, created_at, signed_in_on, signed_in_by, used_on)
      select '${w.A}', id, case when display_name::int <= 20 then 'admin' when display_name::int <= 300 then 'editor' else 'viewer' end, '${w.owner.userId}', now(), current_date, 'account', current_date
      from users where primary_email like 'many-%@load.test';`)
  try {
    // the editor is responsible for the two that stand there already. For this one a role is, and who approved it has left
    await w.addApproved(`object/billing-${count}`, { ...INVOICE(erp), title: 'Billing', owner: 'role:finance' })
    await w.look()
    w.pass(DAY)
    await w.sql`update company_map_texts set about = jsonb_set(about::jsonb, '{approvers}', ${[crypto.randomUUID()]}::jsonb)::json where org_id = ${w.A} and to_version is null`
    const from = performance.now()
    await gone('total')
    expect(performance.now() - from).toBeLessThan(5_000)
    const heard = (await w.sql`select m.role, count(*)::int as n, count(distinct n.user_id)::int as people from notifications n join memberships m on m.user_id = n.user_id and m.org_id = n.org_id where n.org_id = ${w.A} and n.type = 'company_map.source_changed' group by m.role order by m.role`) as unknown as Array<{ role: string; n: number; people: number }>
    expect(heard.map((one) => ({ ...one }))).toEqual([{ role: 'admin', n: 21, people: 21 }, { role: 'editor', n: 1, people: 1 }, { role: 'owner', n: 1, people: 1 }])
  } finally {
    await w.sql`delete from notifications where org_id = ${w.A}`
    await w.sql`delete from memberships where org_id = ${w.A} and user_id in (select id from users where primary_email like 'many-%@load.test')`
  }
}, 60_000)

test('with the switch off each of the routes says that this part is off and nothing else, and what was found stays for the day it is on again', async () => {
  await gone('total')
  const seen = await now()
  const routes = [['GET', '/source-changes', undefined], ['POST', `/source-changes/${erp}`, same(seen)], ['POST', `/source-changes/${erp}/look`, {}], ['POST', `/source-changes/${erp}/repair`, {}]] as const
  await w.flag(COMPANY_MAP_FLAG, false)
  try {
    for (const who of [w.owner, w.viewer]) for (const [method, path, body] of routes) {
      const no = await w.w.call(who, method, w.url(path), body)
      expect([method, path, no.status, no.body.error.code]).toEqual([method, path, 403, who === w.viewer && method === 'POST' ? expect.stringMatching(/^(feature_disabled|forbidden)$/) : 'feature_disabled'])
      expect(no.text).not.toMatch(/invoices|total|ERP/)
    }
  } finally { await w.flag(COMPANY_MAP_FLAG, true) }
  expect((await now()).mark).toBe(seen.mark)
})
