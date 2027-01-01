/**
 * The way into a trial (HST-1): who gets through to the machine, what the machine hears of them, and what everybody else sees. The machine is made up, the way there is the real one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { pathIn } from '../door.ts'
import { trialsWorld, type TrialsWorld } from './trials-world.ts'

let all: TrialsWorld
let id: string
let mine: Awaited<ReturnType<TrialsWorld['enter']>>
const PAGE = { accept: 'text/html', 'sec-fetch-dest': 'document' }
/** Longer than a look at a pass is taken as it was. */
const pass5 = () => void (all.w.clock.now += 6_000)

beforeAll(async () => {
  all = await trialsWorld()
  id = await all.ready()
}, 120_000)
afterAll(() => all?.close())
beforeEach(async () => {
  all.came.length = 0
  pass5()
  mine = await all.enter()
})

const go = (path: string, init: RequestInit & { ip?: string; isOff?: boolean } = {}, at = mine) => all.front(`${at.address}${path}`, { ...init, headers: { cookie: at.cookie, ...(init.headers as Record<string, string>) } })!

describe('whoever opens it in Studio', () => {
  test('comes to the page that they wanted, and the machine hears who they are', async () => {
    const { owner, editor } = all.c.members.A
    expect(mine.to).toBe('/areas')
    const answer = await go('/areas?x=%C3%A4', { headers: { ...PAGE, 'x-request-id': 'of-the-browser', cookie: `${mine.cookie}; session=s1` } })
    expect([answer.status, await answer.text()]).toEqual([200, 'a page of the trial'])
    expect(all.came).toMatchObject([{ method: 'GET', path: '/areas?x=%C3%A4', person: { id: owner.userId, leads: true }, headers: { cookie: 'session=s1', 'x-request-id': 'test' } }])
    const theirs = await all.enter(editor, '/areas/trial/runs?of=me#last')
    expect(theirs.to).toBe('/areas/trial/runs?of=me#last')
    await go('/', {}, theirs)
    expect(all.came.at(-1)!.person).toMatchObject({ id: editor.userId, leads: false })
  })

  test('a request with a body arrives whole, and an answer goes back as it is', async () => {
    const body = `grüße 😀 ${'x'.repeat(200_000)}`
    const answer = await go('/api/v1/runs', { method: 'POST', body, headers: { 'content-type': 'text/plain', 'x-csrf': '1' } })
    expect(answer.status).toBe(200)
    expect(all.came[0]).toMatchObject({ method: 'POST', body, headers: { 'x-csrf': '1', 'content-type': 'text/plain' } })
    // a cookie of the machine counts at this address alone, and it cannot give itself a pass
    expect(answer.headers.getSetCookie()).toEqual(['session=s1; Path=/; HttpOnly'])
    const away = await go('/away')
    expect([away.status, away.headers.get('location')]).toEqual([302, '/areas'])
  })

  test('what a browser says about itself in our names is thrown away', async () => {
    const lie = Buffer.from(JSON.stringify({ id: 'somebody', name: 'Else', leads: true })).toString('base64url')
    await go('/', { headers: { 'x-nexgile-person': lie, 'x-nexgile-door': 'made-up', 'x-nexgile-anything': '1', 'x-forwarded-host': 'elsewhere.example.com', connection: 'close' } })
    const [{ headers, person }] = all.came as [(typeof all.came)[number]]
    expect(person!.id).toBe(all.c.members.A.owner.userId)
    expect(headers['x-nexgile-door']).toBe(all.keys.at(-1)!.door)
    expect(Object.keys(headers).filter((name) => /^x-(nexgile|forwarded)-/.test(name)).sort()).toEqual(['x-nexgile-door', 'x-nexgile-person'])
    expect(JSON.stringify(headers)).not.toContain(mine.cookie.split('=')[1]!)
  })

  test('the machine\'s own pages are not for browsers, but its sign-in is', async () => {
    for (const path of ['/.nexgile', '/.nexgile/state', '/.nexgile/sign-in/token', '/.nexgile/x']) expect((await go(path)).status).toBe(401)
    expect(all.came).toEqual([])
    expect((await go('/.nexgile/sign-in/authorize?client_id=trial')).status).toBe(200)
    expect(all.came).toHaveLength(1)
  })
})

