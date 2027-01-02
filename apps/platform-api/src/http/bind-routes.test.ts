import { describe, expect, test } from 'bun:test'
import { defineRoute, KnowledgeExternalId, type RouteTable } from '@nexgile/platform-client'
import { Hono } from 'hono'
import { z } from 'zod'
import { testUserAuthenticator } from '../../test/helpers/idempotency-routes.ts'
import { memoryAuthorizer } from '../../test/helpers/memory-authorizer.ts'
import { buildTestApp } from '../../test/helpers/test-app.ts'
import { allow, orgThingsList, publicHandler, sessionWrite, thingsCreate } from '../../test/helpers/routes.ts'
import type { AuditEvent } from '../audit.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { testConfig } from '../config.ts'
import { createCapturingLogger } from '../observability/logger.ts'
import { FlagService, staticFlagSource } from '../flags/flags.ts'
import { bindRoutes, isAllowedRedirect, isRegisteredRedirect, JsonText, listenerOf, RouteBindingError, splitByListener, WithStatus, type HandlerDef } from './bind-routes.ts'
import type { AppEnv } from './context.ts'
import { createDeps } from './deps.ts'
import { ApiError } from './errors.ts'
import { createOAuthMetrics } from '../modules/oauth/metrics.ts'
import { newCredential } from '../modules/oauth/tokens.ts'
import type { OAuthVerifier } from '../modules/oauth/verify.ts'
import { MetricsRegistry } from '../observability/metrics.ts'

function bind(routes: RouteTable, handlers: Record<string, unknown>, listener: 'public' | 'internal' = 'public', config = testConfig()) {
  const { logger, entries } = createCapturingLogger()
  const deps = createDeps(config, logger)
  const app = new Hono<AppEnv>()
  const bound = bindRoutes(app, routes, handlers as never, { listener, deps })
  return { bound, logs: entries }
}

function bindError(routes: RouteTable, handlers: Record<string, unknown>, listener: 'public' | 'internal' = 'public'): RouteBindingError {
  try {
    bind(routes, handlers, listener)
  } catch (err) {
    expect(err).toBeInstanceOf(RouteBindingError)
    return err as RouteBindingError
  }
  throw new Error('expected bindRoutes to throw')
}

const postRoute = defineRoute({
  id: 'things.make',
  method: 'POST',
  path: '/api/v1/make',
  body: z.strictObject({ a: z.string().max(5) }),
  response: z.strictObject({ ok: z.boolean() }),
  auth: 'session',
  scope: 'user',
})

const sessionHandler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
  ({ authz: allow, rateLimit: { key: 'user', limit: 10, windowSeconds: 60 }, audit: 'org.updated', handle: async () => ({ ok: true }), ...overrides }) as HandlerDef

describe('startup refusals', () => {
  test("cors 'any' (HND-06) only on public routes, which read no cookie; logged at startup", () => {
    const pub = defineRoute({ id: 'things.doc', method: 'GET', path: '/api/v1/doc', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none', cors: 'any' })
    const pubHandler = sessionHandler({ authz: { public: 'a public document' }, audit: null })
    const { bound, logs } = bind({ 'things.doc': pub }, { 'things.doc': pubHandler })
    expect(bound[0]?.corsAny).toBe(true)
    expect(logs().find((l) => l.event === 'route_bound')?.cors).toBe('any origin, no credentials')
    for (const auth of ['session', 'session_or_token'] as const) {
      const route = defineRoute({ ...postRoute, auth, cors: 'any', ...(auth === 'session_or_token' ? { scopes: ['org:read'] } : {}) })
      expect(bindError({ 'things.make': route }, { 'things.make': sessionHandler() }).message).toContain("cors 'any' is only for public routes")
    }
    const odd = { ...pub, cors: 'everyone' } as unknown as typeof pub
    expect(bindError({ 'things.doc': odd }, { 'things.doc': pubHandler }).message).toContain("cors must be 'any'")
  })

  test('a route with a form that does not say how large its file can be: the limit for JSON is not meant for files', () => {
    const route = defineRoute({ ...postRoute, form: { file: 'package', contentType: 'application/gzip' } })
    expect(bindError({ 'things.make': route }, { 'things.make': sessionHandler() }).message).toContain('says how large its file can be')
    expect(() => bind({ 'things.make': defineRoute({ ...route, maxBodyBytes: 1000 }) }, { 'things.make': sessionHandler() })).not.toThrow()
  })

  test('a route without a handler', () => {
    const err = bindError({ 'things.make': postRoute }, {})
    expect(err.message).toContain('things.make')
    expect(err.message).toContain('no handler')
  })

  test('a POST route with audit: null', () => {
    const err = bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ audit: null }) })
    expect(err.message).toContain('things.make')
    expect(err.message).toContain('audit')
  })

  test('a public route without a reason', () => {
    for (const authz of [{ public: '' }, { public: '   ' }, allow, undefined]) {
      const err = bindError({ 'things.create': thingsCreate }, { 'things.create': publicHandler({ authz: authz as never }) })
      expect(err.message).toContain('things.create')
      expect(err.message).toContain('public')
    }
  })

  test('a route without rateLimit', () => {
    const err = bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ rateLimit: undefined as never }) })
    expect(err.message).toContain('things.make')
    expect(err.message).toContain('rateLimit')
  })

  test('rateLimit { exempt } on a route whose id does not start with health. stops startup naming the route', () => {
    const err = bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ rateLimit: { exempt: 'busy' } }) })
    expect(err.message).toContain('things.make')
    expect(err.message).toContain('health.')
  })

  test('bad rate limit rules', () => {
    for (const rule of [[], { key: 'planet', limit: 1, windowSeconds: 1 }, { key: 'ip', limit: 0, windowSeconds: 60 }, { key: 'ip', limit: 1.5, windowSeconds: 60 }, { key: 'ip', limit: 1, windowSeconds: 0 }, { key: 'ip', limit: 9, windowSeconds: 1, eachAddress: 2 }, { key: 'global', limit: 9, windowSeconds: 1, eachAddress: 9 }, { key: 'ip', limit: 1, windowSeconds: 90_000 }]) {
      expect(bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ rateLimit: rule as never }) }).message).toContain('things.make')
    }
  })

  test('a session route with { public } authz, and a bad audit action', () => {
    expect(bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ authz: { public: 'x' } as never }) }).message).toContain('authorization rule')
    expect(bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ audit: 'Make Things' as never }) }).message).toContain('area.verb')
    expect(bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler({ audit: { none: '' } }) }).message).toContain('reason')
  })

  test('a runner or an operator route on the public listener stops startup naming the route', () => {
    const runner = defineRoute({ id: 'runner.heartbeat', method: 'POST', path: '/internal/v1/runner/heartbeat', response: z.strictObject({}), auth: 'runner', scope: 'none' })
    const operator = defineRoute({ id: 'ops.reindex', method: 'POST', path: '/internal/v1/ops/reindex', response: z.strictObject({}), auth: 'operator', scope: 'none' })
    const h = sessionHandler({ audit: 'org.updated' })
    expect(bindError({ 'runner.heartbeat': runner }, { 'runner.heartbeat': h }).message).toContain('runner.heartbeat')
    expect(bindError({ 'runner.heartbeat': runner }, { 'runner.heartbeat': h }).message).toContain('public listener')
    expect(bindError({ 'ops.reindex': operator }, { 'ops.reindex': h }).message).toContain('ops.reindex')
    // and public routes are refused on the internal listener
    expect(bindError({ 'things.make': postRoute }, { 'things.make': sessionHandler() }, 'internal').message).toContain('internal listener')
  })

  test('a public route under /internal/ (the JWKS, PLT-09) belongs to the internal listener and is refused on the public one', () => {
    const jwks = defineRoute({ id: 'keys.jwks', method: 'GET', path: '/internal/v1/jwks.json', response: z.strictObject({}), auth: 'public', scope: 'none' })
    expect(listenerOf(jwks)).toBe('internal')
    expect(listenerOf(postRoute)).toBe('public')
    expect(Object.keys(splitByListener({ 'keys.jwks': jwks, 'things.make': postRoute }).internal)).toEqual(['keys.jwks'])
    const h = publicHandler({ authz: { public: 'public keys' }, audit: null })
    const err = bindError({ 'keys.jwks': jwks }, { 'keys.jwks': h })
    expect(err.message).toContain('keys.jwks')
    expect(err.message).toContain('/internal/')
    expect(() => bind({ 'keys.jwks': jwks }, { 'keys.jwks': h }, 'internal')).not.toThrow()
  })

  test('the structural route rules stop startup naming the route (scope, organisation path, idempotency)', () => {
    const h = sessionHandler()
    const orgOutside = defineRoute({ ...postRoute, id: 'projects.make', scope: 'org' })
    expect(bindError({ 'projects.make': orgOutside }, { 'projects.make': h }).message).toMatch(/projects\.make.*\/api\/v1\/orgs\/:orgId/)
    const notOrg = defineRoute({ id: 'projects.list', method: 'GET', path: '/api/v1/orgs/:orgId/projects', params: z.strictObject({ orgId: z.uuid() }), response: z.strictObject({}), auth: 'session', scope: 'user' })
    expect(bindError({ 'projects.list': notOrg }, { 'projects.list': sessionHandler({ audit: null }) }).message).toContain("scope must be 'org'")
    const noScope = defineRoute({ ...postRoute, id: 'things.noScope', scope: undefined as never })
    expect(bindError({ 'things.noScope': noScope }, { 'things.noScope': h }).message).toContain("scope must be 'org', 'user' or 'none'")
    const create = defineRoute({ ...postRoute, id: 'things.create', status: 201 })
    expect(bindError({ 'things.create': create }, { 'things.create': h }).message).toMatch(/things\.create.*declare idempotency/)
    const badRefuse = defineRoute({ ...postRoute, id: 'things.create', status: 201, idempotency: { refuse: '' } })
    expect(bindError({ 'things.create': badRefuse }, { 'things.create': h }).message).toContain('{ refuse')
    // Declared, the same route binds.
    const ok = defineRoute({ ...postRoute, id: 'things.create', status: 201, idempotency: 'supported' })
    expect(bind({ 'things.create': ok }, { 'things.create': h }).bound.map((b) => b.id)).toEqual(['things.create'])
  })

  test('internal routes must live under their prefixes', () => {
    const runner = defineRoute({ id: 'runner.misplaced', method: 'GET', path: '/api/v1/runner', response: z.strictObject({}), auth: 'runner', scope: 'none' })
    expect(bindError({ 'runner.misplaced': runner }, { 'runner.misplaced': sessionHandler({ audit: null }) }, 'internal').message).toContain('/internal/v1/runner/')
  })

  test('table consistency: extra handlers, ids, duplicate paths, path parameters without a schema, GET with a body', () => {
    expect(bindError({}, { 'things.ghost': sessionHandler() }).message).toContain('things.ghost')
    expect(bindError({ 'things.other': postRoute }, { 'things.other': sessionHandler() }).message).toContain('different id')
    const dup = defineRoute({ ...postRoute, id: 'things.again' })
    expect(bindError({ 'things.make': postRoute, 'things.again': dup }, { 'things.make': sessionHandler(), 'things.again': sessionHandler() }).message).toContain('already bound')
    const noParams = defineRoute({ id: 'orgs.get', method: 'GET', path: '/api/v1/orgs/:orgId', response: z.strictObject({}), auth: 'session', scope: 'org' })
    expect(bindError({ 'orgs.get': noParams }, { 'orgs.get': sessionHandler({ audit: null }) }).message).toContain('params schema')
    const getBody = defineRoute({ id: 'things.peek', method: 'GET', path: '/api/v1/peek', body: z.strictObject({}), response: z.strictObject({}), auth: 'session', scope: 'user' })
    expect(bindError({ 'things.peek': getBody }, { 'things.peek': sessionHandler({ audit: null }) }).message).toContain('GET')
    const badPath = defineRoute({ id: 'things.bad', method: 'GET', path: 'api/v1/bad', response: z.strictObject({}), auth: 'session', scope: 'user' })
    expect(bindError({ 'things.bad': badPath }, { 'things.bad': sessionHandler({ audit: null }) }).message).toContain('path')
  })

  test('a POST route with audit { none } starts and prints the reason', () => {
    const { bound, logs } = bind({ 'things.create': thingsCreate }, { 'things.create': publicHandler({ audit: { none: 'changes nothing' } }) })
    expect(bound.map((b) => b.id)).toEqual(['things.create'])
    const line = logs().find((l) => l.event === 'route_bound' && l.route === 'things.create')
    expect(line?.audit).toBe('none: changes nothing')
    expect(line?.authz).toBe('public: test route')
  })

  test('health routes may be exempt from rate limits and the reason is printed', () => {
    const { logs } = bind(
      { 'health.live': defineRoute({ id: 'health.live', method: 'GET', path: '/healthz', response: z.strictObject({}), auth: 'public', scope: 'none' }) },
      { 'health.live': publicHandler({ audit: null, rateLimit: { exempt: 'probes' } }) },
    )
    expect(logs().find((l) => l.route === 'health.live')?.rate_limit).toBe('exempt: probes')
  })

  test('operator routes are not bound while PLATFORM_OPERATOR_TOKEN is unset', () => {
    const operator = defineRoute({ id: 'ops.ping', method: 'GET', path: '/internal/v1/ops/ping', response: z.strictObject({}), auth: 'operator', scope: 'none' })
    const { bound, logs } = bind({ 'ops.ping': operator }, { 'ops.ping': sessionHandler({ audit: null }) }, 'internal')
    expect(bound).toEqual([])
    expect(logs().find((l) => l.route === 'ops.ping')?.reason).toContain('PLATFORM_OPERATOR_TOKEN')
  })
})

