import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { createPlatformClient, defineRoute, PlatformApiError, ROUTES as REAL_ROUTES } from '@nexgile/platform-client'
import { apiError, json, mockFetch, type MockAnswer, type RecordedCall } from './helpers.ts'

const BASE = 'https://api.example.test'

/** `client.events` (WEB-15, PLT-12's notification stream) and `call` with a raw body (PLT-12's unsubscribe). */
const ROUTES = {
  'things.stream': defineRoute({
    id: 'things.stream',
    method: 'GET',
    path: '/api/v1/me/things/stream',
    query: z.strictObject({ kind: z.enum(['a', 'b']).optional() }),
    response: { kind: 'sse' },
    auth: 'session',
    scope: 'user',
  }),
  'things.get': defineRoute({
    id: 'things.get',
    method: 'GET',
    path: '/api/v1/me/things',
    response: z.strictObject({ ok: z.boolean() }),
    auth: 'session',
    scope: 'user',
  }),
  'things.unsubscribe': defineRoute({
    id: 'things.unsubscribe',
    method: 'POST',
    path: '/api/v1/things/unsubscribe',
    rawBody: { contentTypes: ['application/x-www-form-urlencoded', 'application/json'], timeoutSeconds: 10 },
    response: z.strictObject({ ok: z.literal(true) }),
    auth: 'public',
    scope: 'user',
  }),
} as const

function client(answer: (call: RecordedCall, n: number) => MockAnswer | Promise<MockAnswer>, onUnauthorized?: () => void) {
  const m = mockFetch(answer)
  const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: ROUTES, retryDelaysMs: [1, 1], clientName: 'web', ...(onUnauthorized ? { onUnauthorized } : {}) })
  return { c, calls: m.calls }
}

const stream = (status = 200, type = 'text/event-stream') => new Response('retry: 5000\n\n', { status, headers: { 'Content-Type': type } })

async function failure(p: Promise<unknown>): Promise<PlatformApiError> {
  try {
    await p
  } catch (err) {
    if (err instanceof PlatformApiError) return err
    throw err
  }
  throw new Error('expected the call to fail')
}

describe('events()', () => {
  test('neither asks the cache nor writes into it: Firefox would let the second tab wait until the first one has read to the end', async () => {
    const seen: (RequestInit | undefined)[] = []
    const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: (async (_url: unknown, init?: RequestInit) => (seen.push(init), stream())) as unknown as typeof fetch, routes: ROUTES, clientName: 'web' })
    await c.events('things.stream', {})
    expect(seen.map((init) => init?.cache)).toEqual(['no-store'])
  })

  test('opens the stream with cookies, the client name, Accept and Last-Event-ID; the body is unread', async () => {
    const { c, calls } = client(() => stream())
    const res = await c.events('things.stream', { query: { kind: 'a' } }, { lastEventId: '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e5f' })
    expect(res.bodyUsed).toBe(false)
    expect(await res.text()).toBe('retry: 5000\n\n')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(`${BASE}/api/v1/me/things/stream?kind=a`)
    expect(calls[0]!.method).toBe('GET')
    expect(calls[0]!.credentials).toBe('include')
    expect(calls[0]!.headers.get('accept')).toBe('text/event-stream')
    expect(calls[0]!.headers.get('last-event-id')).toBe('01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e5f')
    expect(calls[0]!.headers.get('x-nexgile-client')).toBe('web')
    expect(calls[0]!.headers.has('x-csrf-token')).toBe(false)
  })

  test('without lastEventId no Last-Event-ID is sent', async () => {
    const { c, calls } = client(() => stream())
    await c.events('things.stream', {})
    expect(calls[0]!.headers.has('last-event-id')).toBe(false)
  })

  test('a 429 throws with Retry-After and is not retried; 503 and network errors are not retried either', async () => {
    const limited = client(() => apiError('rate_limited', 429, { headers: { 'Retry-After': '30' } }))
    const e = await failure(limited.c.events('things.stream', {}))
    expect([e.status, e.code, e.retryAfterSeconds]).toEqual([429, 'rate_limited', 30])
    expect(limited.calls).toHaveLength(1)

    const down = client(() => apiError('unavailable', 503))
    expect((await failure(down.c.events('things.stream', {}))).status).toBe(503)
    expect(down.calls).toHaveLength(1)

    const offline = client(() => 'network')
    expect((await failure(offline.c.events('things.stream', {}))).code).toBe('network')
    expect(offline.calls).toHaveLength(1)
  })

  test('a 401 calls onUnauthorized and throws unauthenticated', async () => {
    let told = 0
    const { c } = client(() => apiError('unauthenticated', 401), () => told++)
    expect((await failure(c.events('things.stream', {}))).code).toBe('unauthenticated')
    expect(told).toBe(1)
  })

  test('an answer that is not an event stream is refused and its body cancelled', async () => {
    const { c } = client(() => json({ ok: true }))
    expect((await failure(c.events('things.stream', {}))).code).toBe('invalid_response')
  })

  test('a JSON route or a bad query is refused before fetch', async () => {
    const { c, calls } = client(() => stream())
    // @ts-expect-error a JSON route is not an event stream
    expect((await failure(c.events('things.get', {}))).code).toBe('bad_request')
    // @ts-expect-error not a value of the query
    expect((await failure(c.events('things.stream', { query: { kind: 'c' } }))).code).toBe('validation_failed')
    expect(calls).toHaveLength(0)
  })

  test('the signal aborts the open', async () => {
    const { c } = client(() => 'hang')
    const controller = new AbortController()
    const opening = c.events('things.stream', {}, { signal: controller.signal })
    controller.abort(new DOMException('closed', 'AbortError'))
    await expect(opening).rejects.toThrow('closed')
  })

  test("PLT-12's notification stream is an events() route", async () => {
    expect(REAL_ROUTES['me.notifications.stream'].response).toEqual({ kind: 'sse' })
  })
})

describe('call() with a raw body', () => {
  test('sends the text with its content type and the CSRF token; the token is never in the URL', async () => {
    const { c, calls } = client(() => json({ ok: true }))
    c.setCsrfToken('csrf-1')
    expect(await c.call('things.unsubscribe', {}, { rawBody: { contentType: 'application/json', text: '{"t":"secret-token"}' } })).toEqual({ ok: true })
    expect(calls[0]!.url).toBe(`${BASE}/api/v1/things/unsubscribe`)
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.body).toBe('{"t":"secret-token"}')
    expect(calls[0]!.headers.get('content-type')).toBe('application/json')
    expect(calls[0]!.headers.get('x-csrf-token')).toBe('csrf-1')
  })

  test('a raw-body route without rawBody, a content type it does not take, or rawBody on a JSON route is refused before fetch', async () => {
    const { c, calls } = client(() => json({ ok: true }))
    expect((await failure(c.call('things.unsubscribe', {}))).message).toContain('rawBody does not fit the route')
    expect((await failure(c.call('things.unsubscribe', {}, { rawBody: { contentType: 'text/plain', text: 't' } }))).code).toBe('validation_failed')
    expect((await failure(c.call('things.get', {}, { rawBody: { contentType: 'application/json', text: '{}' } }))).code).toBe('validation_failed')
    expect(calls).toHaveLength(0)
  })

  test('a POST with a raw body is not retried on 503', async () => {
    const { c, calls } = client(() => apiError('unavailable', 503))
    expect((await failure(c.call('things.unsubscribe', {}, { rawBody: { contentType: 'application/json', text: '{}' } }))).status).toBe(503)
    expect(calls).toHaveLength(1)
  })
})