describe('a code', () => {
  const codeFor = async (to = '/areas') => {
    const out = await all.w.fetch(`http://localhost:8080/api/v1/orgs/${all.c.orgA.id}/studio/trial/enter?${new URLSearchParams({ to })}`, { headers: { cookie: all.c.members.A.owner.cookie }, redirect: 'manual' })
    expect([out.status, out.headers.get('cache-control'), out.headers.get('referrer-policy')]).toEqual([303, 'no-store', 'no-referrer'])
    return out.headers.get('location')!
  }

  test('works once, for a minute, and only at the address of its trial', async () => {
    const address = await codeFor()
    const elsewhere = address.replace(/\/\/[a-z0-9]{20}\./, `//${'a'.repeat(20)}.`)
    expect((await all.front(elsewhere, { headers: PAGE })!).status).toBe(404)
    const [a, b] = await Promise.all([all.front(address, { headers: PAGE })!, all.front(address, { headers: PAGE })!])
    expect([a.status, b.status].sort()).toEqual([303, 404])
    const late = await codeFor()
    all.w.clock.now += 61_000
    expect((await all.front(late, { headers: PAGE })!).status).toBe(404)
    // whoever goes back in the browser and is in already comes in
    const back = await all.front(address, { headers: { ...PAGE, cookie: mine.cookie } })!
    expect([back.status, back.headers.get('location')]).toEqual([303, '/areas'])
  })

  test('starts the browser anew: what somebody else left there ends', async () => {
    const answer = await all.front(await codeFor(), { headers: { ...PAGE, cookie: 'session=of-another; nexgile_trial=old; __Host-x=1' } })!
    expect(answer.headers.get('location')).toBe('/sign-in?to=%2Fareas')
    const cookies = answer.headers.getSetCookie()
    expect(cookies[0]).toMatch(/^nexgile_trial=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/)
    expect(cookies.slice(1)).toEqual(['session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax', '__Host-x=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'])
  })

  test('leads to a page of the trial, and to no other address', () => {
    for (const to of ['/', '/areas?a=1#b', '/ü']) expect(pathIn(to)).toStartWith('/')
    expect(pathIn('/areas?a=1#b')).toBe('/areas?a=1#b')
    for (const to of [null, '', 'areas', '//elsewhere.example.com', '/\\elsewhere.example.com', 'https://elsewhere.example.com', '/.nexgile/enter?code=x', '/%2e%2e//elsewhere.example.com', `/${'a'.repeat(3_000)}`, '/\t/elsewhere.example.com']) expect(pathIn(to)).toBe('/')
  })

  test('neither it nor the pass stands in the database or the log', async () => {
    const address = await codeFor()
    const code = new URL(address).searchParams.get('code')!
    const rows = JSON.stringify(await all.w.t.admin`select row_to_json(p)::text as t from studio_trial_passes p`) + all.w.lines.join('\n')
    for (const secret of [code, mine.cookie.split('=')[1]!]) expect(rows).not.toContain(secret)
  })
})

