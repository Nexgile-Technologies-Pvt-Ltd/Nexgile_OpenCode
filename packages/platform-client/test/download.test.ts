import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { createPlatformClient, defineRoute, PlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { Id } from '../src/schemas/common.ts'
import { apiError, json, mockFetch, ORG, type MockAnswer, type RecordedCall } from './helpers.ts'

const BASE = 'https://api.example.test'

/** `client.download` (PLT-10): a POST stream route with a body, a GET stream route, and JSON routes to refuse. */
const ROUTES = {
  'reports.export': defineRoute({
    id: 'reports.export',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/reports/export',
    params: z.strictObject({ orgId: Id }),
    body: z.strictObject({ format: z.enum(['jsonl', 'csv']) }),
    response: { kind: 'stream', contentTypes: ['application/x-ndjson', 'text/csv'] },
    auth: 'session_or_token',
    scope: 'org',
  }),
  'files.get': defineRoute({
    id: 'files.get',
    method: 'GET',
    path: '/api/v1/files/:name',
    params: z.strictObject({ name: z.string().min(1).max(40) }),
    query: z.strictObject({ part: z.coerce.number().int().min(1).max(9).optional() }),
    response: { kind: 'stream', contentTypes: ['application/zip'] },
    auth: 'session',
    scope: 'user',
  }),
  'reports.get': defineRoute({
    id: 'reports.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/reports',
    params: z.strictObject({ orgId: Id }),
    response: z.strictObject({ ok: z.boolean() }),
    auth: 'session',
    scope: 'org',
  }),
  'me.get': defineRoute({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    response: z.strictObject({ csrfToken: z.string().max(512) }),
    auth: 'session',
    scope: 'user',
  }),
} as const

function client(answer: (call: RecordedCall, n: number) => MockAnswer | Promise<MockAnswer>, extra: Partial<Parameters<typeof createPlatformClient<typeof ROUTES>>[0]> = {}) {
  const m = mockFetch(answer)
  const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: ROUTES, retryDelaysMs: [1, 1], ...extra })
  return { c, calls: m.calls }
}

function file(body: BodyInit, type = 'application/x-ndjson', status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': type } })
}

/** A body that sends `chunks` lines, one every `ms` milliseconds. */
function slowBody(chunks: number, ms: number): ReadableStream<Uint8Array> {
  let sent = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent >= chunks) return controller.close()
      await Bun.sleep(ms)
      controller.enqueue(new TextEncoder().encode(`{"n":${++sent}}\n`))
    },
  })
}

async function failure(p: Promise<unknown>): Promise<PlatformApiError> {
  try {
    await p
  } catch (err) {
    if (err instanceof PlatformApiError) return err
    throw err
  }
  throw new Error('expected the download to fail')
}

const exportInput = { params: { orgId: ORG }, body: { format: 'jsonl' as const } }

