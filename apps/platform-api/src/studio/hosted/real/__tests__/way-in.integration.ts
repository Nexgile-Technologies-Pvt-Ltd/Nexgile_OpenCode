/**
 * The way into a hosted Runtime for real work (RDY-6): what the machine hears, what whoever comes sees in each state, what happens when the machine or Studio's database is away, and the list that the gateway in
 * front of the machine asks for. The machine is made up, the way there is the real one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { through } from '../../../../../test/helpers/through.ts'
import { createCapturingLogger } from '../../../../observability/logger.ts'
import { proofOf } from '../call.ts'
import { HOSTED_STRANGERS } from '../door.ts'
import { HostedLists, HOSTED_WRONG_KEYS } from '../list.ts'
import { HostedTable } from '../table.ts'
import { hostedEnv, hostedFront } from '../index.ts'
import { hostedWorld, type HostedWorld } from './hosted-world.ts'

const PAGE = { accept: 'text/html', 'sec-fetch-dest': 'document' }
let all: HostedWorld
let id: string
let address: string
beforeAll(async () => {
  all = await hostedWorld()
  id = await all.ready()
  address = (await all.look()).hosted!.address
}, 120_000)
afterAll(() => all?.close())
beforeEach(() => void (all.came.length = 0))

/** The doors hear of a change within this time. */
const doorsKnow = () => Bun.sleep(1_100)
const go = (path: string, init: RequestInit & { ip?: string } = {}) => all.front(`${address}${path}`, init)!
const set = async (state: string, more: { stopped?: string } = {}) => {
  await all.w.t.admin`update studio_hosted set state = ${state}, stopped_why = ${more.stopped ?? null}, ended_why = ${state === 'ending' ? 'asked' : null} where id = ${id}`
  await doorsKnow()
}

describe('whoever comes', () => {
  test('gets to the machine as they are: the Runtime signs people in itself', async () => {
    const body = `grüße 😀 ${'x'.repeat(400_000)}`
    const answer = await go('/api/v1/areas/service/runs?x=%C3%A4', { method: 'POST', body, headers: { authorization: 'Bearer a-token', cookie: 'session=s1', 'content-type': 'text/plain', 'accept-encoding': 'gzip' } })
    expect([answer.status, await answer.text()]).toEqual([200, expect.stringContaining('a page of')])
    expect(all.came).toMatchObject([{ method: 'POST', path: '/api/v1/areas/service/runs?x=%C3%A4', body, headers: { authorization: 'Bearer a-token', cookie: 'session=s1', 'accept-encoding': 'gzip' } }])
    // below the address of the region are Runtimes of others, so a cookie counts at this one alone
    expect(answer.headers.getSetCookie()).toEqual(['session=s1; Path=/; HttpOnly'])
  })

  test('cannot speak in our names, and no path of the machine itself is there for them', async () => {
    await go('/', { headers: { 'x-nexgile-door': 'made-up', 'x-nexgile-person': 'somebody', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'elsewhere.test', forwarded: 'for=1.2.3.4', te: 'trailers' } })
    const { headers } = all.came[0]!
    expect(Object.keys(headers).filter((name) => /^(x-nexgile|x-forwarded|forwarded|te$)/.test(name))).toEqual(['x-nexgile-door'])
    expect(headers['x-nexgile-door']).not.toBe('made-up')
    for (const path of ['/.nexgile', '/.nexgile/state', '/.nexgile/spec', '/.nexgile/../.nexgile/state', '/%2e/.nexgile/state', '/x/../.nexgile/state']) expect([path, (await go(path)).status]).toEqual([path, 404])
    expect(all.came).toHaveLength(1)
  })

  test('what comes back piece by piece comes at once', async () => {
    const answer = await go('/events')
    const reader = answer.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: first\n\n')
    await reader.cancel()
  })

  test('with an address that nobody has, sees what one sees that somebody had, and not too often', async () => {
    const at = (label: string, init: RequestInit & { ip?: string } = {}) => all.front(`http://${label}.eu.hosted.localhost/`, { headers: PAGE, ...init })!
    const label = new URL(address).hostname.split('.')[0]!
    const pages = await Promise.all(['a'.repeat(20), 'x', `${label}x`, `${label}.${label}`].map(async (one) => [(await at(one)).status, await (await at(one)).text()]))
    expect(new Set(pages.map((one) => one.join())).size).toBe(1)
    expect(pages[0]).toEqual([404, expect.stringContaining('There is nothing at this address')])
    // its address in another region is none
    expect((await all.front(address.replace('.eu.', '.us.'))!).status).toBe(404)
    // an address of Studio itself is not for this door
    expect(all.front('http://localhost/api/v1/me')).toBeNull()
    expect(all.front('http://eu.hosted.localhost.evil.test/')).toBeNull()
    const said = await Promise.all(Array.from({ length: HOSTED_STRANGERS.limit + 5 }, () => at('b'.repeat(20), { ip: '10.9.9.9' })))
    expect(said.filter(({ status }) => status === 429).length).toBe(5)
    expect(said.at(-1)!.headers.get('retry-after')).toMatch(/^\d+$/)
    expect((await go('/', { ip: '10.9.9.9' })).status).toBe(200)
  })
})

