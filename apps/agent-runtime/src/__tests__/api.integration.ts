/** What the routes do, and what the server refuses before a route is called. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { getPerson, listAreaEvents, setGroupRoles, takeEveryRole } from '@nexgile/agent-runtime/store'
import { verifyArea } from '@nexgile/agent-runtime/record'
import { route } from '../http/routes.ts'
import { AREA_FEATURES } from '../features.ts'
import type { Program } from '../program.ts'
import { yearAfter } from '../routes/access-keys.ts'
import { ROUTES } from '../routes/index.ts'
import { ALL_ON } from './all-parts.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let admin: TestCaller
const bodies: unknown[] = []

/** Routes that no program has, for what the server does by itself. */
const TEST_ROUTES = [
  route({ id: 'test.echo', method: 'POST', path: '/api/v1/areas/:area/echo', who: { kind: 'roles', roles: ['operator'] }, summary: 'Echo', body: z.strictObject({ text: z.string() }), maxBody: 1000, answer: z.object({ text: z.string() }), handle: async ({ body }) => { bodies.push(body); return { text: body.text, passwordHash: 'hidden-word' } } }),
  route({ id: 'test.breaks', method: 'GET', path: '/api/v1/areas/:area/breaks', who: { kind: 'roles', roles: ['operator'] }, summary: 'Breaks', answer: z.object({ n: z.number() }), handle: () => Promise.reject(new Error('hidden-word')) }),
  route({ id: 'test.wrong', method: 'GET', path: '/api/v1/areas/:area/wrong', who: { kind: 'roles', roles: ['operator'] }, summary: 'Answers something else', answer: z.object({ n: z.number() }), handle: async () => ({ n: 'hidden-word' as unknown as number }) }),
]

/** What an area says of its parts: nothing while it has none. */
const PARTS = ALL_ON ? { features: AREA_FEATURES } : {}

beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ routes: [...ROUTES, ...TEST_ROUTES] })
  admin = await addPerson(program, 'Ada', { finance: ['administrator'] })
})
afterAll(() => t.drop())

const events = async () => (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { limit: 200 }))).map(({ type, actor, details }) => ({ type, actor, details }))
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

