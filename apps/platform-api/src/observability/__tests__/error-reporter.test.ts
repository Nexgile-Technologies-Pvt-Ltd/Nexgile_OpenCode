/**
 * OPS-04 step 7: platform-api's error reports reach the tracker (a fake Sentry ingest here; the real one waits for the
 * Sentry account, #580) scrubbed by `beforeSend`: no cookie, authorization, request body, query string, email or
 * token, the user as `{ id }` only. The reporter never waits on a request, keeps at most its queue, honours
 * `Retry-After`, and reports nothing without SENTRY_DSN.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { findLeaks } from '@nexgile/shared/telemetry/log-schema'
import { z } from 'zod'
import { testUserAuthenticator } from '../../../test/helpers/idempotency-routes.ts'
import { allow, publicHandler } from '../../../test/helpers/routes.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import { ApiError } from '../../http/errors.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { sendTestError } from '../../../scripts/test-error.ts'
import { createErrorReporter, envelope, eventFor, NO_ERROR_REPORTER, parseDsn, stackFrames } from '../error-reporter.ts'

const j = (...parts: string[]) => parts.join('')
const EMAIL = j('jane.doe', '@', 'example.org')
const GHS = j('gh', 's_', 'A1b2C3d4E5'.repeat(3), 'abcdef')
const OPTIONS = { serviceName: 'nexgile-platform-api', version: '1.2.3', env: 'test' }

/** A fake Sentry ingest: keeps every envelope it is sent. */
function fakeTracker() {
  const received: Array<{ path: string; auth: string | null; type: string | null; header: Record<string, unknown>; item: Record<string, unknown>; event: Record<string, any> }> = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const [header, item, event] = (await req.text()).split('\n')
      received.push({ path: new URL(req.url).pathname, auth: req.headers.get('x-sentry-auth'), type: req.headers.get('content-type'), header: JSON.parse(header!), item: JSON.parse(item!), event: JSON.parse(event!) })
      return Response.json({ id: 'ok' })
    },
  })
  return { received, dsn: `http://public-key@127.0.0.1:${server.port}/42`, stop: () => server.stop(true) }
}

const tracker = fakeTracker()
afterAll(() => tracker.stop())

describe('the DSN', () => {
  test('gives the envelope endpoint and the public key', () => {
    expect(parseDsn('https://abc123@o1.ingest.sentry.io/4507')).toEqual({ envelopeUrl: 'https://o1.ingest.sentry.io/api/4507/envelope/', publicKey: 'abc123', projectId: '4507' })
    expect(parseDsn('https://abc@sentry.example.test/prefix/7')).toEqual({ envelopeUrl: 'https://sentry.example.test/prefix/api/7/envelope/', publicKey: 'abc', projectId: '7' })
    expect(parseDsn('http://k@127.0.0.1:9000/1')).toMatchObject({ envelopeUrl: 'http://127.0.0.1:9000/api/1/envelope/' })
  })

  test('refuses what cannot be one', () => {
    expect(parseDsn('nope')).toEqual({ problem: 'not a URL' })
    expect(parseDsn('http://k@sentry.example.test/1')).toEqual({ problem: 'plain http is only for a loopback address' })
    expect(parseDsn('https://sentry.example.test/1')).toEqual({ problem: 'no public key' })
    expect(parseDsn('https://k:secret@sentry.example.test/1')).toEqual({ problem: 'a secret key is not used; give the DSN without it' })
    expect(parseDsn('https://k@sentry.example.test/')).toEqual({ problem: 'no project id' })
    expect(parseDsn('ftp://k@sentry.example.test/1')).toEqual({ problem: 'ftp: is not http(s)' })
  })

  test('no SENTRY_DSN: no reporter; a bad one: no reporter and the problem, never the DSN', () => {
    expect(createErrorReporter({ ...OPTIONS, errorEnv: {} })).toEqual({ reporter: NO_ERROR_REPORTER, problem: null })
    const bad = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: 'http://secret-key@sentry.example.test/1' } })
    expect(bad.reporter).toBe(NO_ERROR_REPORTER)
    expect(bad.problem).toBe('SENTRY_DSN: plain http is only for a loopback address')
    expect(NO_ERROR_REPORTER.capture(new Error('x'))).toBeNull()
  })
})

