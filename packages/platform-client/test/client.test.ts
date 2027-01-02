import { describe, expect, test } from 'bun:test'
import { createClient, createIdempotencyKey, createPlatformClient, ERROR_CODES, PlatformApiError, ROUTES_NOT_LOADED, type PlatformClient, type RouteParts } from '@nexgile/platform-client'
import { apiError, json, mockFetch, ORG, THING, TEST_ROUTES, type MockAnswer, type RecordedCall } from './helpers.ts'

const BASE = 'https://api.example.test'

function client(answer: (call: RecordedCall, n: number) => MockAnswer | Promise<MockAnswer>, extra: Partial<Parameters<typeof createPlatformClient<typeof TEST_ROUTES>>[0]> & { samePress?: boolean } = {}) {
  const m = mockFetch(answer)
  const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES, retryDelaysMs: [1, 1], ...extra })
  return { c, calls: m.calls }
}

async function failure(p: Promise<unknown>): Promise<PlatformApiError> {
  try {
    await p
  } catch (err) {
    if (err instanceof PlatformApiError) return err
    throw err
  }
  throw new Error('expected the call to fail')
}

describe('the default route table', () => {
  test("call('health.ready', {}) resolves with the typed body", async () => {
    const m = mockFetch(() => json({ status: 'ready', checks: { database: 'ok' } }))
    const c: PlatformClient = createPlatformClient({ baseUrl: 'http://localhost:8080/', auth: { type: 'cookie' }, fetch: m.fetch })
    const ready = await c.call('health.ready', {})
    // The type is the route's response: status is 'ready' | 'not_ready'.
    const status: 'ready' | 'not_ready' = ready.status
    expect(status).toBe('ready')
    expect(m.calls[0]?.url).toBe('http://localhost:8080/readyz')
    expect(m.calls[0]?.method).toBe('GET')
  })
})

