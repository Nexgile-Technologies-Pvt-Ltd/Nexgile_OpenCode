/**
 * RUN-01 step 1 ("Internal API"): the HTTP helper for PLT-15's internal API: retries on 5xx and
 * network errors only, jittered backoff, the timeout, schema checks and no token in any log line.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { z } from 'zod'
import { setLogWriters } from '../log.ts'
import { createPlatformApi, INTERNAL_RUNNER_PREFIX, PlatformApiError } from '../platform-api.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'

const TOKEN = 'nrb_secret-bootstrap-value-abcdefghijklmnop'
let platform: FakePlatform
let lines: string[] = []
let restoreLog: () => void

beforeAll(async () => {
  platform = await startFakePlatform()
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterAll(async () => { restoreLog(); await platform.stop() })
beforeEach(() => { lines = []; platform.requests.length = 0 })

const callLines = () => lines.filter(l => l.includes('runner.platform_call')).map(l => JSON.parse(l.split(' runner.platform_call ')[1]!) as { route: string; status: number | string; attempt: number })

function recordingSleep() {
  const slept: number[] = []
  return { slept, sleep: async (ms: number) => { slept.push(ms) } }
}

async function caught(p: Promise<unknown>): Promise<PlatformApiError> {
  try {
    await p
  } catch (error) {
    if (error instanceof PlatformApiError) return error
    throw error
  }
  throw new Error('expected a PlatformApiError')
}

describe('createPlatformApi', () => {
  it('posts JSON with the token in the Authorization header and checks the answer', async () => {
    let auth = null as string | null
    let contentType = null as string | null
    platform.route('POST', `${INTERNAL_RUNNER_PREFIX}echo`, async req => {
      auth = req.headers.get('authorization')
      contentType = req.headers.get('content-type')
      return Response.json({ ok: true, got: await req.json() })
    })
    const api = createPlatformApi({ baseUrl: `${platform.url}/` })
    const answer = await api.call({ method: 'POST', route: 'echo', token: TOKEN, body: { a: 1 }, schema: z.object({ ok: z.literal(true), got: z.object({ a: z.number() }) }) })
    expect(answer).toEqual({ ok: true, got: { a: 1 } })
    expect(auth).toBe(`Bearer ${TOKEN}`)
    expect(contentType).toBe('application/json')
    expect(callLines()).toEqual([expect.objectContaining({ route: 'POST /internal/v1/runner/echo', status: 200, attempt: 1 })])
    expect(lines.join('\n')).not.toContain(TOKEN.slice(4))
    // The fake keeps no Authorization header in its request list
    expect(JSON.stringify(platform.requests)).not.toContain(TOKEN)
    platform.unroute('POST', `${INTERNAL_RUNNER_PREFIX}echo`)
  })

  it('retries a 5xx with jittered, doubling backoff and returns the later answer', async () => {
    let n = 0
    platform.route('GET', `${INTERNAL_RUNNER_PREFIX}flaky`, () => (++n < 3 ? new Response('busy', { status: 502 }) : Response.json({ n })))
    const { slept, sleep } = recordingSleep()
    const api = createPlatformApi({ baseUrl: platform.url, sleep, backoffMs: 100, random: () => 0.5 })
    expect(await api.call<unknown>({ method: 'GET', route: 'flaky', token: TOKEN })).toEqual({ n: 3 })
    expect(slept).toEqual([100, 200])
    expect(callLines().map(l => [l.status, l.attempt])).toEqual([[502, 1], [502, 2], [200, 3]])
    platform.unroute('GET', `${INTERNAL_RUNNER_PREFIX}flaky`)
  })

  it('keeps the jitter within ±50% of the base', async () => {
    const { slept, sleep } = recordingSleep()
    const failing = async () => new Response('x', { status: 500 })
    await caught(createPlatformApi({ baseUrl: 'http://x', fetch: failing, sleep, backoffMs: 100, random: () => 0 }).call({ method: 'GET', route: 'a', token: TOKEN }))
    expect(slept).toEqual([50, 100, 200])
    slept.length = 0
    await caught(createPlatformApi({ baseUrl: 'http://x', fetch: failing, sleep, backoffMs: 100, random: () => 0.999 }).call({ method: 'GET', route: 'a', token: TOKEN }))
    expect(slept).toEqual([150, 300, 600])
  })

  it('gives up after 3 retries (4 attempts) on 5xx and throws with the status and code', async () => {
    let n = 0
    const api = createPlatformApi({ baseUrl: 'http://x', fetch: async () => { n++; return Response.json({ error: 'db_down' }, { status: 503 }) }, sleep: async () => {} })
    const error = await caught(api.call({ method: 'POST', route: 'events', token: TOKEN, body: {} }))
    expect(n).toBe(4)
    expect(error.status).toBe(503)
    expect(error.code).toBe('db_down')
    expect(error.route).toBe('POST /internal/v1/runner/events')
  })

  it("reads platform-api's error shape: details.reason first, then error.code (PLT-15)", async () => {
    const refused = { error: { code: 'unauthenticated', message: 'The runner credential was refused.', requestId: 'r1', details: { reason: 'token_expired' } } }
    platform.route('POST', `${INTERNAL_RUNNER_PREFIX}register`, () => Response.json(refused, { status: 401 }))
    const api = createPlatformApi({ baseUrl: platform.url, sleep: async () => {} })
    const error = await caught(api.call({ method: 'POST', route: 'register', token: TOKEN, body: {} }))
    expect([error.status, error.code]).toEqual([401, 'token_expired'])
    platform.route('POST', `${INTERNAL_RUNNER_PREFIX}register`, () => Response.json({ error: { code: 'rate_limited', message: 'Too many requests.' } }, { status: 429 }))
    expect((await caught(api.call({ method: 'POST', route: 'register', token: TOKEN, body: {} }))).code).toBe('rate_limited')
    platform.route('POST', `${INTERNAL_RUNNER_PREFIX}register`, () => Response.json({ error: { code: 'unauthenticated', details: { reason: 'not a code!' } } }, { status: 401 }))
    expect((await caught(api.call({ method: 'POST', route: 'register', token: TOKEN, body: {} }))).code).toBeUndefined()
    platform.unroute('POST', `${INTERNAL_RUNNER_PREFIX}register`)
  })

  it('never retries a 4xx', async () => {
    platform.route('POST', `${INTERNAL_RUNNER_PREFIX}register`, () => Response.json({ error: 'token_used' }, { status: 401 }))
    const { slept, sleep } = recordingSleep()
    const error = await caught(createPlatformApi({ baseUrl: platform.url, sleep }).call({ method: 'POST', route: 'register', token: TOKEN, body: {} }))
    expect(error.status).toBe(401)
    expect(error.code).toBe('token_used')
    expect(slept).toEqual([])
    expect(callLines()).toHaveLength(1)
    platform.unroute('POST', `${INTERNAL_RUNNER_PREFIX}register`)
  })

  it('answers 404 not_faked for a route the fake does not have yet', async () => {
    const error = await caught(createPlatformApi({ baseUrl: platform.url }).call({ method: 'GET', route: 'heartbeat', token: TOKEN }))
    expect(error.status).toBe(404)
    expect(error.code).toBe('not_faked')
  })

  it('retries network errors and reports them as network', async () => {
    let n = 0
    const api = createPlatformApi({ baseUrl: 'http://x', fetch: async () => { n++; throw new TypeError('connection refused') }, sleep: async () => {} })
    const error = await caught(api.call({ method: 'GET', route: 'workspace', token: TOKEN }))
    expect(n).toBe(4)
    expect(error.status).toBeNull()
    expect(error.code).toBe('network')
    expect(callLines().map(l => l.status)).toEqual(['network', 'network', 'network', 'network'])
  })

  it('times out each attempt (default 10 s; here 50 ms) and retries', async () => {
    let n = 0
    const hang = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      n++
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
    })
    const started = performance.now()
    const error = await caught(createPlatformApi({ baseUrl: 'http://x', fetch: hang, timeoutMs: 50, retries: 1, sleep: async () => {} }).call({ method: 'GET', route: 'a', token: TOKEN }))
    expect(error.code).toBe('timeout')
    expect(n).toBe(2)
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it('uses a real network error against a closed port', async () => {
    const closed = await startFakePlatform()
    const url = closed.url
    await closed.stop()
    const error = await caught(createPlatformApi({ baseUrl: url, retries: 0 }).call({ method: 'GET', route: 'a', token: TOKEN }))
    expect(error.code).toBe('network')
  })

  it('refuses an answer that is not JSON or does not match the schema, without retrying', async () => {
    let n = 0
    const notJson = createPlatformApi({ baseUrl: 'http://x', fetch: async () => { n++; return new Response('<html>', { status: 200 }) } })
    expect((await caught(notJson.call({ method: 'GET', route: 'a', token: TOKEN }))).code).toBe('invalid_json')
    const wrong = createPlatformApi({ baseUrl: 'http://x', fetch: async () => { n++; return Response.json({ ok: 'yes' }) } })
    expect((await caught(wrong.call({ method: 'GET', route: 'a', token: TOKEN, schema: z.object({ ok: z.boolean() }) }))).code).toBe('invalid_answer')
    expect(n).toBe(2)
  })

  it('returns undefined for an empty 2xx answer', async () => {
    const api = createPlatformApi({ baseUrl: 'http://x', fetch: async () => new Response(null, { status: 204 }) })
    expect(await api.call({ method: 'POST', route: 'heartbeat', token: TOKEN, body: {} })).toBeUndefined()
  })

  it('refuses a route that could leave /internal/v1/runner/', async () => {
    const api = createPlatformApi({ baseUrl: 'http://x', fetch: async () => { throw new Error('must not be called') } })
    for (const route of ['../admin', '/events', 'events?x=1', 'Events', '', 'a b']) {
      await expect(api.call({ method: 'GET', route, token: TOKEN })).rejects.toThrow('invalid internal route')
    }
  })

  it('drops an error code that is not a short word', async () => {
    const api = createPlatformApi({ baseUrl: 'http://x', retries: 0, fetch: async () => Response.json({ error: 'x'.repeat(100) }, { status: 400 }) })
    expect((await caught(api.call({ method: 'GET', route: 'a', token: TOKEN }))).code).toBeUndefined()
  })
})
