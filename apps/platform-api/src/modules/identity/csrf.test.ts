/**
 * PLT-03 step 8: the CSRF token of a session. Unsafe requests with the session cookie need `X-CSRF-Token` (the value
 * `GET /api/v1/me` gives) besides PLT-01's Origin check. The session store is a fake here; identity.integration.ts
 * runs the same checks against PostgreSQL.
 */
import { describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { allow } from '../../../test/helpers/routes.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import { ANONYMOUS, type Principal } from '../../http/context.ts'
import { cookieNames } from './cookie.ts'
import { newSessionLimits } from './session-expiry.ts'
import { createSessionAuthenticator, sessionCsrfVerifier, sessionOf } from './sessions.ts'
import type { IdentityStore, SessionRow } from './store.ts'
import { csrfTokenFor, randomToken, sha256 } from './tokens.ts'

const NOW = Date.UTC(2026, 10, 29, 12)
const limits = { sessionIdleDays: 7, sessionMaxDays: 30 }

function fakeStore() {
  const sessions = new Map<string, SessionRow>()
  const touches: string[] = []
  const add = (userId: string) => {
    const token = randomToken()
    const row: SessionRow = {
      id: crypto.randomUUID(),
      userId,
      csrfTokenHash: sha256(csrfTokenFor(token)),
      createdAt: new Date(NOW),
      authenticatedAt: new Date(NOW),
      provedAt: null,
      signInWay: null,
      revokedAt: null,
      isReplaced: false,
      lastSeenAt: new Date(NOW),
      userDisabledAt: null,
      userDeletedAt: null,
      identityProviderId: null,
      signInOrgSlug: null,
      ...newSessionLimits(limits, NOW),
    }
    sessions.set(Buffer.from(sha256(token)).toString('hex'), row)
    return { token, row }
  }
  const store = {
    async findSession(hash: Uint8Array) {
      return sessions.get(Buffer.from(hash).toString('hex')) ?? null
    },
    async touchSession(_userId: string, sessionId: string) {
      touches.push(sessionId)
    },
  } as unknown as IdentityStore
  return { store, add, touches }
}

const write = defineRoute({
  id: 'csrf.write',
  method: 'POST',
  path: '/api/v1/csrf-test',
  response: z.strictObject({ userId: z.string() }),
  auth: 'session',
  scope: 'user',
})
const read = defineRoute({
  id: 'csrf.read',
  method: 'GET',
  path: '/api/v1/csrf-test',
  response: z.strictObject({ userId: z.string() }),
  auth: 'session',
  scope: 'user',
})

function app() {
  const fake = fakeStore()
  const t = buildTestApp({
    routes: { [write.id]: write, [read.id]: read },
    deps: {
      now: () => NOW,
      authenticator: createSessionAuthenticator({ store: fake.store, names: cookieNames({ publicUrl: 'http://localhost:8080' }), limits, now: () => NOW }),
      csrfVerifier: sessionCsrfVerifier,
    },
    handlers: {
      [write.id]: { authz: allow, rateLimit: { key: 'user', limit: 100, windowSeconds: 60 }, audit: { none: 'test route' }, handle: async (ctx) => ({ userId: (ctx.principal as { userId: string }).userId }) } as HandlerDef,
      [read.id]: { authz: allow, rateLimit: { key: 'user', limit: 100, windowSeconds: 60 }, audit: null, handle: async (ctx) => ({ userId: (ctx.principal as { userId: string }).userId }) } as HandlerDef,
    },
  })
  return { ...t, fake, origin: t.config.allowedOrigins[0]! }
}

describe('sessionCsrfVerifier', () => {
  test('accepts the token derived from the session token and nothing else', async () => {
    const { fake } = app()
    const alice = fake.add('alice')
    const bob = fake.add('bob')
    const authenticator = createSessionAuthenticator({ store: fake.store, names: cookieNames({ publicUrl: 'http://localhost:8080' }), limits, now: () => NOW })
    const t = buildTestApp()
    const principal = (await authenticator.authenticate({
      request: new Request('http://localhost/', { headers: { cookie: `nexgile_session=${alice.token}` } }),
      route: write,
      requestId: 'req-1',
      clientIp: '127.0.0.1',
      log: t.deps.logger,
    })) as Principal
    expect(principal).toEqual({ kind: 'user', userId: 'alice', sessionId: alice.row.id, identityProviderId: null })
    expect(sessionOf(principal)?.token).toBe(alice.token)
    const request = new Request('http://localhost/')
    expect(await sessionCsrfVerifier.verify({ principal, token: csrfTokenFor(alice.token), request })).toBe(true)
    expect(await sessionCsrfVerifier.verify({ principal, token: csrfTokenFor(bob.token), request })).toBe(false)
    expect(await sessionCsrfVerifier.verify({ principal, token: alice.token, request })).toBe(false)
    expect(await sessionCsrfVerifier.verify({ principal, token: '', request })).toBe(false)
    expect(await sessionCsrfVerifier.verify({ principal: ANONYMOUS, token: csrfTokenFor(alice.token), request })).toBe(false)
    // A copy of the principal object is not the authenticated one.
    expect(await sessionCsrfVerifier.verify({ principal: { ...principal }, token: csrfTokenFor(alice.token), request })).toBe(false)
  })

  test('the CSRF token is stable for a session, differs between sessions and does not reveal the session token', () => {
    const a = randomToken()
    const b = randomToken()
    expect(csrfTokenFor(a)).toBe(csrfTokenFor(a))
    expect(csrfTokenFor(a)).not.toBe(csrfTokenFor(b))
    expect(csrfTokenFor(a)).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(csrfTokenFor(a)).not.toContain(a)
  })
})

describe('unsafe requests with the session cookie', () => {
  test('no X-CSRF-Token: 403 csrf_invalid; the token of GET /api/v1/me: 200', async () => {
    const t = app()
    const s = t.fake.add('alice')
    const headers = { cookie: `nexgile_session=${s.token}`, origin: t.origin }
    const missing = await t.request('/api/v1/csrf-test', { method: 'POST', headers })
    expect(missing.status).toBe(403)
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('csrf_invalid')
    const ok = await t.request('/api/v1/csrf-test', { method: 'POST', headers: { ...headers, 'x-csrf-token': csrfTokenFor(s.token) } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ userId: 'alice' })
    expect(t.logs().some((l) => l.event === 'csrf_refused' && l.reason === 'token_missing')).toBe(true)
  })

  test("another session's token, a wrong token and an oversized token are refused", async () => {
    const t = app()
    const alice = t.fake.add('alice')
    const bob = t.fake.add('bob')
    for (const token of [csrfTokenFor(bob.token), 'x'.repeat(43), alice.token, 'y'.repeat(600)]) {
      const res = await t.request('/api/v1/csrf-test', { method: 'POST', headers: { cookie: `nexgile_session=${alice.token}`, origin: t.origin, 'x-csrf-token': token } })
      expect(res.status).toBe(403)
    }
  })

  test('the right token without an allowed Origin is still refused (PLT-01 Origin check)', async () => {
    const t = app()
    const s = t.fake.add('alice')
    const token = csrfTokenFor(s.token)
    const noOrigin = await t.request('/api/v1/csrf-test', { method: 'POST', headers: { cookie: `nexgile_session=${s.token}`, 'x-csrf-token': token } })
    expect(noOrigin.status).toBe(403)
    expect(((await noOrigin.json()) as { error: { code: string } }).error.code).toBe('csrf_invalid')
    const evil = await t.request('/api/v1/csrf-test', { method: 'POST', headers: { cookie: `nexgile_session=${s.token}`, origin: 'https://evil.example', 'x-csrf-token': token } })
    expect(evil.status).toBe(403)
  })

  test('safe requests need no token', async () => {
    const t = app()
    const s = t.fake.add('alice')
    const res = await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${s.token}` } })
    expect(res.status).toBe(200)
  })
})

describe('the session cookie on a request', () => {
  test('no cookie: 401 unauthenticated without Set-Cookie; a random or malformed value: 401 and a Set-Cookie that clears it', async () => {
    const t = app()
    const none = await t.request('/api/v1/csrf-test')
    expect(none.status).toBe(401)
    expect(none.headers.get('set-cookie')).toBeNull()
    for (const value of [randomToken(), 'not-a-token', 'a'.repeat(44)]) {
      const res = await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${value}` } })
      expect(res.status).toBe(401)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthenticated')
      expect(res.headers.get('set-cookie')).toBe('nexgile_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
    }
    const reasons = t.logs().filter((l) => l.event === 'session_refused').map((l) => l.reason)
    expect(reasons).toEqual(['unknown', 'malformed', 'malformed'])
  })

  test('a revoked session or a disabled person is refused with the reason in the log, never the token', async () => {
    const t = app()
    const revoked = t.fake.add('alice')
    revoked.row.revokedAt = new Date(NOW - 1000)
    const disabled = t.fake.add('bob')
    disabled.row.userDisabledAt = new Date(NOW - 1000)
    for (const s of [revoked, disabled]) {
      const res = await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${s.token}` } })
      expect(res.status).toBe(401)
      expect(res.headers.get('set-cookie')).toContain('nexgile_session=; Path=/; Max-Age=0')
    }
    expect(t.logs().filter((l) => l.event === 'session_refused').map((l) => l.reason)).toEqual(['revoked', 'user_disabled'])
    expect(t.lines.join('\n')).not.toContain(revoked.token)
    expect(t.lines.join('\n')).not.toContain(disabled.token)
  })

  test('a session that a new sign-in of the same browser replaced is refused, and the cookie of the new one stays', async () => {
    const t = app()
    const replaced = t.fake.add('alice')
    Object.assign(replaced.row, { revokedAt: new Date(NOW - 20), isReplaced: true })
    const res = await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${replaced.token}` } })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  test('last_seen_at moves only after 5 minutes', async () => {
    const t = app()
    const s = t.fake.add('alice')
    await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${s.token}` } })
    expect(t.fake.touches).toEqual([])
    s.row.lastSeenAt = new Date(NOW - 300_000)
    await t.request('/api/v1/csrf-test', { headers: { cookie: `nexgile_session=${s.token}` } })
    expect(t.fake.touches).toEqual([s.row.id])
  })
})