describe('a client that starts with a part of the routes', () => {
  const partial = (moreRoutes: () => Promise<typeof TEST_ROUTES>) => {
    const { fetch, calls } = mockFetch((call) => (call.method === 'DELETE' ? new Response(null, { status: 204 }) : json(THING)))
    return { calls, client: createClient<typeof TEST_ROUTES>({ baseUrl: BASE, auth: { type: 'cookie' }, fetch, retryDelaysMs: [1, 1], routes: { 'things.get': TEST_ROUTES['things.get'] }, moreRoutes }) }
  }
  const params = { orgId: ORG, thingId: 'one' }

  test('a route it holds is called without loading the others; the first call of another loads the table, once', async () => {
    let loads = 0
    const { client: c, calls } = partial(async () => {
      loads++
      return TEST_ROUTES
    })
    expect(await c.call('things.get', { params })).toEqual(THING)
    expect(loads).toBe(0)
    expect(Object.keys(c.routes)).toEqual(['things.get'])
    await Promise.all([c.call('things.delete', { params }), c.call('things.delete', { params })])
    expect(loads).toBe(1)
    expect(calls.map((call) => call.method)).toEqual(['GET', 'DELETE', 'DELETE'])
    expect(c.routes).toBe(TEST_ROUTES)
  })

  test('a table that does not load fails the call as a network error, and the next call tries again', async () => {
    let offline = true
    const { client: c, calls } = partial(() => (offline ? Promise.reject(new Error('offline')) : Promise.resolve(TEST_ROUTES)))
    const failed = await c.call('things.none' as never, {} as never).then(() => null, (error: unknown) => error as PlatformApiError)
    expect([failed?.code, failed?.status, failed?.routeId]).toEqual(['network', 0, 'things.none'])
    expect(calls).toHaveLength(0)
    offline = false
    const unknown = await c.call('things.none' as never, {} as never).then(() => null, (error: unknown) => error as PlatformApiError)
    expect(unknown?.code).toBe('not_found')
  })

  test('a table whose file is lost on the way is asked for again, as often as a request, and all who wait get it', async () => {
    let lost = 2
    let loads = 0
    const { client: c, calls } = partial(async () => {
      loads++
      if (lost-- > 0) throw new TypeError('Failed to fetch dynamically imported module')
      return TEST_ROUTES
    })
    await Promise.all([c.call('things.delete', { params }), c.call('things.delete', { params })])
    expect([loads, calls.length]).toEqual([3, 2])
  })

  /** What begins with `things.` loads alone. Each load answers when `open` says so. */
  const inParts = (part: Partial<typeof TEST_ROUTES>) => {
    const { fetch, calls } = mockFetch((call) => (call.method === 'DELETE' ? new Response(null, { status: 204 }) : json(THING)))
    const loads: string[] = []
    const wait: Record<'part' | 'all', Promise<void>> = { part: Promise.resolve(), all: Promise.resolve() }
    const c = createClient<typeof TEST_ROUTES>({
      baseUrl: BASE, auth: { type: 'cookie' }, fetch, retryDelaysMs: [1, 1], routes: {},
      moreRoutes: async () => {
        loads.push('all')
        await wait.all
        return TEST_ROUTES
      },
      routesOf: {
        'things.': async () => {
          loads.push('part')
          await wait.part
          return part
        },
      },
    })
    return { c, calls, loads, wait }
  }
  const { 'things.get': get, 'things.delete': drop } = TEST_ROUTES

  test('a route of a part loads its part alone, once for all who wait, and keeps what was there', async () => {
    const { c, calls, loads } = inParts({ 'things.get': get, 'things.delete': drop })
    await Promise.all([c.call('things.get', { params }), c.call('things.delete', { params }), c.call('things.get', { params })])
    await c.call('things.delete', { params })
    expect(loads).toEqual(['part'])
    expect(calls).toHaveLength(4)
    expect(Object.keys(c.routes)).toEqual(['things.get', 'things.delete'])
  })

  test('a route that its part does not have comes from the whole table, and so does one of no part', async () => {
    const { c, loads } = inParts({ 'things.get': get })
    await c.call('things.get', { params })
    await c.call('things.delete', { params })
    expect(loads).toEqual(['part', 'all'])
    expect(c.routes).toBe(TEST_ROUTES)
    const other = inParts({ 'things.get': get })
    expect(await other.c.call('constructor.name' as never, {} as never).then(() => null, (error: unknown) => (error as PlatformApiError).code)).toBe('not_found')
    expect(other.loads).toEqual(['all'])
  })

  test('a part that comes after the whole table takes nothing away', async () => {
    const { c, loads, wait } = inParts({ 'things.get': { ...get, path: '/of-the-part' } as unknown as typeof get })
    let open!: () => void
    wait.part = new Promise((resolve) => { open = resolve })
    const first = c.call('things.get', { params })
    await c.call('nowhere.at.all' as never, {} as never).catch(() => undefined)
    expect(c.routes).toBe(TEST_ROUTES)
    open()
    expect(await first).toEqual(THING)
    expect(c.routes).toBe(TEST_ROUTES)
    expect(loads).toEqual(['part', 'all'])
  })

  test('a part that does not load fails the call as a network error, and the next call tries again', async () => {
    const { c, calls, loads, wait } = inParts({ 'things.get': get })
    wait.part = Promise.reject(new Error('offline'))
    wait.part.catch(() => undefined)
    const failed = await c.call('things.get', { params }).then(() => null, (error: unknown) => error as PlatformApiError)
    expect([failed?.code, failed?.status, failed?.routeId]).toEqual(['network', 0, 'things.get'])
    expect(calls).toHaveLength(0)
    wait.part = Promise.resolve()
    expect(await c.call('things.get', { params })).toEqual(THING)
    // three times for the first call, as a request
    expect(loads).toEqual(['part', 'part', 'part', 'part'])
  })

  /** `things.get` has a part that is known from the start, `things.delete` one that the list of the others names. */
  const withOthers = (others: () => Promise<RouteParts<typeof TEST_ROUTES>>) => {
    const { fetch, calls } = mockFetch((call) => (call.method === 'DELETE' ? new Response(null, { status: 204 }) : json(THING)))
    const loads: string[] = []
    const c = createClient<typeof TEST_ROUTES>({
      baseUrl: BASE, auth: { type: 'cookie' }, fetch, retryDelaysMs: [1, 1], routes: {},
      moreRoutes: async () => {
        loads.push('all')
        return TEST_ROUTES
      },
      routesOf: {
        'things.get': async () => {
          loads.push('get')
          return { 'things.get': get }
        },
      },
      otherRoutesOf: () => {
        loads.push('list')
        return others()
      },
    })
    return { c, calls, loads }
  }

  test('the list of all other parts comes with the first route that no known part has, once, and only the part of that route with it', async () => {
    const parts: string[] = []
    const { c, loads } = withOthers(async () => ({
      'things.delete': async () => { parts.push('delete'); return { 'things.delete': drop } },
      'things.': async () => { parts.push('too late'); return {} },
    }))
    await c.call('things.get', { params })
    expect(loads).toEqual(['get'])
    await Promise.all([c.call('things.delete', { params }), c.call('things.delete', { params })])
    await c.call('things.delete', { params })
    expect([loads, parts]).toEqual([['get', 'list'], ['delete']])
    expect(Object.keys(c.routes)).toEqual(['things.get', 'things.delete'])
  })

  test('a route that the list does not have, or whose part lacks it, comes from the whole table', async () => {
    const lists: RouteParts<typeof TEST_ROUTES>[] = [{}, { 'things.': async () => ({}) }]
    for (const list of lists) {
      const { c, loads } = withOthers(async () => list)
      await c.call('things.delete', { params })
      expect(loads).toEqual(['list', 'all'])
      expect(c.routes).toBe(TEST_ROUTES)
      await c.call('things.get', { params })
      expect(loads).toEqual(['list', 'all'])
    }
  })

  test('a part of the list and one that is known from the start may begin with the same', async () => {
    const { c, loads } = withOthers(async () => ({ 'things.get': async () => ({ 'things.get': get, 'things.delete': drop }) }))
    await c.call('things.get', { params })
    await c.call('things.get.more' as never, {} as never).catch(() => undefined)
    expect(loads).toEqual(['get', 'list', 'all'])
  })

  test('a list that does not load fails the call as a network error, and the next call tries again', async () => {
    let isOffline = true
    const { c, calls, loads } = withOthers(() => (isOffline ? Promise.reject(new Error('offline')) : Promise.resolve({ 'things.delete': async () => ({ 'things.delete': drop }) })))
    const failed = await c.call('things.delete', { params }).then(() => null, (error: unknown) => error as PlatformApiError)
    expect([failed?.code, failed?.status, failed?.routeId]).toEqual(['network', 0, 'things.delete'])
    // told apart from a request that got no answer: this one was never sent, and a page of an older release never can
    expect(failed?.details).toEqual({ reason: ROUTES_NOT_LOADED })
    expect(calls).toHaveLength(0)
    isOffline = false
    await c.call('things.delete', { params })
    expect(loads).toEqual(['list', 'list', 'list', 'list'])
  })
})

