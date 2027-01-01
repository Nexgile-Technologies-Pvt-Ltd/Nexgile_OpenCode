/** CTL-7 (#2387): who chooses, who signs in, whose sign-in a call has, and how each of them ends. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DESK_CLIENT, DESK_PEOPLE, deskKey } from '../../../../../../infra/dev/fake-oauth-mcp/tickets.ts'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { A, API, app, ask, askStates, at, audits, B, beginIn, bootstrapTokenOf, call, choose, choosesThere, clear, closeWorld, comesBack, desk, deskUrl, flip, FLAG, isThere, KEYED, limits, log, look, MCP, me, mine, noOf, ok, openWorld, P, report, shared, signIn, sources, states, Talk, tryReport, w, whyNot } from './world.ts'

beforeAll(() => openWorld('persons'))
afterAll(closeWorld)
beforeEach(clear)

const NONE = { state: 'none' as const, account: null, signedInAt: null, until: null, endedAt: null, lastUsedAt: null }
const person = (who: { userId: string }) => ({ person: who.userId })

describe('a call goes out as the person whom it serves', () => {
  test('two people ask the same source in one workspace, get different answers, and the record of the source shows them', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    expect(await signIn(P.admin, id, 'mia')).toEqual({ kind: 'person-source', result: 'ok', source: id })
    expect(await signIn(P.editor, id, 'eddie')).toMatchObject({ result: 'ok' })
    const [mia, eddie] = [new Talk(ws.session, id, person(P.admin)), new Talk(ws.session, id, person(P.editor))]
    expect(await mia.use('find_tickets')).toBe('T-1: The lamp Ariel flickers\nT-3: Coffee machine on floor 2')
    expect(await eddie.use('find_tickets')).toBe('T-2: Salary letter of the press team\nT-3: Coffee machine on floor 2')
    expect(await eddie.use('write_ticket', { text: 'New bulb' })).toBe('Written by eddie@tickets.test.')
    expect(desk.record.map((r) => [r.person, r.what])).toEqual([['mia', 'find_tickets'], ['eddie', 'find_tickets'], ['eddie', 'write_ticket']])
    expect(desk.written).toEqual([{ person: 'eddie', text: 'New bulb' }])
    // the owner of the workspace never signed in, and is nobody's robot
    expect(await whyNot(new Talk(ws.session, id, person(P.owner)).use('find_tickets'))).toBe('sign_in_needed')
  })

  test('an API below its address, with a token and with a key, in each place where a key can be', async () => {
    const ways = {
      header: KEYED(),
      bearer: KEYED({ way: { by: 'bearer', scheme: 'Token' } }),
      query: KEYED({ way: { by: 'query', name: 'key' } }),
    }
    for (const [name, source] of Object.entries(ways)) {
      await clear()
      const ws = await shared(source)
      const id = await choose(ws, 'tickets-key')
      const done = ok(await me(P.admin, 'POST', `/${A}/${id}`, { key: { key: deskKey('mia') } })).done
      expect([name, done.mine.state, done.signIn]).toEqual([name, 'signed_in', { by: 'key', parts: ['key'] }])
      const res = await ask(ws.session, { source: id, for: person(P.admin), path: '/tickets?words=lamp' })
      expect([name, res.status, ((await res.json()) as any).tickets.length]).toEqual([name, 200, 2])
    }
    await clear()
    const ws = await shared(KEYED({ way: { by: 'basic' } }), API())
    const [keyed, api] = [await choose(ws, 'tickets-key'), '']
    expect(api).toBe('')
    ok(await me(P.editor, 'POST', `/${A}/${keyed}`, { key: { 'user name': 'eddie', password: deskKey('eddie') } }))
    expect((await mine(P.editor))[0]!.mine.account).toBe('eddie')
    const made = await ask(ws.session, { source: keyed, for: person(P.editor), method: 'POST', path: '/tickets', headers: { 'content-type': 'application/json' }, body: '{"text":"Größe ü 🏭"}' })
    expect([made.status, desk.written]).toEqual([201, [{ person: 'eddie', text: 'Größe ü 🏭' }]])
  })

  test('the API finds out itself where people sign in', async () => {
    const ws = await shared(API())
    const id = await choose(ws, 'tickets-api')
    expect(await signIn(P.admin, id, 'mia')).toMatchObject({ result: 'ok' })
    expect(((await (await ask(ws.session, { source: id, for: person(P.admin), path: '/me' })).json()) as any).account).toBe('mia@tickets.test')
  })

  test('what it is known by never comes back, however the source repeats it, and a cookie does not either', async () => {
    const ws = await shared(API(), KEYED())
    const id = await choose(ws, 'tickets-api')
    const keyed = await choose(ws, 'tickets-key')
    await signIn(P.admin, id, 'mia')
    // the same address twice is one source: the second choice was for the first one's
    expect(keyed).toBe(id)
    const res = await ask(ws.session, { source: id, for: person(P.admin), path: '/echo?a=1', headers: { authorization: 'Bearer mine', cookie: 'x=1', 'x-nexgile-person': 'x', 'x-nexgile-cowork-thread': 't', 'x-forwarded-for': '1.2.3.4', 'X-Own': 'kept' } })
    const text = await res.text()
    const { headers } = JSON.parse(text) as { headers: Record<string, string | undefined> }
    expect<unknown>([headers.authorization, headers.cookie, headers['x-nexgile-person'], headers['x-nexgile-cowork-thread'], headers['x-forwarded-for'], headers['x-own']]).toEqual(['Bearer [hidden]', undefined, undefined, undefined, undefined, 'kept'])
    expect(res.headers.get('x-asked-with')).toBe('Bearer [hidden]')
    expect(text).not.toContain('made-up-access')
    const cookie = await ask(ws.session, { source: id, for: person(P.admin), path: '/me' })
    expect(cookie.headers.get('set-cookie')).toBeNull()
    // a workspace tells the source's own answer, and one of the platform, from any other's
    const refused = await ask(ws.session, { source: id, for: person(P.owner), path: '/me' })
    expect([cookie, refused].map((answer) => [answer.headers.get('x-nexgile-answer'), noOf(answer)])).toEqual([['1', null], [null, 'sign_in_needed']])
  })

  test('a redirect goes back as it is, and nothing leaves the address of the source', async () => {
    const ws = await shared(API(), MCP())
    const [id, mcp] = [await choose(ws, 'tickets-api'), await choose(ws, 'tickets')]
    await signIn(P.admin, id, 'mia')
    await signIn(P.admin, mcp, 'mia')
    const away = await ask(ws.session, { source: id, for: person(P.admin), path: '/elsewhere' })
    expect([away.status, away.headers.get('location')]).toEqual([302, 'https://files.tickets.test/T-1.pdf'])
    for (const path of ['/../login/userinfo', '/%2e%2e/login/userinfo', 'https://other.test/', '\\..\\x', 'me', '', '/a/..%2f..%2flogin']) {
      const res = await ask(ws.session, { source: id, for: person(P.admin), path })
      expect([path, res.status, noOf(res)]).toEqual([path, 400, 'not_below'])
    }
    // two slashes are a path of the source itself, and no other host
    expect((await ask(ws.session, { source: id, for: person(P.admin), path: '//other.test/x' })).status).toBe(404)
    for (const over of [{ path: '/x' }, { method: 'GET' }, { method: 'PUT' }]) expect(noOf(await ask(ws.session, { source: mcp, for: person(P.admin), method: 'POST', ...over }))).toBe('not_below')
    expect(desk.record).toEqual([])
  })

  test('an MCP server that is behind a slash is the same one', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    desk.make({ hasSlash: true })
    expect(await new Talk(ws.session, id, person(P.admin)).use('find_tickets')).toContain('T-1')
    expect(desk.record.map((r) => r.person)).toEqual(['mia'])
  })

  test('nobody is asked for who is not there, only looks on, or left', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets', { mode: 'both' })
    for (const [who, as] of [[P.admin, 'mia'], [P.editor, 'eddie'], [P.owner, 'olivia']] as const) await signIn(who, id, as)
    const why = (whom: object) => whyNot(new Talk(ws.session, id, whom as never).use('who_am_i'))
    expect(await why(person(P.viewer))).toBe('nobody')
    expect(await why(person(P.outsider))).toBe('nobody')
    expect(await why({ person: crypto.randomUUID() })).toBe('nobody')
    expect(await why(person(P.editor))).toBe('it worked')
    // their page was closed 25 hours ago
    await isThere(ws.id, P.editor, new Date(w.clock.now - 25 * 3_600_000))
    expect(await why(person(P.editor))).toBe('nobody')
    await isThere(ws.id, P.editor, new Date(w.clock.now - 3_600_000))
    expect(await why(person(P.editor))).toBe('it worked')
    await w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${ws.id} and user_id = ${P.editor.userId}`
    expect(await why(person(P.editor))).toBe('nobody')
    await w.t.admin`delete from workspace_access where workspace_id = ${ws.id} and user_id = ${P.admin.userId}`
    expect(await why(person(P.admin))).toBe('nobody')
    expect(await why(person(P.owner))).toBe('it worked')
  })

  test('work that nobody waits for: as its owner where that is allowed, else as nobody', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.owner, id, 'olivia')
    const night = { work: 'automation:nightly-report' }
    expect(await whyNot(new Talk(ws.session, id, night).use('who_am_i'))).toBe('nobody')
    // nobody in its chat says who the owner is
    const [{ name }] = await w.t.admin<[{ name: string }]>`select display_name as name from users where id = ${P.owner.userId}`
    expect(await states(ws.session, night, id)).toEqual({ person: P.owner.userId, name, states: [] })
    await choose(ws, 'tickets', { unattended: true })
    expect(await new Talk(ws.session, id, night).use('who_am_i')).toBe('olivia@tickets.test')
    expect(await states(ws.session, night, id)).toMatchObject({ person: P.owner.userId, states: [{ id, state: 'signed_in' }] })
    expect(await states(ws.session, person(P.owner), id)).not.toHaveProperty('name')
    // a cloud run is its requester's, and of no other workspace
    expect(await whyNot(new Talk(ws.session, id, { work: `run:${crypto.randomUUID()}` }).use('who_am_i'))).toBe('nobody')
    ok(await me(P.owner, 'DELETE', `/${A}/${id}`))
    expect(await whyNot(new Talk(ws.session, id, night).use('who_am_i'))).toBe('sign_in_needed')
  })

  test('a session at the source is of one sign-in: another account begins its own', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    const talk = new Talk(ws.session, id, person(P.admin))
    expect(await talk.use('who_am_i')).toBe('mia@tickets.test')
    const before = talk.session!
    await signIn(P.admin, id, 'mia-other')
    const over = await talk.say('tools/call', { name: 'who_am_i', arguments: {} })
    expect([over.status, noOf(over)]).toEqual([404, null])
    expect(await talk.use('who_am_i')).toBe('mia.other@tickets.test')
    expect(talk.session).not.toBe(before)
    // Eddie cannot go on in it, also when he knows its name
    await signIn(P.editor, id, 'eddie')
    const eddie = new Talk(ws.session, id, person(P.editor))
    eddie.session = talk.session
    expect((await eddie.say('tools/call', { name: 'who_am_i', arguments: {} })).status).toBe(404)
    expect(desk.record.map((r) => r.person)).toEqual(['mia', 'mia-other'])
    // and the desk was not even asked in the session of somebody else
    expect(desk.strangers).toBe(0)
    // the first account was given back at the desk
    await sources.told()
    expect([desk.liveOf('mia'), desk.liveOf('mia-other')]).toEqual([0, 1])
  })

  test('only a runner reaches it, for what its own workspace has', async () => {
    const ws = await shared(MCP())
    const other = await shared()
    const id = await choose(ws, 'tickets')
    await signIn(P.owner, id, 'olivia')
    expect(await whyNot(new Talk(other.session, id, person(P.owner)).use('who_am_i'))).toBe('changed')
    expect(await states(other.session, person(P.owner), id)).toEqual({ person: P.owner.userId, states: [] })
    for (const session of ['', 'made-up', 'x'.repeat(300)]) expect((await ask(session, { source: id, for: person(P.owner), method: 'POST' })).status).toBe(401)
    const init = (headers: Record<string, string>, body: string) => app.request('/internal/v1/runner/person-sources/call', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${ws.session}`, ...headers }, body })
    const type = { 'content-type': 'application/x-nexgile-call' }
    expect((await init({ ...type, origin: 'https://evil.test' }, '{}\n')).status).toBe(403)
    expect((await init({ 'content-type': 'application/json' }, '{}\n')).status).toBe(415)
    for (const body of ['', '{}', '{}\n', 'no json\n', `${JSON.stringify({ source: id, for: { person: 'x' }, method: 'GET', path: '/', headers: {} })}\n`, `${JSON.stringify({ source: id, for: person(P.owner), method: 'TRACE', path: '/', headers: {} })}\n`, `${'x'.repeat(140_000)}\n`]) {
      expect((await init(type, body)).status).toBe(400)
    }
    // what a runner begins with is not enough
    expect((await ask(bootstrapTokenOf(ws.id), { source: id, for: person(P.owner), method: 'POST' })).status).toBe(401)
    expect((await app.request('/internal/v1/runner/person-sources/call', { listener: 'public', method: 'POST', headers: { authorization: `Bearer ${ws.session}`, ...type }, body: '{}\n' })).status).toBe(404)
    expect(desk.record).toEqual([])
  })

  test('600 calls a minute for one person, and 1,200 from one workspace: then it waits, and the others go on', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.owner, id, 'olivia')
    await signIn(P.editor, id, 'eddie')
    const [olivia, eddie] = [new Talk(ws.session, id, person(P.owner)), new Talk(ws.session, id, person(P.editor))]
    const spend = async (key: string, calls: number) => { for (let i = 0; i < calls; i++) await limits.hit(`person_sources:${key}`, calls, 60) }
    await spend(`person:${A}:${P.owner.userId}`, 600)
    const no = await olivia.say('initialize')
    expect([no.status, noOf(no), Number(no.headers.get('retry-after')) > 0]).toEqual([429, null, true])
    expect(await eddie.use('who_am_i')).toBe('eddie@tickets.test')
    const [{ id: runner }] = await w.t.admin<[{ id: string }]>`select id from runner_instances where workspace_id = ${ws.id} and stopped_at is null`
    await spend(`runner:${runner}`, 1_200)
    expect((await eddie.say('ping')).status).toBe(429)
    w.clock.now += 61_000
    await isThere(ws.id, P.owner)
    expect(await olivia.use('who_am_i')).toBe('olivia@tickets.test')
  })
})

describe('a sign-in is renewed, and ends', () => {
  test('an access that ends every hour is renewed once, however many threads ask at the same moment', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    for (let hour = 1; hour <= 3; hour++) {
      w.clock.now += 3_600_000
      await isThere(ws.id, P.admin)
      const talks = Array.from({ length: 12 }, () => new Talk(ws.session, id, person(P.admin)))
      expect(new Set(await Promise.all(talks.map((t) => t.use('who_am_i'))))).toEqual(new Set(['mia@tickets.test']))
      expect([desk.counts.renewals, desk.counts.reused]).toEqual([hour, 0])
    }
  })

  test('taken back before its time it is renewed at once; what is sent goes through once', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    const talk = new Talk(ws.session, id, person(P.admin))
    await talk.use('who_am_i')
    desk.make({ forgetAccess: 'mia' })
    await talk.use('write_ticket', { text: 'once' })
    expect([desk.written.length, desk.counts.renewals]).toEqual([1, 1])
  })

  test('a source that forgot the renewal asks the person again, and says so once', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    desk.make({ forgetRenewals: 'mia', forgetAccess: 'mia' })
    const all = await Promise.all(Array.from({ length: 8 }, () => whyNot(new Talk(ws.session, id, person(P.admin)).use('who_am_i'))))
    expect(new Set(all)).toEqual(new Set(['sign_in_ended']))
    expect((await mine(P.admin))[0]!.mine).toMatchObject({ state: 'ended', account: 'mia@tickets.test', endedAt: expect.any(String) })
    expect((await audits()).filter((a) => a.action === 'person_source.ended').map((a) => a.details)).toEqual([{ kind: 'mcp', user_id: P.admin.userId }])
    expect(await states(ws.session, person(P.admin), id)).toEqual({ person: P.admin.userId, states: [{ id, state: 'ended', signIn: null }] })
    expect((await look(ws, 'tickets'))!.source!.people).toEqual({ signedIn: 0, ended: 1 })
    await signIn(P.admin, id, 'mia')
    expect(await new Talk(ws.session, id, person(P.admin)).use('who_am_i')).toBe('mia@tickets.test')
  })

  test('Nexgile has another address now: it registers itself once more, and whoever signed in before goes on', async () => {
    const today = sources.callbackUrl
    const moveTo = (callbackUrl: string) => void Object.assign(sources, { callbackUrl })
    moveTo('https://before.nexgile.test/api/v1/oauth/source-callback')
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    expect(await signIn(P.admin, id, 'mia')).toMatchObject({ result: 'ok' })
    moveTo(today)
    // two at the same moment
    const pages = await Promise.all([beginIn(P.editor, id), beginIn(P.owner, id)])
    for (const [who, as, page] of [[P.editor, 'eddie', pages[0]!], [P.owner, 'olivia', pages[1]!]] as const) expect(await comesBack(who, await choosesThere(page, as))).toMatchObject({ result: 'ok' })
    const whoAmI = (who: typeof P.admin) => new Talk(ws.session, id, person(who)).use('who_am_i')
    for (let hour = 1; hour <= 2; hour++) {
      w.clock.now += 3_600_000
      for (const who of [P.admin, P.editor, P.owner]) await isThere(ws.id, who)
      expect(await Promise.all([P.admin, P.editor, P.owner].map(whoAmI))).toEqual(['mia@tickets.test', 'eddie@tickets.test', 'olivia@tickets.test'])
      expect([desk.counts.renewals, desk.counts.reused]).toEqual([3 * hour, 0])
    }
    // the service takes no program any more: with the client of today nothing changes
    desk.make({ noRegistration: true })
    expect(await signIn(P.editor, id, 'eddie')).toMatchObject({ result: 'ok' })
  })

  test('without a renewal it ends when its time is over; the page says until when', async () => {
    desk.make({ noRenewals: true, accessSeconds: 7200 })
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    expect((await mine(P.admin))[0]!.mine.until).toBe(new Date(w.clock.now + 7_200_000).toISOString())
    w.clock.now += 7_190_000
    expect(await new Talk(ws.session, id, person(P.admin)).use('who_am_i')).toBe('mia@tickets.test')
    w.clock.now += 20_000
    expect(await whyNot(new Talk(ws.session, id, person(P.admin)).use('who_am_i'))).toBe('sign_in_ended')
  })

  test('a source that is away ends nobody', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    w.clock.now += 3_600_000
    await isThere(ws.id, P.admin)
    desk.make({ isAway: true })
    expect(await whyNot(new Talk(ws.session, id, person(P.admin)).use('who_am_i'))).toBe('unreachable')
    desk.make({ isAway: false })
    expect(await new Talk(ws.session, id, person(P.admin)).use('who_am_i')).toBe('mia@tickets.test')
  })

  test('a key that the source does not take any more is over; one no about one thing is not', async () => {
    const ws = await shared(KEYED())
    const id = await choose(ws, 'tickets-key')
    ok(await me(P.admin, 'POST', `/${A}/${id}`, { key: { key: deskKey('mia') } }))
    expect((await ask(ws.session, { source: id, for: person(P.admin), path: '/forbidden' })).status).toBe(403)
    expect((await mine(P.admin))[0]!.mine.state).toBe('signed_in')
    desk.make({ forgetKey: 'mia' })
    expect(noOf(await ask(ws.session, { source: id, for: person(P.admin), path: '/tickets' }))).toBe('sign_in_ended')
    expect((await mine(P.admin))[0]!.mine.state).toBe('ended')
  })

  test('the person ends it, an administrator ends one or all, and the next call asks again', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    for (const [who, as] of [[P.admin, 'mia'], [P.editor, 'eddie'], [P.owner, 'olivia']] as const) await signIn(who, id, as)
    const list = ok(await call('GET', `/person-sources/${id}/people?q=EDDIE@tickets`)) as { items: any[]; total: number }
    expect([list.total, list.items[0].person.id, list.items[0].signIn.account]).toEqual([1, P.editor.userId, 'eddie@tickets.test'])
    expect(ok(await me(P.admin, 'DELETE', `/${A}/${id}`)).source.mine).toEqual(NONE)
    expect(ok(await call('DELETE', `/person-sources/${id}/people/${P.editor.userId}`))).toEqual({ ended: 1 })
    expect(ok(await call('DELETE', `/person-sources/${id}/people/${P.editor.userId}`))).toEqual({ ended: 0 })
    for (const who of [P.admin, P.editor]) expect(await whyNot(new Talk(ws.session, id, person(who)).use('who_am_i'))).toBe('sign_in_needed')
    expect(await new Talk(ws.session, id, person(P.owner)).use('who_am_i')).toBe('olivia@tickets.test')
    await signIn(P.admin, id, 'mia')
    expect(ok(await call('DELETE', `/person-sources/${id}/people`))).toEqual({ ended: 2 })
    await sources.told()
    expect([desk.liveOf('mia'), desk.liveOf('eddie'), desk.liveOf('olivia')]).toEqual([0, 0, 0])
    expect((await audits()).filter((a) => a.target_id === id && a.action === 'person_source.signed_out').map((a) => [a.actor_id, a.details.reason, a.details.people, a.details.user_id])).toEqual([
      [P.admin.userId, 'person', 1, P.admin.userId],
      [P.admin.userId, 'administrator', 1, P.editor.userId],
      [P.admin.userId, 'administrator', 2, undefined],
    ])
  })

  test('back to one sign-in for all: everybody is signed out, here and there', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    expect(await choose(ws, 'tickets', { mode: 'all' })).toBe('')
    await sources.told()
    expect([desk.liveOf('mia'), (await mine(P.admin)).length]).toEqual([0, 0])
    expect(await whyNot(new Talk(ws.session, id, person(P.admin)).use('who_am_i'))).toBe('changed')
    expect((await audits()).at(-1)!.details).toMatchObject({ mode_was: 'own', mode: 'all', ended: 1 })
  })
})

describe('signing in', () => {
  test('is of who began it, once, within ten minutes, and from the place that they were sent to', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    const back = async (who = P.admin) => choosesThere(await beginIn(who, id), 'mia')
    const first = await back()
    expect(await comesBack(P.editor, first)).toMatchObject({ result: 'wrong_account' })
    expect(await comesBack(P.admin, first)).toMatchObject({ result: 'expired' })
    expect(await comesBack(null, await back())).toEqual({ kind: 'person-source', result: 'signed_out' })
    const late = await back()
    w.clock.now += 10 * 60_000 + 1
    expect(await comesBack(P.admin, late)).toMatchObject({ result: 'expired' })
    const elsewhere = await back()
    elsewhere.searchParams.set('iss', 'https://other.test')
    expect(await comesBack(P.admin, elsewhere)).toMatchObject({ result: 'error' })
    expect(await comesBack(P.admin, await choosesThere(await beginIn(P.admin, id), 'nobody'))).toMatchObject({ result: 'denied', source: id })
    const twice = await back()
    expect((await Promise.all([comesBack(P.admin, twice), comesBack(P.admin, twice)])).map((r) => r.result).sort()).toEqual(['expired', 'ok'])
    // the second one that begins takes the place of the first
    const [one, two] = [await back(), await back()]
    expect([(await comesBack(P.admin, one)).result, (await comesBack(P.admin, two)).result]).toEqual(['expired', 'ok'])
    expect((await mine(P.admin)).map((s) => s.mine.account)).toEqual(['mia@tickets.test'])
  })

  test('a sign-in of a workspace still comes back to the workspace', async () => {
    const res = await app.call(P.admin, 'GET', '/api/v1/oauth/source-callback?code=x&state=some-other-state')
    expect([res.status, res.headers.get('location')]).toEqual([303, '/oauth/done?result=expired'])
  })

  test('a desk that does not say who it is: the page says nothing that is not known', async () => {
    desk.make({ isSilentAboutPeople: true })
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    expect((await mine(P.admin))[0]!.mine).toMatchObject({ state: 'signed_in', account: null, signedInAt: new Date(w.clock.now).toISOString() })
  })

  test('a desk that forgot Nexgile: the next sign-in makes it known again', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    desk.make({ forgetClients: true, forgetAccess: 'mia' })
    expect(await whyNot(new Talk(ws.session, id, person(P.admin)).use('who_am_i'))).toBe('sign_in_ended')
    expect(await signIn(P.admin, id, 'mia')).toMatchObject({ result: 'ok' })
    expect(desk.counts.registrations).toBe(2)
  })

  test('a wrong key is not kept; a missing or a strange part is named', async () => {
    const ws = await shared(KEYED())
    const id = await choose(ws, 'tickets-key')
    const tried = async (body: object) => me(P.admin, 'POST', `/${A}/${id}`, body)
    for (const [body, path, reason] of [
      [{ key: { key: 'wrong' } }, 'key.key', 'refused'],
      [{}, 'key.key', 'missing'],
      [{ key: { key: deskKey('mia'), other: 'x' } }, 'key.other', 'unknown'],
      [{ key: { key: 'a\nb' } }, 'key.key', 'characters'],
    ] as const) {
      const res = await tried(body)
      expect([res.status, (res.body as any).error.details[0].path, (res.body as any).error.details[0].reason]).toEqual([400, path, reason])
    }
    desk.make({ isAway: true })
    const away = await tried({ key: { key: deskKey('mia') } })
    expect([away.status, (away.body as any).error.details.reason]).toEqual([503, 'source_away'])
    expect((await mine(P.admin))[0]!.mine).toEqual(NONE)
  })
})

describe('an administrator chooses', () => {
  test('for the address, in every workspace that has it', async () => {
    const [one, two] = [await shared(MCP()), await shared(MCP({ slug: 'desk', name: 'Desk' }))]
    const id = await choose(one, 'tickets', { mode: 'both' })
    expect(await look(two, 'desk')).toMatchObject({ mode: 'both', source: { id, workspaces: 2, version: 1, people: { signedIn: 0, ended: 0 }, by: { id: P.owner.userId } }, mine: { id } })
    const list = await report(two.session, MCP({ slug: 'desk', name: 'Desk' }))
    expect(list.sources).toEqual([{ slug: 'desk', id, kind: 'mcp', address: `${deskUrl}/tickets/mcp`, name: 'Ticket desk', mode: 'both', unattended: false, isKey: false }])
    expect(list.page).toMatch(/^https?:\/\/.*\/account\/connected-apps$/)
    // another address is another source
    await report(two.session, MCP({ slug: 'desk', address: `${deskUrl}/tickets/mcp?team=2` }))
    expect((await look(two, 'desk'))!.mode).toBe('all')
    expect((await report(two.session)).sources).toEqual([])
    expect(await look(two, 'desk')).toBeNull()
  })

  test('is an Owner or Admin who is in the workspace; the others hear 403, another organisation 404', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.editor, id, 'eddie')
    const calls = [
      ['GET', '/person-sources'],
      ['PATCH', `/person-sources/${id}`, { mode: 'both', version: 1 }],
      ['GET', `/person-sources/${id}/people`],
      ['DELETE', `/person-sources/${id}/people`],
      ['DELETE', `/person-sources/${id}/people/${P.editor.userId}`],
      ['PUT', at(ws, 'tickets'), { mode: 'all', version: 1 }],
    ] as const
    for (const [method, path, body] of calls) {
      for (const [who, status] of [[P.editor, 403], [P.viewer, 403], [P.outsider, 404], [null, 401]] as const) expect([method, path, (await call(method, path, body, who)).status]).toEqual([method, path, status])
    }
    // the page of the source: everybody who may open the workspace, without what is not theirs
    expect(await look(ws, 'tickets', P.editor)).toMatchObject({ mode: 'own', canChoose: false, source: null, mine: { mine: { account: 'eddie@tickets.test' } } })
    expect(await look(ws, 'tickets', P.viewer)).toMatchObject({ mode: 'own', canChoose: false, source: null, mine: null })
    expect((await call('GET', at(ws, 'tickets'), undefined, P.outsider)).status).toBe(404)
    // from the other organisation's own address too
    expect((await call('GET', `/person-sources/${id}/people`, undefined, P.outsider, B)).status).toBeGreaterThanOrEqual(403)
    expect((await me(P.outsider, 'POST', `/${A}/${id}`, {})).status).toBe(404)
    expect((await me(P.outsider, 'DELETE', `/${A}/${id}`)).status).toBe(404)
    expect((await me(P.viewer, 'POST', `/${A}/${id}`, {})).status).toBe(404)
    expect((await me(null, 'GET')).status).toBe(401)
    expect(await mine(P.viewer)).toEqual([])
    // CTL-4: from an address that the organisation did not list, its sources are not in the list, and nobody signs in or out there
    await flip('cloud.ip_list', true)
    await onlyFromOffice(w, A, 'on', [app])
    try {
      const from = (ip: string, who: typeof P.editor, method: string, path = '', body?: unknown) => app.call(who, method, `/api/v1/me/source-sign-ins${path}`, body, { 'x-test-ip': ip })
      const listed = async (ip: string) => (ok(await from(ip, P.editor, 'GET')).items as Array<{ id: string }>).some((one) => one.id === id)
      expect([await listed(HOME), await listed(OFFICE)]).toEqual([false, true])
      for (const [method, body] of [['POST', {}], ['DELETE', undefined]] as const) {
        expect((await from(HOME, P.editor, method, `/${A}/${id}`, body)).body.error.code).toBe('address_refused')
        expect((await from(HOME, P.outsider, method, `/${A}/${id}`, body)).body.error.code).toBe('not_found')
      }
    } finally {
      await onlyFromOffice(w, A, null, [app])
    }
    // an administrator who is not in the workspace
    await w.t.admin`delete from workspace_access where workspace_id = ${ws.id} and user_id = ${P.admin.userId}`
    expect((await call('PUT', at(ws, 'tickets'), { mode: 'all', version: 1 }, P.admin)).status).toBe(404)
    expect((await call('GET', '/person-sources', undefined, P.admin)).status).toBe(200)
  })

  test('a guest of the organisation gets nothing of it, not even that it is there', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    const guest = await w.signIn(`gina-${Date.now()}@guests.test`)
    await w.t.admin`insert into org_guests (id, org_id, user_id, email_domain) values (gen_random_uuid(), ${A}, ${guest.userId}, 'guests.test')`
    for (const [method, path, body] of [['GET', '/person-sources'], ['GET', at(ws, 'tickets')], ['GET', `/person-sources/${id}/people`], ['DELETE', `/person-sources/${id}/people`], ['PUT', at(ws, 'tickets'), { mode: 'all', version: 1 }]] as const) {
      expect([method, path, (await call(method, path, body, guest)).status]).toEqual([method, path, 404])
    }
    expect(await mine(guest)).toEqual([])
    expect((await me(guest, 'POST', `/${A}/${id}`, {})).status).toBe(404)
    // and nobody works for them there
    expect(await whyNot(new Talk(ws.session, id, person(guest)).use('who_am_i'))).toBe('nobody')
  })

  test('two at once: one of them is told, and sees what the other one chose', async () => {
    const ws = await shared(MCP())
    const put = (mode: string, version: number | null) => call('PUT', at(ws, 'tickets'), { mode, version }, P.owner)
    const first = await Promise.all([put('own', null), put('both', null), put('own', null)])
    expect(first.map((r) => r.status).sort()).toEqual([200, 409, 409])
    expect(first.find((r) => r.status === 409)!.body.error.details).toMatchObject({ reason: 'changed_meanwhile', source: { version: 1 } })
    const { source } = (await look(ws, 'tickets'))!
    const second = await Promise.all(['own', 'both'].map((mode) => call('PATCH', `/person-sources/${source!.id}`, { mode, unattended: true, version: 1 })))
    expect(second.map((r) => r.status).sort()).toEqual([200, 409])
    // and later too: whoever saves what they opened before that is told, here and on the page of a workspace
    for (const late of [await put('all', 1), await put('all', null), await call('PATCH', `/person-sources/${source!.id}`, { mode: 'all', unattended: false, version: 1 })]) {
      expect([late.status, late.body.error.details]).toEqual([409, expect.objectContaining({ reason: 'changed_meanwhile', source: expect.objectContaining({ version: 2 }) })])
    }
    // the same choice again changes nothing, and is no entry in the log
    const now = ok(second.find((r) => r.status === 200)!).source
    const entries = (await audits()).length
    expect(ok(await call('PATCH', `/person-sources/${source!.id}`, { mode: now.mode, unattended: true, version: now.version })).source.version).toBe(now.version)
    expect((await audits()).length).toBe(entries)
  })

  test('a service that lets no program register itself needs a client, and looks at the one that was entered', async () => {
    desk.make({ noRegistration: true })
    const ws = await shared(MCP())
    const put = (client?: object) => call('PUT', at(ws, 'tickets'), { mode: 'own', version: null, ...(client ? { client } : {}) }, P.owner)
    const needed = await put()
    expect([needed.status, needed.body.error.details[0]]).toEqual([400, expect.objectContaining({ path: 'client', reason: 'client_needed' })])
    const wrong = await put({ id: DESK_CLIENT.id, secret: 'wrong' })
    expect([wrong.status, wrong.body.error.details[0].reason]).toEqual([400, 'client_refused'])
    const { source } = ok(await put({ ...DESK_CLIENT })).source
    expect(await signIn(P.admin, source.id, 'mia')).toMatchObject({ result: 'ok' })
    expect(JSON.stringify(ok(await call('GET', '/person-sources')))).not.toContain(DESK_CLIENT.secret)
    // entered again: people sign in anew
    const again = ok(await call('PATCH', `/person-sources/${source.id}`, { mode: 'own', client: { ...DESK_CLIENT }, version: source.version })).source
    expect(again.people).toEqual({ signedIn: 0, ended: 0 })
    expect((await audits()).at(-1)!.details).toMatchObject({ new_client: true, ended: 1 })
  })

  test('a source that says nothing about signing in, or that is away, is named', async () => {
    const ws = await shared(MCP({ address: `${deskUrl}/nothing/mcp` }))
    const res = await call('PUT', at(ws, 'tickets'), { mode: 'own', version: null }, P.owner)
    expect([res.status, res.body.error.details[0].path]).toEqual([400, 'source'])
    expect((await look(ws, 'tickets'))!.mode).toBe('all')
  })

  test('a wrong body names the field', async () => {
    const ws = await shared(MCP())
    for (const [body, path] of [
      [{ version: null }, 'mode'], [{ mode: 'some', version: null }, 'mode'], [{ mode: 'own' }, 'version'], [{ mode: 'own', version: 'x' }, 'version'], [{ mode: 'own', version: null, unattended: 'yes' }, 'unattended'],
      [{ mode: 'own', version: null, client: { id: '' } }, 'client.id'], [{ mode: 'own', version: null, client: { id: 'x', secret: 'y'.repeat(2001) } }, 'client.secret'],
    ] as const) {
      const res = await call('PUT', at(ws, 'tickets'), body, P.owner)
      expect([res.status, res.body.error.details[0].path]).toEqual([400, expect.stringContaining(path)])
    }
    expect((await call('PUT', at(ws, 'tickets'), { mode: 'own', version: null, extra: 1 }, P.owner)).status).toBe(400)
    expect((await call('PUT', at(ws, 'nothing-here'), { mode: 'own', version: null }, P.owner)).status).toBe(404)
    expect((await call('GET', '/person-sources?cursor=x')).status).toBe(400)
    expect((await tryReport(ws.session, { sources: [{ slug: 'a' }] })).status).toBe(400)
    expect((await askStates(ws.session, { for: {}, ids: [] })).status).toBe(400)
    // the same on the list of the organisation
    const id = await choose(ws, 'tickets')
    for (const [body, path] of [[{ version: 1 }, 'mode'], [{ mode: 'some', version: 1 }, 'mode'], [{ mode: 'own' }, 'version'], [{ mode: 'own', version: 1, unattended: 1 }, 'unattended'], [{ mode: 'own', version: 1, extra: 1 }, '']] as const) {
      const res = await call('PATCH', `/person-sources/${id}`, body, P.owner)
      expect([res.status, res.body.error.details[0].path]).toEqual([400, expect.stringContaining(path)])
    }
    for (const [method, path] of [['PATCH', '/person-sources/tickets'], ['GET', '/person-sources/tickets/people'], ['DELETE', '/person-sources/tickets/people'], ['DELETE', `/person-sources/${id}/people/mia`]] as const) expect([path, (await call(method, path, method === 'PATCH' ? { mode: 'own', version: 1 } : undefined)).status]).toEqual([path, 400])
    const nobody = crypto.randomUUID()
    for (const [method, path] of [['PATCH', `/person-sources/${nobody}`], ['GET', `/person-sources/${nobody}/people`], ['DELETE', `/person-sources/${nobody}/people`]] as const) expect([path, (await call(method, path, method === 'PATCH' ? { mode: 'own', version: 1 } : undefined)).status]).toEqual([path, 404])
    expect((await look(ws, 'tickets'))!).toMatchObject({ mode: 'own', source: { version: 1 } })
  })

  test('the same request twice, at the same moment and later: it happens once', async () => {
    const ws = await shared(MCP(), KEYED())
    const [mcp, keyed] = [await choose(ws, 'tickets'), await choose(ws, 'tickets-key')]
    // twice "Sign in": two windows, and the one that is finished counts
    const pages = await Promise.all([beginIn(P.admin, mcp), beginIn(P.admin, mcp)])
    expect(new Set(pages).size).toBe(2)
    for (const page of pages) await comesBack(P.admin, await choosesThere(page, 'mia'))
    // twice the same key
    const keys = await Promise.all([0, 1].map(() => me(P.admin, 'POST', `/${A}/${keyed}`, { key: { key: deskKey('mia') } })))
    expect(keys.every((r) => r.status === 200 || r.status === 409)).toBe(true)
    expect((await mine(P.admin)).map((s) => s.mine.state)).toEqual(['signed_in', 'signed_in'])
    expect((await look(ws, 'tickets'))!.source!.people).toEqual({ signedIn: 1, ended: 0 })
    // twice "Sign out", and twice "Sign out everybody"
    const before = (await audits()).length
    const outs = await Promise.all([0, 1].map(() => me(P.admin, 'DELETE', `/${A}/${mcp}`)))
    expect(outs.map((r) => r.status).every((s) => s === 200 || s === 204)).toBe(true)
    expect((await audits()).length).toBe(before + 1)
    const alls = await Promise.all([0, 1].map(() => call('DELETE', `/person-sources/${keyed}/people`)))
    expect(alls.map((r) => r.status).every((s) => s === 200 || s === 204)).toBe(true)
    expect((await audits()).length).toBe(before + 2)
    expect((await mine(P.admin)).map((s) => s.mine.state === 'signed_in')).toEqual([false, false])
  })
})

describe('what ends without anybody pressing a button', () => {
  test('leaving the organisation ends all sign-ins of that person, here and there, and is in the log', async () => {
    const ws = await shared(MCP(), API())
    const [mcp, api] = [await choose(ws, 'tickets'), await choose(ws, 'tickets-api')]
    const leaver = await w.signIn(`lea-${Date.now()}@acme.test`)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${leaver.userId}, 'editor')`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${ws.id}, ${A}, ${leaver.userId}, 'editor')`
    await isThere(ws.id, leaver)
    await signIn(leaver, mcp, 'mia')
    await signIn(leaver, api, 'mia-other')
    await signIn(P.editor, mcp, 'eddie')
    const talk = new Talk(ws.session, mcp, person(leaver))
    expect(await talk.use('who_am_i')).toBe('mia@tickets.test')
    ok(await call('DELETE', `/members/${leaver.userId}`), 204)
    expect(await whyNot(talk.use('who_am_i'))).toBe('nobody')
    await sources.told()
    expect([desk.liveOf('mia'), desk.liveOf('mia-other'), desk.liveOf('eddie')]).toEqual([0, 0, 1])
    expect(await w.t.admin`select 1 from person_source_sign_ins where user_id = ${leaver.userId}`).toHaveLength(0)
    const gone = (await audits()).filter((a) => a.details.reason === 'left')
    expect(gone.map((a) => [a.actor_id, a.details.user_id])).toEqual([[P.admin.userId, leaver.userId], [P.admin.userId, leaver.userId]])
    expect((await me(leaver, 'POST', `/${A}/${mcp}`, {})).status).toBe(404)
  })

  test('a person who is disabled is signed out everywhere', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.editor, id, 'eddie')
    await sources.endEverywhere(P.editor.userId)
    await sources.told()
    expect([desk.liveOf('eddie'), (await mine(P.editor))[0]!.mine.state]).toEqual([0, 'none'])
    expect((await audits()).at(-1)!.details).toMatchObject({ reason: 'disabled', user_id: P.editor.userId })
  })

  test('a long answer ends when the sign-in does, and one in events comes as it is said', async () => {
    const { watching } = await import('../call.ts')
    watching.everyMs = 100
    try {
      const ws = await shared(MCP())
      const id = await choose(ws, 'tickets')
      await signIn(P.admin, id, 'mia')
      const talk = new Talk(ws.session, id, person(P.admin))
      await talk.use('who_am_i')
      const res = await talk.say('tools/call', { name: 'slow_report', arguments: { steps: 200, everyMs: 25 } })
      const reader = res.body!.getReader()
      const first = new TextDecoder().decode((await reader.read()).value)
      expect(first).toContain('"progress":1')
      ok(await me(P.admin, 'DELETE', `/${A}/${id}`))
      const began = Date.now()
      const end = await (async () => { for (;;) if ((await reader.read()).done) return 'done' })().catch(() => 'cut')
      expect([end, Date.now() - began < 2_000]).toEqual(['cut', true])
    } finally {
      watching.everyMs = 15_000
    }
  })
})

describe('the switch', () => {
  test('off: every route of it says so, a runner hears of nothing, and no call goes out', async () => {
    const ws = await shared(MCP())
    const id = await choose(ws, 'tickets')
    await signIn(P.admin, id, 'mia')
    await flip(FLAG, false)
    for (const [method, path, body] of [['GET', '/person-sources'], ['GET', at(ws, 'tickets')], ['PUT', at(ws, 'tickets'), { mode: 'all', version: 1 }], ['PATCH', `/person-sources/${id}`, { mode: 'all', version: 1 }], ['GET', `/person-sources/${id}/people`], ['DELETE', `/person-sources/${id}/people`]] as const) {
      const res = await call(method, path, body, P.owner)
      expect([path, res.status, res.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
    }
    expect(await mine(P.admin)).toEqual([])
    expect((await me(P.admin, 'POST', `/${A}/${id}`, {})).status).toBe(404)
    expect((await tryReport(ws.session, { sources: [MCP()] })).status).toBe(404)
    expect((await askStates(ws.session, { for: person(P.admin), ids: [id] })).status).toBe(404)
    expect(noOf(await ask(ws.session, { source: id, for: person(P.admin), method: 'POST' }))).toBe('changed')
    await flip(FLAG, true)
    expect(await new Talk(ws.session, id, person(P.admin)).use('who_am_i')).toBe('mia@tickets.test')
  })

  test('the heartbeat tells of changes, and of nothing while it is off', async () => {
    const BEAT = { state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 5, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: '1.0.0' }
    const ws = await shared(MCP())
    const beat = async () => ((await (await app.request('/internal/v1/runner/heartbeat', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${ws.session}`, 'content-type': 'application/json' }, body: JSON.stringify(BEAT) })).json()) as { personSourcesVersion?: string }).personSourcesVersion
    const before = await beat()
    const id = await choose(ws, 'tickets')
    const after = await beat()
    expect([typeof before, typeof after, before === after]).toEqual(['string', 'string', false])
    // who is signed in is asked for each turn, so it is no change of the list
    await signIn(P.admin, id, 'mia')
    expect(await beat()).toBe(after)
    expect((await report(ws.session, MCP())).version).toBe(after!)
    await flip(FLAG, false)
    expect(await beat()).toBeUndefined()
  })
})

describe('1,000 entries', () => {
  test('are searched and turned over; a name is shown as it was typed', async () => {
    const NAME = `Süß 🏭 <b>שלום</b> ${'x'.repeat(170)}`
    const ws = await shared(MCP({ name: NAME }))
    const id = await choose(ws, 'tickets')
    const way = JSON.stringify({ by: 'key', place: { at: 'bearer', scheme: 'Bearer' } })
    await w.t.admin`insert into person_sources (org_id, id, kind, address, name, mode, way, set_at) select ${A}, gen_random_uuid(), 'api', 'https://api-' || i || '.example.test', 'Service ' || lpad(i::text, 4, '0'), 'own', ${way}::text::jsonb, now() from generate_series(1, 999) i`
    const seen = new Set<string>()
    let cursor: string | null = null
    do {
      const page: any = ok(await call('GET', `/person-sources?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`))
      expect(page.total).toBe(1000)
      for (const s of page.items) seen.add(s.id)
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.size).toBe(1000)
    const found = ok(await call('GET', `/person-sources?q=${encodeURIComponent('<b>שלום')}`))
    expect([found.total, found.items[0].id, found.items[0].name]).toEqual([1, id, NAME])
    expect(ok(await call('GET', '/person-sources?q=100%25')).total).toBe(0)
    // the link of a chat leads to the one source it speaks of, for the people of that organisation
    const only = async (who: typeof P.admin, query: string) => ok(await me(who, 'GET', query)).items.map((s: { id: string }) => s.id)
    expect([await only(P.admin, `?source=${id}`), await only(P.admin, `?source=${id}&q=Service`), await only(P.outsider, `?source=${id}`)]).toEqual([[id], [], []])
    expect((await me(P.admin, 'GET', '?source=tickets')).status).toBe(400)
    const other = await shared()
    const refused = await (async () => { await report(other.session, MCP({ address: `${deskUrl}/tickets/mcp?one=more` })); return call('PUT', at(other, 'tickets'), { mode: 'own', version: null }, P.owner) })()
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'too_many', max: 1000 }])
  })
})

test('no key, token or account is where it does not belong', async () => {
  const ws = await shared(MCP(), KEYED({ address: `${deskUrl}/tickets/api/` }))
  const [mcp, keyed] = [await choose(ws, 'tickets'), await choose(ws, 'tickets-key')]
  await signIn(P.admin, mcp, 'mia')
  ok(await me(P.editor, 'POST', `/${A}/${keyed}`, { key: { key: deskKey('eddie') } }))
  await new Talk(ws.session, mcp, person(P.admin)).use('find_tickets', { words: 'a zebra question' })
  await ask(ws.session, { source: keyed, for: person(P.editor), path: '/tickets?words=another+zebra+question' })
  w.clock.now += 3_600_000
  await isThere(ws.id, P.admin)
  await new Talk(ws.session, mcp, person(P.admin)).use('who_am_i')
  const rows: string[] = []
  for (const table of ['person_sources', 'person_source_places', 'person_source_sign_ins', 'person_source_tries', 'audit_events', 'jobs']) {
    for (const row of await w.t.admin.unsafe<Record<string, unknown>[]>(`select t::text as row, * from ${table} t where org_id = '${A}'`)) rows.push(JSON.stringify(row, (_, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)))
  }
  const everywhere = `${rows.join('\n')}\n${JSON.stringify(log.lines)}`
  for (const secret of ['made-up-access', 'made-up-renewal', 'made-up-code', deskKey('eddie'), 'zebra']) expect([secret, everywhere.includes(secret)]).toEqual([secret, false])
  const audit = JSON.stringify(await audits()) + JSON.stringify(log.lines)
  for (const { account } of Object.values(DESK_PEOPLE)) expect(audit).not.toContain(account)
})