describe('in each state', () => {
  test('a page says what is, in the words of whoever comes, and a program gets JSON', async () => {
    const seen: Record<string, unknown[]> = {}
    try {
      for (const [state, more] of [['making', {}], ['stopped', { stopped: 'shut' }], ['leaving', {}], ['ending', {}]] as const) {
        await set(state, more)
        const [en, de, api] = await Promise.all([go('/areas', { headers: PAGE }), go('/areas', { headers: { ...PAGE, 'accept-language': 'de-DE,de;q=0.9' } }), go('/api/v1/areas', { method: 'POST', body: '{}' })])
        seen[state] = [en.status, /<h1>(.*)<\/h1>/.exec(await en.text())?.[1], /<h1>(.*)<\/h1>/.exec(await de.text())?.[1], api.status, ((await api.json()) as { error: { code: string } }).error.code, en.headers.get('retry-after')]
        expect(en.headers.get('content-security-policy')).toContain("default-src 'none'")
      }
    } finally {
      await set('ready')
    }
    expect(seen).toEqual({
      making: [503, 'This Runtime is being made', 'Diese Runtime wird gerade eingerichtet', 503, 'unavailable', '5'],
      stopped: [503, 'This Runtime is stopped', 'Diese Runtime ist angehalten', 503, 'unavailable', '60'],
      leaving: [410, 'This Runtime has ended', 'Diese Runtime gibt es nicht mehr', 410, 'gone', null],
      ending: [410, 'This Runtime has ended', 'Diese Runtime gibt es nicht mehr', 410, 'gone', null],
    })
    expect(all.came).toHaveLength(0)
  }, 30_000)

  test('while the machine is changed nobody is refused: they wait, and are answered', async () => {
    await set('changing')
    const waiting = Array.from({ length: 200 }, (_, n) => go(`/areas?n=${n}`, n % 2 ? { method: 'POST', body: `body ${n}` } : {}))
    await Bun.sleep(1_500)
    expect(all.came).toHaveLength(0)
    await all.w.t.admin`update studio_hosted set state = 'ready' where id = ${id}`
    const answers = await Promise.all(waiting)
    expect([...new Set(answers.map(({ status }) => status))]).toEqual([200])
    expect(all.came).toHaveLength(200)
    expect(all.came.filter(({ method, body }) => method === 'POST' && body.startsWith('body ')).length).toBe(100)
  }, 30_000)

  test('a request that nobody got is sent once more, and one that may have been worked on is not', async () => {
    const [row] = await all.w.t.admin`select machine_url from studio_hosted where id = ${id}`
    // nobody listens there: the job that looks after it gives it another address in a moment
    const nobody = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
    const gone = `http://127.0.0.1:${nobody.port}`
    await nobody.stop(true)
    await all.w.t.admin`update studio_hosted set machine_url = ${gone} where id = ${id}`
    await doorsKnow()
    const answer = go('/api/v1/runs', { method: 'POST', body: 'once' })
    await Bun.sleep(700)
    // whoever looks after it is told
    expect((await all.w.t.admin`select payload from jobs where kind = 'studio.hosted.step' order by created_at desc limit 1`)[0].payload).toEqual({ hosted_id: id })
    await all.w.t.admin`update studio_hosted set machine_url = ${row.machine_url} where id = ${id}`
    expect((await answer).status).toBe(200)
    expect(all.came.map(({ body }) => body)).toEqual(['once'])

    // this one takes the request, and falls over
    let taken = 0
    const breaks = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket) => void (taken++, socket.terminate()) } })
    await all.w.t.admin`update studio_hosted set machine_url = ${`http://127.0.0.1:${breaks.port}`} where id = ${id}`
    await doorsKnow()
    const once = await go('/api/v1/runs', { method: 'POST', body: 'once' })
    expect([once.status, taken]).toEqual([503, 1])
    await all.w.t.admin`update studio_hosted set machine_url = ${row.machine_url} where id = ${id}`
    breaks.stop(true)
    await doorsKnow()
  }, 30_000)

  test('what somebody asks for is written down nowhere, also not when the machine does not answer', async () => {
    const log = createCapturingLogger()
    const front = hostedFront({ ...all.w.deps, logger: log.logger })!
    const ask = (path: string, init: RequestInit = {}) => front.answer(new Request(`${address}${path}`, { redirect: 'manual', ...init }), { requestId: 'test', clientIp: '10.8.0.1', isOwnTls: false, allowSilence: () => {} })!
    const [row] = await all.w.t.admin`select machine_url from studio_hosted where id = ${id}`
    const breaks = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket) => void socket.terminate() } })
    const secret = { method: 'POST', body: 'case-of-mia-7731', headers: { authorization: 'Bearer token-of-mia', cookie: 'session=cookie-of-mia', host: new URL(address).host, 'content-length': '16' } }
    try {
      expect((await ask('/areas/service/runs/run-of-mia?q=words-of-mia', secret)).status).toBe(200)
      await all.w.t.admin`update studio_hosted set machine_url = ${`http://127.0.0.1:${breaks.port}`} where id = ${id}`
      await doorsKnow()
      expect((await ask('/areas/service/runs/run-of-mia?q=words-of-mia', secret)).status).toBe(503)
    } finally {
      await all.w.t.admin`update studio_hosted set machine_url = ${row.machine_url} where id = ${id}`
      breaks.stop(true)
      await front.ownNames?.stop(true)
      await doorsKnow()
    }
    expect(log.entries().map(({ event }) => event)).toEqual(['studio_hosted_no_answer'])
    expect(Object.keys(log.entries()[0]!).filter((name) => !['ts', 'level', 'service', 'env', 'version', 'msg'].includes(name)).sort()).toEqual(['err', 'event', 'hosted_id', 'method', 'org_id'])
    expect(log.lines.join('')).not.toMatch(/mia|\/areas/)
  }, 30_000)
})