describe('building the request', () => {
  test('path parameters are percent-encoded and the query is serialised (arrays repeat the key)', async () => {
    const { c, calls } = client(() => json({ items: [], nextCursor: null }))
    await c.call('things.list', { params: { orgId: ORG }, query: { limit: 10, q: 'a b&c', tag: ['x', 'y'] } })
    expect(calls[0]?.url).toBe(`${BASE}/api/v1/orgs/${ORG}/things?limit=10&q=a+b%26c&tag=x&tag=y`)
    const { c: c2, calls: calls2 } = client(() => json(THING))
    await c2.call('things.get', { params: { orgId: ORG, thingId: 'a b%c' } })
    expect(calls2[0]?.url).toBe(`${BASE}/api/v1/orgs/${ORG}/things/a%20b%25c`)
  })

  test('a query whose fields are all optional may be left out; a bad query field is refused before fetch', async () => {
    const { c, calls } = client(() => json({ items: [], nextCursor: null }))
    await c.call('things.list', { params: { orgId: ORG } })
    expect(calls[0]?.url).toBe(`${BASE}/api/v1/orgs/${ORG}/things`)
    const e = await failure(c.call('things.list', { params: { orgId: ORG }, query: { limit: 500 } }))
    expect(e.code).toBe('validation_failed')
    expect(e.details).toEqual([expect.objectContaining({ path: 'query.limit' })])
    expect(calls).toHaveLength(1)
  })

  test('a base URL with a path prefix keeps it', async () => {
    const m = mockFetch(() => json({ status: 'ok', version: 'dev' }))
    const c = createPlatformClient({ baseUrl: 'https://example.test/platform/', auth: { type: 'cookie' }, fetch: m.fetch })
    await c.call('health.live', {})
    expect(m.calls[0]?.url).toBe('https://example.test/platform/healthz')
  })

  test('a body that breaks its schema throws before fetch is called', async () => {
    const { c, calls } = client(() => json(THING, 201))
    const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: '' } }))
    expect(e.code).toBe('validation_failed')
    expect(e.status).toBe(0)
    expect(e.details).toEqual([expect.objectContaining({ path: 'body.name' })])
    const extra = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'x', admin: true } as never }))
    expect(extra.code).toBe('validation_failed')
    expect(calls).toHaveLength(0)
  })

  test('path parameters that fail their schema, or would change the path, are refused before any request', async () => {
    const { c, calls } = client(() => json(THING))
    for (const orgId of ['a/b', 'x?y', '../..', '']) {
      expect((await failure(c.call('things.get', { params: { orgId, thingId: 't' } }))).code).toBe('validation_failed')
    }
    for (const thingId of ['.', '..']) {
      const e = await failure(c.call('things.get', { params: { orgId: ORG, thingId } }))
      expect(e.message).toContain(`cannot be "${thingId}"`)
    }
    expect((await failure(c.call('things.get', { params: { orgId: ORG } } as never))).code).toBe('validation_failed')
    expect((await failure(c.call('health.live' as never, { body: {} } as never))).code).toBe('not_found')
    expect((await failure(c.call('me.get', { query: { a: 1 } } as never))).message).toContain('takes no query')
    expect((await failure(c.call('me.get', { other: 1 } as never))).message).toContain('unknown input field')
    expect(calls).toHaveLength(0)
  })

  test('the body is sent as JSON with Content-Type; GET sends none', async () => {
    const { c, calls } = client((call) => (call.method === 'POST' ? json(THING, 201) : json(THING)))
    await c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } })
    expect(calls[0]?.body).toBe('{"name":"one"}')
    expect(calls[0]?.headers.get('content-type')).toBe('application/json')
    expect(calls[0]?.headers.get('accept')).toBe('application/json')
    await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })
    expect(calls[1]?.body).toBeUndefined()
    expect(calls[1]?.headers.get('content-type')).toBeNull()
  })

  test('X-Nexgile-Client is sent; bad options are refused when the client is created', async () => {
    const m = mockFetch(() => json(THING))
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES, clientName: 'web/1.4.0' })
    await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })
    expect(m.calls[0]?.headers.get('x-nexgile-client')).toBe('web/1.4.0')
    for (const baseUrl of ['ftp://x.test', 'https://u:p@x.test', 'https://x.test/?a=1', 'not a url']) {
      expect(() => createPlatformClient({ baseUrl, auth: { type: 'cookie' } })).toThrow(TypeError)
    }
    expect(() => createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, clientName: 'a\nb' })).toThrow(TypeError)
    expect(() => createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, timeoutMs: 0 })).toThrow(TypeError)
  })

  test('routes that are not one JSON body are not served by call()', async () => {
    const { c, calls } = client(() => json({}))
    const e = await failure(c.call('files.download' as never, {} as never))
    expect(e.code).toBe('bad_request')
    expect(calls).toHaveLength(0)
  })
})

