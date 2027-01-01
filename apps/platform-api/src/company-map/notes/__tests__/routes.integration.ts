/** CMP-6 (#2438): the routes of notes and terms beside the map, asked by everybody who can ask, with everything that can be sent, and while rights go away. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { PostgresIdempotencyStore } from '../../../http/middleware/idempotency.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { type NotesWorld, notesWorld } from './notes-world.ts'

const IN_90 = 'A customer with a paid order in the last 90 days.'
const IN_12 = 'Customer with an order in the last 12 months.'
let n: NotesWorld
let sales: string
beforeAll(async () => { n = await notesWorld(); sales = (await n.connect('Sales')).id }, 60_000)
beforeEach(() => n.clear())
afterAll(() => n?.close(), 60_000)

/** A term that says something else than the entry, for somebody to decide about. */
async function contradiction(who: Person = n.P.editor) {
  await n.note(sales, 'active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  const term = await n.term('active customer', IN_12, { who, project: await n.project('SHOP', 'organisation', who) })
  await n.read()
  return { term, row: await n.row(term) }
}

test('each role does what it may: an owner and an admin decide, an editor asks the writer, and for a viewer, who may not ask the source, there is no entry and nothing to decide', async () => {
  const { term, row } = await contradiction()
  const may = { owner: [true, true], admin: [true, true], editor: [false, true], member: [false, true], viewer: [false, false] } as const
  for (const [name, [decide, ask]] of Object.entries(may)) {
    const who = n.P[name as keyof typeof may]
    const seen = await n.row(term, who)
    // nobody asks themselves
    expect([name, seen.state, seen.may]).toEqual([name, name === 'viewer' ? 'none' : 'differs', { decide, ask: ask && who !== n.P.editor }])
    if (!decide) for (const right of ['entry', 'this', 'both'] as const) expect([name, await n.refused(n.decideAs(who, row.id!, right, row.version!))]).toEqual([name, '403 forbidden'])
  }
  expect(await n.refused(n.askAs(n.P.viewer, row.id!))).toBe('403 forbidden')
  expect(await n.refused(n.askAs(n.P.editor, row.id!))).toBe('409 conflict gone')
  await n.ok(n.askAs(n.P.member, row.id!))
  expect((await n.decide(await n.row(term), 'both', n.P.owner)).state).toBe('own')
  expect((await n.audited()).map(({ action, actor }) => [action, actor])).toEqual([['company_map.note_asked', 'user'], ['company_map.note_decided', 'user']])
})

test('a program with a token gets nothing here, whoever made the token and whatever it may: these are pages for people who decide', async () => {
  const { row } = await contradiction()
  const at = new Date(n.w.clock.now)
  for (const kind of ['personal', 'service'] as const) {
    for (const scopes of [['org:read'], ['org:read', 'company_map:read', 'company_map:write']]) {
      const { token } = await n.w.t.db.withOrg(n.A, (tx) => insertToken(tx, { kind, userId: kind === 'personal' ? n.P.owner.userId : null, name: `t-${Math.random()}`, scopes: scopes as never, serviceRole: kind === 'service' ? 'admin' : null, createdBy: n.P.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }), { name: 'test.token' })
      const calls: [string, string, unknown?][] = [['GET', '/notes'], ['GET', '/known-word?word=churn'], ['POST', `/notes/${row.id}`, { right: 'entry', expectedVersion: row.version }], ['POST', `/notes/${row.id}/ask`, {}]]
      for (const [method, path, body] of calls) {
        const answer = await n.app.call(null, method, n.at(path), body, { authorization: `Bearer ${token}` })
        expect([kind, path, answer.status, answer.text.includes('active customer')]).toEqual([kind, path, 401, false])
      }
    }
  }
  expect(await n.audited()).toEqual([])
})

test('what is no decision is refused with a sentence that names the field, and nothing changes', async () => {
  const { term, row } = await contradiction()
  const path = `/notes/${row.id}`
  const wrong: [string, unknown, string][] = [
    [path, undefined, 'body'], [path, {}, 'body.right'], [path, { right: 'entry' }, 'body.expectedVersion'], [path, { right: 'mine', expectedVersion: 1 }, 'body.right'], [path, { right: 'entry', expectedVersion: '1' }, 'body.expectedVersion'],
    [path, { right: 'entry', expectedVersion: 1.5 }, 'body.expectedVersion'], [path, { right: 'entry', expectedVersion: 1, by: n.P.owner.userId }, 'by'], [path, [], 'body'], [path, null, 'body'], [`${path}/ask`, { to: n.P.owner.userId }, 'to'],
  ]
  for (const [to, body, names] of wrong) {
    const answer = await n.app.call(n.P.admin, 'POST', n.at(to), body)
    expect([body, answer.status, answer.text.includes(names)]).toEqual([body, 400, true])
  }
  const raw = (body: string | Uint8Array<ArrayBuffer>, type = 'application/json') => n.app.fetch(`${BASE}${n.at(path)}`, { method: 'POST', body, headers: { cookie: n.P.admin.cookie, 'content-type': type, 'x-csrf-token': n.P.admin.csrfToken, origin: BASE } })
  for (const [body, type, status] of [['{"right":', undefined, 400], [new Uint8Array([0xff, 0xfe, 0x7b]), undefined, 400], ['right=entry', 'application/x-www-form-urlencoded', 415], [JSON.stringify({ right: 'entry', expectedVersion: 1, text: 'x'.repeat(3_000_000) }), undefined, 413]] as const) expect([type, (await raw(body, type)).status]).toEqual([type, status])
  for (const id of ['x', '00000000-0000-0000-0000', encodeURIComponent('../entries')]) expect([400, 404]).toContain((await n.decideAs(n.P.admin, id, 'entry', 1)).status)
  for (const word of ['', 'x'.repeat(500)]) expect((await n.app.call(n.P.editor, 'GET', n.at(`/known-word?word=${word}`))).status).toBe(400)
  expect([(await n.row(term)).state, await n.audited()]).toEqual(['differs', []])
})

test('the same press twice with one key is one decision, also when the second one reaches another copy of the service', async () => {
  const { term, row } = await contradiction()
  const keys = () => new PostgresIdempotencyStore(n.w.t.db, { now: () => n.w.clock.now })
  const copy = () => n.w.app({ deps: { flags: n.w.deps.flags, idempotency: keys() } })
  const [one, other] = [copy(), copy()]
  const press = (by: typeof n.app) => by.call(n.P.admin, 'POST', n.at(`/notes/${row.id}`), { right: 'entry', expectedVersion: row.version }, { 'idempotency-key': 'one-press-of-adam' })
  const answers = await Promise.all([press(one), press(other)])
  for (const again of [one, other]) answers.push(await press(again))
  // whoever comes while the first one works hears that it is on its way, and everybody after it gets the same answer
  for (const { status } of answers.slice(0, 2)) expect([200, 409]).toContain(status)
  expect(answers.slice(2).map(({ status, body }) => [status, (body as { note: { state: string } }).note.state])).toEqual([[200, 'taken_over'], [200, 'taken_over']])
  expect([(await n.row(term)).state, (await n.audited()).length, (await n.told(n.P.editor)).length]).toEqual(['taken_over', 1, 1])
})

test('whoever loses the right, leaves or signs out while the page is open does nothing more', async () => {
  const { term, row } = await contradiction()
  const leaving = await n.w.signIn(`leaving-${Date.now()}@a.test`)
  await addMember(n.w, n.A, leaving, 'admin')
  const roleIs = (role: string) => n.sql`update memberships set role = ${role} where org_id = ${n.A} and user_id = ${leaving.userId}`
  const press = () => n.refused(n.decideAs(leaving, row.id!, 'this', row.version!))
  expect((await n.row(term, leaving)).may.decide).toBe(true)
  await roleIs('editor')
  expect(await press()).toBe('403 forbidden')
  await roleIs('admin')
  await n.sql`delete from memberships where org_id = ${n.A} and user_id = ${leaving.userId}`
  expect(await press()).toBe('404 not_found')
  await addMember(n.w, n.A, leaving, 'admin')
  await n.sql`update user_sessions set revoked_at = now() where user_id = ${leaving.userId}`
  expect(await press()).toBe('401 unauthenticated')
  expect([(await n.row(term)).state, await n.audited()]).toEqual(['differs', []])
})

test('the audit log says who decided what about which entry, and holds none of the two texts', async () => {
  const { term, row } = await contradiction()
  await n.decide(row, 'this')
  const rows = await n.sql`select action, actor_id as who, details::text as details, occurred_at as at from audit_events where org_id = ${n.A} and action like 'company_map.%' order by occurred_at desc, id desc limit 20` as { action: string; who: string; details: string; at: Date }[]
  const decided = rows.find(({ action }) => action === 'company_map.note_decided')!
  expect([decided.who, JSON.parse(decided.details)]).toEqual([n.P.admin.userId, { entry: 'word/active-customer', from: 'term', right: 'this' }])
  for (const { action, details } of rows) expect([action, /paid order|last 12 months|active customer/i.test(details)]).toEqual([action, false])
  // what the writer said is a draft until somebody else approves it
  expect((await n.row(term)).state).toBe('proposed')
})
