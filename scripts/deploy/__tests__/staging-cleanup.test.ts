/**
 * staging-cleanup.ts (OPS-03 step 8): which organisations go, the base URL rule (no request to production), the run's
 * limits, the API's 10 deletions an hour, a sign-in that ran out, and what it prints. The platform client is the real
 * one, over a fake platform-api that checks the cookie, the origin and the CSRF token as the real one does.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkStagingBaseUrl, cookieFetch, deletable, main, MAX_DELETIONS, stagingAppUrl, type OrgItem } from '../staging-cleanup.ts'
import type { StorageState, TestUser } from '../staging-sign-in.ts'
import { createPlatformClient } from '@nexgile/platform-client'

const NOW = Date.parse('2026-12-13T12:00:00Z')
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString().replace(/\.\d{3}Z$/, '.000Z')
const PASSWORD = 'cleanup-pw-never-printed'
const BASE = 'https://app.staging.example'
const ENV = { NEXGILE_STAGING_DOMAIN: 'staging.example' }
const USERS = JSON.stringify([
  { name: 'e2e-owner', email: 'e2e-owner@staff.test', password: PASSWORD },
  { name: 'e2e-member', email: 'e2e-member@staff.test', password: `${PASSWORD}-m` },
  { name: 'docs-review', email: 'docs-review@staff.test', password: `${PASSWORD}-d` },
])
let ids = 0
const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`
const org = (name: string, createdHoursAgo: number, role = 'owner'): OrgItem => ({ id: uuid(), slug: `s-${ids}`, name, createdAt: hoursAgo(createdHoursAgo), role })

describe('deletable', () => {
  test('owned, named "E2E …", older than 24 hours; oldest first', () => {
    const old1 = org('E2E test 1', 30)
    const old2 = org('E2E test 2', 72)
    const items = [old1, org('E2E young', 23), org('Keep me', 100), org('E2E editor only', 100, 'editor'), org('e2e lower case', 100), org('E2Ex no space', 100), old2]
    const { remove, young } = deletable(items, NOW)
    expect(remove.map(o => o.name)).toEqual(['E2E test 2', 'E2E test 1'])
    expect(young).toBe(1)
  })
})

describe('the base URL', () => {
  test("staging's app URL or the local stack; production and anything else refused", () => {
    expect(stagingAppUrl(ENV).origin).toBe(BASE)
    expect(checkStagingBaseUrl(BASE, ENV).origin).toBe(BASE)
    expect(checkStagingBaseUrl('http://127.0.0.1:5173', {}).origin).toBe('http://127.0.0.1:5173')
    expect(() => checkStagingBaseUrl('https://app.nexgile.example', { ...ENV, NEXGILE_PRODUCTION_DOMAIN: 'nexgile.example' })).toThrow('refusing app.nexgile.example: the clean-up runs against staging only (app.staging.example)')
    expect(() => checkStagingBaseUrl(BASE, {})).toThrow("staging's appUrl needs NEXGILE_STAGING_DOMAIN")
  })

  test('a production base URL exits non-zero before any request', async () => {
    let requests = 0
    const code = await main(['--base-url', 'https://app.nexgile.example'], { ...ENV, NEXGILE_STAGING_TEST_USERS: USERS }, {
      signIn: async () => { requests++; return { cookies: [], origins: [] } },
      client: () => { requests++; throw new Error('no client') },
      log: () => {},
    })
    expect(code).toBe(2)
    expect(requests).toBe(0)
  })

  test('reads the environment file it is given', () => {
    const dir = mkdtempSync(join(tmpdir(), 'envs-'))
    try {
      writeFileSync(join(dir, 'staging.json'), JSON.stringify({ appUrl: 'https://web.{NEXGILE_STAGING_DOMAIN}' }))
      expect(checkStagingBaseUrl('https://web.staging.example', ENV, dir).host).toBe('web.staging.example')
      writeFileSync(join(dir, 'staging.json'), JSON.stringify({ appUrl: 'http://web.{NEXGILE_STAGING_DOMAIN}' }))
      expect(() => checkStagingBaseUrl('https://web.staging.example', ENV, dir)).toThrow('is not https://<host>')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/** A fake platform-api: orgs per person, sessions by cookie, CSRF from /me, the origin check, 10 deletions an hour. */