describe('client.download (PLT-10)', () => {
  test('a stream route resolves with the raw Response, its body unread; the request is built like call()', async () => {
    const { c, calls } = client(() => file('{"seq":1}\n{"seq":2}\n'))
    c.setCsrfToken('csrf-1')
    const res = await c.download('reports.export', exportInput)
    expect(res).toBeInstanceOf(Response)
    expect(res.bodyUsed).toBe(false)
    expect(await res.text()).toBe('{"seq":1}\n{"seq":2}\n')
    const sent = calls[0]!
    expect(sent.url).toBe(`${BASE}/api/v1/orgs/${ORG}/reports/export`)
    expect(sent.method).toBe('POST')
    expect(sent.body).toBe('{"format":"jsonl"}')
    expect(sent.headers.get('content-type')).toBe('application/json')
    expect(sent.headers.get('accept')).toBe('application/x-ndjson, text/csv, application/json')
    expect(sent.headers.get('x-csrf-token')).toBe('csrf-1')
    expect(sent.credentials).toBe('include')
  })

  test('the default route table: audit.export downloads JSON Lines', async () => {
    const m = mockFetch(() => file('{"type":"audit_export"}\n'))
    const c: PlatformClient = createPlatformClient({ baseUrl: BASE, auth: { type: 'token', token: 'tok_1' }, fetch: m.fetch })
    const res = await c.download('audit.export', { params: { orgId: ORG }, body: { format: 'jsonl', from: '2026-11-01T00:00:00Z', to: '2026-11-29T00:00:00Z', filters: {} } })
    expect(await res.text()).toBe('{"type":"audit_export"}\n')
    expect(m.calls[0]?.url).toBe(`${BASE}/api/v1/orgs/${ORG}/audit-events/export`)
    expect(m.calls[0]?.headers.get('authorization')).toBe('Bearer tok_1')
    expect(m.calls[0]?.credentials).toBe('omit')
  })

  test('JSON routes do not compile with download() and are refused when forced; stream routes do not compile with call()', async () => {
    const { c, calls } = client(() => json({ ok: true }))
    const typeChecks = (cl: PlatformClient, own: typeof c) => {
      // @ts-expect-error audit.list answers one JSON body: it is a call() route
      void cl.download('audit.list', { params: { orgId: ORG } })
      // @ts-expect-error a JSON route of a custom table
      void own.download('reports.get', { params: { orgId: ORG } })
      // @ts-expect-error audit.export streams a file: it is a download() route
      void cl.call('audit.export', { params: { orgId: ORG }, body: { format: 'csv', from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' } })
    }
    expect(typeof typeChecks).toBe('function')
    const e = await failure(c.download('reports.get' as never, { params: { orgId: ORG } } as never))
    expect(e.code).toBe('bad_request')
    expect(e.message).toContain('download() serves stream routes only')
    const missing = await failure(c.download('nope.nothing' as never, {} as never))
    expect(missing.code).toBe('not_found')
    expect(calls).toHaveLength(0)
  })

  test('inputs are checked before any request', async () => {
    const { c, calls } = client(() => file(''))
    const bad = await failure(c.download('reports.export', { params: { orgId: ORG }, body: { format: 'xml' as never } }))
    expect(bad.code).toBe('validation_failed')
    expect(bad.details).toEqual([expect.objectContaining({ path: 'body.format' })])
    expect((await failure(c.download('reports.export', { params: { orgId: 'a/b' }, body: { format: 'csv' } }))).code).toBe('validation_failed')
    expect((await failure(c.download('reports.export', { ...exportInput, extra: 1 } as never))).code).toBe('validation_failed')
    expect(calls).toHaveLength(0)
  })

  test('the timeout covers the wait for headers only: a body lasting 4x the timeout is read whole', async () => {
    const { c } = client(() => file(slowBody(8, 25)), { timeoutMs: 50 })
    const started = Date.now()
    const res = await c.download('reports.export', exportInput)
    const text = await res.text()
    expect(text.trim().split('\n')).toHaveLength(8)
    expect(Date.now() - started).toBeGreaterThanOrEqual(150)
  })

  test('a file that takes longer to make than an answer usually may is waited for as long as its route says', async () => {
    const params = { name: 'a' }
    // Like the real fetch: gives up when the signal says so.
    const slow = (call: RecordedCall) =>
      new Promise<Response>((done, reject) => {
        const late = setTimeout(() => done(file('zip', 'application/zip')), 200)
        call.signal?.addEventListener('abort', () => (clearTimeout(late), reject(call.signal?.reason)), { once: true })
      })
    expect((await failure(client(slow, { timeoutMs: 50 }).c.download('files.get', { params }))).code).toBe('timeout')
    const patient = client(slow, { timeoutMs: 50, routes: { ...ROUTES, 'files.get': Object.assign({ answerSeconds: 5 }, ROUTES['files.get']) } })
    expect(await (await patient.c.download('files.get', { params })).text()).toBe('zip')
  })

  test('no headers within the timeout: timeout, and the POST is sent once', async () => {
    const { c, calls } = client(() => 'hang', { timeoutMs: 30 })
    const e = await failure(c.download('reports.export', exportInput))
    expect(e.code).toBe('timeout')
    expect(calls).toHaveLength(1)
  })

  test("the caller's signal aborts the body while it is read, with the signal's reason", async () => {
    const { c, calls } = client(() => file(slowBody(1000, 5)))
    const ac = new AbortController()
    const res = await c.download('reports.export', exportInput, { signal: ac.signal })
    const reader = res.body!.getReader()
    await reader.read()
    expect(calls[0]?.signal?.aborted).toBe(false)
    ac.abort(new Error('user cancelled'))
    expect(calls[0]?.signal?.aborted).toBe(true)
    // The mock body ignores the fetch signal (a real fetch errors the body); what matters is the request's signal.
    await reader.cancel()
    const before = new AbortController()
    before.abort(new Error('too late'))
    await expect(c.download('reports.export', exportInput, { signal: before.signal })).rejects.toThrow('too late')
  })

  test('error statuses throw PlatformApiError with code, reason and Retry-After; 401 calls onUnauthorized', async () => {
    let unauthorized = 0
    const answers = [
      apiError('conflict', 409, { details: { reason: 'export_running' } }),
      apiError('rate_limited', 429, { headers: { 'Retry-After': '120' }, details: { retryAfterSeconds: 120 } }),
      apiError('unauthenticated', 401),
      apiError('forbidden', 403),
    ]
    const { c } = client((_, n) => answers[n] as Response, { onUnauthorized: () => unauthorized++ })
    const running = await failure(c.download('reports.export', exportInput))
    expect([running.status, running.code, running.reason]).toEqual([409, 'conflict', 'export_running'])
    const limited = await failure(c.download('reports.export', exportInput))
    expect([limited.code, limited.retryAfterSeconds]).toEqual(['rate_limited', 120])
    expect((await failure(c.download('reports.export', exportInput))).code).toBe('unauthenticated')
    expect(unauthorized).toBe(1)
    expect((await failure(c.download('reports.export', exportInput))).code).toBe('forbidden')
  })

  test('403 csrf_invalid in cookie mode: one token refresh through me.get, then the retry downloads', async () => {
    const { c, calls } = client((call) => {
      if (call.url.endsWith('/api/v1/me')) return json({ csrfToken: 'fresh' })
      return call.headers.get('x-csrf-token') === 'fresh' ? file('ok\n') : apiError('csrf_invalid', 403)
    })
    const res = await c.download('reports.export', exportInput)
    expect(await res.text()).toBe('ok\n')
    expect(calls.map((x) => x.url.replace(BASE, ''))).toEqual([`/api/v1/orgs/${ORG}/reports/export`, '/api/v1/me', `/api/v1/orgs/${ORG}/reports/export`])
  })

  test('a POST download is never retried; a GET download is retried on 503 and network errors', async () => {
    const post = client(() => apiError('unavailable', 503))
    expect((await failure(post.c.download('reports.export', exportInput))).code).toBe('unavailable')
    expect(post.calls).toHaveLength(1)
    const get = client((_, n) => (n === 0 ? apiError('unavailable', 503) : n === 1 ? 'network' : file('zip', 'application/zip')))
    const res = await get.c.download('files.get', { params: { name: 'a b' }, query: { part: 2 } })
    expect(await res.text()).toBe('zip')
    expect(get.calls).toHaveLength(3)
    expect(get.calls[0]?.url).toBe(`${BASE}/api/v1/files/a%20b?part=2`)
  })

  test('a response type the route does not declare is invalid_response (unless responses are not validated)', async () => {
    const { c } = client(() => file('<html>', 'text/html'))
    const e = await failure(c.download('reports.export', exportInput))
    expect(e.code).toBe('invalid_response')
    const lax = client(() => file('<html>', 'text/html'), { validateResponses: false })
    expect(await (await lax.c.download('reports.export', exportInput)).text()).toBe('<html>')
    const withParams = client(() => file('x', 'text/csv; charset=utf-8'))
    expect(await (await withParams.c.download('reports.export', { params: { orgId: ORG }, body: { format: 'csv' } })).text()).toBe('x')
  })
})