describe('authentication modes', () => {
  test('cookie mode: credentials include, X-CSRF-Token on unsafe methods only, never Authorization', async () => {
    const { c, calls } = client((call) => (call.method === 'POST' ? json(THING, 201) : json(THING)))
    c.setCsrfToken('csrf-1')
    await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })
    await c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } })
    expect(calls.map((x) => x.credentials)).toEqual(['include', 'include'])
    expect(calls[0]?.headers.get('x-csrf-token')).toBeNull()
    expect(calls[1]?.headers.get('x-csrf-token')).toBe('csrf-1')
    expect(calls.some((x) => x.headers.has('authorization'))).toBe(false)
    expect(() => c.setCsrfToken('')).toThrow(TypeError)
  })

  test('token mode: Authorization Bearer, credentials omit, no CSRF header; a token function is asked on every attempt', async () => {
    let n = 0
    const { c, calls } = client((_, i) => (i === 0 ? json({}, 503) : json(THING)), { auth: { type: 'token', token: async () => `tok-${++n}` } })
    c.setCsrfToken('csrf-1')
    await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })
    expect(calls.map((x) => x.headers.get('authorization'))).toEqual(['Bearer tok-1', 'Bearer tok-2'])
    expect(calls.every((x) => x.credentials === 'omit' && !x.headers.has('x-csrf-token'))).toBe(true)
    const empty = client(() => json(THING), { auth: { type: 'token', token: '' } })
    expect((await failure(empty.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))).code).toBe('unauthenticated')
    expect(empty.calls).toHaveLength(0)
  })

  test('403 csrf_invalid once: the client refreshes the token through me.get and the retry succeeds', async () => {
    const { c, calls } = client((call) => {
      if (call.url.endsWith('/api/v1/me')) return json({ csrfToken: 'fresh' })
      return call.headers.get('x-csrf-token') === 'fresh' ? json(THING, 201) : apiError('csrf_invalid', 403)
    })
    c.setCsrfToken('stale')
    const made = await c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } })
    expect(made).toEqual(THING)
    expect(calls.map((x) => `${x.method} ${new URL(x.url).pathname} ${x.headers.get('x-csrf-token')}`)).toEqual([
      `POST /api/v1/orgs/${ORG}/things stale`,
      'GET /api/v1/me null',
      `POST /api/v1/orgs/${ORG}/things fresh`,
    ])
    // The new token is kept for the next call.
    await c.call('things.create', { params: { orgId: ORG }, body: { name: 'two' } })
    expect(calls[3]?.headers.get('x-csrf-token')).toBe('fresh')
  })

  test('a second 403 csrf_invalid is thrown as csrf_invalid (one refresh per call)', async () => {
    const { c, calls } = client((call) => (call.url.endsWith('/api/v1/me') ? json({ csrfToken: 'fresh' }) : apiError('csrf_invalid', 403)))
    const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))
    expect(e.code).toBe('csrf_invalid')
    expect(e.status).toBe(403)
    expect(calls).toHaveLength(3)
  })

  test('a failed refresh throws the original csrf_invalid; token mode never refreshes', async () => {
    const { c, calls } = client((call) => (call.url.endsWith('/api/v1/me') ? json({}, 500) : apiError('csrf_invalid', 403)))
    expect((await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).code).toBe('csrf_invalid')
    expect(calls).toHaveLength(2)
    const t = client(() => apiError('csrf_invalid', 403), { auth: { type: 'token', token: 'x' } })
    expect((await failure(t.c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).code).toBe('csrf_invalid')
    expect(t.calls).toHaveLength(1)
  })

  test('a fresh token of somebody else is not taken: what one person pressed is not done in the name of another', async () => {
    let me: Record<string, unknown> = { csrfToken: 'fresh', user: { id: 'two' } }
    const { c, calls } = client((call) => (call.url.endsWith('/api/v1/me') ? json(me) : call.headers.get('x-csrf-token') === 'fresh' ? json(THING, 201) : apiError('csrf_invalid', 403)), {
      isSamePerson: (answer) => (answer as { user: { id: string } }).user.id === 'one',
    })
    c.setCsrfToken('stale')
    const make = () => c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } })
    expect((await failure(make())).code).toBe('csrf_invalid')
    expect(calls).toHaveLength(2)
    me = { csrfToken: 'fresh', user: { id: 'one' } }
    expect(await make()).toEqual(THING)
    // the token of the other person was not kept either
    expect(calls[2]?.headers.get('x-csrf-token')).toBe('stale')
  })

  test('401 calls onUnauthorized and throws unauthenticated', async () => {
    let called = 0
    const { c } = client(() => apiError('unauthenticated', 401), { onUnauthorized: () => called++ })
    const e = await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))
    expect(e.code).toBe('unauthenticated')
    expect(called).toBe(1)
  })
})