describe('access keys', () => {
  const path = '/api/v1/areas/finance/access-keys'

  test('a key is shown once, works, is kept as a hash alone, and ends when it is revoked', async () => {
    const made = await call(program, admin, 'POST', path, { name: ' Nächtlicher Import 夜 ', role: 'auditor', endsAt: inDays(30) })
    expect(made.status).toBe(201)
    const { id, key } = made.body as { id: string; key: string }
    expect(key).toMatch(/^nxr_[A-Za-z0-9_-]{43}$/)
    const program2: TestCaller = { id, headers: { authorization: `Bearer ${key}` } }
    expect((await call(program, program2, 'GET', '/api/v1/me')).body).toEqual({ kind: 'access_key', id, name: 'Nächtlicher Import 夜', email: null, areas: [{ id: 'finance', name: 'Finance', roles: ['auditor'], ...PARTS, sees: { starts: true, runs: true } }], version: '0.0.0', development: false })

    const listed = (await call(program, admin, 'GET', path)).body.keys.find((k: { id: string }) => k.id === id)
    expect(listed).toMatchObject({ name: 'Nächtlicher Import 夜', start: key.slice(0, 10), role: 'auditor', createdBy: admin.id, createdByName: 'Ada', revokedAt: null, lastUsedAt: expect.any(String) })
    // nowhere in the database, neither in the list nor in a log line
    const rows = await t.owner`select to_jsonb(k)::text as row from access_keys k union all select to_jsonb(e)::text from area_events e`
    expect(rows.map((row: { row: string }) => row.row).join('\n')).not.toContain(key.slice(10))
    expect(JSON.stringify([listed, t.lines])).not.toContain(key.slice(10))

    expect((await call(program, admin, 'DELETE', `${path}/${id}`)).status).toBe(204)
    expect((await call(program, program2, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await call(program, admin, 'DELETE', `${path}/${id}`)).status).toBe(404)
    const mine = (await events()).filter((e) => (e.details as { id?: string }).id === id)
    expect(mine).toEqual([
      { type: 'key.revoked', actor: { kind: 'person', id: admin.id }, details: { id } },
      { type: 'key.created', actor: { kind: 'person', id: admin.id }, details: { id, name: 'Nächtlicher Import 夜', role: 'auditor', endsAt: expect.any(String) } },
    ])
  })

  test('its end is at most a year away, also over a leap day', async () => {
    const create = (endsAt: string) => call(program, admin, 'POST', path, { name: 'x', role: 'operator', endsAt })
    expect((await create(yearAfter(new Date(Date.now() - 5000)).toISOString())).status).toBe(201)
    for (const [endsAt, says] of [[inDays(367), 'is more than a year away'], [inDays(-1), 'is over'], ['2027-02-30T00:00:00Z', 'Invalid'], ['tomorrow', 'Invalid'], ['2027-01-01', 'Invalid']] as const) {
      const { status, body } = await create(endsAt)
      expect({ status, field: body.error.fields[0].field }).toEqual({ status: 400, field: 'endsAt' })
      expect(body.error.fields[0].message).toContain(says)
    }
    expect(yearAfter(new Date('2028-02-29T10:00:00Z')).toISOString()).toBe('2029-03-01T10:00:00.000Z')
  })

  test('no key can approve, and a key makes no key', async () => {
    const { status, body } = await call(program, admin, 'POST', path, { name: 'x', role: 'approver', endsAt: inDays(1) })
    expect(status).toBe(400)
    expect(body.error.message).toContain('an approval is given by a person')
    const key = await addKey(program, 'finance', 'administrator')
    expect((await call(program, key, 'POST', path, { name: 'x', role: 'operator', endsAt: inDays(1) })).status).toBe(403)
    expect((await call(program, key, 'GET', path)).status).toBe(200)
  })

  test('a name is a line that people can read', async () => {
    for (const name of ['', '   ', 'x'.repeat(201), 'a\nb', 'a\u202eb', 'a\u0000b', 5, null]) {
      expect({ name, status: (await call(program, admin, 'POST', path, { name, role: 'operator', endsAt: inDays(1) })).status }).toEqual({ name, status: 400 })
    }
    expect((await call(program, admin, 'POST', path, { name: 'x'.repeat(200), role: 'operator', endsAt: inDays(1) })).status).toBe(201)
  })

  test('a key of another area cannot be revoked from here', async () => {
    const key = await addKey(program, 'sales', 'operator')
    expect((await call(program, admin, 'DELETE', `${path}/${key.id}`)).status).toBe(404)
    expect((await call(program, key, 'GET', '/api/v1/me')).status).toBe(200)
  })
})

describe('people and roles', () => {
  const role = (person: string, name: string, area = 'finance') => `/api/v1/areas/${area}/people/${person}/roles/${name}`

  test('an administrator finds somebody by their address, and gives and takes a role; it counts at the next request', async () => {
    const bo = await addPerson(program, 'Bo')
    const found = await call(program, admin, 'GET', `/api/v1/areas/finance/find-person?email=${encodeURIComponent(`${bo.id}@ACME.test`)}`)
    expect(found.body).toEqual({ people: [{ id: bo.id, name: 'Bo', shownName: 'Bo', email: `${bo.id}@acme.test`, lastSeenAt: expect.any(String), lastSeenOn: expect.any(String) }] })
    expect((await call(program, bo, 'GET', '/api/v1/areas/finance')).status).toBe(404)
    for (const name of ['auditor', 'finance-lead', 'auditor']) expect((await call(program, admin, 'PUT', role(bo.id, name))).status).toBe(204)
    expect((await call(program, bo, 'GET', '/api/v1/me')).body.areas).toEqual([{ id: 'finance', name: 'Finance', roles: ['auditor', 'finance-lead'], ...PARTS, sees: { starts: true, runs: true, ...(ALL_ON && { alerts: true, bases: true }) } }])
    expect((await call(program, bo, 'GET', '/api/v1/areas/finance/people?role=finance-lead')).body).toEqual({ people: [{ id: bo.id, name: 'Bo', shownName: 'Bo', email: `${bo.id}@acme.test`, addressTakenAt: null, absence: null, lastSeenAt: expect.any(String), lastSeenOn: expect.any(String), roles: ['auditor', 'finance-lead'].map((role) => ({ role, source: 'hand', since: expect.any(String), givenBy: { id: admin.id, name: expect.any(String) }, reason: null, through: null, untilDay: null })) }], more: false, next: null })
    expect((await call(program, admin, 'DELETE', role(bo.id, 'auditor'))).body).toEqual({ staysThroughSettings: false })
    expect((await call(program, bo, 'GET', '/api/v1/areas/finance/people')).status).toBe(403)
    expect((await call(program, admin, 'DELETE', role(bo.id, 'auditor'))).status).toBe(404)
    // what was there already is no event
    expect((await events()).filter((e) => (e.details as { person?: string }).person === bo.id).map((e) => [e.type, (e.details as { role: string }).role])).toEqual([['role.taken', 'auditor'], ['role.given', 'finance-lead'], ['role.given', 'auditor']])
  })

  test('the last administrator stays, also when two take the role from each other', async () => {
    const eve = await addPerson(program, 'Eve', { sales: ['administrator'] })
    const refused = await call(program, eve, 'DELETE', role(eve.id, 'administrator', 'sales'))
    expect(refused).toMatchObject({ status: 409, body: { error: { code: 'conflict', message: 'This is the last administrator of the area who stays. Give somebody else the role first, without an end.' } } })
    const flo = await addPerson(program, 'Flo')
    expect((await call(program, eve, 'PUT', role(flo.id, 'administrator', 'sales'))).status).toBe(204)
    const both = await Promise.all([call(program, eve, 'DELETE', role(flo.id, 'administrator', 'sales')), call(program, flo, 'DELETE', role(eve.id, 'administrator', 'sales'))])
    // the second one is refused as the last, or because the role was gone when it was asked for
    expect(both.map((b) => b.status).sort()[0]).toBe(200)
    expect([403, 404, 409]).toContain(both.map((b) => b.status).sort()[1]!)
    const left = await t.owner`select count(*)::int as n from area_roles where area_id = 'sales' and role = 'administrator'`
    expect(left[0].n).toBe(1)
  })

  test('somebody has left: every role of the area goes, also one of the settings, and none of another area', async () => {
    const left = (person: string, area = 'finance') => `/api/v1/areas/${area}/people/${person}`
    const ivo = await addPerson(program, 'Ivo', { finance: ['auditor', 'finance-lead'], sales: ['operator'] })
    await t.owner`insert into area_roles (area_id, person_id, role, source, given_at) values ('finance', ${ivo.id}, 'builder', 'group', now())`
    expect((await call(program, await addPerson(program, 'Jo', { finance: ['operator'] }), 'DELETE', left(ivo.id))).status).toBe(403)
    // nobody of another area can say it here
    expect((await call(program, await addPerson(program, 'Kai', { sales: ['administrator'] }), 'DELETE', left(ivo.id))).status).toBe(404)
    expect((await call(program, admin, 'DELETE', left(ivo.id))).status).toBe(204)
    expect((await call(program, ivo, 'GET', '/api/v1/me')).body.areas.map((one: { id: string }) => one.id)).toEqual(['sales'])
    expect((await call(program, admin, 'GET', '/api/v1/areas/finance/people')).body.people.map((one: { id: string }) => one.id)).not.toContain(ivo.id)
    expect((await events()).filter((e) => (e.details as { person?: string }).person === ivo.id).map((e) => [e.type, e.details])).toEqual(
      ['finance-lead', 'builder', 'auditor'].map((role) => ['role.taken', { person: ivo.id, role, source: role === 'builder' ? 'group' : 'hand', since: expect.any(String), ...(role !== 'builder' && { givenBy: 'test' }), hasLeft: true }]),
    )
    expect((await call(program, admin, 'DELETE', left(ivo.id))).status).toBe(404)
    expect((await call(program, admin, 'DELETE', left('nobody'))).status).toBe(404)
  })

  test('a role is given and taken with a reason, and anybody who may read it sees who had it on which day', async () => {
    const roles = (person: string, area = 'finance') => `/api/v1/areas/${area}/people/${person}/roles`
    const times = async (question: string, who = admin) => (await call(program, who, 'GET', `/api/v1/areas/finance/role-times?${question}`)).body
    const [rae, sid] = [await addPerson(program, 'Rae'), await addPerson(program, 'Sid', { finance: ['auditor'] })]
    const change = (body: object, who = admin, area = 'finance') => call(program, who, 'POST', roles(rae.id, area), body)
    // without a reason nothing changes
    for (const body of [{ role: 'finance-lead', do: 'give' }, { role: 'finance-lead', do: 'give', reason: '  ' }, { role: 'Finance Lead', do: 'give', reason: 'x' }, { role: 'finance-lead', do: 'keep', reason: 'x' }]) expect((await change(body)).status).toBe(400)
    expect((await change({ role: 'finance-lead', do: 'take', reason: 'x' })).status).toBe(404)
    expect((await change({ role: 'finance-lead', do: 'give', reason: 'x' }, sid)).status).toBe(403)
    expect(await change({ role: 'finance-lead', do: 'give', reason: 'Leads the team.' })).toMatchObject({ status: 200, body: { staysThroughSettings: false } })
    // twice is once, and the first reason stays
    expect((await change({ role: 'finance-lead', do: 'give', reason: 'Once more.' })).status).toBe(200)
    expect((await call(program, sid, 'GET', `/api/v1/areas/finance/people?role=finance-lead&search=rae`)).body.people[0].roles).toEqual([{ role: 'finance-lead', source: 'hand', since: expect.any(String), givenBy: { id: admin.id, name: expect.any(String) }, reason: 'Leads the team.', through: null, untilDay: null }])
    expect((await change({ role: 'finance-lead', do: 'take', reason: 'Another team.' })).status).toBe(200)
    const [one, ...others] = (await times(`person=${rae.id}`, sid)).times
    expect(others).toEqual([])
    expect(one).toEqual({
      person: { id: rae.id, name: 'Rae', email: `${rae.id}@acme.test` }, role: 'finance-lead', since: expect.any(String), source: 'hand', through: null, givenBy: { id: admin.id, name: expect.any(String) }, reason: 'Leads the team.',
      until: expect.any(String), untilDay: null, end: 'taken', takenBy: { id: admin.id, name: expect.any(String) }, takenReason: 'Another team.',
    })
    // today in Berlin, and the day before
    const day = (ago: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(Date.parse(one.since) - ago * 86_400_000))
    expect((await times(`person=${rae.id}&day=${day(0)}`)).times).toHaveLength(1)
    expect((await times(`person=${rae.id}&day=${day(1)}`)).times).toEqual([])
    expect((await call(program, admin, 'GET', '/api/v1/areas/finance/role-times?day=2026-02-30')).status).toBe(400)
    expect((await call(program, admin, 'GET', '/api/v1/areas/finance/role-times?after=nonsense')).status).toBe(400)
    // page by page
    const first = await times('limit=1')
    const second = await times(`limit=1&after=${encodeURIComponent(first.next)}`)
    expect([first.times.length, second.times.length, JSON.stringify(first.times) === JSON.stringify(second.times)]).toEqual([1, 1, false])
    expect((await events()).filter((e) => (e.details as { person?: string }).person === rae.id).map((e) => [e.type, e.details])).toEqual([
      ['role.taken', { person: rae.id, role: 'finance-lead', source: 'hand', since: one.since, givenBy: admin.id, givenReason: 'Leads the team.', reason: 'Another team.' }],
      ['role.given', { person: rae.id, role: 'finance-lead', source: 'hand', reason: 'Leads the team.' }],
    ])
    // the last administrator
    const eva = await addPerson(program, 'Eva', { sales: ['administrator'] })
    await t.owner`delete from area_roles where area_id = 'sales' and role = 'administrator' and person_id <> ${eva.id}`
    expect(await call(program, eva, 'POST', roles(eva.id, 'sales'), { role: 'administrator', do: 'take', reason: 'x' })).toMatchObject({ status: 409, body: { error: { reason: 'last_administrator' } } })
  })

  test('the roles that packages ask for stand beside the five, with what asks for them', async () => {
    const { roles } = (await call(program, admin, 'GET', '/api/v1/areas/finance/roles')).body as { roles: Array<{ role: string; people: number; asks: Array<{ package: string; steps: string[] }> }> }
    expect(roles.slice(0, 5).map(({ role }) => role)).toEqual(['builder', 'approver', 'operator', 'auditor', 'administrator'])
    expect(new Set(roles.map(({ role }) => role)).size).toBe(roles.length)
    for (const { people } of roles) expect(people).toBeGreaterThanOrEqual(0)
  })

  test('nobody says of themselves that they have left, and of two administrators who say it about each other one stays', async () => {
    const left = (person: string) => `/api/v1/areas/sales/people/${person}`
    await t.owner`delete from area_roles where area_id = 'sales' and role = 'administrator'`
    const lin = await addPerson(program, 'Lin', { sales: ['administrator'] })
    expect(await call(program, lin, 'DELETE', left(lin.id))).toMatchObject({ status: 409, body: { error: { message: 'You cannot say this about yourself. Ask another administrator of the area.' } } })
    // one whose account is turned off is nobody who could go on
    const off = await addPerson(program, 'Off', { sales: ['administrator'] }, { deactivated: true })
    const kim = await addPerson(program, 'Kim', { finance: ['operator'] })
    await program.runtime.store.inArea('sales', async (tx) => {
      expect(await takeEveryRole(tx, lin.id)).toBe('last')
      expect(await takeEveryRole(tx, kim.id)).toEqual([])
      expect(await takeEveryRole(tx, off.id)).toMatchObject([{ role: 'administrator', source: 'hand' }])
    })
    const max = await addPerson(program, 'Max', { sales: ['administrator'] })
    const both = await Promise.all([call(program, lin, 'DELETE', left(max.id)), call(program, max, 'DELETE', left(lin.id))])
    expect(both.map((b) => b.status).sort()[0]).toBe(204)
    expect([403, 404, 409]).toContain(both.map((b) => b.status).sort()[1]!)
    expect((await t.owner`select count(*)::int as n from area_roles where area_id = 'sales' and role = 'administrator'`)[0].n).toBe(1)
  })

  test('a role of the settings ends there: by hand it is refused, and said when it stays', async () => {
    const gil = await addPerson(program, 'Gil')
    await program.runtime.store.asAdministrator((tx) => setGroupRoles(tx, gil.id, [{ area: 'finance', role: 'operator' }], new Date()))
    expect(await call(program, admin, 'DELETE', role(gil.id, 'operator'))).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining('comes from the settings') } } })
    expect((await call(program, admin, 'PUT', role(gil.id, 'operator'))).status).toBe(204)
    expect(await call(program, admin, 'DELETE', role(gil.id, 'operator'))).toMatchObject({ status: 200, body: { staysThroughSettings: true } })
    expect((await call(program, gil, 'GET', '/api/v1/areas/finance')).status).toBe(200)
  })

  test('nobody who has not signed in, or who was turned off, gets a role; and no role with a strange name', async () => {
    const off = await addPerson(program, 'Off', {}, { deactivated: true })
    for (const id of ['nobody', off.id, "'; drop table people; --"]) expect((await call(program, admin, 'PUT', role(encodeURIComponent(id), 'operator'))).status).toBe(404)
    for (const name of ['Operator', 'a%20b', 'x'.repeat(65)]) expect((await call(program, admin, 'PUT', role(admin.id, name))).status).toBe(400)
    expect(await program.runtime.store.asAdministrator((tx) => getPerson(tx, admin.id))).toMatchObject({ name: 'Ada' })
  })

  test('the record of the area holds after all this', async () => {
    expect(await verifyArea({ store: program.runtime.store }, 'finance')).toMatchObject({ problems: [] })
  })
})