describe('everybody else', () => {
  test('sees the same words for a trial that is not theirs and for one that is not there', async () => {
    const { host } = new URL(mine.address)
    const addresses = [mine.address, `http://${'b'.repeat(20)}.trials.localhost`, 'http://www.trials.localhost', `http://a.${host}`]
    const answers = await Promise.all(addresses.map(async (address) => {
      const page = await all.front(`${address}/areas`, { headers: PAGE })!
      const other = await all.front(`${address}/api/v1/me`, { method: 'POST', body: '{}' })!
      return { page: [page.status, await page.text()], other: [other.status, await other.text()] }
    }))
    expect(answers[0]).toMatchObject({ page: [404, expect.stringContaining('This address opens only from Studio')], other: [401, expect.stringContaining('not_signed_in')] })
    for (const answer of answers) expect(answer).toEqual(answers[0]!)
    // the pass of A does not open a trial of B, and one that is made up opens nothing
    const other = await all.ready(all.c.members.B.owner, all.c.orgB.id)
    const theirs = await all.enter(all.c.members.B.owner, '/', all.c.orgB.id)
    expect((await go('/areas', { headers: PAGE }, { ...theirs, cookie: mine.cookie })).status).toBe(404)
    expect((await go('/areas', { headers: PAGE }, { ...mine, cookie: theirs.cookie })).status).toBe(404)
    expect((await go('/areas', { headers: PAGE }, { ...mine, cookie: `nexgile_trial=${'x'.repeat(43)}` })).status).toBe(404)
    expect(all.came).toEqual([])
    expect((await go('/areas', {}, theirs)).status).toBe(200)
    await all.w.call(all.c.members.B.owner, 'POST', `/api/v1/orgs/${all.c.orgB.id}/studio/trial/end`, { trialId: other })
    await all.run(other, 'ended')
  }, 60_000)

  test('a request for another address is not answered here', () => {
    for (const address of ['http://localhost:8080/', 'http://trials.localhost/', 'http://trials.localhost.example.com/', 'http://nottrials.localhost/']) expect(all.front(address)).toBeNull()
  })

  test('too many requests from one address have to wait', async () => {
    let last = 200
    for (let n = 0; n < 1_300 && last !== 429; n++) last = (await all.front('http://www.trials.localhost/', { ip: '10.77.0.1' })!).status
    expect(last).toBe(429)
    expect((await go('/')).status).toBe(200)
  }, 60_000)
})