describe('retries', () => {
  test('a GET that gets 503 twice and then 200 resolves', async () => {
    const { c, calls } = client((_, n) => (n < 2 ? json({}, 503) : json(THING)))
    expect(await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })).toEqual(THING)
    expect(calls).toHaveLength(3)
  })

  test('a GET is retried at most twice (502, 504 and network errors too), then throws', async () => {
    const { c, calls } = client((_, n) => [json({}, 502), 'network' as const, json({}, 504)][n] ?? json(THING))
    const e = await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))
    expect(e.status).toBe(504)
    expect(e.code).toBe('unavailable')
    expect(calls).toHaveLength(3)
    const n = client(() => 'network')
    expect((await failure(n.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))).code).toBe('network')
    expect(n.calls).toHaveLength(3)
  })

  test('an answer of what stands before the server, while no server is there, says that it is not available: a page asks again by itself', async () => {
    const page = (status: number) => new Response('<html><title>Bad gateway</title></html>', { status, headers: { 'content-type': 'text/html' } })
    for (const answer of [() => page(502), () => page(504), () => apiError('platform_unavailable' as never, 502)]) {
      const { c } = client(answer)
      expect((await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).code).toBe('unavailable')
    }
    const { c } = client(() => page(500))
    expect((await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).code).toBe('internal')
  })

  test('a page in the place of an answer is from something on the way: its 403 says nothing about a role, and its 404 nothing about what was asked for', async () => {
    const page = (status: number) => new Response('<!doctype html><title>Blocked</title>', { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
    for (const status of [200, 403, 404, 405, 407, 451]) {
      const { c, calls } = client(() => page(status))
      const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))
      expect([e.status, e.code, e.reason, e.message]).toEqual([0, 'network', 'answered_on_the_way', `things.create: something on the way answered, with HTTP ${status}`])
      expect(calls).toHaveLength(1)
    }
    // these mean the same, whoever says them, and what is no page is from the service
    for (const [status, code] of [[401, 'unauthenticated'], [413, 'payload_too_large'], [429, 'rate_limited']] as const) {
      expect((await failure(client(() => page(status)).c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }, { retry: false }))).code).toBe(code)
    }
    expect((await failure(client(() => new Response('', { status: 403 })).c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).code).toBe('forbidden')
  })

  test('an error names the method of its call, so that a page asks a reading again and never a change', async () => {
    const away = client(() => new Response('', { status: 502 })).c
    const cut = client(() => 'network').c
    for (const c of [away, cut]) {
      expect((await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))).method).toBe('GET')
      expect((await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))).method).toBe('POST')
    }
  })

  test('retry: false makes one attempt, also for a GET that gets 503 (SPC-14: a search stopped at 3 s is not run again)', async () => {
    const { c, calls } = client(() => apiError('unavailable', 503))
    const e = await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }, { retry: false }))
    expect(e.code).toBe('unavailable')
    expect(calls).toHaveLength(1)
    const n = client(() => 'network')
    expect((await failure(n.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }, { retry: false }))).code).toBe('network')
    expect(n.calls).toHaveLength(1)
  })

  test('other statuses are not retried', async () => {
    for (const status of [400, 404, 409, 429, 500]) {
      const { c, calls } = client(() => apiError(status === 500 ? 'internal' : 'conflict', status))
      await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))
      expect(calls).toHaveLength(1)
    }
  })

  test('a POST that gets 503 without an idempotency key is not retried', async () => {
    const { c, calls } = client(() => json({}, 503))
    const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))
    expect(e.code).toBe('unavailable')
    expect(calls).toHaveLength(1)
  })

  test('a change that the service knows again is asked for again without a key, and what is gone after that was deleted', async () => {
    const at = { params: { orgId: ORG, thingId: 't' } }
    const rename = (c: PlatformClient<typeof TEST_ROUTES>, retry?: boolean) => c.call('things.rename', { ...at, body: { name: 'two', was: 'one' } }, { retry })
    const lost = client((_, n) => (n === 0 ? 'network' : json(THING)))
    expect(await rename(lost.c)).toEqual(THING)
    expect(lost.calls).toHaveLength(2)
    expect([...lost.calls[1]!.headers]).toEqual([...lost.calls[0]!.headers])
    expect(lost.calls[1]!.headers.has('idempotency-key')).toBe(false)
    expect(lost.calls[1]!.body).toEqual(lost.calls[0]!.body)
    const away = client(() => 'network')
    expect((await failure(rename(away.c))).code).toBe('network')
    expect(away.calls).toHaveLength(3)
    const once = client(() => 'network')
    expect((await failure(rename(once.c, false))).code).toBe('network')
    expect(once.calls).toHaveLength(1)
    // what is said the second time counts: somebody else can have been faster
    const faster = client((_, n) => (n === 0 ? 'network' : apiError('conflict', 409)))
    expect((await failure(rename(faster.c))).code).toBe('conflict')

    const gone = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)))
    expect(await gone.c.call('things.forget', at)).toBeUndefined()
    const unpinned = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)))
    expect(await unpinned.c.call('things.unpin', at)).toEqual({})
    const never = client(() => apiError('not_found', 404))
    expect((await failure(never.c.call('things.forget', at))).code).toBe('not_found')
    const other = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)))
    expect((await failure(rename(other.c))).code).toBe('not_found')
    // a route that does not say so is asked once
    const plain = client(() => 'network')
    expect((await failure(plain.c.call('things.delete', at))).code).toBe('network')
    expect(plain.calls).toHaveLength(1)
  })

  test('with an idempotency key a POST is retried with the same Idempotency-Key, also through 409 idempotency_in_progress', async () => {
    const key = createIdempotencyKey()
    const answers = [json({}, 503), apiError('conflict', 409, { details: { reason: 'idempotency_in_progress' }, headers: { 'Retry-After': '0' } }), json(THING, 201)]
    const { c, calls } = client((_, n) => answers[n] as Response)
    expect(await c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }, { idempotencyKey: key })).toEqual(THING)
    expect(calls.map((x) => x.headers.get('idempotency-key'))).toEqual([key, key, key])
    const reused = client(() => apiError('conflict', 409, { details: { reason: 'idempotency_key_reused' } }))
    const e = await failure(reused.c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }, { idempotencyKey: key }))
    expect([e.code, e.reason]).toEqual(['conflict', 'idempotency_key_reused'])
    expect(reused.calls).toHaveLength(1)
  })

  describe('samePress: a button that is pressed once more, because nobody answered the first time', () => {
    // the option of the client that the web app makes (`createClient`)
    function client(answer: (call: RecordedCall, n: number) => MockAnswer | Promise<MockAnswer>, extra: Partial<Parameters<typeof createClient<typeof TEST_ROUTES>>[0]> = {}) {
      const m = mockFetch(answer)
      return { c: createClient<typeof TEST_ROUTES>({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES, ...extra }), calls: m.calls }
    }

    const at = { params: { orgId: ORG } }
    const make = (c: PlatformClient<typeof TEST_ROUTES>, name = 'one', key?: string) => c.call('things.create', { ...at, body: { name } }, key ? { idempotencyKey: key } : {})
    /** What the first request became, and whether the second one was the same press. */
    const isSame = async (first: MockAnswer, between: (c: PlatformClient<typeof TEST_ROUTES>) => Promise<unknown> = async () => {}, keys: [string?, string?] = []) => {
      const { c, calls } = client((_, n) => (n === 0 ? first : json(THING, 201)), { samePress: true, retryDelaysMs: [] })
      await make(c, 'one', keys[0]).catch(() => {})
      await between(c)
      await make(c, 'one', keys[1])
      const sent = calls.filter((x) => x.method === 'POST' && x.body === '{"name":"one"}').map((x) => x.headers.get('idempotency-key'))
      expect(sent.every((key) => key !== null)).toBe(true)
      return sent[0] === sent.at(-1)
    }

    test('is the same request when the network, the server or its database went away; the way it was asked decides, not the key of the page', async () => {
      for (const lost of ['network', json({}, 502), json({}, 503), json({}, 504), apiError('conflict', 409, { details: { reason: 'idempotency_in_progress' } })] as const) expect(await isSame(lost)).toBe(true)
      expect(await isSame('network', undefined, ['first', 'second'])).toBe(true)
    })

    test('is a new one after any answer, also one that refused it', async () => {
      expect(await isSame(json(THING, 201))).toBe(false)
      expect(await isSame(apiError('conflict', 409))).toBe(false)
      expect(await isSame(json({}, 500))).toBe(false)
      expect(await isSame(json(THING, 201), undefined, ['first', 'second'])).toBe(false)
    })

    test('is a new one after another change, which may have undone the first; a reading is no change', async () => {
      expect(await isSame('network', (c) => c.call('things.delete', { params: { orgId: ORG, thingId: 't' } }).catch(() => {}))).toBe(false)
      expect(await isSame('network', (c) => make(c, 'two'))).toBe(false)
      expect(await isSame('network', (c) => c.call('things.get', { params: { orgId: ORG, thingId: 't' } }).catch(() => {}))).toBe(true)
    })

    test('holds for a change that names the version it was made on: the service answers what it answered before, and not that somebody else was faster', async () => {
      const { c, calls } = client((_, n) => (n === 0 ? 'network' : json(THING)), { samePress: true })
      const change = (version: number) => c.call('things.change', { params: { orgId: ORG, thingId: 't' }, body: { name: 'two', version } })
      await failure(change(1))
      expect(await change(1)).toEqual(THING)
      await change(2)
      const keys = calls.map((x) => x.headers.get('idempotency-key'))
      expect(keys[0]).not.toBeNull()
      expect(keys).toEqual([keys[0]!, keys[0]!, expect.any(String)])
      expect(keys[2]).not.toBe(keys[0]!)
    })

    test('of something that deletes is done when nothing is there any more; without a lost answer before it, somebody else was faster', async () => {
      const thing = { params: { orgId: ORG, thingId: 't' } }
      const lost = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)), { samePress: true })
      await failure(lost.c.call('things.delete', thing))
      expect(await lost.c.call('things.delete', thing)).toBeUndefined()
      expect(lost.calls.map((x) => x.headers.get('idempotency-key'))).toEqual([null, null])
      const other = client(() => apiError('not_found', 404), { samePress: true })
      expect((await failure(other.c.call('things.delete', thing))).code).toBe('not_found')
      // another thing, or another client: nobody pressed that before
      const another = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)), { samePress: true })
      await failure(another.c.call('things.delete', thing))
      expect((await failure(another.c.call('things.delete', { params: { orgId: ORG, thingId: 'u' } }))).code).toBe('not_found')
      const off = client((_, n) => (n === 0 ? 'network' : apiError('not_found', 404)))
      await failure(off.c.call('things.delete', thing))
      expect((await failure(off.c.call('things.delete', thing))).code).toBe('not_found')
    })

    test('of something that says what it deleted hears that, with the same key', async () => {
      const thing = { params: { orgId: ORG, thingId: 't' } }
      const { c, calls } = client((_, n) => (n === 0 ? 'network' : json(THING)), { samePress: true })
      await failure(c.call('things.detach', thing))
      expect(await c.call('things.detach', thing)).toEqual(THING)
      const [first, again] = calls.map((x) => x.headers.get('idempotency-key'))
      expect(first).toBeString()
      expect(again).toBe(first!)
    })

    test('may hear that it is not allowed, or that nothing is there, because it was done: also where the route takes a key', async () => {
      for (const error of [apiError('forbidden', 403), apiError('not_found', 404)]) {
        const { c } = client((_, n) => (n === 0 ? 'network' : error), { samePress: true })
        expect((await failure(make(c))).isMaybeOwn).toBe(false)
        expect((await failure(make(c))).isMaybeOwn).toBe(true)
        expect((await failure(make(c))).isMaybeOwn).toBe(false)
      }
    })

    test('is forgotten after three minutes', async () => {
      const now = Date.now
      try {
        expect(await isSame('network', async () => void (Date.now = () => now() + 170_000))).toBe(true)
        expect(await isSame('network', async () => void (Date.now = () => now() + 400_000))).toBe(false)
      } finally {
        Date.now = now
      }
    })

    test('waits for the first one that is still being done; a request without a key of the page is not repeated by itself', async () => {
      const busy = client((_, n) => (n === 0 ? apiError('conflict', 409, { details: { reason: 'idempotency_in_progress' }, headers: { 'Retry-After': '0' } }) : json(THING, 201)), { samePress: true })
      expect(await make(busy.c)).toEqual(THING)
      expect(busy.calls).toHaveLength(2)
      const away = client(() => json({}, 503), { samePress: true })
      expect((await failure(make(away.c))).status).toBe(503)
      expect(away.calls).toHaveLength(1)
    })

    test('a 409 of a route that takes no key says whether it may be because of the press before, which nobody answered', async () => {
      const taken = apiError('conflict', 409, { details: { reason: 'name_taken' } })
      const make = (c: ReturnType<typeof client>['c'], name = 'x') => failure(c.call('tokens.create', { body: { name } }))
      const lost = client((_, n) => (n === 0 ? 'network' : taken), { samePress: true })
      expect((await make(lost.c)).isMaybeOwn).toBe(false)
      expect(await make(lost.c)).toMatchObject({ reason: 'name_taken', isMaybeOwn: true })
      // that was an answer: the next one is a press of its own
      expect((await make(lost.c)).isMaybeOwn).toBe(false)
      // another name, another reason than a conflict, nobody lost anything, a client without presses
      const other = client((_, n) => (n === 0 ? 'network' : taken), { samePress: true })
      await make(other.c)
      expect((await make(other.c, 'y')).isMaybeOwn).toBe(false)
      const wrong = client((_, n) => (n === 0 ? 'network' : apiError('validation_failed', 400)), { samePress: true })
      await make(wrong.c)
      expect((await make(wrong.c)).isMaybeOwn).toBe(false)
      expect((await make(client(() => taken, { samePress: true }).c)).isMaybeOwn).toBe(false)
      const plain = client((_, n) => (n === 0 ? 'network' : taken))
      await make(plain.c)
      expect((await make(plain.c)).isMaybeOwn).toBe(false)
    })

    test('says nothing to a route that takes no key, and is off unless it is asked for', async () => {
      const on = client(() => json({ token: 'x' }, 201), { samePress: true })
      await on.c.call('tokens.create', { body: { name: 'x' } })
      expect(on.calls[0]!.headers.get('idempotency-key')).toBeNull()
      const off = client(() => json(THING, 201))
      await make(off.c)
      expect(off.calls[0]!.headers.get('idempotency-key')).toBeNull()
    })
  })

  test('an idempotency key is refused before any request on a route without idempotency support, and when malformed', async () => {
    const { c, calls } = client(() => json(THING, 201))
    expect((await failure(c.call('tokens.create', { body: { name: 'x' } }, { idempotencyKey: 'k1' }))).message).toContain('does not accept an idempotency key')
    for (const key of ['', 'a b', 'x'.repeat(256), 'é']) {
      expect((await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }, { idempotencyKey: key }))).code).toBe('validation_failed')
    }
    expect(calls).toHaveLength(0)
    expect(createIdempotencyKey()).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('the default waits are about 200 ms and then 1 s', async () => {
    const times: number[] = []
    const m = mockFetch((_, n) => {
      times.push(performance.now())
      return n < 2 ? json({}, 503) : json(THING)
    })
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES })
    await c.call('things.get', { params: { orgId: ORG, thingId: 't' } })
    const first = (times[1] as number) - (times[0] as number)
    const second = (times[2] as number) - (times[1] as number)
    expect(first).toBeGreaterThanOrEqual(140)
    expect(first).toBeLessThan(300)
    expect(second).toBeGreaterThanOrEqual(740)
    expect(second).toBeLessThan(1300)
  })
})