describe('input validation', () => {
  const app = () =>
    buildTestApp({
      routes: { 'things.create': thingsCreate, 'things.list': orgThingsList },
      handlers: {
        'things.create': publicHandler({ handle: async (_ctx, input) => ({ ok: true, name: (input.body as { name: string }).name }) }),
        'things.list': publicHandler({ audit: null, handle: async () => ({ items: ['a'] }) }),
      },
    })
  const post = (t: ReturnType<typeof app>, body: string, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
    t.request('/api/v1/things', { method: 'POST', body, headers })

  test('a valid body reaches the handler and answers the route status', async () => {
    const res = await post(app(), JSON.stringify({ name: 'ok' }))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ ok: true, name: 'ok' })
  })

  test('unknown key, string over max(), wrong type: 400 validation_failed with details[].path', async () => {
    const t = app()
    const cases: Array<[unknown, string]> = [
      [{ name: 'ok', extra: 1 }, 'body.extra'],
      [{ name: 'x'.repeat(11) }, 'body.name'],
      [{ name: 5 }, 'body.name'],
      [{ name: 'ok', tags: ['ok', 7] }, 'body.tags.1'],
      [{}, 'body.name'],
      [[], 'body'],
      ['a string', 'body'],
    ]
    for (const [body, path] of cases) {
      const res = await post(t, JSON.stringify(body))
      const json = (await res.json()) as { error: { code: string; details: Array<{ path: string; message: string }>; requestId: string } }
      expect(res.status).toBe(400)
      expect(json.error.code).toBe('validation_failed')
      expect(json.error.requestId).toBeTruthy()
      expect(json.error.details.some((d) => d.path.startsWith(path))).toBe(true)
    }
  })

  test('__proto__ in a JSON body is an unknown key, never a prototype change', async () => {
    const res = await post(app(), '{"name":"ok","__proto__":{"polluted":true}}')
    expect(res.status).toBe(400)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('invalid JSON answers 400 bad_request before validation', async () => {
    for (const body of ['{"a":', 'not json', '{"name":"ok"}x']) {
      const res = await post(app(), body)
      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('bad_request')
    }
  })

  test('half of an emoji in a body, as a text cut to a length has it, goes; in the middle of a text it becomes the replacement character', async () => {
    const seen: unknown[] = []
    const cut = defineRoute({ id: 'things.cut', method: 'PUT', path: '/api/v1/cut', body: z.strictObject({ name: z.string(), tags: z.array(z.strictObject({ t: z.string() })) }), response: z.strictObject({}), auth: 'public', scope: 'none' })
    const t = buildTestApp({ routes: { 'things.cut': cut }, handlers: { 'things.cut': publicHandler({ handle: async (_ctx: unknown, input: { body: unknown }) => (seen.push(input.body), {}) } as never) } })
    const res = await t.request('/api/v1/cut', { method: 'PUT', body: JSON.stringify({ name: 'Night 🏨'.slice(0, 7), tags: [{ t: '🏨' }, { t: '\udfe8!' }, { t: 'a\ud83cb' }, { t: '\ud83c' }] }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    expect(seen).toEqual([{ name: 'Night ', tags: [{ t: '🏨' }, { t: '!' }, { t: 'a\ufffdb' }, { t: '\ufffd' }] }])
    // `__proto__` stays a key of its own that the schema refuses, in this way too
    expect((await t.request('/api/v1/cut', { method: 'PUT', body: '{"name":"\\ud83c","tags":[],"__proto__":{"a":1}}', headers: { 'Content-Type': 'application/json' } })).status).toBe(400)
  })

  test('an answer holds no half of an emoji where a name was cut for it', async () => {
    const names = defineRoute({ id: 'things.names', method: 'GET', path: '/api/v1/names', response: z.strictObject({ names: z.array(z.string()) }), auth: 'public', scope: 'none' })
    const t = buildTestApp({ routes: { 'things.names': names }, handlers: { 'things.names': publicHandler({ handle: async () => ({ names: ['Night 🏨'.slice(0, 7), `${'Night🏨'.slice(0, 6)}…`, 'Night 🏨', 'a\\ud83c'] }) } as never) } })
    const res = await t.request('/api/v1/names')
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ names: ['Night ', 'Night…', 'Night 🏨', 'a\\ud83c'] })
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
  })

  test('a schema that refuses half of a character still sees it: such an id is refused, on its field, and the replacement character itself is an id', async () => {
    const seen: unknown[] = []
    const push = defineRoute({ id: 'things.push', method: 'PUT', path: '/api/v1/push', body: z.strictObject({ id: KnowledgeExternalId, name: z.string() }), response: z.strictObject({}), auth: 'public', scope: 'none' })
    const t = buildTestApp({ routes: { 'things.push': push }, handlers: { 'things.push': publicHandler({ handle: async (_ctx: unknown, input: { body: unknown }) => (seen.push(input.body), {}) } as never) } })
    const send = (body: unknown) => t.request('/api/v1/push', { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    for (const id of ['a\udcff', '\ud83c.md']) {
      const res = await send({ id, name: 'a' })
      expect([res.status, ((await res.json()) as { error: { details: Array<{ path: string }> } }).error.details.map((d) => d.path)]).toEqual([400, ['body.id']])
    }
    expect((await send({ id: 'a\ufffd', name: 'cut \ud83c' })).status).toBe(200)
    expect(seen).toEqual([{ id: 'a\ufffd', name: 'cut ' }])
  })

  test('a text in which nothing can be seen is an empty one: a name of it is refused, on its field', async () => {
    const seen: unknown[] = []
    const name = defineRoute({ id: 'things.name', method: 'PUT', path: '/api/v1/name', body: z.strictObject({ name: z.string().trim().min(1), note: z.string().optional() }), response: z.strictObject({}), auth: 'public', scope: 'none', errors: [] })
    const t = buildTestApp({ routes: { 'things.name': name }, handlers: { 'things.name': publicHandler({ handle: async (_ctx: unknown, input: { body: unknown }) => (seen.push(input.body), {}) } as never) } })
    const send = (body: unknown) => t.request('/api/v1/name', { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    // a zero-width space, a joiner, the blank letter of Hangul, an empty Braille cell, a soft hyphen, a sign for the direction
    for (const blank of ['\u200b', ' \u200b\u00a0', '\u2060 \u200d', '\u3164', '\u2800', '\u00ad', '\u200f']) {
      const res = await send({ name: blank })
      expect([res.status, ((await res.json()) as { error: { details: Array<{ path: string }> } }).error.details.map((d) => d.path)]).toEqual([400, ['body.name']])
    }
    // beside something that can be seen they stay, and so do plain spaces
    const kept = ['\u200bName', '❤\ufe0f', '👩\u200d💻', 'co\u00adoperate']
    for (const some of kept) expect((await send({ name: some, note: ' ' })).status).toBe(200)
    expect((await send({ name: 'a', note: '\u200b' })).status).toBe(200)
    expect(seen).toEqual([...kept.map((some) => ({ name: some, note: ' ' })), { name: 'a', note: '' }])
  })

  test('a body that is not UTF-8 answers 400 bad_request', async () => {
    const res = await app().request('/api/v1/things', { method: 'POST', body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(400)
  })

  test('Content-Type text/plain on a JSON route answers 415, and so does a missing content type with a body', async () => {
    const t = app()
    expect((await post(t, '{"name":"ok"}', { 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await post(t, '{"name":"ok"}', { 'Content-Type': 'application/xml' })).status).toBe(415)
    const res = await t.request('/api/v1/things', { method: 'POST', body: new Blob(['{"name":"ok"}']) })
    expect(res.status).toBe(415)
    expect((await post(t, '{"name":"ok"}', { 'Content-Type': 'application/json; charset=utf-8' })).status).toBe(201)
  })

  test('path parameters and query are validated', async () => {
    const t = app()
    expect((await t.request('/api/v1/orgs/not-a-uuid/things')).status).toBe(400)
    expect((await t.request('/api/v1/orgs/0193b6f2-0000-7000-8000-000000000001/things')).status).toBe(200)
    expect((await t.request('/api/v1/orgs/0193b6f2-0000-7000-8000-000000000001/things?limit=5')).status).toBe(200)
    const bad = await t.request('/api/v1/orgs/0193b6f2-0000-7000-8000-000000000001/things?limit=500')
    expect(bad.status).toBe(400)
    expect(JSON.stringify(await bad.json())).toContain('query.limit')
    expect((await t.request('/api/v1/orgs/0193b6f2-0000-7000-8000-000000000001/things?sneaky=1')).status).toBe(400)
  })

  test('a query field on a route that has none is refused, but not on a public one: links in mail get fields added', async () => {
    const plain = (auth: 'session' | 'public', path: string) => defineRoute({ id: `things.${auth === 'public' ? 'open' : 'mine'}`, method: 'GET', path, response: z.strictObject({ ok: z.boolean() }), auth, scope: auth === 'public' ? 'none' : 'user' })
    const t = buildTestApp({
      routes: { 'things.mine': plain('session', '/api/v1/mine'), 'things.open': plain('public', '/api/v1/open') },
      handlers: { 'things.mine': sessionHandler({ audit: null }), 'things.open': publicHandler({ audit: null, handle: async () => ({ ok: true }) } as never) },
      deps: { authenticator: testUserAuthenticator },
    })
    const me = { headers: { 'x-test-user': '0193b6f2-0000-7000-8000-000000000009' } }
    expect((await t.request('/api/v1/mine', me)).status).toBe(200)
    const refused = await t.request('/api/v1/mine?limit=5', me)
    expect(refused.status).toBe(400)
    expect(JSON.stringify(await refused.json())).toContain('limit')
    expect((await t.request('/api/v1/open?utm_source=mail')).status).toBe(200)
  })
})

describe('body limits', () => {
  let calls = 0
  const small = defineRoute({ ...thingsCreate, id: 'things.small', path: '/api/v1/small', maxBodyBytes: 32 })
  const app = () =>
    buildTestApp({
      routes: { 'things.small': small },
      handlers: {
        'things.small': publicHandler({
          handle: async () => {
            calls++
            return { ok: true, name: 'x' }
          },
        }),
      },
    })

  test('a body over the limit by Content-Length answers 413 without the handler running', async () => {
    calls = 0
    const res = await app().request('/api/v1/small', { method: 'POST', body: JSON.stringify({ name: 'x'.repeat(40) }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('payload_too_large')
    expect(calls).toBe(0)
  })

  test('a streamed body without Content-Length that grows past the limit answers 413 and the handler never runs', async () => {
    calls = 0
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"name":"'))
        for (let i = 0; i < 10; i++) controller.enqueue(new TextEncoder().encode('xxxxxxxxxx'))
        controller.enqueue(new TextEncoder().encode('"}'))
        controller.close()
      },
    })
    const req = new Request('http://localhost:8080/api/v1/small', { method: 'POST', body: stream, headers: { 'Content-Type': 'application/json' } })
    expect(req.headers.get('content-length')).toBeNull()
    const t = app()
    const res = await t.publicApp.app.fetch(req, { socketIp: '127.0.0.1' })
    expect(res.status).toBe(413)
    expect(calls).toBe(0)
  })

  test('a body at exactly the limit is accepted', async () => {
    calls = 0
    const body = JSON.stringify({ name: 'xxxxxxxx' }).padEnd(32, ' ')
    expect(body.length).toBe(32)
    const res = await app().request('/api/v1/small', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(201)
    expect(calls).toBe(1)
  })

  test('a malformed Content-Length answers 400', async () => {
    const req = new Request('http://localhost:8080/api/v1/small', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })
    req.headers.set('content-length', 'abc')
    const res = await app().publicApp.app.fetch(req, { socketIp: '127.0.0.1' })
    expect(res.status).toBe(400)
  })
})

describe('handler results and errors', () => {
  test('a handler that throws answers 500 internal with no stack; the log line with the same requestId has the stack', async () => {
    const t = buildTestApp({
      routes: { 'things.create': thingsCreate },
      handlers: {
        'things.create': publicHandler({
          handle: async () => {
            throw new Error('database exploded at /srv/secret/path with token=abc123secret')
          },
        }),
      },
    })
    const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    const text = await res.text()
    expect(res.status).toBe(500)
    const body = JSON.parse(text) as { error: { code: string; requestId: string; message: string } }
    expect(body.error.code).toBe('internal')
    expect(text).not.toContain('exploded')
    expect(text).not.toContain('at ')
    expect(body.error.requestId).toBe(res.headers.get('x-request-id') as string)
    const failed = t.logs().find((l) => l.event === 'request_failed')
    expect(failed?.request_id).toBe(body.error.requestId)
    const err = failed?.err as { stack: string; message: string }
    expect(err.stack).toContain('exploded')
    expect(err.stack).toContain('bind-routes.test.ts')
    expect(JSON.stringify(failed)).not.toContain('abc123secret')
  })

  test('an ApiError keeps its code, status, message, details and headers', async () => {
    const t = buildTestApp({
      routes: { 'things.create': thingsCreate },
      handlers: {
        'things.create': publicHandler({
          handle: async () => {
            throw new ApiError('conflict', 'Name taken.', { details: { field: 'name' }, headers: { 'X-Hint': 'rename' } })
          },
        }),
      },
    })
    const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(409)
    expect(res.headers.get('x-hint')).toBe('rename')
    const body = (await res.json()) as { error: Record<string, unknown> }
    expect(body.error.code).toBe('conflict')
    expect(body.error.message).toBe('Name taken.')
    expect(body.error.details).toEqual({ field: 'name' })
  })

  test('in NEXGILE_ENV=test a response that does not match its schema answers 500 and the log names the route id', async () => {
    const t = buildTestApp({
      routes: { 'things.create': thingsCreate },
      handlers: { 'things.create': publicHandler({ handle: async () => ({ ok: true, name: 'way too long a name', secret: 1 }) }) },
    })
    const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(500)
    const line = t.logs().find((l) => l.event === 'response_invalid')
    expect(line?.route).toBe('things.create')
  })

  test('in production responses are not validated unless PLATFORM_VALIDATE_RESPONSES=1', async () => {
    const make = (validateResponses: boolean) =>
      buildTestApp({
        config: { validateResponses },
        routes: { 'things.create': thingsCreate },
        handlers: { 'things.create': publicHandler({ handle: async () => ({ ok: true, name: 'way too long a name' }) }) },
      })
    const req = { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } }
    expect((await make(false).request('/api/v1/things', req)).status).toBe(201)
    expect((await make(true).request('/api/v1/things', req)).status).toBe(500)
  })

  test('WithStatus answers another status with a body that still passes the schema', async () => {
    const t = buildTestApp({
      routes: { 'things.create': thingsCreate },
      handlers: { 'things.create': publicHandler({ handle: async () => new WithStatus(202, { ok: true, name: 'later' }) }) },
    })
    const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(202)
  })

  test('JsonText goes out as it is; where answers are checked it is read and has to pass the schema as well', async () => {
    const answer = async (json: string, validateResponses: boolean) => {
      const t = buildTestApp({
        config: { validateResponses },
        routes: { 'things.create': thingsCreate },
        handlers: { 'things.create': publicHandler({ handle: async () => new JsonText<{ ok: true; name: string }>(json) }) },
      })
      const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
      return { status: res.status, type: res.headers.get('content-type'), text: await res.text() }
    }
    const kept = '{"name": "a", "ok":true}'
    const sent = { status: 201, type: 'application/json; charset=utf-8', text: kept }
    expect([await answer(kept, false), await answer(kept, true)]).toEqual([sent, sent])
    // half of an emoji, as `JSON.stringify` writes it, is no text for a database or a browser
    expect((await answer('{"ok":true,"name":"a\\ud83d"}', true)).text).not.toContain('ud83d')
    const wrong = '{"ok":true,"name":"way too long a name"}'
    expect([(await answer(wrong, false)).status, (await answer(wrong, true)).status, (await answer('{', true)).status]).toEqual([201, 500, 500])
  })

  test('a session route answers 401 to an anonymous caller', async () => {
    const t = buildTestApp({ routes: { 'things.update': sessionWrite }, handlers: { 'things.update': sessionHandler({ audit: 'org.updated' }) } })
    const res = await t.request('/api/v1/session-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(401)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthenticated')
  })

  test('authorization: deny answers 403 and is audited as denied; not_found answers 404; allow runs the handler and is audited', async () => {
    const events: AuditEvent[] = []
    const decision = { value: 'deny' as 'allow' | 'deny' | 'not_found' }
    const t = buildTestApp({
      routes: { 'things.update': sessionWrite },
      handlers: {
        'things.update': sessionHandler({
          audit: 'org.updated',
          authz: async () => decision.value,
          handle: async (ctx) => {
            ctx.audit.target = { thing_id: 't1' }
            return { ok: true }
          },
        }),
      },
      deps: {
        audit: { record: (e) => void events.push(e) },
        authenticator: { authenticate: async () => ({ kind: 'user', userId: 'u1', sessionId: 's1' }) as never },
      },
    })
    const send = () => t.request('/api/v1/session-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect((await send()).status).toBe(403)
    decision.value = 'not_found'
    expect((await send()).status).toBe(404)
    decision.value = 'allow'
    expect((await send()).status).toBe(200)
    expect(events.map((e) => e.outcome)).toEqual(['denied', 'success'])
    expect(events[1]?.target).toEqual({ thing_id: 't1' })
    expect(events[1]?.action).toBe('org.updated')
  })

  test('a handler failure is audited as failure', async () => {
    const events: AuditEvent[] = []
    const t = buildTestApp({
      routes: { 'things.update': sessionWrite },
      handlers: {
        'things.update': sessionHandler({
          audit: 'org.updated',
          handle: async () => {
            throw new ApiError('conflict')
          },
        }),
      },
      deps: { audit: { record: (e) => void events.push(e) }, authenticator: { authenticate: async () => ({ kind: 'user', userId: 'u1', sessionId: 's1' }) as never } },
    })
    await t.request('/api/v1/session-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(events.map((e) => [e.outcome, e.status])).toEqual([['failure', 409]])
  })
})

describe('request timeout', () => {
  test('a handler that waits 1 s answers 503 unavailable in under 400 ms with a request_timeout line and its signal aborted', async () => {
    let signal: AbortSignal | undefined
    const t = buildTestApp({
      config: { requestTimeoutMs: 200 },
      routes: { 'things.create': thingsCreate },
      handlers: {
        'things.create': publicHandler({
          handle: async (ctx) => {
            signal = ctx.signal
            await Bun.sleep(1000)
            return { ok: true, name: 'late' }
          },
        }),
      },
    })
    const started = performance.now()
    const res = await t.request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    const elapsed = performance.now() - started
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unavailable')
    expect(elapsed).toBeLessThan(400)
    expect(signal?.aborted).toBe(true)
    expect(t.logs().some((l) => l.event === 'request_timeout' && l.route === 'things.create')).toBe(true)
  })

  test('a route with answerSeconds: 2 is not cut at 200 ms, and more than 110 s is refused at the start', async () => {
    const wakes = (answerSeconds: number) =>
      buildTestApp({
        config: { requestTimeoutMs: 200 },
        routes: { 'things.create': { ...thingsCreate, answerSeconds } },
        handlers: {
          'things.create': publicHandler({
            handle: async () => {
              await Bun.sleep(500)
              return { ok: true, name: 'awake' }
            },
          }),
        },
      })
    const res = await wakes(2).request('/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(201)
    expect(() => wakes(111)).toThrow('answerSeconds must be a whole number from 1 to 110')
  })

  test('a route with more time than the others keeps its connection for as long, and the others keep to the usual silence', async () => {
    const silence = async (answerSeconds?: number): Promise<number[]> => {
      const allowed: number[] = []
      const t = buildTestApp({
        config: { requestTimeoutMs: 30_000 },
        routes: { 'things.create': { ...thingsCreate, ...(answerSeconds !== undefined && { answerSeconds }) } },
        handlers: { 'things.create': publicHandler({ handle: async () => ({ ok: true, name: 'there' }) }) },
      })
      const asks = new Request('http://localhost:8080/api/v1/things', { method: 'POST', body: '{"name":"a"}', headers: { 'Content-Type': 'application/json' } })
      const res = await t.publicApp.app.fetch(asks, { socketIp: '127.0.0.1', allowSilence: (seconds: number) => void allowed.push(seconds) })
      expect(res.status).toBe(201)
      return allowed
    }
    expect(await silence(110)).toEqual([120])
    expect(await silence(50)).toEqual([60])
    // it ends before the server would close
    expect([await silence(30), await silence(5), await silence()]).toEqual([[], [], []])
  })

  test('a rawBody route with timeoutSeconds: 2 is not cut at 200 ms', async () => {
    const upload = defineRoute({
      id: 'things.upload',
      method: 'PUT',
      path: '/api/v1/upload',
      response: z.strictObject({ bytes: z.number() }),
      auth: 'public',
      scope: 'none',
      rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 2 },
    })
    const t = buildTestApp({
      config: { requestTimeoutMs: 200 },
      routes: { 'things.upload': upload },
      handlers: {
        'things.upload': publicHandler({
          handle: async (_ctx, input) => {
            await Bun.sleep(500)
            const bytes = await new Response(input.bodyStream).arrayBuffer()
            return { bytes: bytes.byteLength }
          },
        }),
      },
    })
    const res = await t.request('/api/v1/upload', { method: 'PUT', body: new Uint8Array(100), headers: { 'Content-Type': 'application/octet-stream' } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bytes: 100 })
    const wrongType = await t.request('/api/v1/upload', { method: 'PUT', body: '{}', headers: { 'Content-Type': 'application/json' } })
    expect(wrongType.status).toBe(415)
  })
})

test('a file is offered under its whole name: no folder in it, any script, and a name that is broken in the middle of a character', async () => {
  const file = defineRoute({ id: 'things.file', method: 'GET', path: '/api/v1/file', query: z.strictObject({ n: z.coerce.number() }), response: { kind: 'stream', contentTypes: ['text/csv'] }, auth: 'public', scope: 'none' })
  const names = ['AC/DC \\ orders.csv', 'عربة 登录 „ü“ \"x\" (2).csv', `cut ${'😀'.slice(0, 1)}.csv`]
  const t = buildTestApp({ routes: { 'things.file': file }, handlers: { 'things.file': publicHandler({ handle: async (_ctx, input) => ({ body: 'a', contentType: 'text/csv; charset=utf-8', fileName: names[(input as { query: { n: number } }).query.n]! }) }) } })
  const offered = await Promise.all(names.map(async (_, n) => {
    const res = await t.request(`/api/v1/file?n=${n}`)
    return [res.status, decodeURIComponent(/^attachment; filename\*=UTF-8''([^"/\\ ]+)$/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'none')]
  }))
  expect(offered).toEqual([[200, 'AC-DC - orders.csv'], [200, names[1]!], [200, 'cut \uFFFD.csv']])
})

describe('raw bodies', () => {
  const upload = (auth: 'public' | 'session') =>
    defineRoute({
      id: 'things.upload',
      method: 'PUT',
      path: '/api/v1/upload',
      response: z.strictObject({ bytes: z.number() }),
      auth,
      scope: auth === 'public' ? 'none' : 'user',
      maxBodyBytes: 1000,
      rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 2 },
    })
  /** A chunked body of `pieces` × 100 bytes that notes when its last piece was taken. */
  const source = (pieces: number) => {
    const seen = { lastPulledAt: 0 }
    let left = pieces
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (left-- === 0) {
          seen.lastPulledAt = performance.now()
          controller.close()
        } else controller.enqueue(new Uint8Array(100))
      },
    })
    return { body, seen }
  }
  const put = (t: ReturnType<typeof buildTestApp>, body: ReadableStream<Uint8Array>) =>
    t.request('/api/v1/upload', { method: 'PUT', body, headers: { 'Content-Type': 'application/octet-stream' }, duplex: 'half' } as RequestInit)

  test('the body is read from the start of the request, before the handler reads it, and arrives whole', async () => {
    let handlerReadAt = 0
    const t = buildTestApp({
      routes: { 'things.upload': upload('public') },
      handlers: {
        'things.upload': publicHandler({
          handle: async (_ctx, input) => {
            await Bun.sleep(150)
            handlerReadAt = performance.now()
            const bytes = await new Response(input.bodyStream).arrayBuffer()
            return { bytes: bytes.byteLength }
          },
        }),
      },
    })
    const { body, seen } = source(7)
    const res = await put(t, body)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bytes: 700 })
    expect(seen.lastPulledAt).toBeGreaterThan(0)
    expect(seen.lastPulledAt).toBeLessThan(handlerReadAt)
  })

  test('a chunked body past the limit is still refused with 413, and a refused request drops what was read', async () => {
    const t = buildTestApp({
      routes: { 'things.upload': upload('public') },
      handlers: {
        'things.upload': publicHandler({
          handle: async (_ctx, input) => ({ bytes: (await new Response(input.bodyStream).arrayBuffer()).byteLength }),
        }),
      },
    })
    const over = await put(t, source(11).body)
    expect(over.status).toBe(413)
    expect(((await over.json()) as { error: { code: string } }).error.code).toBe('payload_too_large')

    const guarded = buildTestApp({
      routes: { 'things.upload': upload('session') },
      handlers: { 'things.upload': sessionHandler({ audit: { none: 'a test route' }, handle: async () => ({ bytes: 0 }) }) },
    })
    const { body, seen } = source(5)
    const refused = await put(guarded, body)
    expect(refused.status).toBe(401)
    await Bun.sleep(10)
    expect(seen.lastPulledAt).toBeGreaterThan(0)
  })
})

describe('redirects', () => {
  const redirect = defineRoute({
    id: 'auth.callback',
    method: 'GET',
    path: '/api/v1/go',
    query: z.strictObject({ to: z.string().max(200) }),
    response: { kind: 'redirect' },
    auth: 'public',
    scope: 'none',
  })
  const t = () =>
    buildTestApp({
      routes: { 'auth.callback': redirect },
      handlers: {
        'auth.callback': publicHandler({
          audit: null,
          redirectOrigins: () => ['https://idp.example.com'],
          handle: async (_ctx, input) => ({ location: (input.query as { to: string }).to }),
        }),
      },
    })

  test('answers 302 for a local path and for an origin listed in redirectOrigins', async () => {
    const app = t()
    for (const to of ['/o/acme/agents', 'https://idp.example.com/authorize?x=1', 'http://localhost:8080/o/acme']) {
      const res = await app.request(`/api/v1/go?to=${encodeURIComponent(to)}`)
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe(to)
    }
  })

  test('answers 500 with a redirect_blocked line for other targets, without logging the URL', async () => {
    const app = t()
    for (const to of ['https://evil.example/x', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', 'https://user@idp.example.com/', 'http://idp.example.com/']) {
      const res = await app.request(`/api/v1/go?to=${encodeURIComponent(to)}`)
      expect(res.status).toBe(500)
    }
    const blocked = app.logs().filter((l) => l.event === 'redirect_blocked')
    expect(blocked.length).toBe(7)
    expect(blocked.every((l) => l.route === 'auth.callback')).toBe(true)
    expect(app.lines.join('\n')).not.toContain('evil.example')
  })

  test('isAllowedRedirect: http only outside production', () => {
    const origins = new Set(['http://localhost:8080'])
    expect(isAllowedRedirect('http://localhost:8080/x', origins, 'development')).toBe(true)
    expect(isAllowedRedirect('http://localhost:8080/x', origins, 'production')).toBe(false)
    expect(isAllowedRedirect('', origins, 'test')).toBe(false)
    expect(isAllowedRedirect('/'.padEnd(5000, 'a'), origins, 'test')).toBe(false)
  })
})

describe('dynamicRedirect: one more origin per answer, read by the handler (PLT-18)', () => {
  const go = defineRoute({ id: 'things.go', method: 'GET', path: '/api/v1/go', query: z.strictObject({ to: z.string(), allow: z.string().optional() }), response: { kind: 'redirect' }, status: 302, auth: 'public', scope: 'user' })
  const handler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
    ({
      authz: { public: 'test' },
      rateLimit: { key: 'ip', limit: 100, windowSeconds: 60 },
      audit: null,
      dynamicRedirect: { reason: "an organisation's identity provider" },
      handle: async (_ctx: unknown, input: { query: { to: string; allow?: string } }) => ({ location: input.query.to, ...(input.query.allow ? { allowOrigin: input.query.allow } : {}) }),
      ...overrides,
    }) as HandlerDef
  const t = (h: HandlerDef = handler()) => buildTestApp({ routes: { 'things.go': go }, handlers: { 'things.go': h } })
  const at = (to: string, allow?: string) => `/api/v1/go?to=${encodeURIComponent(to)}${allow ? `&allow=${encodeURIComponent(allow)}` : ''}`

  test('the named origin is allowed for that answer only, with the other rules', async () => {
    const app = t()
    expect((await app.request(at('https://idp.acme.test/authorize?x=1', 'https://idp.acme.test/issuer'))).headers.get('location')).toBe('https://idp.acme.test/authorize?x=1')
    expect((await app.request(at('https://idp.acme.test/authorize'))).status).toBe(500)
    expect((await app.request(at('https://evil.example/x', 'https://idp.acme.test'))).status).toBe(500)
    expect((await app.request(at('https://user@idp.acme.test/', 'https://idp.acme.test'))).status).toBe(500)
    expect((await app.request(at('/local', 'not a url'))).status).toBe(302)
  })

  test('without dynamicRedirect allowOrigin is ignored; startup refuses it on other routes and without a reason', async () => {
    const { dynamicRedirect: _, ...plain } = handler()
    expect((await t(plain as HandlerDef).request(at('https://idp.acme.test/a', 'https://idp.acme.test'))).status).toBe(500)
    const json = defineRoute({ id: 'things.json', method: 'GET', path: '/api/v1/json', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'user' })
    expect(bindError({ 'things.json': json }, { 'things.json': handler() }).message).toContain('dynamicRedirect is only for redirect routes')
    expect(bindError({ 'things.go': go }, { 'things.go': handler({ dynamicRedirect: { reason: '' } }) }).message).toContain('needs a reason')
    const { logs } = bind({ 'things.go': go }, { 'things.go': handler() })
    expect(logs().find((l) => l.event === 'route_bound')?.dynamic_redirect).toBe("an organisation's identity provider")
  })
})

describe('registeredRedirect: back to a URI the caller registered (HND-06)', () => {
  const go = defineRoute({ id: 'things.go', method: 'GET', path: '/api/v1/go', query: z.strictObject({ to: z.string(), target: z.string().optional() }), response: { kind: 'redirect' }, status: 302, auth: 'public', scope: 'none' })
  const handler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
    ({
      authz: { public: 'test' },
      rateLimit: { key: 'ip', limit: 100, windowSeconds: 60 },
      audit: null,
      registeredRedirect: { reason: "an OAuth client's redirect URI" },
      handle: async (_ctx: unknown, input: { query: { to: string; target?: string } }) => ({ location: input.query.to, ...(input.query.target ? { allowTarget: input.query.target } : {}) }),
      ...overrides,
    }) as HandlerDef
  const t = (h: HandlerDef = handler()) => buildTestApp({ routes: { 'things.go': go }, handlers: { 'things.go': h } })
  const at = (to: string, target?: string) => `/api/v1/go?to=${encodeURIComponent(to)}${target ? `&target=${encodeURIComponent(target)}` : ''}`

  test('the target itself, or with query parameters added, whatever its scheme (loopback http, private-use)', async () => {
    const app = t()
    for (const [to, target] of [
      ['http://localhost:6477/callback?error=access_denied&state=s', 'http://localhost:6477/callback'],
      ['http://127.0.0.1:9/cb?code=x', 'http://127.0.0.1:9/cb'],
      ['com.example.app:/cb?error=invalid_scope', 'com.example.app:/cb'],
      ['https://client.example.com/cb?tenant=1&error=x', 'https://client.example.com/cb?tenant=1'],
      ['https://client.example.com/cb', 'https://client.example.com/cb'],
    ]) {
      const res = await app.request(at(to!, target))
      expect([to, res.status]).toEqual([to, 302])
      expect(res.headers.get('location')).toBe(to!)
    }
  })

  test('anything else is refused', async () => {
    const app = t()
    for (const [to, target] of [
      ['https://evil.example/cb?code=x', 'https://client.example.com/cb'],
      ['https://client.example.com/cb2?code=x', 'https://client.example.com/cb'],
      ['https://client.example.com/cb/x?code=x', 'https://client.example.com/cb'],
      ['https://client.example.com/cb?code=x#frag', 'https://client.example.com/cb'],
      ['javascript:alert(1)?x=1', 'javascript:alert(1)'],
      ['data:text/html,hi?x', 'data:text/html,hi'],
      ['https://user@client.example.com/cb?x=1', 'https://user@client.example.com/cb'],
      ['http://localhost:6477/callback?x=1', undefined],
    ]) {
      expect([to, (await app.request(at(to!, target))).status]).toEqual([to, 500])
    }
  })

  test('isRegisteredRedirect refuses control characters, backslashes and spaces on either side', () => {
    expect(isRegisteredRedirect('http://localhost/cb?x=1', 'http://localhost/cb')).toBe(true)
    expect(isRegisteredRedirect('http://localhost/cb?x=\u0000', 'http://localhost/cb')).toBe(false)
    expect(isRegisteredRedirect('http://localhost/cb?x=a b', 'http://localhost/cb')).toBe(false)
    expect(isRegisteredRedirect('http://localhost/cb\\?x', 'http://localhost/cb\\')).toBe(false)
    expect(isRegisteredRedirect('not a uri?x', 'not a uri')).toBe(false)
    expect(isRegisteredRedirect(undefined, 'http://localhost/cb')).toBe(false)
  })

  test('without registeredRedirect allowTarget is ignored; startup refuses it on other routes and without a reason', async () => {
    const { registeredRedirect: _, ...plain } = handler()
    expect((await t(plain as HandlerDef).request(at('http://localhost:6477/cb?x=1', 'http://localhost:6477/cb'))).status).toBe(500)
    const json = defineRoute({ id: 'things.json', method: 'GET', path: '/api/v1/json', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'user' })
    expect(bindError({ 'things.json': json }, { 'things.json': handler() }).message).toContain('registeredRedirect is only for redirect routes')
    expect(bindError({ 'things.go': go }, { 'things.go': handler({ registeredRedirect: { reason: '' } }) }).message).toContain('needs a reason')
    const { logs } = bind({ 'things.go': go }, { 'things.go': handler() })
    expect(logs().find((l) => l.event === 'route_bound')?.registered_redirect).toBe("an OAuth client's redirect URI")
  })
})

describe('oauth routes: an OAuth access token holding one of the route\'s OAuth scopes (HND-06)', () => {
  const tool = (over: Record<string, unknown> = {}) =>
    defineRoute({ id: 'things.tool', method: 'GET', path: '/mcp/things', response: z.strictObject({ who: z.string() }), auth: 'oauth', scope: 'user', scopes: ['specs:read'], ...over } as never)
  const handler: HandlerDef = { authz: allow, rateLimit: { key: 'user', limit: 10, windowSeconds: 60 }, audit: null, handle: async (ctx: { principal: { kind: string } }) => ({ who: ctx.principal.kind }) } as never
  const token = newCredential('access')
  /** The deps of an app whose OAuth verifier takes `token` with `scopes`. */
  const oauthAs = (scopes: string[]) => {
    const verifier: OAuthVerifier = {
      verifyAccessToken: async () => null,
      check: async (raw) =>
        raw === token
          ? { principal: { kind: 'oauth', userId: 'u1', clientId: 'c1', clientName: 'C', grantId: 'g1', scopes: scopes as never, resource: 'http://localhost:8080/mcp', expiresAt: 2_000_000_000 }, outcome: 'ok' }
          : { principal: null, outcome: 'unknown' },
    }
    return { oauth: { metrics: createOAuthMetrics(new MetricsRegistry()), verifier } }
  }

  test('a token with one of the scopes passes; one without answers 403 with insufficient_scope; no token 401', async () => {
    const app = (scopes: string[]) => buildTestApp({ routes: { 'things.tool': tool() }, handlers: { 'things.tool': handler }, deps: oauthAs(scopes) })
    const bearer = { headers: { authorization: `Bearer ${token}` } }
    const ok = await app(['specs:read', 'specs:write']).request('/mcp/things', bearer)
    expect([ok.status, await ok.json()]).toEqual([200, { who: 'oauth' }])
    const narrow = await app(['specs:write']).request('/mcp/things', bearer)
    expect([narrow.status, narrow.headers.get('www-authenticate')]).toEqual([403, 'Bearer error="insufficient_scope", scope="specs:read"'])
    expect((await app(['specs:read']).request('/mcp/things')).status).toBe(401)
  })

  test('startup refuses an oauth route without scopes or with an API token scope; a session_or_token route may list OAuth scopes', () => {
    expect(bindError({ 'things.tool': tool({ scopes: undefined }) }, { 'things.tool': handler }).message).toContain('is an oauth route without scopes')
    expect(bindError({ 'things.tool': tool({ scopes: ['org:read'] }) }, { 'things.tool': handler }).message).toContain('scope "org:read" is not an OAuth scope of')
    expect(bindError({ 'things.tool': tool({ auth: 'session', scopes: ['specs:read'] }) }, { 'things.tool': handler }).message).toContain('only session_or_token and oauth routes take tokens')
    expect(() => bind({ 'things.tool': tool({ auth: 'session_or_token', path: '/api/v1/things', scopes: ['org:read', 'specs:read'] }) }, { 'things.tool': handler })).not.toThrow()
    expect(bindError({ 'things.tool': tool({ auth: 'session_or_token', path: '/api/v1/things', scopes: ['specs:nothing'] }) }, { 'things.tool': handler }).message).toContain('scope "specs:nothing" is not in')
  })
})

describe('signedOut: a session redirect that takes a caller without a session (WEB-16)', () => {
  const back = defineRoute({
    id: 'things.back',
    method: 'GET',
    path: '/api/v1/back',
    response: { kind: 'redirect' },
    status: 303,
    auth: 'session',
    scope: 'user',
  })
  const handler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
    ({
      authz: allow,
      rateLimit: { key: 'user', limit: 10, windowSeconds: 60 },
      audit: null,
      signedOut: { handler: 'a navigation back from another site' },
      handle: async (ctx: { principal: { kind: string } }) => ({ location: `/done?who=${ctx.principal.kind}` }),
      ...overrides,
    }) as HandlerDef
  /** x-test-user signs in; x-test-refuse is a session cookie the authenticator refuses (401, cookie cleared). */
  const authenticator = {
    async authenticate(input: Parameters<typeof testUserAuthenticator.authenticate>[0]) {
      if (input.request.headers.get('x-test-refuse')) throw new ApiError('unauthenticated', undefined, { headers: { 'Set-Cookie': 'sid=; Max-Age=0; Path=/' } })
      return testUserAuthenticator.authenticate(input)
    },
  }
  const t = (h: HandlerDef = handler()) => buildTestApp({ routes: { 'things.back': back }, handlers: { 'things.back': h }, deps: { authenticator } })

  test('startup refuses it on a route that is not a session GET redirect, and without a reason', () => {
    const json = defineRoute({ id: 'things.json', method: 'GET', path: '/api/v1/json', response: z.strictObject({ ok: z.boolean() }), auth: 'session', scope: 'user' })
    expect(bindError({ 'things.json': json }, { 'things.json': handler() }).message).toContain('signedOut is only for')
    const pub = defineRoute({ ...back, id: 'things.pub', path: '/api/v1/pub', auth: 'public' })
    expect(bindError({ 'things.pub': pub }, { 'things.pub': handler({ authz: { public: 'test' } }) }).message).toContain('signedOut is only for')
    expect(bindError({ 'things.back': back }, { 'things.back': handler({ signedOut: { handler: ' ' } }) }).message).toContain('needs a reason')
    const { logs } = bind({ 'things.back': back }, { 'things.back': handler() })
    expect(logs().find((l) => l.event === 'route_bound')?.signed_out).toBe('handler: a navigation back from another site')
  })

  test('no session and a refused session reach the handler as anonymous (the refused cookie cleared); a person as themselves', async () => {
    const app = t()
    const none = await app.request('/api/v1/back')
    expect([none.status, none.headers.get('location'), none.headers.get('set-cookie')]).toEqual([303, '/done?who=anonymous', null])
    const refused = await app.request('/api/v1/back', { headers: { 'x-test-refuse': '1' } })
    expect([refused.status, refused.headers.get('location'), refused.headers.get('set-cookie')]).toEqual([303, '/done?who=anonymous', 'sid=; Max-Age=0; Path=/'])
    const person = await app.request('/api/v1/back', { headers: { 'x-test-user': 'u1' } })
    expect([person.status, person.headers.get('location')]).toEqual([303, '/done?who=user'])
  })

  test('without signedOut the same route answers 401 to both', async () => {
    const { signedOut: _, ...plain } = handler()
    const app = t(plain as HandlerDef)
    expect((await app.request('/api/v1/back')).status).toBe(401)
    const refused = await app.request('/api/v1/back', { headers: { 'x-test-refuse': '1' } })
    expect([refused.status, refused.headers.get('set-cookie')]).toEqual([401, 'sid=; Max-Age=0; Path=/'])
  })
})

describe('not found and method not allowed', () => {
  test('GET /api/v1/nope answers 404 not_found; POST /healthz answers 405 method_not_allowed; both with the security headers', async () => {
    const t = buildTestApp()
    const nope = await t.request('/api/v1/nope')
    expect(nope.status).toBe(404)
    const body = (await nope.json()) as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('not_found')
    expect(typeof body.error.message).toBe('string')
    expect(body.error.requestId).toBe(nope.headers.get('x-request-id') as string)
    const post = await t.request('/healthz', { method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET, HEAD')
    expect(((await post.json()) as { error: { code: string } }).error.code).toBe('method_not_allowed')
    for (const res of [nope, post]) {
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
      expect(res.headers.get('referrer-policy')).toBe('no-referrer')
      expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    }
  })

  test('a trailing slash or a different case is not the same route', async () => {
    const t = buildTestApp()
    expect((await t.request('/healthz/')).status).toBe(404)
    expect((await t.request('/HEALTHZ')).status).toBe(404)
  })

  test('HEAD on a GET route answers without a body', async () => {
    const res = await buildTestApp().request('/healthz', { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('')
  })
})

describe('organisation routes (PLT-04)', () => {
  const ORG = '01934f5e-7a1b-7c3d-8e9f-00000000000a'
  const ALICE = '01934f5e-7a1b-7c3d-8e9f-0000000a11ce'
  const BOB = '01934f5e-7a1b-7c3d-8e9f-000000000b0b'
  const orgGet = defineRoute({
    id: 'things.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/things/:thingId',
    params: z.strictObject({ orgId: z.uuid(), thingId: z.string().max(10) }),
    response: z.strictObject({ role: z.string(), org: z.string(), thing: z.string() }),
    auth: 'session',
    scope: 'org',
  })
  const orgPost = defineRoute({
    id: 'things.rename',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/things/:thingId/rename',
    params: z.strictObject({ orgId: z.uuid(), thingId: z.string().max(10) }),
    body: z.strictObject({ self: z.boolean().optional(), refuse: z.boolean().optional() }),
    response: z.strictObject({ ok: z.boolean() }),
    auth: 'session',
    scope: 'org',
  })
  const rl = { key: 'user', limit: 1000, windowSeconds: 60 } as const
  const orgHandler = (overrides: Partial<HandlerDef> = {}): HandlerDef =>
    ({
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: rl,
      audit: null,
      handle: async (ctx: { org?: { standing: { role: string }; orgId: string } }, input: { params: { thingId: string } }) => ({ role: ctx.org?.standing.role, org: ctx.org?.orgId, thing: input.params.thingId }),
      ...overrides,
    }) as HandlerDef

  test('startup refuses a rule function or { public } on an organisation route', () => {
    for (const authz of [allow, { public: 'x' }, undefined]) {
      const err = bindError({ 'things.get': orgGet }, { 'things.get': orgHandler({ authz: authz as never }) })
      expect(err.message).toContain('things.get')
      expect(err.message).toContain("orgFrom: 'params.orgId'")
    }
  })

  test('startup refuses an unknown action, a bad orgFrom, a bad resource or transaction, and OrgAuthz on a user route', () => {
    const bad = (authz: unknown) => bindError({ 'things.get': orgGet }, { 'things.get': orgHandler({ authz: authz as never }) }).message
    expect(bad({ action: 'things.read', orgFrom: 'params.orgId' })).toContain('"things.read" is not an action')
    expect(bad({ action: 'org.read', orgFrom: 'body.orgId' })).toContain("orgFrom must be 'params.orgId'")
    expect(bad({ action: 'org.read', orgFrom: 'params.orgId', resource: { type: 'workspace' } })).toContain('authz.resource must be a function')
    expect(bad({ action: 'org.read', orgFrom: 'params.orgId', transaction: 'none' })).toContain("authz.transaction must be 'handler' or 'authz-only'")
    const userRoute = defineRoute({ id: 'things.mine', method: 'GET', path: '/api/v1/me/things', response: z.strictObject({}), auth: 'session', scope: 'user' })
    expect(bindError({ 'things.mine': userRoute }, { 'things.mine': orgHandler() }).message).toContain('only for organisation routes')
    // a redirect organisation route cannot share the handler's transaction
    const redirect = defineRoute({ ...orgGet, id: 'things.go', path: '/api/v1/orgs/:orgId/go/:thingId', response: { kind: 'redirect' } })
    expect(bindError({ 'things.go': redirect }, { 'things.go': orgHandler() }).message).toContain("needs authz.transaction 'authz-only'")
    // an action computed from the input binds, and the log says so
    const { logs } = bind({ 'things.get': orgGet }, { 'things.get': orgHandler({ authz: { action: () => 'org.read', orgFrom: 'params.orgId' } as never }) })
    expect(logs().find((l) => l.event === 'route_bound' && l.route === 'things.get')?.authz).toBe('action from the input')
    expect(bind({ 'things.get': orgGet }, { 'things.get': orgHandler() }).logs().find((l) => l.route === 'things.get')?.authz).toBe('org.read')
  })

  function orgApp(roles: Record<string, 'owner' | 'admin' | 'editor' | 'viewer'>, handlers: Record<string, HandlerDef>) {
    const authorizer = memoryAuthorizer((orgId, userId) => (orgId === ORG ? (roles[userId] ?? null) : null))
    const audits: AuditEvent[] = []
    const t = buildTestApp({
      routes: { 'things.get': orgGet, 'things.rename': orgPost },
      handlers: { 'things.get': orgHandler(), 'things.rename': orgHandler({ audit: 'org.updated', handle: async () => ({ ok: true }) }), ...handlers },
      deps: { authenticator: testUserAuthenticator, authorizer, audit: { record: (e) => void audits.push(e) } },
    })
    const get = (orgId: string, user?: string) => t.request(`/api/v1/orgs/${orgId}/things/t1`, { headers: user ? { 'x-test-user': user } : {} })
    const post = (orgId: string, user: string, body: unknown = {}) =>
      t.request(`/api/v1/orgs/${orgId}/things/t1/rename`, {
        method: 'POST',
        headers: { 'x-test-user': user, 'content-type': 'application/json', origin: t.config.publicOrigin },
        body: JSON.stringify(body),
      })
    return { t, authorizer, audits, get, post }
  }

  test('a member runs the handler with ctx.org (organisation and role); outsiders get 404, before any handler', async () => {
    let ran = 0
    const { get, authorizer, audits } = orgApp({ [ALICE]: 'viewer' }, {
      'things.get': orgHandler({
        handle: async (ctx: { org?: { standing: { role: string }; orgId: string } }) => {
          ran++
          return { role: ctx.org?.standing.role ?? '', org: ctx.org?.orgId ?? '', thing: 't1' }
        },
      } as never),
    })
    const ok = await get(ORG, ALICE)
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ role: 'viewer', org: ORG, thing: 't1' })
    const out = await get(ORG, BOB)
    expect(out.status).toBe(404)
    expect(((await out.json()) as { error: { code: string } }).error.code).toBe('not_found')
    const other = await get('01934f5e-7a1b-7c3d-8e9f-0000000000ff', ALICE)
    expect(other.status).toBe(404)
    expect(ran).toBe(1)
    expect(authorizer.decisions.map((d) => [d.action, d.decision.allow])).toEqual([
      ['org.read', true],
      ['org.read', false],
      ['org.read', false],
    ])
    // the refusals are audited as authz.denied with the action and reason
    const denied = audits.filter((a) => a.action === 'authz.denied')
    expect(denied).toHaveLength(2)
    expect(denied[0]).toMatchObject({ outcome: 'denied', details: { action: 'org.read', reason: 'not_member' } })
    // signed out is 401, not 404
    expect((await get(ORG)).status).toBe(401)
  })

  test("a role without the action gets 403; the action can depend on the input; a handler's AuthzRefusal is a denial", async () => {
    const { post, audits } = orgApp(
      { [ALICE]: 'viewer', [BOB]: 'admin' },
      {
        'things.rename': orgHandler({
          authz: { action: (input: { body: { self?: boolean } }) => (input.body.self ? 'member.leave' : 'member.remove'), orgFrom: 'params.orgId' },
          audit: 'org.updated',
          handle: async (_ctx: unknown, input: { body: { refuse?: boolean } }) => {
            if (input.body.refuse) throw new AuthzRefusal('member.remove', 'owner_protected', 'forbidden', { target: { user_id: ALICE } })
            return { ok: true }
          },
        } as never),
      },
    )
    expect((await post(ORG, ALICE, {})).status).toBe(403)
    expect((await post(ORG, ALICE, { self: true })).status).toBe(200)
    expect((await post(ORG, BOB, {})).status).toBe(200)
    const refused = await post(ORG, BOB, { refuse: true })
    expect(refused.status).toBe(403)
    const denied = audits.filter((a) => a.action === 'authz.denied')
    expect(denied.map((d) => (d.details as { reason: string }).reason)).toEqual(['role', 'owner_protected'])
    expect(denied[1]?.target).toMatchObject({ org_id: ORG, user_id: ALICE })
    expect(audits.filter((a) => a.action === 'org.updated' && a.outcome === 'success')).toHaveLength(2)
  })
})

describe('feature flag gates (OPS-16)', () => {
  const ORG = '01934f5e-7a1b-7c3d-8e9f-00000000000a'
  const OTHER = '01934f5e-7a1b-7c3d-8e9f-00000000000b'
  const ALICE = '01934f5e-7a1b-7c3d-8e9f-0000000a11ce'
  // A route id the registry gates (specs.enabled gates every route id starting `specs.`)
  const gatedGet = defineRoute({
    id: 'specs.projects.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/gated',
    params: z.strictObject({ orgId: z.uuid() }),
    response: z.strictObject({ ok: z.boolean() }),
    auth: 'session',
    scope: 'org',
  })

  async function gatedApp(rules: Record<string, unknown>) {
    const { logger } = createCapturingLogger()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries(rules))), logger })
    await flags.refresh()
    let ran = 0
    const authorizer = memoryAuthorizer((orgId, userId) => (userId === ALICE && (orgId === ORG || orgId === OTHER) ? 'viewer' : null))
    const t = buildTestApp({
      routes: { 'specs.projects.list': gatedGet },
      handlers: {
        'specs.projects.list': {
          authz: { action: 'org.read', orgFrom: 'params.orgId' },
          rateLimit: { key: 'user', limit: 1000, windowSeconds: 60 },
          audit: null,
          handle: async () => {
            ran++
            return { ok: true }
          },
        },
      },
      deps: { authenticator: testUserAuthenticator, authorizer, flags },
    })
    const get = (orgId: string, user = ALICE) => t.request(`/api/v1/orgs/${orgId}/gated`, { headers: { 'x-test-user': user } })
    return { t, get, ran: () => ran }
  }

  test('off for the organisation: 403 feature_disabled naming the flag, the handler never runs; another organisation is served', async () => {
    const { t, get, ran } = await gatedApp({ 'specs.enabled': { enabled: true, denyOrgs: [ORG] } })
    const res = await get(ORG)
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: { code: string; details: unknown; message: string } }
    expect(body.error.code).toBe('feature_disabled')
    expect(body.error.details).toEqual({ flag: 'specs.enabled' })
    expect(ran()).toBe(0)
    expect(t.logs().find((l) => l.event === 'feature_disabled')).toMatchObject({ route: 'specs.projects.list', flag: 'specs.enabled', org_id: ORG })
    expect((await get(OTHER)).status).toBe(200)
    expect(ran()).toBe(1)
  })

  test('membership is checked first: someone outside the organisation still gets 404, so the flag reveals nothing', async () => {
    const { get, ran } = await gatedApp({ 'specs.enabled': { enabled: false } })
    expect((await get(ORG, '01934f5e-7a1b-7c3d-8e9f-0000000000b0')).status).toBe(404)
    expect((await get(ORG)).status).toBe(403)
    expect(ran()).toBe(0)
  })

  test('no stored rules: the kill switch is on and the route is served', async () => {
    const { get, ran } = await gatedApp({})
    expect((await get(ORG)).status).toBe(200)
    expect(ran()).toBe(1)
  })
})