describe('the event', () => {
  test('frames oldest first, in_app off for dependencies', () => {
    const frames = stackFrames(['Error: x', '    at inner (/app/src/a.ts:10:5)', '    at /app/node_modules/hono/dist/x.js:3:9', '    at async outer (file:///app/src/b.ts:20:7)', '    garbage'].join('\n'))
    expect(frames).toEqual([
      { function: 'async outer', filename: '/app/src/b.ts', lineno: 20, colno: 7, in_app: true },
      { function: '?', filename: '/app/node_modules/hono/dist/x.js', lineno: 3, colno: 9, in_app: false },
      { function: 'inner', filename: '/app/src/a.ts', lineno: 10, colno: 5, in_app: true },
    ])
  })

  test('the cause chain, environment, release, route and request id', () => {
    const err = new Error('outer', { cause: new TypeError('inner') })
    const event = eventFor(err, { route: 'orgs.get', requestId: 'r1', userId: 'u1' }, { eventId: 'e'.repeat(32), timestamp: 1_700_000_000_000, serviceName: 'svc', environment: 'staging', release: 'svc@1' })
    expect(event.exception!.values!.map((v) => [v.type, v.value])).toEqual([['TypeError', 'inner'], ['Error', 'outer']])
    expect(event).toMatchObject({ platform: 'node', level: 'error', environment: 'staging', release: 'svc@1', timestamp: 1_700_000_000, tags: { route: 'orgs.get', request_id: 'r1' }, user: { id: 'u1' } })
    expect(eventFor('a string', {}, { eventId: 'e', timestamp: 0, serviceName: 's', environment: 'e', release: 'r' }).exception!.values![0]!.value).toBe('a string')
  })

  test('the envelope: header, item header with the length, payload', () => {
    const text = envelope({ event_id: 'abc', message: 'é' }, 0)
    const [header, item, payload, end] = text.split('\n')
    expect(JSON.parse(header!)).toEqual({ event_id: 'abc', sent_at: '1970-01-01T00:00:00.000Z' })
    expect(JSON.parse(item!)).toEqual({ type: 'event', content_type: 'application/json', length: Buffer.byteLength(payload!) })
    expect(JSON.parse(payload!)).toEqual({ event_id: 'abc', message: 'é' })
    expect(end).toBe('')
  })
})