function fakeApi(orgsByEmail: Record<string, OrgItem[]>, options: { reauthOnce?: string; deleteLimit?: number } = {}) {
  const sessions = new Map<string, { email: string; fresh: boolean }>()
  const deletedBy = new Map<string, number>()
  const requests: string[] = []
  let reauthLeft = options.reauthOnce ? 1 : 0
  const signIn = async (_base: URL, user: TestUser): Promise<StorageState> => {
    const id = crypto.randomUUID()
    sessions.set(id, { email: user.email, fresh: true })
    return { cookies: [{ name: 'nx_session', value: id, domain: 'app.staging.example', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }, { name: 'other', value: 'x', domain: 'accounts.example', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], origins: [] }
  }
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const headers = new Headers(init.headers)
    const method = (init.method ?? 'GET').toUpperCase()
    requests.push(`${method} ${url.pathname}`)
    // only the web origin's cookie is sent
    const cookie = headers.get('cookie') ?? ''
    if (cookie.includes('other=')) return Response.json({ error: { code: 'bad_request', message: 'foreign cookie', requestId: 'req-1' } }, { status: 400 })
    const session = sessions.get(/nx_session=([\w-]+)/.exec(cookie)?.[1] ?? '')
    if (!session) return Response.json({ error: { code: 'unauthenticated', message: 'no session', requestId: 'req-1' } }, { status: 401 })
    if (url.pathname === '/api/v1/me') return Response.json({ user: { id: uuid(), email: session.email }, csrfToken: 'csrf-1' })
    if (url.pathname === '/api/v1/orgs' && method === 'GET') return Response.json({ items: orgsByEmail[session.email] ?? [] }, { headers: { 'cache-control': 'no-store' } })
    const m = /^\/api\/v1\/orgs\/([\w-]+)$/.exec(url.pathname)
    if (m && method === 'DELETE') {
      if (headers.get('origin') !== BASE) return Response.json({ error: { code: 'forbidden', message: 'cross-site', requestId: 'req-1' } }, { status: 403 })
      if (headers.get('x-csrf-token') !== 'csrf-1') return Response.json({ error: { code: 'csrf_invalid', message: 'csrf', requestId: 'req-1' } }, { status: 403 })
      const list = orgsByEmail[session.email] ?? []
      const target = list.find(o => o.id === m[1])
      if (!target) return Response.json({ error: { code: 'not_found', message: 'gone', requestId: 'req-1' } }, { status: 404 })
      if ((JSON.parse(String(init.body)) as { confirmSlug: string }).confirmSlug !== target.slug) return Response.json({ error: { code: 'confirm_mismatch', message: 'slug', requestId: 'req-1' } }, { status: 400 })
      if (options.reauthOnce === session.email && reauthLeft > 0 && session.fresh) {
        reauthLeft--
        session.fresh = false
        return Response.json({ error: { code: 'reauth_required', message: 'sign in again', requestId: 'req-1' } }, { status: 401 })
      }
      if (!session.fresh) return Response.json({ error: { code: 'reauth_required', message: 'sign in again', requestId: 'req-1' } }, { status: 401 })
      const n = deletedBy.get(session.email) ?? 0
      if (n >= (options.deleteLimit ?? 10)) return Response.json({ error: { code: 'rate_limited', message: 'slow down', requestId: 'req-1' } }, { status: 429, headers: { 'retry-after': '3600' } })
      deletedBy.set(session.email, n + 1)
      orgsByEmail[session.email] = list.filter(o => o !== target)
      return Response.json({ deletedAt: hoursAgo(0), requestId: uuid(), hardDeleteAfter: hoursAgo(-168) }, { status: 202 })
    }
    return Response.json({ error: { code: 'not_found', message: 'route', requestId: 'req-1' } }, { status: 404 })
  }) as typeof fetch
  const client = (base: URL, state: StorageState) => createPlatformClient({ baseUrl: base.origin, auth: { type: 'cookie' }, fetch: cookieFetch(base, state, fetchImpl), timeoutMs: 5_000, retryDelaysMs: [] })
  return { signIn, client, requests, orgsByEmail }
}

async function runCleanup(api: ReturnType<typeof fakeApi>, argv: string[] = [], env: Record<string, string> = { ...ENV, NEXGILE_STAGING_TEST_USERS: USERS }) {
  const lines: string[] = []
  const code = await main(['--base-url', BASE, ...argv], env, { signIn: api.signIn, client: api.client, now: () => NOW, log: line => lines.push(line) })
  return { code, out: lines.join('\n') }
}