describe('timeouts and aborts', () => {
  test('timeoutMs 50 and a server that never answers: timeout, and a POST without a key is sent once', async () => {
    const { c, calls } = client(() => 'hang', { timeoutMs: 50 })
    const started = performance.now()
    const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'one' } }))
    expect(e.code).toBe('timeout')
    expect(e.status).toBe(0)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(calls).toHaveLength(1)
    const g = client(() => 'hang', { timeoutMs: 50 })
    expect((await failure(g.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))).code).toBe('timeout')
    expect(g.calls).toHaveLength(1)
  })

  test('a route that may answer later than usual is waited for longer: it starts a workspace that sleeps', async () => {
    const usual = TEST_ROUTES['things.get']
    // Like the real fetch: gives up when the signal says so.
    const slow = (call: RecordedCall) =>
      new Promise<Response>((done, reject) => {
        const late = setTimeout(() => done(Response.json(THING)), 200)
        call.signal?.addEventListener('abort', () => (clearTimeout(late), reject(call.signal?.reason)), { once: true })
      })
    const params = { orgId: ORG, thingId: 't' }
    expect((await failure(client(slow, { timeoutMs: 50 }).c.call('things.get', { params }))).code).toBe('timeout')
    const patient = client(slow, { timeoutMs: 50, routes: { ...TEST_ROUTES, 'things.get': Object.assign({ answerSeconds: 5 }, usual) } })
    expect(await patient.c.call('things.get', { params })).toEqual(THING)
  })

  test("a caller's signal aborts with its reason and is not retried", async () => {
    const { c, calls } = client(() => 'hang')
    const ac = new AbortController()
    const p = c.call('things.get', { params: { orgId: ORG, thingId: 't' } }, { signal: ac.signal })
    setTimeout(() => ac.abort(new DOMException('left the page', 'AbortError')), 20)
    await expect(p).rejects.toMatchObject({ name: 'AbortError', message: 'left the page' })
    expect(calls).toHaveLength(1)
    const pre = new AbortController()
    pre.abort()
    await expect(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }, { signal: pre.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(1)
    // An abort during the wait between retries ends the call too.
    const w = client(() => json({}, 503), { retryDelaysMs: [5000, 5000] })
    const ac2 = new AbortController()
    const p2 = w.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }, { signal: ac2.signal })
    setTimeout(() => ac2.abort(), 20)
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' })
    expect(w.calls).toHaveLength(1)
  })
})