describe('sending', () => {
  test('a request that throws reaches the tracker scrubbed, with the account id only', async () => {
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: tracker.dsn, SENTRY_ENVIRONMENT: 'staging' } })
    const boom = defineRoute({
      id: 'things.boom',
      method: 'POST',
      path: '/api/v1/boom',
      query: z.strictObject({ email: z.string(), token: z.string() }),
      body: z.strictObject({ password: z.string(), email: z.string() }),
      response: z.strictObject({ ok: z.boolean() }),
      auth: 'session',
      scope: 'user',
    })
    const boomGet = defineRoute({ id: 'things.boom_get', method: 'GET', path: '/api/v1/boom', query: z.strictObject({ token: z.string() }), response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })
    const t = buildTestApp({
      routes: { 'things.boom': boom, 'things.boom_get': boomGet },
      handlers: {
        'things.boom_get': publicHandler({
          audit: null,
          handle: async () => {
            throw new Error(`could not mail ${EMAIL} with ${GHS}`)
          },
        }),
        'things.boom': {
          authz: allow,
          rateLimit: { key: 'user', limit: 10, windowSeconds: 60 },
          audit: 'org.updated',
          handle: async () => {
            throw new Error(`could not mail ${EMAIL} with ${GHS}`)
          },
        } as HandlerDef,
      },
      deps: { authenticator: testUserAuthenticator, errorReporter: reporter },
    })
    const before = tracker.received.length
    const res = await t.request(`/api/v1/boom?email=${encodeURIComponent(EMAIL)}&token=${GHS}`, {
      method: 'POST',
      body: JSON.stringify({ password: 'body-secret-value', email: EMAIL }),
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.9',
        'x-test-user': 'user-1',
        Origin: 'http://localhost:5180',
      },
    })
    expect(res.status).toBe(500)
    // a public route, with a session cookie, a bearer token and the token in the query string
    const anonymous = await t.request(`/api/v1/boom?token=${GHS}`, { headers: { Authorization: `Bearer ${GHS}`, Cookie: 'nexgile_session=cookie-secret-value', Referer: `https://app.example.test/o/acme?invite=${EMAIL}` } })
    expect(anonymous.status).toBe(500)
    expect(await reporter.flush(5000)).toBe(true)
    const got = tracker.received.slice(before)
    expect(got.length).toBe(2)
    const second = got[1]!.event
    expect(second.user).toBeUndefined()
    expect(second.tags.route).toBe('things.boom_get')
    expect(JSON.stringify(second)).not.toContain('cookie-secret-value')
    expect(JSON.stringify(second)).not.toContain(GHS)
    expect(JSON.stringify(second)).not.toContain(EMAIL)
    const { path, auth, type, event } = got[0]!
    expect(path).toBe('/api/42/envelope/')
    expect(type).toBe('application/x-sentry-envelope')
    expect(auth).toBe('Sentry sentry_version=7, sentry_client=nexgile-platform-api/1.2.3, sentry_key=public-key')
    expect(event.environment).toBe('staging')
    expect(event.release).toBe('nexgile-platform-api@1.2.3')
    expect(event.tags.route).toBe('things.boom')
    expect(event.request.url).toBe('/api/v1/boom')
    expect(event.request.data).toBeUndefined()
    expect(event.request.query_string).toBeUndefined()
    expect(event.request.headers['x-forwarded-for']).toBeUndefined()
    expect(event.exception.values[0].value).not.toContain(EMAIL)
    const text = JSON.stringify(event)
    for (const secret of [EMAIL, GHS, 'cookie-secret-value', 'body-secret-value', '203.0.113.9', 'token=']) expect([secret, text.includes(secret)]).toEqual([secret, false])
    expect(findLeaks(text)).toEqual([])
    expect(event.user).toEqual({ id: 'user-1' })
  })

  test('every 500 reaches the tracker with its request id: an ApiError(internal) and a response that breaks its schema; a 409 and a 503 do not', async () => {
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: tracker.dsn } })
    const route = (id: string) => defineRoute({ id, method: 'GET', path: `/api/v1/${id.split('.')[1]}`, response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })
    const ids = ['things.internal', 'things.invalid', 'things.conflict', 'things.busy'] as const
    const t = buildTestApp({
      routes: Object.fromEntries(ids.map((id) => [id, route(id)])),
      handlers: {
        'things.internal': publicHandler({
          audit: null,
          handle: async () => {
            throw new ApiError('internal', 'The export failed.', { cause: new TypeError('the git host answered nonsense') })
          },
        }),
        // validateResponses is on in tests, as in development: the binder answers 500
        'things.invalid': publicHandler({ audit: null, handle: async () => ({ ok: 'yes' }) }),
        'things.conflict': publicHandler({
          audit: null,
          handle: async () => {
            throw new ApiError('conflict')
          },
        }),
        'things.busy': publicHandler({
          audit: null,
          handle: async () => {
            throw new ApiError('unavailable')
          },
        }),
      },
      deps: { errorReporter: reporter },
    })
    const before = tracker.received.length
    const answers: Array<{ status: number; requestId: string }> = []
    for (const id of ids) {
      const res = await t.request(`/api/v1/${id.split('.')[1]}`)
      answers.push({ status: res.status, requestId: ((await res.json()) as { error: { requestId: string } }).error.requestId })
    }
    expect(answers.map((a) => a.status)).toEqual([500, 500, 409, 503])
    expect(await reporter.flush(5000)).toBe(true)
    const got = tracker.received.slice(before).map((r) => r.event)
    expect(got.map((e) => [e.tags.route, e.tags.request_id])).toEqual([
      ['things.internal', answers[0]!.requestId],
      ['things.invalid', answers[1]!.requestId],
    ])
    // the cause a handler wrapped, or the binder's reason, is in the event, not only the generic answer
    const chain = (e: Record<string, any>) => (e.exception.values as Array<{ type: string; value: string }>).map((v) => [v.type, v.value])
    expect(chain(got[0]!)).toEqual([
      ['TypeError', 'the git host answered nonsense'],
      ['ApiError', 'The export failed.'],
    ])
    expect(chain(got[1]!)).toEqual([
      ['Error', 'Response does not match the route schema of things.invalid: ok: invalid_type'],
      ['ApiError', 'Something went wrong on our side.'],
    ])
  })

  test('capture never waits: a stuck tracker fills the queue, and the rest is dropped and counted', async () => {
    const problems: string[] = []
    let calls = 0
    const stuck = (() => {
      calls++
      return new Promise<Response>(() => {})
    }) as unknown as typeof fetch
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: 'https://k@sentry.example.test/1' }, fetch: stuck, maxQueued: 2, onProblem: (r) => problems.push(r) })
    const started = performance.now()
    const ids = [reporter.capture(new Error('a')), reporter.capture(new Error('b')), reporter.capture(new Error('c'))]
    expect(performance.now() - started).toBeLessThan(50)
    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(ids[2]).toBeNull()
    expect(problems).toEqual(['dropped_queue_full'])
    expect(reporter.pending).toBe(2)
    await Bun.sleep(10)
    expect(calls).toBe(1)
    expect(await reporter.flush(50)).toBe(false)
  })

  test('a failed send is counted and the next event still goes', async () => {
    const problems: string[] = []
    let n = 0
    const flaky = (async () => {
      n++
      if (n === 1) throw new TypeError('connection refused')
      if (n === 2) return new Response('bad', { status: 400 })
      return new Response('{}')
    }) as unknown as typeof fetch
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: 'https://k@sentry.example.test/1' }, fetch: flaky, onProblem: (r, d) => problems.push(`${r}:${d}`) })
    reporter.capture(new Error('a'))
    reporter.capture(new Error('b'))
    reporter.capture(new Error('c'))
    expect(await reporter.flush(2000)).toBe(true)
    expect(n).toBe(3)
    expect(problems).toEqual(['send_failed:TypeError', 'send_failed:400'])
  })

  test('429 with Retry-After pauses sending, then the same event goes', async () => {
    let clock = 1_000_000
    const sent: string[] = []
    const limited = (async (_url: string, init: RequestInit) => {
      const id = JSON.parse(String(init.body).split('\n')[0]!).event_id as string
      sent.push(id)
      return sent.length === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '30' } }) : new Response('{}')
    }) as unknown as typeof fetch
    const problems: string[] = []
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: 'https://k@sentry.example.test/1' }, fetch: limited, now: () => clock, onProblem: (r) => problems.push(r) })
    const id = reporter.capture(new Error('a'))!
    await Bun.sleep(20)
    expect(sent).toEqual([id])
    expect(problems).toEqual(['rate_limited'])
    expect(reporter.pending).toBe(1)
    clock += 31_000
    expect(await reporter.flush(3000)).toBe(true)
    expect(sent).toEqual([id, id])
  })

  test('an error that cannot be read is dropped, never thrown at the request', () => {
    const problems: string[] = []
    const { reporter } = createErrorReporter({ ...OPTIONS, errorEnv: { SENTRY_DSN: 'https://k@sentry.example.test/1' }, fetch: (async () => new Response('{}')) as unknown as typeof fetch, onProblem: (r) => problems.push(r) })
    const hostile = new Error('x')
    Object.defineProperty(hostile, 'stack', {
      get() {
        throw new Error('no stack for you')
      },
    })
    expect(() => reporter.capture(hostile)).not.toThrow()
    expect(problems).toEqual(['dropped_unscrubbable'])
  })
})

