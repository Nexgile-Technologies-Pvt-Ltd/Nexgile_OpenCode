/**
 * DOR-2 (#2307) on PostgreSQL: the calls to the address of a caller. Each change once and signed, tried again for a day with the same id, in
 * its order; hosts that an administrator allowed, their secrets, addresses that lead somewhere else, and who may still hear of a thread.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import type { CoworkThread, CoworkThreadCall } from '@nexgile/platform-client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { AGAIN_MS, OLD_SECRET_MS, tell, tellLost } from '../callbacks.ts'
import { WORK_JOB } from '../../service.ts'
import { apiWorld, type ApiWorld, type Heard, type Token } from './world.ts'

setDefaultTimeout(60_000)
const SECOND = 1000
const DAY = 24 * 60 * 60 * SECOND

let T: ApiWorld
let ravi: Token
let ci: { id: string; secret: string }
const URL_OF_CI = 'https://ci.example.com/hooks/nexgile?key=a-key-of-theirs'
beforeAll(async () => {
  T = await apiWorld('dor2c')
  ci = await T.host('ci.example.com')
}, 120_000)
afterAll(async () => {
  await T?.close()
})
// a person starts so many threads in a minute, and needs a new sign-in for the hosts after a while
beforeEach(async () => {
  T.w.clock.now += 121 * SECOND
  await T.again()
  ravi = await T.token('personal', T.P.ravi)
})
const [fetchOf, resolveOf] = [() => T.callbacks.fetch, () => T.callbacks.resolve]
let usual: { fetch: ReturnType<typeof fetchOf>; resolve: ReturnType<typeof resolveOf> } | null = null
afterEach(() => {
  T.heard.length = 0
  T.answers.length = 0
  if (usual) Object.assign(T.callbacks, usual)
  usual = null
})
/** Other addresses for a while. */
function inTheNet(change: Partial<Pick<ApiWorld['callbacks'], 'fetch' | 'resolve'>>): void {
  usual ??= { fetch: T.callbacks.fetch, resolve: T.callbacks.resolve }
  Object.assign(T.callbacks, change)
}