describe('responses', () => {
  test('a response missing a required field throws invalid_response naming the route', async () => {
    const { c } = client(() => json({ id: THING.id }))
    const e = await failure(c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))
    expect(e.code).toBe('invalid_response')
    expect(e.status).toBe(200)
    expect(e.message).toContain('things.get')
    expect(e.message).toContain('name')
    const text = client(() => new Response('<html>', { status: 200 }))
    expect((await failure(text.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))).code).toBe('invalid_response')
    const off = client(() => json({ id: THING.id }), { validateResponses: false })
    expect(await off.c.call('things.get', { params: { orgId: ORG, thingId: 't' } })).toEqual({ id: THING.id } as never)
  })

  test('204 resolves with undefined', async () => {
    const { c } = client(() => new Response(null, { status: 204 }))
    expect(await c.call('things.delete', { params: { orgId: ORG, thingId: 't' } })).toBeUndefined()
  })

  test('error bodies give code, requestId, details and retryAfterSeconds; other bodies get the code of their status', async () => {
    const limited = client(() => apiError('rate_limited', 429, { headers: { 'Retry-After': '17' }, details: { limit: 10 } }))
    const e = await failure(limited.c.call('things.get', { params: { orgId: ORG, thingId: 't' } }))
    expect(e).toMatchObject({ status: 429, code: 'rate_limited', requestId: 'req-1', details: { limit: 10 }, retryAfterSeconds: 17, routeId: 'things.get' })
    const cases: Array<[Response, string]> = [
      [json({ status: 'not_ready', checks: { database: 'failed' } }, 503), 'unavailable'],
      [new Response('<html>bad gateway</html>', { status: 500 }), 'internal'],
      [new Response('teapot', { status: 418 }), 'bad_request'],
      [json({ error: { code: 'something_new', message: 'x', requestId: 'r' } }, 404), 'not_found'],
      [new Response('', { status: 403, headers: { 'X-Request-Id': 'from-header' } }), 'forbidden'],
    ]
    for (const [res, code] of cases) {
      const x = client(() => res.clone())
      const err = await failure(x.c.call('me.get', {}))
      expect(err.code).toBe(code as never)
      expect(err.status).toBe(res.status)
    }
    const fromHeader = client(() => new Response('', { status: 403, headers: { 'X-Request-Id': 'from-header' } }))
    expect((await failure(fromHeader.c.call('me.get', {}))).requestId).toBe('from-header')
  })

  test('the error message never carries the request body', async () => {
    const { c } = client(() => apiError('conflict', 409))
    const e = await failure(c.call('things.create', { params: { orgId: ORG }, body: { name: 'secret-name' } }))
    expect(`${e.message} ${JSON.stringify(e)}`).not.toContain('secret-name')
  })
})