describe('scripts/test-error.ts', () => {
  test('one event reaches the tracker with none of the fake request\'s cookie, token, body, query string or email', async () => {
    const lines: string[] = []
    const before = tracker.received.length
    expect(await sendTestError({ SENTRY_DSN: tracker.dsn, NEXGILE_ENV: 'staging', NEXGILE_VERSION: '9.9.9' }, (l) => lines.push(l))).toBe(0)
    expect(lines.join('\n')).toMatch(/^event [0-9a-f]{32} sent to 127\.0\.0\.1:\d+; check it shows/)
    expect(lines.join('\n')).not.toContain('public-key')
    const got = tracker.received.slice(before)
    expect(got.length).toBe(1)
    const event = got[0]!.event
    expect(event).toMatchObject({ environment: 'staging', release: 'nexgile-platform-api@9.9.9', user: { id: 'ops04-test-error-user' }, tags: { route: 'ops04.test_error', test_error: 'true' } })
    expect(event.request.url).toBe('/api/v1/ops04/test-error')
    expect(event.request.data).toBeUndefined()
    expect(event.request.headers.cookie).toBe('[REDACTED]')
    expect(event.request.headers.authorization).toBe('[REDACTED]')
    expect(event.request.headers['x-forwarded-for']).toBeUndefined()
    const text = JSON.stringify(event)
    for (const leak of ['test-error-cookie-value', 'test-error-body-value', 'TestErrorRedaction', 'example.org', '203.0.113.7', 'token=']) expect([leak, text.includes(leak)]).toEqual([leak, false])
  })

  test('no SENTRY_DSN, or one that cannot be used: exit 2; a tracker that refuses: exit 1', async () => {
    const lines: string[] = []
    expect(await sendTestError({}, (l) => lines.push(l))).toBe(2)
    expect(await sendTestError({ SENTRY_DSN: 'http://k@sentry.example.test/1' }, (l) => lines.push(l))).toBe(2)
    const refusing = (async () => new Response('no', { status: 403 })) as unknown as typeof fetch
    expect(await sendTestError({ SENTRY_DSN: 'https://k@sentry.example.test/1' }, (l) => lines.push(l), refusing)).toBe(1)
    expect(lines).toEqual(['SENTRY_DSN is not set: nothing to send to', 'SENTRY_DSN: plain http is only for a loopback address', expect.stringMatching(/^event [0-9a-f]{32} was not accepted by sentry\.example\.test: send_failed \(403\)$/)])
  })
})