describe('what the server refuses by itself', () => {
  let operator: TestCaller
  let key: TestCaller
  beforeAll(async () => {
    operator = await addPerson(program, 'Op', { finance: ['operator'] })
    key = await addKey(program, 'finance', 'operator')
  })
  const echo = '/api/v1/areas/finance/echo'
  const send = (headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer> | ReadableStream = JSON.stringify({ text: 'a' })) => fetch(`${program.url}${echo}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })

  test('with a session, a request of another site, and one that does not say where it comes from', async () => {
    const { cookie, origin } = operator.headers as { cookie: string; origin: string }
    expect(origin).toBe('https://tools.example.com')
    const before = bodies.length
    const foreign: Array<Record<string, string>> = [{ cookie, origin: 'https://evil.example.com' }, { cookie, origin: 'null' }, { cookie, origin: 'https://tools.example.com.evil.example' }, { cookie }, { cookie, 'sec-fetch-site': 'cross-site' }, { cookie, 'sec-fetch-site': 'same-site' }, { cookie, origin: 'http://tools.example.com' }]
    for (const headers of foreign) {
      expect({ headers, status: (await send(headers)).status }).toEqual({ headers, status: 403 })
    }
    expect(bodies.length).toBe(before)
    expect((await send({ cookie, origin })).status).toBe(200)
    expect((await send({ cookie, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    // a program is no browser: it sends no cookie by itself
    expect((await send(key.headers)).status).toBe(200)
  })

  test('a body that is too large, no JSON, of another type or with other fields', async () => {
    const all = async (headers: Record<string, string>, body: string | Uint8Array<ArrayBuffer> | ReadableStream) => {
      const answer = await send({ ...key.headers, ...headers }, body)
      return [answer.status, ((await answer.json()) as { error: { code: string } }).error?.code]
    }
    expect(await all({}, JSON.stringify({ text: 'x'.repeat(1000) }))).toEqual([413, 'too_large'])
    const stream = new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(100).fill(32)); c.close() } })
    expect(await all({}, stream)).toEqual([413, 'too_large'])
    expect(await all({ 'content-type': 'text/plain' }, '{"text":"a"}')).toEqual([415, 'wrong_type'])
    expect(await all({ 'content-type': 'application/x-www-form-urlencoded' }, 'text=a')).toEqual([415, 'wrong_type'])
    expect(await all({ 'content-type': 'application/json; charset=utf-8' }, '{"text":"a"}')).toEqual([200, undefined as never])
    for (const body of ['', '{', '[]', 'null', '{"text":5}', '{"text":"a","more":1}', new Uint8Array([0x7b, 0xff, 0x7d])]) expect(await all({}, body)).toEqual([400, 'bad_request'])
  })

  test('sends only what the answer names, and nothing of an error', async () => {
    expect(await (await send(key.headers)).json()).toEqual({ text: 'a' })
    for (const path of ['breaks', 'wrong']) {
      const { status, body } = await call(program, key, 'GET', `/api/v1/areas/finance/${path}`)
      expect(status).toBe(500)
      expect(JSON.stringify(body)).not.toContain('hidden-word')
      const logged = t.lines.find((l) => l.event === 'request_failed' && l.request === body.error.requestId)
      expect(logged).toMatchObject({ level: 'error', route: `test.${path}` })
    }
    expect(JSON.stringify(t.lines)).not.toContain('hidden-word')
  })

  test('an address or a method that is not there', async () => {
    expect((await call(program, key, 'GET', '/api/v1/nothing')).body.error.code).toBe('not_found')
    const { status, headers } = await call(program, key, 'PATCH', '/api/v1/me')
    expect([status, headers.get('allow')]).toEqual([405, 'GET'])
    expect((await call(program, key, 'GET', '/api/v1/areas/%ff/people')).status).toBe(400)
    const head = await fetch(`${program.url}/api/v1/me`, { method: 'HEAD', headers: key.headers })
    expect([head.status, await head.text()]).toEqual([200, ''])
  })

  test('answers below the path of its address, whether the proxy cuts it off or not', async () => {
    for (const path of ['/agents/health/live', '/health/live', '/agents/api/v1/me', '/api/v1/me']) expect({ path, status: (await call(program, key, 'GET', path)).status }).toEqual({ path, status: 200 })
    for (const path of ['/agentsx/health/live', '/agents/agents/health/live', '/other/health/live']) expect({ path, status: (await call(program, key, 'GET', path)).status }).toEqual({ path, status: 404 })
  })

  test('every answer has the headers that keep a browser safe, and its number', async () => {
    const { headers } = await call(program, NOBODY, 'GET', '/api/v1/me')
    expect(Object.fromEntries(['content-security-policy', 'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'cache-control', 'x-robots-tag'].map((name) => [name, headers.get(name)]))).toEqual({
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'referrer-policy': 'no-referrer',
      'strict-transport-security': 'max-age=31536000',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    })
    expect(headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
  })
})