describe('when Studio is away', () => {
  test('the Runtime goes on with what the door knows, and hears of changes again later', async () => {
    let isAway = false
    const db = through(all.w.deps.db, (call) => (isAway ? Promise.reject(new Error('the database is away')) : call()))
    const front = hostedFront({ ...all.w.deps, db })!
    const ask = (path = '/') => front.answer(new Request(`${address}${path}`, { headers: { host: new URL(address).host } }), { requestId: 't', clientIp: '10.1.1.1', allowSilence: () => {} })!
    expect((await ask()).status).toBe(200)
    isAway = true
    for (let n = 0; n < 5; n++) {
      await Bun.sleep(400)
      expect((await ask()).status).toBe(200)
    }
    isAway = false
    await set('stopped', { stopped: 'shut' })
    // whoever comes first after that is not held up, and makes the door look
    await ask()
    await doorsKnow()
    expect((await ask()).status).toBe(503)
    await set('ready')
  }, 30_000)

  test('a database that does not answer holds nobody up for long', async () => {
    let isSlow = false
    const db = through(all.w.deps.db, async (call) => {
      if (isSlow) await Bun.sleep(6_000)
      return call()
    })
    const table = new HostedTable({ db, keys: hostedEnv(all.w.deps, all.config, all.env.places), logger: all.w.deps.logger, regions: ['eu'] })
    const label = new URL(address).hostname.split('.')[0]!
    expect((await table.byLabel(label))!.id).toBe(id)
    await Bun.sleep(1_100)
    isSlow = true
    const began = performance.now()
    for (let n = 0; n < 20; n++) expect((await table.byLabel(label))!.id).toBe(id)
    expect(performance.now() - began).toBeLessThan(2_500)
  }, 30_000)
})