describe('a run', () => {
  test('deletes the old "E2E …" organisations of each person and leaves the rest; prints counts only', async () => {
    const owner = [org('E2E test 1', 30), org('E2E young', 2), org('Keep me', 500)]
    const member = [org('E2E made by member', 48), org('E2E owned by someone else', 48, 'admin')]
    const api = fakeApi({ 'e2e-owner@staff.test': owner, 'e2e-member@staff.test': member, 'docs-review@staff.test': [org('E2E docs', 48)] })
    const { code, out } = await runCleanup(api)
    expect(code).toBe(0)
    expect(api.orgsByEmail['e2e-owner@staff.test']!.map(o => o.name)).toEqual(['E2E young', 'Keep me'])
    expect(api.orgsByEmail['e2e-member@staff.test']!.map(o => o.name)).toEqual(['E2E owned by someone else'])
    // docs-review is never signed in (OPS-09's review)
    expect(api.orgsByEmail['docs-review@staff.test']!).toHaveLength(1)
    expect(out).toContain('person 1 of 2: 1 deleted, 1 younger than 24 hours, 0 left for the next run')
    expect(out).toContain('person 2 of 2: 1 deleted, 0 younger than 24 hours, 0 left for the next run')
    expect(out).toContain('2 organisations deleted')
    for (const secret of ['e2e-owner', 'staff.test', 'E2E test 1', 'Keep me', PASSWORD]) expect(out).not.toContain(secret)
  })

  test('--dry-run deletes nothing', async () => {
    const api = fakeApi({ 'e2e-owner@staff.test': [org('E2E test 1', 30)] })
    const { code, out } = await runCleanup(api, ['--dry-run'])
    expect(code).toBe(0)
    expect(api.orgsByEmail['e2e-owner@staff.test']!).toHaveLength(1)
    expect(api.requests.filter(r => r.startsWith('DELETE'))).toEqual([])
    expect(out).toContain('1 would be deleted')
  })

  test("the API's 10 deletions an hour end a person's turn: the rest wait for the next run, not a failure", async () => {
    const api = fakeApi({ 'e2e-owner@staff.test': Array.from({ length: 13 }, (_, i) => org(`E2E bulk ${i}`, 25 + i)) })
    const { code, out } = await runCleanup(api)
    expect(code).toBe(0)
    expect(api.orgsByEmail['e2e-owner@staff.test']!).toHaveLength(3)
    expect(out).toContain('person 1 of 2: 10 deleted, 0 younger than 24 hours, 3 left for the next run (the API allows 10 deletions an hour)')
  })

  test(`stops at ${MAX_DELETIONS} deletions in one run`, async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => org(`E2E many ${i}`, 30 + i))
    const api = fakeApi({ 'e2e-owner@staff.test': many(150), 'e2e-member@staff.test': many(80) }, { deleteLimit: 1000 })
    const { code, out } = await runCleanup(api)
    expect(code).toBe(0)
    expect(api.orgsByEmail['e2e-owner@staff.test']!.length + api.orgsByEmail['e2e-member@staff.test']!.length).toBe(230 - MAX_DELETIONS)
    expect(out).toContain('person 2 of 2: 50 deleted, 0 younger than 24 hours, 30 left for the next run')
    expect(out).toContain(`200 organisations deleted (the run's limit of ${MAX_DELETIONS}`)
  })

  test('a sign-in that ran out (reauth_required) signs the person in again, once', async () => {
    const api = fakeApi({ 'e2e-owner@staff.test': [org('E2E a', 30), org('E2E b', 31)] }, { reauthOnce: 'e2e-owner@staff.test' })
    const { code } = await runCleanup(api)
    expect(code).toBe(0)
    expect(api.orgsByEmail['e2e-owner@staff.test']!).toHaveLength(0)
  })

  test('a failed sign-in is a problem: exit 1, the password never shown', async () => {
    const api = fakeApi({})
    const lines: string[] = []
    const code = await main(['--base-url', BASE], { ...ENV, NEXGILE_STAGING_TEST_USERS: USERS }, {
      signIn: async (_b, user) => { if (user.name === 'e2e-member') throw new Error(`typed ${user.password}`); return api.signIn(_b, user) },
      client: api.client,
      now: () => NOW,
      log: line => lines.push(line),
    })
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('person 2 of 2: not cleaned: typed ***')
    expect(lines.join('\n')).not.toContain(PASSWORD)
  })

  test('without the secret it waits and exits 0', async () => {
    const lines: string[] = []
    expect(await main(['--base-url', BASE], ENV, { log: line => lines.push(line) })).toBe(0)
    expect(lines.join('\n')).toContain('waits for staging test accounts')
  })
})
