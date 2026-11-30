import { describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { allow, sessionWrite } from '../../../test/helpers/routes.ts'
import type { HandlerDef } from '../bind-routes.ts'
import { constantTimeEqual, type CsrfVerifier } from './csrf.ts'

const user = { authenticate: async () => ({ kind: 'user', userId: 'u1', sessionId: 's1' }) as never }
// PLT-14's token check, accepting every token: what is tested here is what comes after authentication.
const apiTokens = {
  authenticateApiToken: async () => ({
    ok: true as const,
    principal: { kind: 'api_token' as const, tokenId: 't1', orgId: 'o1', tokenKind: 'personal' as const, userId: 'u1', scopes: ['org:read'], serviceRole: null },
  }),
}
const verifier: CsrfVerifier = { verify: async ({ token }) => constantTimeEqual(token, 'good-token') }

function app(authenticator = user) {
  let calls = 0
  const t = buildTestApp({
    config: { allowedOrigins: ['http://localhost:8080', 'http://localhost:5180'] },
    routes: { 'things.update': sessionWrite },
    handlers: {
      'things.update': {
        authz: allow,
        rateLimit: { key: 'user', limit: 1000, windowSeconds: 60 },
        audit: 'org.updated',
        handle: async () => {
          calls++
          return { ok: true }
        },
      } as HandlerDef,
    },
    deps: { authenticator, csrfVerifier: verifier },
  })
  return { t, calls: () => calls }
}

function send(t: ReturnType<typeof app>['t'], headers: Record<string, string>, method = 'POST') {
  return t.request('/api/v1/session-things', { method, body: '{"value":"a"}', headers: { 'Content-Type': 'application/json', ...headers } })
}

async function code(res: Response): Promise<string> {
  return ((await res.json()) as { error?: { code: string } }).error?.code ?? 'ok'
}

describe('Origin and CSRF checks', () => {
  test('a cookie-carrying POST with Origin: https://evil.example answers 403 csrf_invalid and the handler never runs', async () => {
    const { t, calls } = app()
    const res = await send(t, { Cookie: 'sid=1', Origin: 'https://evil.example', 'X-CSRF-Token': 'good-token' })
    expect(res.status).toBe(403)
    expect(await code(res)).toBe('csrf_invalid')
    expect(calls()).toBe(0)
    expect(t.logs().some((l) => l.event === 'csrf_refused' && l.reason === 'origin_not_allowed')).toBe(true)
  })

  test('without Origin: Sec-Fetch-Site cross-site, same-site, none or missing answer 403; same-origin passes', async () => {
    const { t } = app()
    for (const site of ['cross-site', 'same-site', 'none']) {
      const res = await send(t, { Cookie: 'sid=1', 'Sec-Fetch-Site': site, 'X-CSRF-Token': 'good-token' })
      expect(res.status).toBe(403)
      expect(await code(res)).toBe('csrf_invalid')
    }
    expect((await send(t, { Cookie: 'sid=1', 'X-CSRF-Token': 'good-token' })).status).toBe(403)
    expect((await send(t, { Cookie: 'sid=1', 'Sec-Fetch-Site': 'same-origin', 'X-CSRF-Token': 'good-token' })).status).toBe(200)
  })

  test('a cross-site form body (text/plain, urlencoded, multipart) answers 403 csrf_invalid, not 415', async () => {
    const { t, calls } = app()
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const res = await t.request('/api/v1/session-things', { method: 'POST', body: 'name=attacker-org', headers: { Cookie: 'sid=1', Origin: 'http://localhost:5199', 'Content-Type': type } })
      expect(res.status).toBe(403)
      expect(await code(res)).toBe('csrf_invalid')
    }
    expect(calls()).toBe(0)
    // From an allowed origin the same body is still the wrong content type
    const own = await t.request('/api/v1/session-things', { method: 'POST', body: 'name=x', headers: { Cookie: 'sid=1', Origin: 'http://localhost:5180', 'X-CSRF-Token': 'good-token', 'Content-Type': 'text/plain' } })
    expect(own.status).toBe(415)
  })

  test('Origin: null is refused', async () => {
    const { t } = app()
    expect((await send(t, { Cookie: 'sid=1', Origin: 'null', 'X-CSRF-Token': 'good-token' })).status).toBe(403)
  })

  test('an allowed Origin with a wrong, missing, or over-long X-CSRF-Token answers 403', async () => {
    const { t, calls } = app()
    for (const headers of [{ 'X-CSRF-Token': 'wrong' }, {}, { 'X-CSRF-Token': 'good-token-but-longer' }, { 'X-CSRF-Token': 'g'.repeat(600) }] as Record<string, string>[]) {
      const res = await send(t, { Cookie: 'sid=1', Origin: 'http://localhost:5180', ...headers })
      expect(res.status).toBe(403)
      expect(await code(res)).toBe('csrf_invalid')
    }
    expect(calls()).toBe(0)
  })

  test('the allowed origins and the public origin with the right token pass', async () => {
    const { t, calls } = app()
    expect((await send(t, { Cookie: 'sid=1', Origin: 'http://localhost:5180', 'X-CSRF-Token': 'good-token' })).status).toBe(200)
    expect((await send(t, { Cookie: 'sid=1', Origin: 'http://localhost:8080', 'X-CSRF-Token': 'good-token' })).status).toBe(200)
    expect(calls()).toBe(2)
  })

  test('every unsafe method is checked; GET is not', async () => {
    const routes = Object.fromEntries(
      (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((method) => [
        `things.${method.toLowerCase()}`,
        defineRoute({ id: `things.${method.toLowerCase()}`, method, path: '/api/v1/m', response: z.strictObject({ ok: z.boolean() }), auth: 'session', scope: 'user' }),
      ]),
    )
    const handlers = Object.fromEntries(
      Object.keys(routes).map((id) => [
        id,
        { authz: allow, rateLimit: { key: 'user', limit: 100, windowSeconds: 60 }, audit: id === 'things.get' ? null : 'org.updated', handle: async () => ({ ok: true }) } as HandlerDef,
      ]),
    )
    const t = buildTestApp({ routes, handlers, deps: { authenticator: user, csrfVerifier: verifier } })
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await t.request('/api/v1/m', { method, headers: { Cookie: 'sid=1', Origin: 'https://evil.example' } })
      expect([method, res.status]).toEqual([method, 403])
    }
    expect((await t.request('/api/v1/m', { headers: { Cookie: 'sid=1', Origin: 'https://evil.example' } })).status).toBe(200)
  })

  test('requests without a cookie skip the checks (they cannot ride a browser session)', async () => {
    const { t } = app()
    expect((await send(t, { Origin: 'https://evil.example' })).status).toBe(200)
  })

  test('requests authenticated by Authorization: Bearer skip the token check but not the Origin check', async () => {
    const tokenRoute = defineRoute({ ...sessionWrite, id: 'things.tokenUpdate', path: '/api/v1/token-things', auth: 'session_or_token', scope: 'user', scopes: ['org:read'] })
    const t = buildTestApp({
      config: { allowedOrigins: ['http://localhost:8080', 'http://localhost:5180'] },
      routes: { 'things.tokenUpdate': tokenRoute },
      handlers: { 'things.tokenUpdate': { authz: allow, rateLimit: { key: 'token', limit: 100, windowSeconds: 60 }, audit: 'org.updated', handle: async () => ({ ok: true }) } as HandlerDef },
      deps: { apiTokens, csrfVerifier: verifier },
    })
    const go = (headers: Record<string, string>) => t.request('/api/v1/token-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json', ...headers } })
    expect((await go({ Authorization: 'Bearer ngp_x' })).status).toBe(200)
    expect((await go({ Authorization: 'Bearer ngp_x', Cookie: 'sid=1', Origin: 'http://localhost:5180' })).status).toBe(200)
    expect((await go({ Authorization: 'Bearer ngp_x', Cookie: 'sid=1', Origin: 'https://evil.example' })).status).toBe(403)
  })

  test('the default verifier of createDeps (no sessions) accepts no token', async () => {
    const t = buildTestApp({
      routes: { 'things.update': sessionWrite },
      handlers: { 'things.update': { authz: allow, rateLimit: { key: 'ip', limit: 10, windowSeconds: 60 }, audit: 'org.updated', handle: async () => ({ ok: true }) } as HandlerDef },
      deps: { authenticator: user },
    })
    const res = await t.request('/api/v1/session-things', { method: 'POST', body: '{"value":"a"}', headers: { 'Content-Type': 'application/json', Cookie: 'sid=1', Origin: 'http://localhost:8080', 'X-CSRF-Token': 'anything' } })
    expect(res.status).toBe(403)
  })

  test('constantTimeEqual', () => {
    expect(constantTimeEqual('a', 'a')).toBe(true)
    expect(constantTimeEqual('a', 'b')).toBe(false)
    expect(constantTimeEqual('a', 'aa')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(true)
    expect(constantTimeEqual('é', 'é')).toBe(true)
  })
})