describe('the list for the gateway', () => {
  const LIST = 'http://localhost/api/studio-hosted/allowed'
  const keyOf = () => [...all.host.sandboxes.values()][0]!.request.env.NEXGILE_EGRESS_LIST_KEY!
  const ask = (key: string | null, init: RequestInit & { ip?: string } = {}) => all.front(LIST, { headers: key === null ? {} : { authorization: `Bearer ${key}` }, ...init })!

  test('is what the page says, and follows it', async () => {
    const { env } = [...all.host.sandboxes.values()][0]!.request
    expect(env).toMatchObject({ NEXGILE_EGRESS_BROWSE_MODE: 'allowlist', NEXGILE_EGRESS_ONLY_LISTED: '1' })
    expect(new URL(env.NEXGILE_EGRESS_LIST_URL!).pathname).toBe('/api/studio-hosted/allowed')
    const said = async () => (await (await ask(keyOf())).json()) as { allow: string[] }
    const first = await said()
    const { hosted } = await all.look()
    expect(first.allow.toSorted()).toEqual(hosted!.ownAddresses.map((one) => one.address).toSorted())
    await all.ok('POST', '/addresses', { address: 'erp.acme.test' }, all.c.members.A.admin)
    await Bun.sleep(2_100)
    expect((await said()).allow).toEqual([...first.allow, 'erp.acme.test'].toSorted())
    await all.ok('POST', '/addresses/remove', { address: 'erp.acme.test' }, all.c.members.A.admin)
    await Bun.sleep(2_100)
    expect((await said()).allow).toEqual(first.allow)
  }, 30_000)

  test('opens with its own key alone', async () => {
    for (const key of [null, '', 'x', 'x'.repeat(43), keyOf().slice(0, -1), `${keyOf()} `.repeat(2)]) expect((await ask(key)).status).toBe(401)
    expect((await all.front(LIST, { method: 'POST', headers: { authorization: `Bearer ${keyOf()}` } })!).status).toBe(405)
    // the key of the gateway opens no door
    expect((await go('/.nexgile/state', { headers: { 'x-nexgile-door': keyOf() } })).status).toBe(404)
    const wrong = await Promise.all(Array.from({ length: HOSTED_WRONG_KEYS.limit + 3 }, () => ask('y'.repeat(43), { ip: '10.7.7.7' })))
    expect(wrong.filter(({ status }) => status === 429)).toHaveLength(3)
    expect((await ask(keyOf(), { ip: '10.7.7.7' })).status).toBe(200)
  })

  test('holds while the database is away', async () => {
    let isAway = false
    const db = through(all.w.deps.db, (call) => (isAway ? Promise.reject(new Error('the database is away')) : call()))
    const lists = new HostedLists({ db, config: all.config, studioAddress: 'http://localhost', limits: all.w.deps.rateLimitStore })
    const of = () => lists.answer(new Request(LIST, { headers: { authorization: `Bearer ${keyOf()}` } }), '10.1.1.1')!
    const before = await (await of()).json()
    isAway = true
    await Bun.sleep(2_100)
    expect(await (await of()).json()).toEqual(before)
  })
})

test('without buckets the export comes from the machine, to whoever has the address of an Owner, for a few minutes', async () => {
  const own = await hostedWorld({ hasBuckets: false })
  try {
    const one = await own.ready()
    await own.ok('POST', '/leave', { was: 1 })
    await own.run(one, '', own.env, async () => (await own.w.t.admin`select export_at from studio_hosted where id = ${one}`)[0].export_at !== null)
    await doorsKnow()
    const { status, body: { address } } = await own.call('GET', '/export')
    expect(status).toBe(200)
    const to = address
    const file = await own.front(to)!
    expect([file.status, await file.text(), file.headers.get('content-disposition')]).toEqual([200, `everything of ${one}`, `attachment; filename="runtime-export-${new URL(to).hostname.split('.')[0]}.tar"`])
    const { pathname, searchParams, origin } = new URL(to)
    const until = Number(searchParams.get('until'))
    const wrong = [`${origin}${pathname}`, `${origin}${pathname}?until=${until + 1}&proof=${searchParams.get('proof')}`, `${origin}${pathname}?until=${until}&proof=${proofOf('another', pathname.split('/').at(-1)!, until)}`, `${origin}/.nexgile/exports/${crypto.randomUUID()}?${searchParams}`]
    for (const address of wrong) expect((await own.front(address)!).status).toBe(404)
    expect((await own.front(to, { method: 'POST' })!).status).toBe(404)
    await own.later((until + 1) * 1000 - own.w.clock.now)
    expect((await own.front(to)!).status).toBe(404)
  } finally {
    await own.close()
  }
}, 60_000)