describe('a pass ends', () => {
  const works = async () => (await go('/')).status === 200

  test('with the session, the role and the switch', async () => {
    const { w, c } = all
    const { editor } = c.members.A
    mine = await all.enter(editor)
    expect(await works()).toBe(true)
    expect((await go('/', { isOff: true })).status).toBe(401)
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${c.orgA.id} and user_id = ${editor.userId}`
    pass5()
    expect(await works()).toBe(false)
    await w.t.admin`update memberships set role = 'editor' where org_id = ${c.orgA.id} and user_id = ${editor.userId}`
    pass5()
    expect(await works()).toBe(true)
    await w.t.admin`update users set disabled_at = now() where id = ${editor.userId}`
    pass5()
    expect(await works()).toBe(false)
    await w.t.admin`update users set disabled_at = null where id = ${editor.userId}`
    pass5()
    expect(await works()).toBe(true)
    await w.t.admin`update user_sessions set revoked_at = now() where user_id = ${editor.userId}`
    pass5()
    expect(await works()).toBe(false)
  })

  test('also for a page that only listens', async () => {
    const { w, c } = all
    const { admin } = c.members.A
    mine = await all.enter(admin)
    const reader = (await go('/events', { headers: { accept: 'text/event-stream' } })).body!.getReader()
    expect((await reader.read()).done).toBe(false)
    const over = reader.read().then(({ done }) => done, () => true)
    expect(await Promise.race([over, Bun.sleep(300).then(() => 'listens')])).toBe('listens')
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${c.orgA.id} and user_id = ${admin.userId}`
    try {
      pass5()
      expect(await Promise.race([over, Bun.sleep(5_000).then(() => 'listens')])).toBe(true)
    } finally {
      await w.t.admin`update memberships set role = 'admin' where org_id = ${c.orgA.id} and user_id = ${admin.userId}`
    }
  })

  test('at an address that the organisation did not list, and for what listens from there (CTL-4)', async () => {
    const { w, c } = all
    const from = (ip: string) => async (path = '/', headers: Record<string, string> = {}) => go(path, { ip, headers })
    const [home, office] = [from(HOME), from(OFFICE)]
    const listen = async (go: typeof home) => (await go('/events', { accept: 'text/event-stream' })).body!.getReader()
    const readers = [await listen(home), await listen(office)] as const
    for (const reader of readers) expect((await reader.read()).done).toBe(false)
    const over = readers.map((reader) => reader.read().then(({ done }) => done, () => true))
    try {
      await onlyFromOffice(w, c.orgA.id, 'watch', [w])
      expect((await home()).status).toBe(200)
      await onlyFromOffice(w, c.orgA.id, 'on', [w])
      // at once, although the door has just looked at this pass
      expect([(await home()).status, (await office()).status]).toEqual([401, 200])
      const refused = await home('/', PAGE)
      expect(await refused.text()).not.toContain('a page of the trial')
      pass5()
      expect(await Promise.race([over[0], Bun.sleep(5_000).then(() => 'listens')])).toBe(true)
      expect(await Promise.race([over[1], Bun.sleep(300).then(() => 'listens')])).toBe('listens')
      // a new pass is not given from there either
      const enter = (ip: string) => w.call(c.members.A.owner, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/trial/enter`, undefined, { 'x-test-ip': ip })
      expect((await enter(HOME)).body.error.code).toBe('address_refused')
    } finally {
      await onlyFromOffice(w, c.orgA.id, null, [w])
      await readers[1].cancel()
    }
    expect((await home()).status).toBe(200)
  })

  test('with the trial, together with everything that listens', async () => {
    const { w, c } = all
    const stream = await go('/events', { headers: { accept: 'text/event-stream' } })
    const reader = stream.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: first\n\n')
    expect((await w.call(c.members.A.owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })).status).toBe(200)
    pass5()
    expect(await works()).toBe(false)
    await all.run(id, 'ended')
    // the machine is gone, and the line with it
    expect(await reader.read().then(({ done }) => done, () => true)).toBe(true)
    id = await all.ready()
  }, 60_000)
})

describe('while nobody uses it', () => {
  test('it sleeps, though a page still listens, and the first press wakes it', async () => {
    const { w } = all
    const use = async () => new Date((await w.t.admin`select last_used_at as at from studio_trials where id = ${id}`)[0]!.at).getTime()
    w.clock.now += 60_000
    await go('/')
    expect(await use()).toBe(w.clock.now)
    const before = await use()
    w.clock.now += 60_000
    const stream = await go('/events', { headers: { accept: 'text/event-stream' } })
    await stream.body!.cancel()
    expect(await use()).toBe(before)
    await all.run(id, 'sleeping')
    await all.run(id, '', all.env, () => all.host.sandboxes.size === 0)
    // a tab that only listens leaves it asleep
    expect((await go('/events', { headers: { accept: 'text/event-stream' } })).status).toBe(503)
    expect((await w.t.admin`select state from studio_trials where id = ${id}`)[0]!.state).toBe('sleeping')
    const page = await go('/areas', { headers: PAGE })
    expect([page.status, page.headers.get('refresh')]).toEqual([503, '2'])
    expect(await page.text()).toContain('Your trial wakes up')
    expect((await go('/api/v1/me', { method: 'POST', body: '{}' })).status).toBe(503)
    expect((await w.t.admin`select state from studio_trials where id = ${id}`)[0]!.state).toBe('waking')
    expect((await w.t.admin`select 1 from jobs where kind = 'studio.trials.step' and payload->>'trial_id' = ${id}`).length).toBeGreaterThan(0)
    await all.run(id, 'ready')
    pass5()
    expect((await go('/areas', { headers: PAGE })).status).toBe(200)
  }, 60_000)

  test('a machine that fell over a moment ago gives a page that waits, and no error', async () => {
    all.host.crash([...all.host.sandboxes.keys()][0]!)
    const page = await go('/areas', { headers: PAGE })
    expect([page.status, page.headers.get('refresh')]).toEqual([503, '2'])
    all.w.clock.now += 60_000
    await all.run(id, 'waking')
    await all.run(id, 'ready')
  }, 60_000)
})