/** The check that stands in docs/cloud/api-threads.md. */
function isGenuine(secret: string, { headers, text }: Pick<Heard, 'headers' | 'text'>): boolean {
  const key = Buffer.from(secret.replace('whsec_', ''), 'base64')
  const wanted = createHmac('sha256', key).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${text}`).digest()
  return headers['webhook-signature']!.split(' ').some((one) => {
    const given = Buffer.from(one.slice(3), 'base64')
    return one.startsWith('v1,') && given.length === wanted.length && timingSafeEqual(given, wanted)
  })
}

const start = (body: Record<string, unknown> = {}, who: Token = ravi) => T.get('threads.start', who, { body: { workspaceId: T.WS.ravi, task: 'Fix the red test.', callbackUrl: URL_OF_CI, ...body } })
async function working(body: Record<string, unknown> = {}, who: Token = ravi): Promise<CoworkThread> {
  const { id } = await start(body, who)
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  return T.get('threads.read', who, { threadId: id })
}
const callsOf = async (threadId: string): Promise<CoworkThreadCall[]> => (await T.get('threads.calls', ravi, { threadId })).items
/** The time goes on, and what is due is sent. */
async function later(ms: number, threadId: string): Promise<void> {
  T.w.clock.now += ms
  await T.tell(threadId)
}

/** The job itself, as another program runs it beside ours. */
const program = (threadId: string) => tell({ orgId: T.A, threadId }, new AbortController().signal)

describe('a change', () => {
  test('is sent once, signed, in its order, with the thread as it stands', async () => {
    const thread = await working()
    await T.tell(thread.id)
    await T.say(thread.id, T.report('finished', 'Done: it waits for the right price now.'))
    await T.tell(thread.id)
    await T.tell(thread.id)
    expect(T.heard.map(({ body: { data } }) => [data.from, data.to, data.changed.includes('state')])).toEqual([['queued', 'starting', true], ['starting', 'working', true], ['working', 'finished', true]])
    expect(new Set(T.heard.map(({ id }) => id)).size).toBe(3)
    for (const heard of T.heard) {
      expect(heard.url).toBe(URL_OF_CI)
      expect(heard.headers).toMatchObject({ 'content-type': 'application/json', 'webhook-timestamp': String(Math.floor(T.w.clock.now / 1000)) })
      expect(isGenuine(ci.secret, heard)).toBe(true)
      expect(isGenuine(ci.secret, { ...heard, text: heard.text.replace('Done', 'Gone').replace('working', 'stopped') })).toBe(false)
      expect(isGenuine(`whsec_${Buffer.from('another one').toString('base64')}`, heard)).toBe(false)
    }
    expect(T.heard.at(-1)!.body).toMatchObject({ type: 'thread.changed', data: { version: thread.version + 1, thread: { id: thread.id, state: 'finished', report: 'Done: it waits for the right price now.' } } })
    const calls = await callsOf(thread.id)
    expect(calls.map((c) => [c.from, c.to, c.state, c.tries.map(({ status }) => status)])).toEqual([['working', 'finished', 'taken', [200]], ['starting', 'working', 'taken', [200]], ['queued', 'starting', 'taken', [200]]])
  })

  test('that the address answers with 500 three times and then with 200 arrives once, with the same id each time', async () => {
    const thread = await working()
    await T.tell(thread.id)
    T.heard.length = 0
    await T.say(thread.id, T.report('blocked', 'A question.', { text: 'Which price?', suggestions: [] }))
    T.answers.push(500, 500, 500, 200)
    await T.tell(thread.id)
    for (const ms of AGAIN_MS.slice(0, 3)) {
      const before = T.heard.length
      await later(ms - SECOND, thread.id)
      expect(T.heard.length).toBe(before)
      await later(SECOND, thread.id)
      expect(T.heard.length).toBe(before + 1)
    }
    await later(DAY / 2, thread.id)
    expect(T.heard.length).toBe(4)
    expect(new Set(T.heard.map(({ id }) => id)).size).toBe(1)
    expect(new Set(T.heard.map(({ text }) => text)).size).toBe(1)
    expect(T.heard.every((heard) => isGenuine(ci.secret, heard))).toBe(true)
    expect((await callsOf(thread.id))[0]).toMatchObject({ to: 'needs_you', state: 'taken', tries: [{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }], nextTryAt: null })
  })

  test('that nobody takes is tried for a day, holds up none of the later ones, and is given up then', async () => {
    const thread = await working()
    await T.tell(thread.id)
    T.heard.length = 0
    await T.say(thread.id, T.report('blocked', 'A question.', { text: 'Which price?', suggestions: [] }))
    T.answers.push(503)
    await T.tell(thread.id)
    const [first] = await callsOf(thread.id)
    expect(first).toMatchObject({ state: 'waiting', nextTryAt: new Date(T.w.clock.now + AGAIN_MS[0]).toISOString() })
    await T.get('threads.stop', ravi, { threadId: thread.id })
    await T.tell(thread.id)
    expect(T.heard.at(-1)!.body.data.to).toBe('stopped')
    const from = T.w.clock.now
    for (let i = 0; i < 60; i++) {
      const [open] = (await callsOf(thread.id)).filter((c) => c.state === 'waiting')
      if (!open) break
      T.answers.push(503)
      await later(Date.parse(open.nextTryAt!) - T.w.clock.now, thread.id)
    }
    expect(T.w.clock.now - from).toBeWithin(DAY - 2 * 60 * 60 * SECOND, DAY + SECOND)
    const last = (await callsOf(thread.id)).find((c) => c.id === first!.id)!
    expect(last.state).toBe('given_up')
    expect(last.tries.length).toBeWithin(25, 40)
    const sent = T.heard.length
    await later(DAY, thread.id)
    expect(T.heard.length).toBe(sent)
  })

  test('100 threads, a receiver that is slow, wrong or gone now and then, two programs that send: no change comes twice with different ids', async () => {
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id])
    const tokens = await Promise.all(Array.from({ length: 5 }, (_, i) => T.token('personal', T.P.ravi, undefined, { name: `many-${i}` })))
    const threads: Array<{ id: string }> = []
    for (let i = 0; i < 100; i += 50) {
      threads.push(...(await Promise.all(Array.from({ length: 50 }, (_, k) => start({ workspaceId: ws }, tokens[k % 5]!)))))
      T.w.clock.now += 121 * SECOND
    }
    for (const { id } of threads) await T.jobs(WORK_JOB, id)
    let n = 0
    const receive = T.callbacks.fetch!
    inTheNet({
      fetch: async (url, init) => {
        n += 1
        if (n % 7 === 0) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' })
        // it took it, and its answer got lost: the same id comes again
        const answer = await receive(url, init)
        if (n % 5 === 0) throw new Error('the answer was lost')
        return n % 3 === 0 ? new Response('', { status: 500 }) : answer
      },
    })
    await Promise.all(threads.map(({ id }) => T.say(id, T.report('finished', 'Done.'))))
    for (let round = 0; round < 30; round++) {
      const waiting = (await T.w.t.admin`select distinct thread_id as id from cowork_thread_calls where state = 'waiting' and thread_id = any(${`{${threads.map((t) => t.id).join(',')}}`}::uuid[])`) as Array<{ id: string }>
      if (waiting.length === 0) break
      for (let i = 0; i < waiting.length; i += 10) await Promise.all(waiting.slice(i, i + 10).flatMap(({ id }) => [program(id), program(id)]))
      T.w.clock.now += 2 * 60 * 60 * SECOND
    }
    const calls = (await T.w.t.admin`select thread_id as "threadId", state, count(*)::int as n from cowork_thread_calls where thread_id = any(${`{${threads.map((t) => t.id).join(',')}}`}::uuid[]) group by 1, 2`) as Array<{ threadId: string; state: string; n: number }>
    expect(calls.every(({ state, n: many }) => state === 'taken' && many === 3)).toBe(true)
    expect(calls.length).toBe(100)
    // a change is a thread and the version that it made
    const idsOf = new Map<string, Set<string>>()
    for (const { id, body } of T.heard) {
      const key = `${body.data.thread.id} ${body.data.version}`
      idsOf.set(key, (idsOf.get(key) ?? new Set()).add(id))
    }
    expect(idsOf.size).toBe(300)
    expect([...idsOf.values()].filter((ids) => ids.size > 1).length).toBe(0)
    await T.again()
  })

  test('whose job was lost, or came a moment too early, is sent all the same', async () => {
    const thread = await working()
    // a job that ran out of tries while the database was away
    await T.w.t.admin`delete from jobs where payload->>'threadId' = ${thread.id}`
    T.w.clock.now += 4 * 60 * SECOND
    expect(await tellLost()).toBe(0)
    T.w.clock.now += 2 * 60 * SECOND
    expect(await tellLost()).toBe(1)
    await T.tell(thread.id)
    expect(T.heard.map(({ body }) => body.data.to)).toEqual(['starting', 'working'])
    expect(await tellLost()).toBe(0)
    // tried once; the job of the next try comes while its time has not come yet on this clock
    T.answers.push(500)
    await T.say(thread.id, T.report('finished', 'Done.'))
    await T.tell(thread.id)
    await later(AGAIN_MS[0] - 20, thread.id)
    expect(T.heard.length).toBe(3)
    await later(20, thread.id)
    expect(T.heard.length).toBe(4)
  })

  test('is not sent by two programs at the same moment; one that ended while it sent is taken over by the next', async () => {
    const thread = await working()
    let isSending = 0
    let most = 0
    const receive = T.callbacks.fetch!
    inTheNet({
      fetch: async (url, init) => {
        most = Math.max(most, ++isSending)
        await Bun.sleep(30)
        isSending -= 1
        return receive(url, init)
      },
    })
    await Promise.all([program(thread.id), program(thread.id), program(thread.id)])
    expect([most, T.heard.length]).toEqual([1, 2])
    // it holds the address for a minute; the change that comes meanwhile waits for that
    await T.w.t.admin`update cowork_thread_callbacks set sending_until = ${new Date(T.w.clock.now + 60_000)} where thread_id = ${thread.id}`
    await T.say(thread.id, T.report('finished', 'Done.'))
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    await later(61_000, thread.id)
    expect(T.heard.length).toBe(3)
  })
})

describe('an address', () => {
  test('is https, on a host that an administrator allowed, and nothing starts without that', async () => {
    const count = async () => ((await T.w.t.admin`select count(*)::int as n from cowork_threads`) as Array<{ n: number }>)[0]!.n
    const before = await count()
    for (const callbackUrl of ['https://other.example.com/x', 'https://ci.example.com:8443/x', 'https://ci.example.com.evil.example/x', 'https://evil.example/ci.example.com']) {
      const got = await T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: 'x', callbackUrl })
      expect([callbackUrl, got.status, got.body.error.details[0].path]).toEqual([callbackUrl, 400, 'body.callbackUrl'])
      expect(got.body.error.details[0].message).toContain(`on the host ${new URL(callbackUrl).host}, which no administrator allowed`)
    }
    expect(await count()).toBe(before)
    // the name in capitals is the same host
    expect((await start({ callbackUrl: 'https://CI.example.com/other' })).created).toBe(true)
  })

  test('that leads into a private network, changes its mind, or sends elsewhere is not called', async () => {
    const thread = await working()
    const tried: string[] = []
    const problemAfter = async (change: Parameters<typeof inTheNet>[0]) => {
      inTheNet(change)
      await T.w.t.admin`update cowork_thread_calls set next_at = ${new Date(T.w.clock.now)} where thread_id = ${thread.id} and state = 'waiting'`
      await T.tell(thread.id)
      return (await callsOf(thread.id)).findLast((c) => c.state === 'waiting')!.tries.at(-1)
    }
    const noCall: NonNullable<ApiWorld['callbacks']['fetch']> = async (url) => {
      tried.push(url)
      return new Response('')
    }
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.64.0.1']) expect(await problemAfter({ resolve: async () => [address], fetch: noCall })).toMatchObject({ status: null, problem: 'address_refused' })
    // one of several is private: none is called
    expect(await problemAfter({ resolve: async () => ['93.184.216.34', '10.0.0.1'], fetch: noCall })).toMatchObject({ problem: 'address_refused' })
    expect(await problemAfter({ resolve: async () => { throw new Error('NXDOMAIN') }, fetch: noCall })).toMatchObject({ problem: 'not_reached' })
    expect(tried).toEqual([])
    // the name says something else a moment later: the call goes to what was looked at, with the name that the certificate has to have.
    // Behind a proxy the proxy looks the name up and refuses private addresses itself (safe-fetch.ts), so it gets the name.
    const kept = { upper: process.env.HTTPS_PROXY, lower: process.env.https_proxy }
    const seen: Array<{ url: string; host?: string; name?: string }> = []
    const goesTo = async (proxy: string | undefined) => {
      delete process.env.https_proxy
      if (proxy) process.env.HTTPS_PROXY = proxy
      else delete process.env.HTTPS_PROXY
      let looked = 0
      const last = await problemAfter({
        resolve: async () => (looked++ === 0 ? ['93.184.216.34'] : ['127.0.0.1']),
        fetch: async (url, init) => {
          seen.push({ url, host: (init.headers as Record<string, string>).Host, name: (init as { tls?: { serverName?: string } }).tls?.serverName })
          return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/latest' } })
        },
      })
      expect(last).toMatchObject({ status: null, problem: 'redirect' })
      return seen.pop()
    }
    try {
      expect(await goesTo(undefined)).toEqual({ url: 'https://93.184.216.34/hooks/nexgile?key=a-key-of-theirs', host: 'ci.example.com', name: 'ci.example.com' })
      expect(await goesTo('http://proxy.example.com:3128')).toEqual({ url: URL_OF_CI, host: undefined, name: undefined })
    } finally {
      for (const [name, value] of [['HTTPS_PROXY', kept.upper], ['https_proxy', kept.lower]] as const) if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    expect(await problemAfter({ resolve: async () => ['93.184.216.34'], fetch: async (_url, init) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))) })).toMatchObject({ problem: 'timeout' })
  })
})

describe('a host', () => {
  test('is a name on the internet; its secret is shown once, and never kept or told as it is', async () => {
    const path = T.path('', 'callback-hosts')
    for (const host of ['localhost', 'intranet', '10.0.0.1', '127.0.0.1:9000', '[::1]', 'printer.local', 'db.internal', 'http://ci.example.org', 'https://a:b@ci.example.org', '', '*.example.org', 'ftp://x.example.org']) {
      const got = await T.api(T.P.owner, 'POST', path, { host })
      // the receivers of a developer's machine are allowed in development and tests
      if (['localhost', '127.0.0.1:9000', '[::1]'].includes(host)) expect([host, got.status]).toEqual([host, 201])
      else expect([host, got.status]).toEqual([host, 400])
    }
    const made = await T.api(T.P.owner, 'POST', path, { host: 'https://Hooks.Example.org/any/path' })
    expect([made.status, made.body.host.host, made.headers.get('cache-control')]).toEqual([201, 'hooks.example.org', 'no-store'])
    expect(made.body.secret).toEndWith(made.body.host.secretEnds)
    expect((await T.api(T.P.owner, 'POST', path, { host: 'hooks.example.org' })).body.error.details.reason).toBe('host_there')
    const { hosts } = await T.get('callbackHosts.list', T.P.owner)
    expect(hosts.map((h: { host: string }) => h.host)).toEqual([...hosts.map((h: { host: string }) => h.host)].sort())
    expect(JSON.stringify(hosts)).not.toContain(made.body.secret)
    const kept = JSON.stringify([await T.w.t.admin`select * from cowork_callback_hosts`, await T.w.t.admin`select * from cowork_thread_callbacks`, await T.w.t.admin`select * from audit_events`, T.app.logs(), T.w.logs()])
    for (const word of [made.body.secret, ci.secret, 'a-key-of-theirs']) expect(kept).not.toContain(word)
    expect((await T.api(T.P.owner, 'POST', path, { host: 'x.example.org', more: 1 })).status).toBe(400)
  })

  test('is for administrators who are signed in', async () => {
    for (const [method, rest, body] of [['GET', ''], ['POST', '', { host: 'x.example.org' }], ['POST', `/${ci.id}/secret`], ['DELETE', `/${ci.id}`]] as const) {
      const path = T.path(rest, 'callback-hosts')
      for (const who of [T.P.ravi, T.P.viewer]) expect([method, (await T.api(who, method, path, body)).status]).toEqual([method, 403])
      expect([method, (await T.api(T.P.outsider, method, path, body)).status]).toEqual([method, 404])
      expect([method, (await T.api(await T.token('personal', T.P.owner), method, path, body)).status]).toEqual([method, 401])
      expect([method, (await T.api(null, method, path, body)).status]).toEqual([method, 401])
    }
    // the id of another organisation's host is nothing
    expect((await T.api(T.P.outsider, 'DELETE', T.path(`/${ci.id}`, 'callback-hosts', T.c.orgB.id))).status).toBe(404)
    const names = (await T.w.t.admin`select action, details from audit_events where org_id = ${T.A} and action like 'callback_host.%' order by occurred_at, id`) as Array<{ action: string; details: unknown }>
    expect(names[0]).toEqual({ action: 'callback_host.added', details: { host: 'ci.example.com' } })
  })

  test('is added, given a new secret and a token its workspaces only right after a sign-in; taking away needs none', async () => {
    const { id } = await T.host('late.example.com')
    const service = await T.token('service', T.P.owner)
    T.w.clock.now += 16 * 60 * SECOND
    const again = { code: 'reauth_required', details: { signInUrl: expect.stringContaining('sign-in') } }
    expect(await T.get('callbackHosts.add', T.P.owner, { body: { host: 'later.example.com' }, status: 401 })).toMatchObject(again)
    expect(await T.get('callbackHosts.renew', T.P.owner, { hostId: id, status: 401 })).toMatchObject(again)
    expect(await T.get('orgs.apiTokens.workspaces.set', T.P.owner, { tokenId: service.id, body: { workspaceIds: [T.WS.ravi] }, status: 401 })).toMatchObject(again)
    await T.get('callbackHosts.remove', T.P.owner, { hostId: id })
    expect((await T.get('callbackHosts.list', T.P.owner)).hosts.map((h: { host: string }) => h.host)).not.toContain('later.example.com')
  })

  test('gets a new secret while the old one signs too for a day', async () => {
    const { id, secret } = await T.host('turn.example.com')
    const thread = await working({ callbackUrl: 'https://turn.example.com/x' })
    await T.tell(thread.id)
    T.heard.length = 0
    const { secret: next, host } = await T.get('callbackHosts.renew', T.P.owner, { hostId: id })
    expect(next).not.toBe(secret)
    expect(host.oldSecretUntil).toBe(new Date(T.w.clock.now + OLD_SECRET_MS).toISOString())
    await T.say(thread.id, T.report('blocked', 'A question.', { text: 'Which?', suggestions: [] }))
    await T.tell(thread.id)
    expect(T.heard.map((heard) => [isGenuine(secret, heard), isGenuine(next, heard)])).toEqual([[true, true]])
    T.heard.length = 0
    T.w.clock.now += OLD_SECRET_MS + SECOND
    await T.say(thread.id, T.report('finished', 'Done.'))
    await T.tell(thread.id)
    expect(T.heard.map((heard) => [isGenuine(secret, heard), isGenuine(next, heard)])).toEqual([[false, true]])
    await T.again()
  })

  test('while the feature is off none is added and no secret made, and no workspace named; what is there can be seen and taken away', async () => {
    const { id } = await T.host('off.example.com')
    const service = await T.token('service', T.P.owner)
    const off = { status: 403 }
    await T.turn(false)
    try {
      expect(await T.get('callbackHosts.add', T.P.owner, { body: { host: 'new.example.com' }, ...off })).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.start_outside' } })
      expect(await T.get('callbackHosts.renew', T.P.owner, { hostId: id, ...off })).toMatchObject({ code: 'feature_disabled' })
      expect(await T.get('orgs.apiTokens.workspaces.set', T.P.owner, { tokenId: service.id, body: { workspaceIds: [T.WS.ravi] }, ...off })).toMatchObject({ code: 'feature_disabled' })
      expect((await T.get('callbackHosts.list', T.P.owner)).hosts.map((h: { host: string }) => h.host)).toContain('off.example.com')
      await T.get('callbackHosts.remove', T.P.owner, { hostId: id })
      expect((await T.get('callbackHosts.list', T.P.owner)).hosts.map((h: { host: string }) => h.host)).not.toContain('off.example.com')
    } finally {
      await T.turn(true)
    }
  })

  test('that is taken away hears nothing more, also not of what waited', async () => {
    const { id } = await T.host('gone.example.com')
    const thread = await working({ callbackUrl: 'https://gone.example.com/x' })
    T.answers.push(500, 500)
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    await T.get('callbackHosts.remove', T.P.owner, { hostId: id })
    await T.say(thread.id, T.report('finished', 'Done.'))
    await later(DAY, thread.id)
    expect(T.heard.length).toBe(2)
    expect((await callsOf(thread.id)).filter((c) => c.state === 'waiting')).toEqual([])
    await T.again()
    expect((await T.api(T.P.owner, 'DELETE', T.path(`/${id}`, 'callback-hosts'))).status).toBe(404)
  })
})

describe('nobody hears of a thread any more', () => {
  const losing: Array<[string, (thread: CoworkThread, token: Token) => Promise<unknown>]> = [
    ['the token was revoked', (_, token) => T.w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${token.id}`],
    ['the person lost the workspace', (thread) => T.w.t.admin`delete from workspace_access where workspace_id = ${thread.workspace.id} and user_id = ${T.P.dana.userId}`],
    ['the person left the organisation', () => T.w.t.admin`delete from memberships where org_id = ${T.A} and user_id = ${T.P.dana.userId}`],
  ]
  test.each(losing)('once %s', async (_why, lose) => {
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id], { editors: [T.P.dana] })
    const token = await T.token('personal', T.P.dana)
    const thread = await working({ workspaceId: ws }, token)
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    // written down while they still might, and not yet sent
    await T.say(thread.id, T.report('blocked', 'A question.', { text: 'Which?', suggestions: [] }))
    await lose(thread, token)
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    expect((await T.w.t.admin`select state from cowork_thread_calls where thread_id = ${thread.id} order by n desc limit 1`) as unknown).toEqual([{ state: 'given_up' }])
  })

  test('once an administrator took the workspace from a token of the organisation', async () => {
    const service = await T.token('service', T.P.owner)
    const name = (workspaceIds: string[]) => T.get('orgs.apiTokens.workspaces.set', T.P.owner, { tokenId: service.id, body: { workspaceIds } })
    const [ws, other] = [await T.workspace(T.P.owner, [T.repos.app.id]), await T.workspace(T.P.owner, [T.repos.app.id])]
    await name([ws, other])
    const thread = await working({ workspaceId: ws }, service)
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    await T.say(thread.id, T.report('blocked', 'A question.', { text: 'Which?', suggestions: [] }))
    await name([other])
    expect((await T.api(service, 'GET', T.path(`/${thread.id}`))).status).toBe(404)
    await T.tell(thread.id)
    expect(T.heard.length).toBe(2)
    expect((await T.w.t.admin`select state from cowork_thread_calls where thread_id = ${thread.id} order by n desc limit 1`) as unknown).toEqual([{ state: 'given_up' }])
  })
})
