/**
 * Contract test (PLT-13 step 9): for each route of ROUTES, a request built by `@nexgile/platform-client` against the
 * real server process gets a response that passes the route's schema (the client validates every response). A route
 * without a fixture here is listed as skipped with its id; later issues add their fixtures to `FIXTURES`. Redirect
 * routes are not JSON (`call()` refuses them) and are listed with the test that covers them.
 * Signed-in fixtures use people signed in through a fake OIDC server (PLT-03, test/helpers/sign-in.ts).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createPlatformClient, isPlatformApiError, ROUTES, type PlatformClient, type RouteId } from '@nexgile/platform-client'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'
import { signIn, type SignedIn } from './helpers/sign-in.ts'

let t: PlatformTestDb
let proxy: TcpProxy
let p: PlatformProcess
let client: PlatformClient
let oidc: FakeOidcServer
let baseUrl = ''
/** PLATFORM_PUBLIC_URL of the process: its origin is the one allowed for cookie requests. */
const PUBLIC_URL = 'http://localhost:5180'

beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-contract', clientSecret: 'contract-secret', users: [], license: null })
  const target = new URL(t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = new URL(t.url)
  url.port = String(proxy.port)
  p = spawnOnDb(url.toString(), {
    PLATFORM_ROLE: 'api',
    PLATFORM_PUBLIC_URL: PUBLIC_URL,
    PLATFORM_OIDC_ISSUER: oidc.issuer,
    PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-contract',
    PLATFORM_OIDC_CLIENT_SECRET: 'contract-secret',
  })
  const { publicPort } = await p.waitForListening()
  baseUrl = `http://127.0.0.1:${publicPort}`
  client = createPlatformClient({ baseUrl, auth: { type: 'cookie' }, clientName: 'contract-test/1', retryDelaysMs: [] })
})
afterAll(async () => {
  p?.kill('SIGKILL')
  proxy?.stop()
  await oidc?.close()
  await t?.drop()
})

/** A cookie-mode client of a signed-in person: the cookie and the allowed Origin go with every request, as in a browser. */
function clientOf(person: SignedIn): PlatformClient {
  const browserFetch = ((url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set('cookie', person.cookie)
    headers.set('origin', PUBLIC_URL)
    return fetch(url, { ...init, headers })
  }) as typeof fetch
  return createPlatformClient({ baseUrl, auth: { type: 'cookie' }, clientName: 'contract-test/1', retryDelaysMs: [], fetch: browserFetch })
}

const signedIn = async (name: string) => clientOf(await signIn(baseUrl, `${name}-${Date.now().toString(36)}@acme.test`))

/** Routes that are not JSON, with the test that covers them. */
const COVERED_ELSEWHERE: Partial<Record<RouteId, string>> = {
  'auth.signIn': 'redirect route: test/identity.integration.ts',
  'auth.callback': 'redirect route: test/identity.integration.ts',
}

/** One call per route, with the input it needs. Later endpoint issues add a fixture for each route they add. */
const FIXTURES: Partial<Record<RouteId, (c: PlatformClient) => Promise<unknown>>> = {
  'health.live': (c) => c.call('health.live', {}),
  'health.ready': (c) => c.call('health.ready', {}),
  // PLT-03. The client fetches the CSRF token through me.get on its first unsafe call (403 csrf_invalid, then retry).
  'auth.signOut': async () => (await signedIn('signout')).call('auth.signOut', {}),
  'me.get': async () => (await signedIn('me')).call('me.get', {}),
  'me.sessions.list': async () => (await signedIn('list')).call('me.sessions.list', {}),
  'me.sessions.revoke': async () => {
    const email = `revoke-${Date.now().toString(36)}@acme.test`
    const other = await signIn(baseUrl, email)
    const c = clientOf(await signIn(baseUrl, email))
    const out = await c.call('me.sessions.revoke', { params: { sessionId: other.sessionId } })
    return out ?? 'no content'
  },
  'me.sessions.revokeOthers': async () => (await signedIn('others')).call('me.sessions.revokeOthers', {}),
}

describe('client against the real server', () => {
  test('every route with a fixture answers what its schema says; routes without one are listed', async () => {
    const skipped: string[] = []
    const elsewhere: string[] = []
    for (const id of Object.keys(ROUTES) as RouteId[]) {
      const fixture = FIXTURES[id]
      if (!fixture) {
        if (COVERED_ELSEWHERE[id]) elsewhere.push(`${id} (${COVERED_ELSEWHERE[id]})`)
        else skipped.push(id)
        continue
      }
      // The client validates the response against the route schema and throws invalid_response otherwise.
      const out = await fixture(client)
      expect(out).toBeDefined()
    }
    console.log(
      `[contract] ${Object.keys(ROUTES).length - skipped.length - elsewhere.length} routes checked; covered elsewhere: ${elsewhere.join(', ') || 'none'}; skipped (no fixture yet): ${skipped.length ? skipped.join(', ') : 'none'}`,
    )
  })

  test('health.ready is typed and answers ready with the database ok', async () => {
    const ready = await client.call('health.ready', {})
    expect(ready).toEqual({ status: 'ready', checks: { database: 'ok' } })
    const live = await client.call('health.live', {})
    expect(live.status).toBe('ok')
  })

  test('with PostgreSQL down, health.ready throws PlatformApiError 503 unavailable (not the not_ready body)', async () => {
    proxy.down()
    try {
      let error: unknown
      const ms = await within(3000, async () => {
        try {
          await client.call('health.ready', {})
          return false
        } catch (e) {
          error = e
          return true
        }
      })
      expect(ms).not.toBeNull()
      expect(isPlatformApiError(error)).toBe(true)
      expect(error).toMatchObject({ status: 503, code: 'unavailable', routeId: 'health.ready' })
    } finally {
      proxy.up()
    }
    expect(await within(5000, async () => (await client.call('health.ready', {}).catch(() => null))?.status === 'ready')).not.toBeNull()
  }, 20_000)
})