describe('performance', () => {
  test('client overhead per call is under 1 ms (10,000 calls against a mock fetch)', async () => {
    const body = JSON.stringify(THING)
    const fetch = (async () => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof globalThis.fetch
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'token', token: 't' }, fetch, routes: TEST_ROUTES })
    const input = { params: { orgId: ORG, thingId: 't' } }
    for (let i = 0; i < 200; i++) await c.call('things.get', input)
    const n = 10_000
    const started = performance.now()
    for (let i = 0; i < n; i++) await c.call('things.get', input)
    const mean = (performance.now() - started) / n
    console.log(`[client] mean ${mean.toFixed(4)} ms per call over ${n} calls (mock fetch, including Response creation)`)
    expect(mean).toBeLessThan(1)
  })
})

describe('If-None-Match (PLT-09 secrets)', () => {
  const SECRET = {
    secret: {
      id: '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e61',
      name: 'DEPLOY_TOKEN',
      kind: 'env',
      shareWithWorkspaces: false,
      forBuilds: false,
      valueHint: null,
      createdAt: '2026-11-29T10:00:00.000Z',
      updatedAt: '2026-11-29T10:00:00.000Z',
      lastUsedAt: null,
      expiresAt: null,
    },
  }
  const put = { params: { orgId: ORG, name: 'DEPLOY_TOKEN' }, body: { value: 'value-1', kind: 'env' as const } }

  test('an answer of the platform before, which does not say "for builds": the secret is not for builds', async () => {
    const { forBuilds: _, ...before } = SECRET.secret
    const m = mockFetch(() => json({ secret: before }))
    const answer = await createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch }).call('secrets.org.put', put)
    expect(answer.secret).toMatchObject({ name: 'DEPLOY_TOKEN', shareWithWorkspaces: false, forBuilds: false })
  })

  test("ifNoneMatch '*' sends If-None-Match: * on a PUT; without it no such header is sent", async () => {
    const m = mockFetch(() => json(SECRET, 201))
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, retryDelaysMs: [1] })
    const out = await c.call('secrets.org.put', put, { ifNoneMatch: '*' })
    expect(out.secret.name).toBe('DEPLOY_TOKEN')
    expect(m.calls[0]?.method).toBe('PUT')
    expect(m.calls[0]?.headers.get('if-none-match')).toBe('*')
    await c.call('secrets.org.put', put)
    expect(m.calls[1]?.headers.has('if-none-match')).toBe(false)
  })

  test('412 is precondition_failed with its i18n key, and is not retried', async () => {
    const m = mockFetch(() => apiError('precondition_failed', 412, { details: { reason: 'secret_exists' } }))
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, retryDelaysMs: [1, 1] })
    const e = await failure(c.call('secrets.org.put', put, { ifNoneMatch: '*' }))
    expect(e.status).toBe(412)
    expect(e.code).toBe('precondition_failed')
    expect(e.details).toEqual({ reason: 'secret_exists' })
    expect(ERROR_CODES.precondition_failed).toEqual({ status: 412, i18nKey: 'cloud.errors.preconditionFailed' })
    expect(m.calls).toHaveLength(1)
  })

  test('ifNoneMatch on a route that is not PUT, or with another value, is refused before fetch', async () => {
    const m = mockFetch(() => json({ items: [] }))
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch })
    const a = await failure(c.call('secrets.org.list', { params: { orgId: ORG } }, { ifNoneMatch: '*' }))
    expect(a.message).toContain('only for PUT routes')
    const b = await failure(c.call('secrets.org.put', put, { ifNoneMatch: 'abc' as '*' }))
    expect(b.message).toContain('only for PUT routes')
    expect(m.calls).toHaveLength(0)
  })
})
