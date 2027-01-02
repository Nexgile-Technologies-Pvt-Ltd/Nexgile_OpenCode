/**
 * The OAuth authorization server against PostgreSQL (HND-06, docs/cloud/oauth.md). M1: migration 0039 (the
 * first-party seed, the request role's privileges, the startup check that puts the seed back), dynamic client
 * registration over HTTP (201 without a secret, each refusal of acceptance criterion 4, the 10 per hour of one
 * address, the 1,000 per day of everyone, CORS `*`, no cookie read, the `oauth.client_registered` audit row), the
 * discovery documents, client ID metadata documents served from memory (`setClientDocumentFetcherForTests`), and the
 * daily `oauth.cleanup`, and the person's grants in their personal export (OPS-07). M2: authorize (the error page
 * against a redirect to the client), the consent API (claim, 404s, Allow read only, 422, a first-party
 * request), the token endpoint (code exchange, a code used twice, refresh rotation and reuse, scope narrowing,
 * resources), revocation, `verifyAccessToken` (expiry with the fake clock, a disabled person, a revoked grant), the
 * `oauth` principal on routes, and the SDK's and the desktop's clients signing in end to end. M3: the Security BCP
 * items, Connected apps (list, Revoke, the 50 grants limit), the kill switch `specs.oauth_registration`, OPS-07's
 * deletion step `oauth.person`, an operator's `admin oauth revoke-client` and `enable-client`, and at the end what the
 * whole run wrote to the audit log and the metrics. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, mock, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { Tx } from '@nexgile/db'
import { FIRST_PARTY_CLIENT_ID, OAuthTokenResponse, type OAuthScope } from '@nexgile/platform-client'
import { parseOAuthProbeArgs, runOAuthProbe } from '../scripts/oauth-probe.ts'
import { runAdmin } from '../src/admin/cli.ts'
import { auditActionSpec, type AuditAction } from '../src/audit/catalogue.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { cookieNames } from '../src/modules/identity/cookie.ts'
import { cleanupOAuth, ensureFirstPartyClient, findClient, FIRST_PARTY_SEED, textArray, upsertDocumentClient } from '../src/modules/oauth/clients.ts'
import { lookupClient } from '../src/modules/oauth/client-lookup.ts'
import { deleteOAuthPerson, OAUTH_DELETION_STEP, registerOAuthDeletionStep } from '../src/modules/oauth/deletion.ts'
import { REGISTRATIONS_OF_EACH_ADDRESS, REGISTRATIONS_PER_DAY, REGISTRATIONS_PER_IP_HOUR } from '../src/modules/oauth/handlers.ts'
import { setClientDocumentFetcherForTests, type ClientDocumentResponse } from '../src/modules/oauth/metadata-document.ts'
import { OAUTH_EXPORT_PART, oauthGrantsPart, registerOAuthExportPart } from '../src/modules/oauth/export.ts'
import { createOAuthMetrics } from '../src/modules/oauth/metrics.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { stepsFor } from '../src/privacy/deletion-job.ts'
import { PENDING_PARTS, registerExportPart, type ExportPartContext } from '../src/privacy/export-job.ts'
import { approveConsentForTest, issueTestGrant } from './helpers/oauth.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
const previousEnv = process.env.NEXGILE_ENV

beforeAll(async () => {
  // setClientDocumentFetcherForTests refuses outside NEXGILE_ENV=test; the runner does not set it.
  process.env.NEXGILE_ENV = 'test'
  w = await orgsWorld({ closed: ['cloud.company_map'] }) // its rights for other tools have tests of their own (src/mcp/company-map/__tests__)
})
afterAll(async () => {
  setClientDocumentFetcherForTests(null)
  if (previousEnv === undefined) delete process.env.NEXGILE_ENV
  else process.env.NEXGILE_ENV = previousEnv
  await w?.close()
})

const CLIENT = { client_name: 'Probe client', redirect_uris: ['http://localhost:9999/cb'], token_endpoint_auth_method: 'none' }

/** A registration from `ip` (each call of the world comes from a new address otherwise). */
const register = (body: unknown, ip?: string, headers: Record<string, string> = {}) =>
  w.call(null, 'POST', '/api/v1/oauth/register', body, { ...(ip ? { 'x-test-ip': ip } : {}), ...headers })

const clientRow = async (id: string) => {
  const [row] = (await w.t.admin`select id, kind, client_name, client_uri, redirect_uris, allowed_resources, host(registered_ip) as registered_ip, metadata_expires_at from oauth_clients where id = ${id}`) as Array<Record<string, any>>
  return row
}

const auditRows = async (clientId: string) =>
  (await w.t.admin`select org_id, actor_type, actor_id, target_type, target_id, outcome, host(ip) as ip, details from audit_events where action = 'oauth.client_registered' and target_id = ${clientId}`) as Array<Record<string, any>>

const refusal = (a: Answer) => [a.status, a.body.error, typeof a.body.error_description]

describe('migration 0039', () => {
  test('the first-party client of the desktop app is seeded', async () => {
    const row = await clientRow(FIRST_PARTY_CLIENT_ID)
    expect(row).toMatchObject({ kind: 'first_party', client_name: FIRST_PARTY_SEED.clientName, client_uri: null, registered_ip: null })
    expect(row!.redirect_uris).toEqual([...FIRST_PARTY_SEED.redirectUris])
    expect(row!.allowed_resources).toEqual(['/mcp', '/api', '/gateway'])
  })

  test('the request role reads only the public columns of clients and nothing of codes or tokens', async () => {
    const person = await w.signIn(uniqueEmail('oauth-role'))
    const asPerson = (fn: (tx: Tx) => Promise<unknown>) => w.t.db.withUser(person.userId, fn)
    const err = (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message)
    const [client] = (await asPerson((tx) => tx.sql`select id, kind, client_name, redirect_uris, allowed_resources from oauth_clients where id = ${FIRST_PARTY_CLIENT_ID}`)) as Array<Record<string, unknown>>
    expect(client).toMatchObject({ id: FIRST_PARTY_CLIENT_ID, kind: 'first_party' })
    expect(await err(asPerson((tx) => tx.sql`select registered_ip from oauth_clients`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources) values ('x', 'registered', 'x', array['https://a.example/cb'], array['/mcp'])`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`update oauth_clients set client_name = 'x'`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`select * from oauth_tokens`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`select * from oauth_codes`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`delete from oauth_grants`))).toContain('permission denied')
    expect(await err(asPerson((tx) => tx.sql`insert into oauth_requests (id, client_id, redirect_uri, scopes, resources, code_challenge, expires_at) values (gen_random_uuid(), ${FIRST_PARTY_CLIENT_ID}, 'http://localhost/callback', array['specs:read'], array['/mcp'], ${'a'.repeat(43)}, now())`))).toContain('permission denied')
  })

  test("a person sees their own grants and unclaimed requests, never another person's", async () => {
    const [a, b] = [await w.signIn(uniqueEmail('oauth-rls-a')), await w.signIn(uniqueEmail('oauth-rls-b'))]
    const ids = await w.t.admin`
      with g as (insert into oauth_grants (id, user_id, client_id, scopes, resources) values (gen_random_uuid(), ${a.userId}, ${FIRST_PARTY_CLIENT_ID}, array['specs:read'], array['/mcp']) returning id),
      r1 as (insert into oauth_requests (id, client_id, user_id, redirect_uri, scopes, resources, code_challenge, expires_at)
        values (gen_random_uuid(), ${FIRST_PARTY_CLIENT_ID}, ${a.userId}, 'http://localhost/callback', array['specs:read'], array['/mcp'], ${'a'.repeat(43)}, now() + interval '10 minutes') returning id),
      r2 as (insert into oauth_requests (id, client_id, user_id, redirect_uri, scopes, resources, code_challenge, expires_at)
        values (gen_random_uuid(), ${FIRST_PARTY_CLIENT_ID}, null, 'http://localhost/callback', array['specs:read'], array['/mcp'], ${'a'.repeat(43)}, now() + interval '10 minutes') returning id)
      select (select id from g) as grant_id, (select id from r1) as mine, (select id from r2) as unclaimed`
    const { grant_id, mine, unclaimed } = ids[0] as Record<string, string>
    const grantsOf = (userId: string) => w.t.db.withUser(userId, (tx) => tx.sql`select id from oauth_grants where id = ${grant_id}`)
    const requestsOf = (userId: string) => w.t.db.withUser(userId, async (tx) => ((await tx.sql`select id from oauth_requests where id in (${mine}, ${unclaimed}) order by id`) as Array<{ id: string }>).map((r) => r.id).sort())
    expect(await grantsOf(a.userId)).toHaveLength(1)
    expect(await grantsOf(b.userId)).toHaveLength(0)
    expect(await requestsOf(a.userId)).toEqual([mine!, unclaimed!].sort())
    expect(await requestsOf(b.userId)).toEqual([unclaimed!])
    // Claiming the unclaimed request for yourself works; claiming it for someone else does not.
    await expect(w.t.db.withUser(b.userId, (tx) => tx.sql`update oauth_requests set user_id = ${a.userId} where id = ${unclaimed}`)).rejects.toThrow(/row-level security/)
    await w.t.db.withUser(b.userId, (tx) => tx.sql`update oauth_requests set user_id = ${b.userId} where id = ${unclaimed}`)
    expect(await requestsOf(a.userId)).toEqual([mine!])
  })

  test('ensureFirstPartyClient puts a missing seed back and leaves a present row as it is', async () => {
    expect(await ensureFirstPartyClient(w.t.db)).toBe(false)
    await w.t.admin`update oauth_clients set client_name = 'Renamed by an operator' where id = ${FIRST_PARTY_CLIENT_ID}`
    expect(await ensureFirstPartyClient(w.t.db)).toBe(false)
    expect((await clientRow(FIRST_PARTY_CLIENT_ID))!.client_name).toBe('Renamed by an operator')
    await w.t.admin`delete from oauth_clients where id = ${FIRST_PARTY_CLIENT_ID}`
    expect(await ensureFirstPartyClient(w.t.db)).toBe(true)
    const row = await clientRow(FIRST_PARTY_CLIENT_ID)
    expect(row).toMatchObject({ kind: 'first_party', client_name: FIRST_PARTY_SEED.clientName })
    expect(row!.allowed_resources).toEqual(['/mcp', '/api', '/gateway'])
  })
})

describe('discovery documents', () => {
  test('the three documents answer through the app with the issuer, CORS * and an hour of caching', async () => {
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource/api']) {
      const a = await w.call(null, 'GET', path, undefined, { origin: 'https://inspector.example' })
      expect(a.status).toBe(200)
      expect(a.headers.get('access-control-allow-origin')).toBe('*')
      expect(a.headers.get('access-control-allow-credentials')).toBeNull()
      expect(a.headers.get('cache-control')).toBe('public, max-age=3600')
      if (path.endsWith('server')) expect(a.body).toMatchObject({ issuer: BASE, registration_endpoint: `${BASE}/api/v1/oauth/register` })
      else expect(a.body).toMatchObject({ resource: `${BASE}${path.slice(path.lastIndexOf('/'))}`, authorization_servers: [BASE] })
    }
  })
})

describe('POST /api/v1/oauth/register', () => {
  test('201 without a secret, /mcp only, the address kept and an anonymous audit row of no organisation', async () => {
    const a = await register({ ...CLIENT, client_uri: 'https://probe.example', logo_uri: 'https://brand.example/logo.png', scope: 'admin', software_id: 'probe', software_version: '1.0', extra: true }, '10.77.0.1', { 'user-agent': 'probe/1.0' })
    expect(a.status).toBe(201)
    expect(a.headers.get('cache-control')).toBe('no-store')
    expect(a.body.client_id).toMatch(/^ngc_[A-Za-z0-9_-]{22}$/)
    expect(a.body).toMatchObject({
      client_name: 'Probe client',
      redirect_uris: ['http://localhost:9999/cb'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'specs:read specs:write',
      client_uri: 'https://probe.example',
      software_id: 'probe',
      software_version: '1.0',
    })
    expect(a.body.client_secret).toBeUndefined()
    expect(a.body.logo_uri).toBeUndefined()
    expect(typeof a.body.client_id_issued_at).toBe('number')
    const row = await clientRow(a.body.client_id)
    expect(row).toMatchObject({ kind: 'registered', client_name: 'Probe client', registered_ip: '10.77.0.1', metadata_expires_at: null })
    expect(row!.allowed_resources).toEqual(['/mcp'])
    const audit = await auditRows(a.body.client_id)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ org_id: null, actor_type: 'anonymous', actor_id: null, target_type: 'oauth_client', outcome: 'success', ip: '10.77.0.1' })
    expect(audit[0]!.details).toEqual({ client_id: a.body.client_id, client_kind: 'registered', resources: ['/mcp'] })
  })

  test('each refusal of acceptance criterion 4 is a 400 OAuth error body, and nothing is stored', async () => {
    const before = Number((await w.t.admin`select count(*)::int as n from oauth_clients`)[0]!.n)
    const cases: Array<[unknown, string]> = [
      [{ ...CLIENT, token_endpoint_auth_method: 'client_secret_basic' }, 'invalid_client_metadata'],
      [{ ...CLIENT, token_endpoint_auth_method: 'private_key_jwt' }, 'invalid_client_metadata'],
      [{ ...CLIENT, grant_types: ['client_credentials'] }, 'invalid_client_metadata'],
      [{ ...CLIENT, grant_types: ['authorization_code', 'implicit'] }, 'invalid_client_metadata'],
      [{ ...CLIENT, response_types: ['token'] }, 'invalid_client_metadata'],
      [{ ...CLIENT, redirect_uris: [] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: Array.from({ length: 11 }, (_, i) => `https://app.example/cb${i}`) }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['http://evil.example/cb'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['javascript:alert(1)'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['data:text/html,hi'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['file:///etc/passwd'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['myapp:/cb'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['com.example.app:/cb'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['http://localhost.evil.example/cb'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['https://app.example/cb#frag'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, redirect_uris: ['https://user@app.example/cb'] }, 'invalid_redirect_uri'],
      [{ ...CLIENT, client_name: undefined }, 'invalid_client_metadata'],
      [{ ...CLIENT, client_name: '‮​' }, 'invalid_client_metadata'],
      [{ ...CLIENT, client_name: 'x'.repeat(101) }, 'invalid_client_metadata'],
      [{ ...CLIENT, client_uri: 'http://probe.example' }, 'invalid_client_metadata'],
      [[CLIENT], 'invalid_client_metadata'],
      ['not an object', 'invalid_client_metadata'],
    ]
    for (const [body, error] of cases) {
      const a = await register(body)
      expect([JSON.stringify(body).slice(0, 80), ...refusal(a)]).toEqual([JSON.stringify(body).slice(0, 80), 400, error, 'string'])
      expect(a.headers.get('access-control-allow-origin')).toBe('*')
    }
    const notJson = await w.fetch(`${BASE}/api/v1/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"client_name":' })
    expect(notJson.status).toBe(400)
    expect(await notJson.json()).toMatchObject({ error: 'invalid_client_metadata' })
    const wrongType = await w.fetch(`${BASE}/api/v1/oauth/register`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(CLIENT) })
    expect(wrongType.status).toBe(415)
    expect(Number((await w.t.admin`select count(*)::int as n from oauth_clients`)[0]!.n)).toBe(before)
    expect(w.deps.oauth.metrics.registrations.get({ result: 'refused' })).toBeGreaterThanOrEqual(cases.length + 1)
  })

  test('a right-to-left override cannot reverse the name, and repeated redirect URIs are kept once', async () => {
    const a = await register({ ...CLIENT, client_name: '‮ppa\tlive\u0000 ', redirect_uris: ['https://app.example/cb', 'https://app.example/cb', 'http://127.0.0.1/cb'] })
    expect(a.status).toBe(201)
    expect(a.body.client_name).toBe('ppa live')
    expect(a.body.redirect_uris).toEqual(['https://app.example/cb', 'http://127.0.0.1/cb'])
  })

  test('a private-use scheme is accepted once an operator lists it', async () => {
    const app = w.app({ config: { oauth: { ...w.config.oauth, extraRedirectSchemes: ['com.example.app'] } } })
    const ok = await app.call(null, 'POST', '/api/v1/oauth/register', { ...CLIENT, redirect_uris: ['com.example.app:/callback'] })
    expect(ok.status).toBe(201)
    const other = await app.call(null, 'POST', '/api/v1/oauth/register', { ...CLIENT, redirect_uris: ['com.other.app:/callback'] })
    expect(refusal(other)).toEqual([400, 'invalid_redirect_uri', 'string'])
  })

  test(`past ${REGISTRATIONS_PER_IP_HOUR} registrations in an hour one address gets 429 with Retry-After; another address goes on`, async () => {
    const ip = '10.77.1.1'
    for (let i = 0; i < REGISTRATIONS_PER_IP_HOUR; i++) expect((await register(CLIENT, ip)).status).toBe(201)
    const over = await register(CLIENT, ip)
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(over.headers.get('access-control-allow-origin')).toBe('*')
    // Refused registrations count toward the hour too, so probing redirect URIs cannot go on for ever.
    expect((await register({ ...CLIENT, redirect_uris: ['http://evil.example/cb'] }, ip)).status).toBe(429)
    expect((await register(CLIENT, '10.77.1.2')).status).toBe(201)
    // The count is a sliding window: in the first tenth of the next hour, the previous hour's still fill it.
    // An hour and six minutes on, the address registers again
    w.clock.now += 3_961_000
    expect((await register(CLIENT, ip)).status).toBe(201)
  })

  test('a registration past what everyone together may make in a day is refused, logged for OPS-04 and counted', async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
    const httpMetrics = createHttpMetrics()
    const metrics = createOAuthMetrics(httpMetrics.registry)
    const app = w.app({ deps: { rateLimitStore: store, metrics: httpMetrics } })
    for (let i = 0; i < REGISTRATIONS_PER_DAY - 1; i++) await store.hit('oauth.register|global', REGISTRATIONS_PER_DAY, 86_400)
    const from = (ip: string) => app.call(null, 'POST', '/api/v1/oauth/register', CLIENT, { 'x-test-ip': ip })
    // what each address has for itself does not count for all
    for (let i = 0; i < REGISTRATIONS_OF_EACH_ADDRESS + 1; i++) expect((await from('10.77.9.8')).status).toBe(201)
    const over = await from('10.77.9.8')
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(app.logs().filter((e) => e.event === 'oauth_registration_flood')).toHaveLength(1)
    expect(metrics.registrations.get({ result: 'rate_limited' })).toBe(1)
    expect(metrics.registrations.get({ result: 'created' })).toBe(REGISTRATIONS_OF_EACH_ADDRESS + 1)
    // whoever used all of it up keeps nobody else out
    expect((await from('10.77.9.9')).status).toBe(201)
  })

  test('no cookie is read: a signed-in person from another origin registers as anonymous, without a CSRF token', async () => {
    const person = await w.signIn(uniqueEmail('oauth-cookie'))
    const a = await w.call(null, 'POST', '/api/v1/oauth/register', CLIENT, { cookie: person.cookie, origin: 'https://evil.example' })
    expect(a.status).toBe(201)
    expect(a.headers.get('set-cookie')).toBeNull()
    expect(a.headers.get('access-control-allow-origin')).toBe('*')
    expect(a.headers.get('access-control-allow-credentials')).toBeNull()
    const [row] = await auditRows(a.body.client_id)
    expect(row).toMatchObject({ actor_type: 'anonymous', actor_id: null })
  })

  test('the preflight allows any origin with the MCP headers and no credentials', async () => {
    const res = await w.fetch(`${BASE}/api/v1/oauth/register`, {
      method: 'OPTIONS',
      headers: { origin: 'https://inspector.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, mcp-protocol-version' },
    })
    expect(res.status).toBeLessThan(300)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
    expect(res.headers.get('access-control-allow-headers')).toContain('MCP-Protocol-Version')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })
})

describe('client ID metadata documents', () => {
  const docUrl = 'https://tools.example/oauth/client.json'
  const doc = (over: Record<string, unknown> = {}) => ({ client_id: docUrl, client_name: 'Example tool', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none', ...over })
  const served = new Map<string, ClientDocumentResponse | Error>()
  let fetches = 0
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const lookup = (id: string, registrationOpen = true) => lookupClient(w.t.db, id, { now: new Date(w.clock.now), extraSchemes: [], registrationOpen, log: logger })
  const serve = (url: string, body: unknown, status = 200, cacheControl = 'max-age=600') =>
    served.set(url, { status, headers: new Headers({ 'cache-control': cacheControl, 'content-type': 'application/json' }), body: typeof body === 'string' ? body : JSON.stringify(body) })

  beforeAll(() => {
    setClientDocumentFetcherForTests(async (url) => {
      fetches++
      const r = served.get(url)
      if (!r) throw new Error(`no document served at ${url}`)
      if (r instanceof Error) throw r
      return r
    })
  })

  test('a valid document is fetched once, stored for its max-age and fetched again after it', async () => {
    serve(docUrl, doc())
    fetches = 0
    const first = await lookup(docUrl)
    expect(first).toMatchObject({ ok: true, client: { id: docUrl, kind: 'metadata_document', clientName: 'Example tool', redirectUris: ['http://127.0.0.1/callback'], allowedResources: ['/mcp'] } })
    const row = await clientRow(docUrl)
    expect(new Date(row!.metadata_expires_at).getTime()).toBe(w.clock.now + 600_000)
    expect((await lookup(docUrl)).ok).toBe(true)
    expect(fetches).toBe(1)
    serve(docUrl, doc({ client_name: 'Example tool 2' }))
    w.clock.now += 601_000
    expect(await lookup(docUrl)).toMatchObject({ ok: true, client: { clientName: 'Example tool 2' } })
    expect(fetches).toBe(2)
    expect((await findClient(w.t.db, docUrl))!.clientName).toBe('Example tool 2')
  })

  test('a document is refused when its client_id differs, it is not JSON, too large, not 200 or its redirect URIs fail', async () => {
    const base = 'https://refused.example/c'
    const cases: Array<[string, () => void]> = [
      [`${base}/1`, () => serve(`${base}/1`, doc({ client_id: 'https://other.example/c' }))],
      [`${base}/2`, () => serve(`${base}/2`, 'not json')],
      [`${base}/3`, () => serve(`${base}/3`, JSON.stringify({ ...doc({ client_id: `${base}/3` }), pad: 'x'.repeat(70_000) }))],
      [`${base}/4`, () => serve(`${base}/4`, doc({ client_id: `${base}/4` }), 404)],
      [`${base}/5`, () => serve(`${base}/5`, doc({ client_id: `${base}/5`, redirect_uris: ['http://evil.example/cb'] }))],
      [`${base}/6`, () => serve(`${base}/6`, doc({ client_id: `${base}/6`, token_endpoint_auth_method: 'client_secret_post' }))],
      [`${base}/7`, () => served.set(`${base}/7`, new Error('connection reset'))],
    ]
    for (const [url, setup] of cases) {
      setup()
      const r = await lookup(url)
      expect([url, r.ok, !r.ok && r.error]).toEqual([url, false, 'client_document'])
      expect(await clientRow(url)).toBeUndefined()
    }
    expect(entries().filter((e) => e.event === 'oauth_client_document_refused')).toHaveLength(6)
    expect(entries().filter((e) => e.event === 'oauth_client_document_failed')).toHaveLength(1)
    // The log names the host, never the full URL a client chose.
    expect(JSON.stringify(entries())).not.toContain('refused.example/c/')
  })

  test('a document without client_name is named by its host; unknown ids and disabled clients are refused', async () => {
    const url = 'https://nameless.example/client'
    serve(url, { client_id: url, redirect_uris: ['https://nameless.example/cb'] })
    expect(await lookup(url)).toMatchObject({ ok: true, client: { clientName: 'nameless.example' } })
    expect(await lookup('ngc_unknownunknownunknow')).toMatchObject({ ok: false, error: 'unknown_client' })
    expect(await lookup('http://insecure.example/client')).toMatchObject({ ok: false, error: 'unknown_client' })
    expect(await lookup('https://no-path.example')).toMatchObject({ ok: false, error: 'unknown_client' })
    expect(await lookup(`https://long.example/${'x'.repeat(200)}`)).toMatchObject({ ok: false, error: 'unknown_client' })
    await w.t.admin`update oauth_clients set disabled_at = now() where id = ${url}`
    expect(await lookup(url)).toMatchObject({ ok: false, error: 'client_disabled' })
  })

  test('while registration is off, a new document client is refused and a stored one keeps working', async () => {
    const fresh = 'https://new-while-off.example/client'
    serve(fresh, doc({ client_id: fresh }))
    expect(await lookup(fresh, false)).toMatchObject({ ok: false, error: 'registration_disabled' })
    expect(await lookup(docUrl, false)).toMatchObject({ ok: true })
    expect(await lookup(FIRST_PARTY_CLIENT_ID, false)).toMatchObject({ ok: true, client: { kind: 'first_party' } })
  })

  test('a document cannot take over the id of a registered or first-party client', async () => {
    // Ids of other kinds never look like a document URL, but the store refuses the overwrite on its own too.
    const input = { clientName: 'Imposter', redirectUris: ['https://evil.example/cb'], clientUri: null, softwareId: null, softwareVersion: null }
    await expect(upsertDocumentClient(w.t.db, FIRST_PARTY_CLIENT_ID, input, new Date(w.clock.now + 600_000), new Date(w.clock.now))).rejects.toThrow(/not a metadata-document client/)
    expect((await clientRow(FIRST_PARTY_CLIENT_ID))!.kind).toBe('first_party')
  })
})

describe('oauth.cleanup', () => {
  test('deletes what the job promises and keeps the rest', async () => {
    const person = await w.signIn(uniqueEmail('oauth-cleanup'))
    const now = new Date(w.clock.now)
    const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
    const mk = async (id: string, created: Date, lastUsed: Date | null = null) =>
      w.t.admin`insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources, created_at, last_used_at) values (${id}, 'registered', 'c', array['https://a.example/cb'], array['/mcp'], ${created}, ${lastUsed})`
    const grant = async (clientId: string, o: { created?: Date; revoked?: Date | null; used?: Date | null } = {}) => {
      const [g] = (await w.t.admin`insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at, revoked_at, revoked_reason)
        values (gen_random_uuid(), ${person.userId}, ${clientId}, array['specs:read'], array['/mcp'], ${o.created ?? now}, ${o.used ?? null}, ${o.revoked ?? null}, ${o.revoked ? 'user' : null}) returning id`) as Array<{ id: string }>
      return g!.id
    }
    const tag = Date.now().toString(36)
    const id = (name: string) => `ngc_cleanup_${name}_${tag}`
    await mk(id('fresh'), ago(0.5)) // no grant, under a day: kept
    await mk(id('abandoned'), ago(2)) // no grant after a day: deleted
    await mk(id('live'), ago(200), ago(150))
    await grant(id('live'), { created: ago(200), used: ago(150) }) // a live grant: kept, however long unused
    await mk(id('dormant'), ago(200), ago(100))
    await grant(id('dormant'), { created: ago(200), revoked: ago(100) }) // no live grant for 90 days: deleted
    await mk(id('purged'), ago(200), ago(95)) // its grant ended 95 days ago and its row is gone already: deleted
    await mk(id('ended'), ago(200), ago(40)) // its grant ended 40 days ago and its row is gone already: kept
    await mk(id('recent'), ago(200), ago(10))
    await grant(id('recent'), { created: ago(200), revoked: ago(10) }) // revoked 10 days ago: kept
    const oldRevoked = await grant(FIRST_PARTY_CLIENT_ID, { created: ago(60), revoked: ago(40) })
    const hash = (n: number) => Buffer.alloc(32, n)
    const [liveGrant] = (await w.t.admin`select id from oauth_grants where client_id = ${id('live')}`) as Array<{ id: string }>
    const family = crypto.randomUUID()
    await w.t.admin`insert into oauth_tokens (token_hash, grant_id, kind, resource, scopes, family_id, created_at, expires_at, revoked_at) values
      (${hash(1)}, ${liveGrant!.id}, 'access', '/mcp', array['specs:read'], ${family}, ${ago(40)}, ${ago(40)}, null),
      (${hash(2)}, ${liveGrant!.id}, 'refresh', null, array['specs:read'], ${family}, ${ago(40)}, ${now}, ${ago(31)}),
      (${hash(3)}, ${liveGrant!.id}, 'access', '/mcp', array['specs:read'], ${family}, ${ago(1)}, ${ago(1)}, null),
      (${hash(4)}, ${liveGrant!.id}, 'refresh', null, array['specs:read'], ${family}, ${ago(1)}, ${ago(-10)}, null)`
    const [request] = (await w.t.admin`insert into oauth_requests (id, client_id, user_id, redirect_uri, scopes, resources, code_challenge, created_at, expires_at)
      values (gen_random_uuid(), ${id('live')}, ${person.userId}, 'https://a.example/cb', array['specs:read'], array['/mcp'], ${'a'.repeat(43)}, ${ago(3)}, ${ago(2)}) returning id`) as Array<{ id: string }>
    const [keptRequest] = (await w.t.admin`insert into oauth_requests (id, client_id, user_id, redirect_uri, scopes, resources, code_challenge, created_at, expires_at)
      values (gen_random_uuid(), ${id('live')}, ${person.userId}, 'https://a.example/cb', array['specs:read'], array['/mcp'], ${'a'.repeat(43)}, ${now}, ${new Date(now.getTime() + 600_000)}) returning id`) as Array<{ id: string }>
    await w.t.admin`insert into oauth_codes (code_hash, request_id, grant_id, scopes, created_at, expires_at) values
      (${hash(5)}, ${keptRequest!.id}, ${liveGrant!.id}, array['specs:read'], ${ago(3)}, ${ago(2)}),
      (${hash(6)}, ${keptRequest!.id}, ${liveGrant!.id}, array['specs:read'], ${now}, ${new Date(now.getTime() + 60_000)})`

    const counts = await cleanupOAuth(w.t.db, now)
    const clients = ((await w.t.admin`select id from oauth_clients where id like ${`ngc_cleanup_%_${tag}`}`) as Array<{ id: string }>).map((r) => r.id).sort()
    expect(clients).toEqual([id('fresh'), id('live'), id('ended'), id('recent')].sort())
    expect(await clientRow(FIRST_PARTY_CLIENT_ID)).toBeDefined()
    const tokens = ((await w.t.admin`select token_hash from oauth_tokens where grant_id = ${liveGrant!.id}`) as Array<{ token_hash: Buffer }>).map((r) => r.token_hash[0]).sort()
    expect(tokens).toEqual([3, 4])
    const codes = ((await w.t.admin`select code_hash from oauth_codes where grant_id = ${liveGrant!.id}`) as Array<{ code_hash: Buffer }>).map((r) => r.code_hash[0])
    expect(codes).toEqual([6])
    expect(await w.t.admin`select 1 from oauth_requests where id = ${request!.id}`).toHaveLength(0)
    expect(await w.t.admin`select 1 from oauth_requests where id = ${keptRequest!.id}`).toHaveLength(1)
    expect(await w.t.admin`select 1 from oauth_grants where id = ${oldRevoked}`).toHaveLength(0)
    expect(counts).toMatchObject({ tokens: 2, codes: 1 })
    expect(counts.clients).toBeGreaterThanOrEqual(3)
    expect(counts.requests).toBeGreaterThanOrEqual(1)
    expect(counts.grants).toBeGreaterThanOrEqual(2)
    // A second run finds nothing more of these.
    const again = await cleanupOAuth(w.t.db, now)
    expect(again).toMatchObject({ tokens: 0, codes: 0 })
  })
})

describe("the person's export", () => {
  test('oauth-grants.json holds their grants with the app, never another person\'s or a token', async () => {
    const [me, other] = [await w.signIn(uniqueEmail('oauth-export')), await w.signIn(uniqueEmail('oauth-export-other'))]
    const reg = await register({ ...CLIENT, client_name: 'Export probe' })
    const grant = async (userId: string, clientId: string, revoked: boolean) =>
      w.t.admin`insert into oauth_grants (id, user_id, client_id, scopes, resources, last_client_info, revoked_at, revoked_reason)
        values (gen_random_uuid(), ${userId}, ${clientId}, array['specs:read'], array['/mcp'], ${{ name: 'probe', version: '1.0' }}, ${revoked ? new Date(w.clock.now) : null}, ${revoked ? 'person' : null})`
    await grant(me.userId, FIRST_PARTY_CLIENT_ID, false)
    await grant(me.userId, reg.body.client_id, true)
    await grant(other.userId, reg.body.client_id, false)
    const files = new Map<string, unknown>()
    const counts: Record<string, number> = {}
    const ctx = {
      userId: me.userId,
      db: w.t.db,
      archive: { addRedactedJson: (path: string, value: unknown) => files.set(path, value) },
      count: (name: string, n: number) => (counts[name] = (counts[name] ?? 0) + n),
    } as unknown as ExportPartContext
    await oauthGrantsPart(ctx)
    const grants = files.get('oauth-grants.json') as Array<Record<string, any>>
    expect(grants.map((g) => [g.client.id, g.client.name, g.client.kind, g.revokedReason]).sort()).toEqual(
      [
        [FIRST_PARTY_CLIENT_ID, FIRST_PARTY_SEED.clientName, 'first_party', null],
        [reg.body.client_id, 'Export probe', 'registered', 'person'],
      ].sort(),
    )
    expect(grants.every((g) => g.userId === me.userId && g.scopes[0] === 'specs:read' && g.lastClientInfo.version === '1.0')).toBe(true)
    expect(counts).toEqual({ oauthGrants: 2 })
    expect(JSON.stringify(grants)).not.toMatch(/hash|ngat_|ngrt_|ngac_/)
  })

  test('the part registers once, and its "not available yet" note is the one it replaces', () => {
    expect(PENDING_PARTS.personal[OAUTH_EXPORT_PART]).toContain('HND-06')
    registerOAuthExportPart()
    registerOAuthExportPart()
    expect(() => registerExportPart('personal', OAUTH_EXPORT_PART, async () => {})).toThrow('registered twice')
  })
})

// ------------------------------------------------------------------------------------------------------------------
// M2: authorize, consent, token, refresh, revoke and verify, then clients signing in end to end.
// ------------------------------------------------------------------------------------------------------------------

const CB = 'http://localhost:9999/cb'
const ISS = BASE

/** A PKCE pair whose verifier the log guard watches (two guarded values: 80 unreserved characters). */
function pkcePair() {
  const verifier = `${guardedValue()}${guardedValue()}`
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

function authorizePath(q: Record<string, string | string[] | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined) for (const x of [v].flat()) p.append(k, x)
  return `/api/v1/oauth/authorize?${p}`
}

interface FormAnswer {
  status: number
  headers: Headers
  body: any
}

/** A form POST (token or revoke) to `app`. */
async function form(path: string, fields: Record<string, string | undefined>, app: Pick<WorldApp, 'fetch'> = w, base = BASE, headers: Record<string, string> = {}): Promise<FormAnswer> {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) body.append(k, v)
  const res = await app.fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: body.toString() })
  const text = await res.text()
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : {} }
}

const verifyFor = (token: string, resource = '/mcp') => w.deps.oauth.verifier.verifyAccessToken(token, resource)
const oauthAudit = async (grantOrUser: string) =>
  (await w.t.admin`select action, org_id, actor_type, actor_id, target_type, target_id, details from audit_events
    where action like 'oauth.%' and (target_id = ${grantOrUser} or actor_id = ${grantOrUser}) order by occurred_at, action`) as Array<Record<string, any>>

/** Authorize, consent as `person` and return the code with what its exchange needs. */
async function codeFor(o: { clientId: string; person: Person; redirectUri?: string; scope?: string; resource?: string | string[]; decision?: { allow: boolean; scopes?: OAuthScope[] } }) {
  const { verifier, challenge } = pkcePair()
  const state = guardedValue()
  const redirectUri = o.redirectUri ?? CB
  const authorizeUrl = `${BASE}${authorizePath({ response_type: 'code', client_id: o.clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state, scope: o.scope, resource: o.resource })}`
  const { redirectTo, requestId } = await approveConsentForTest({ baseUrl: BASE, authorizeUrl, email: o.person.email, person: o.person, fetch: w.fetch, ...(o.decision ? { decision: o.decision } : {}) })
  const back = new URL(redirectTo)
  return { code: back.searchParams.get('code') ?? '', back, verifier, state, requestId, redirectUri }
}

const exchange = (o: { code: string; verifier: string; clientId: string; redirectUri?: string; resource?: string }) =>
  form('/api/v1/oauth/token', { grant_type: 'authorization_code', code: o.code, client_id: o.clientId, redirect_uri: o.redirectUri ?? CB, code_verifier: o.verifier, resource: o.resource })

const refresh = (o: { refreshToken: string; clientId: string; resource?: string; scope?: string }) =>
  form('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: o.refreshToken, client_id: o.clientId, resource: o.resource, scope: o.scope })

/** A registered client of this file (registration from its own address). */
const aClient = async (name: string, redirectUris = [CB]) => (await register({ ...CLIENT, client_name: name, redirect_uris: redirectUris })).body.client_id as string

describe('authorize (M2)', () => {
  test('an unknown client or a redirect URI it did not register goes to the error page, never to that URI', async () => {
    const clientId = await aClient('Authorize probe')
    const { challenge } = pkcePair()
    const ask = (q: Record<string, string | undefined>) => w.call(null, 'GET', authorizePath({ response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's', ...q }))
    for (const [q, code] of [
      [{ client_id: undefined, redirect_uri: CB }, 'invalid_request'],
      [{ client_id: 'ngc_notAClientOfOurs', redirect_uri: CB }, 'unknown_client'],
      [{ client_id: clientId, redirect_uri: undefined }, 'invalid_redirect_uri'],
      [{ client_id: clientId, redirect_uri: 'http://localhost:9999/other' }, 'invalid_redirect_uri'],
      [{ client_id: clientId, redirect_uri: 'https://evil.example/cb' }, 'invalid_redirect_uri'],
      [{ client_id: clientId, redirect_uri: `${CB}#x` }, 'invalid_redirect_uri'],
    ] as const) {
      const res = await ask(q)
      expect([q, res.status, res.headers.get('location'), res.headers.get('cache-control')]).toEqual([q, 302, `/oauth/error?code=${code}`, 'no-store'])
    }
  })

  test('after the redirect URI is checked, each refusal goes back to the client with error, state and iss, and stores nothing', async () => {
    const clientId = await aClient('Authorize refusals')
    const { challenge } = pkcePair()
    const ok = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1' }
    for (const [q, error] of [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ state: 'x'.repeat(1025) }, 'invalid_request'],
      // a registered client may ask for /mcp only
      [{ resource: `${BASE}/api` }, 'invalid_target'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
      [{ scope: 'specs:read admin' }, 'invalid_scope'],
    ] as Array<[Record<string, string | undefined>, string]>) {
      const res = await w.call(null, 'GET', authorizePath({ ...ok, ...q }))
      const back = new URL(res.headers.get('location') ?? 'http://nothing')
      expect([q, res.status, `${back.origin}${back.pathname}`, back.searchParams.get('error'), back.searchParams.get('iss')]).toEqual([q, 302, CB, error, ISS])
      expect(back.searchParams.get('state')).toBe(q.state === undefined ? 'st-1' : q.state)
      expect(back.searchParams.get('error_description')?.length).toBeGreaterThan(0)
    }
    const [{ n }] = (await w.t.admin`select count(*)::int as n from oauth_requests where client_id = ${clientId}`) as Array<{ n: number }>
    expect(n).toBe(0)
  })

  test('a valid request is kept for 10 minutes, belongs to no one yet, and leads to the consent page', async () => {
    const clientId = await aClient('Authorize ok')
    const { challenge } = pkcePair()
    const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', unknown_parameter: 'ignored' }))
    expect(res.status).toBe(302)
    const id = /^\/oauth\/consent\?request=([0-9a-f-]{36})$/.exec(res.headers.get('location') ?? '')?.[1]
    expect(id).toBeDefined()
    const [row] = (await w.t.admin`select client_id, user_id, redirect_uri, scopes, resources, state, code_challenge, created_at, expires_at, decided_at from oauth_requests where id = ${id!}`) as Array<Record<string, any>>
    expect(row).toMatchObject({ client_id: clientId, user_id: null, redirect_uri: CB, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], state: 'st', code_challenge: challenge, decided_at: null })
    expect(new Date(row!.expires_at).getTime() - new Date(row!.created_at).getTime()).toBe(600_000)
  })
})

describe('the consent API (M2)', () => {
  test("the person who opens a request claims it; another person's, a decided or an expired request is 404", async () => {
    const clientId = await aClient('Consent probe')
    const [a, b] = [await w.signIn(uniqueEmail('consent-a')), await w.signIn(uniqueEmail('consent-b'))]
    const { challenge } = pkcePair()
    const open = async () => {
      const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-c', scope: 'specs:read' }))
      return new URL(res.headers.get('location')!, BASE).searchParams.get('request')!
    }
    const id = await open()
    const seen = await w.call(a, 'GET', `/api/v1/oauth/requests/${id}`)
    expect(seen.status).toBe(200)
    expect(seen.body).toMatchObject({
      id,
      client: { id: clientId, name: 'Consent probe', kind: 'registered', host: null, verified: false },
      redirectHost: 'localhost',
      loopbackOnly: true,
      scopes: [{ scope: 'specs:read', granted: false }],
      resources: ['/mcp'],
    })
    expect((await w.call(b, 'GET', `/api/v1/oauth/requests/${id}`)).status).toBe(404)
    expect((await w.call(b, 'POST', `/api/v1/oauth/requests/${id}/decision`, { allow: true })).status).toBe(404)
    // Cancel
    const denied = await w.call(a, 'POST', `/api/v1/oauth/requests/${id}/decision`, { allow: false })
    expect(denied.status).toBe(200)
    const back = new URL(denied.body.redirectTo)
    expect([`${back.origin}${back.pathname}`, back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss'), back.searchParams.has('code')]).toEqual([CB, 'access_denied', 'st-c', ISS, false])
    expect((await w.call(a, 'POST', `/api/v1/oauth/requests/${id}/decision`, { allow: true })).status).toBe(404)
    expect((await w.call(a, 'GET', `/api/v1/oauth/requests/${id}`)).status).toBe(404)
    const [deniedRow] = await oauthAudit(a.userId)
    expect(deniedRow).toMatchObject({ action: 'oauth.consent_denied', org_id: null, actor_type: 'user', actor_id: a.userId, details: { client_id: clientId, client_kind: 'registered', scopes: ['specs:read'] } })
    // ten minutes later a request is gone
    const late = await open()
    w.clock.now += 601_000
    expect((await w.call(a, 'GET', `/api/v1/oauth/requests/${late}`)).status).toBe(404)
    expect((await w.call(a, 'POST', `/api/v1/oauth/requests/${late}/decision`, { allow: true })).status).toBe(404)
    expect((await w.call(a, 'GET', `/api/v1/oauth/requests/${crypto.randomUUID()}`)).status).toBe(404)
  })

  test('Allow read only grants the subset; a scope that was not requested is 422; a second consent extends the grant', async () => {
    const clientId = await aClient('Read only probe')
    const person = await w.signIn(uniqueEmail('consent-ro'))
    // asked: read and write; allowed: read
    const first = await codeFor({ clientId, person, scope: 'specs:read specs:write', decision: { allow: true, scopes: ['specs:read'] } })
    const pair = await exchange({ code: first.code, verifier: first.verifier, clientId })
    expect([pair.status, pair.body.scope]).toEqual([200, 'specs:read'])
    const [grant] = (await w.t.admin`select id, scopes, resources from oauth_grants where user_id = ${person.userId} and client_id = ${clientId} and revoked_at is null`) as Array<Record<string, any>>
    expect(grant).toMatchObject({ scopes: ['specs:read'], resources: ['/mcp'] })
    // a scope the request did not ask for
    const { challenge } = pkcePair()
    const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', scope: 'specs:read' }))
    const id = new URL(res.headers.get('location')!, BASE).searchParams.get('request')!
    expect((await w.call(person, 'GET', `/api/v1/oauth/requests/${id}`)).body.scopes).toEqual([{ scope: 'specs:read', granted: true }])
    const refused = await w.call(person, 'POST', `/api/v1/oauth/requests/${id}/decision`, { allow: true, scopes: ['specs:write'] })
    expect([refused.status, refused.body.error.code]).toEqual([422, 'scope_not_requested'])
    // write too, on the same grant
    const second = await codeFor({ clientId, person, scope: 'specs:write' })
    expect((await exchange({ code: second.code, verifier: second.verifier, clientId })).body.scope).toBe('specs:write')
    const [after] = (await w.t.admin`select id, scopes from oauth_grants where user_id = ${person.userId} and client_id = ${clientId} and revoked_at is null`) as Array<Record<string, any>>
    expect(after).toEqual({ id: grant!.id, scopes: ['specs:read', 'specs:write'] })
    expect((await oauthAudit(grant!.id)).map((r) => [r.action, r.actor_type, r.org_id, r.details.scopes])).toEqual([
      ['oauth.grant_created', 'user', null, ['specs:read']],
      ['oauth.grant_extended', 'user', null, ['specs:read', 'specs:write']],
    ])
  })

  test('our own program is asked about like any other, also for what the person allowed it before, and the page says that the answer stays on this computer', async () => {
    const person = await w.signIn(uniqueEmail('consent-again'))
    await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read'], resources: ['/mcp', '/api'] })
    const { challenge } = pkcePair()
    const open = async (clientId: string, redirectUri: string, scope: string, resource?: string) => {
      const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', scope, resource }))
      const id = new URL(res.headers.get('location')!, BASE).searchParams.get('request')!
      return (await w.call(person, 'GET', `/api/v1/oauth/requests/${id}`)).body
    }
    // Its id is no secret, and any program on the computer can listen at a port: nothing in the answer may let the page go on by itself
    const granted = [{ scope: 'specs:read', granted: true }]
    const again = await open(FIRST_PARTY_CLIENT_ID, 'http://localhost:6477/callback', 'specs:read', `${BASE}/api`)
    expect(again).toMatchObject({ loopbackOnly: true, redirectHost: 'localhost', scopes: granted, client: { verified: true, kind: 'first_party' } })
    const registered = await aClient('Asked again')
    await issueTestGrant({ db: w.t.db, userId: person.userId, clientId: registered, scopes: ['specs:read'], resources: ['/mcp'] })
    const other = await open(registered, CB, 'specs:read')
    expect(other).toMatchObject({ scopes: granted, client: { verified: false } })
    expect(Object.keys(again).sort()).toEqual(Object.keys(other).sort())
  })
})

describe('the token endpoint (M2)', () => {
  test('a code gives one token pair, with the redirect URI, verifier and resource of its request', async () => {
    const clientId = await aClient('Token probe')
    const person = await w.signIn(uniqueEmail('token-code'))
    const c = await codeFor({ clientId, person, scope: 'specs:read' })
    expect([c.back.searchParams.get('state'), c.back.searchParams.get('iss'), c.code.startsWith('ngac_')]).toEqual([c.state, ISS, true])
    for (const [o, error] of [
      [{ redirectUri: `${CB}/x` }, 'invalid_grant'],
      [{ verifier: pkcePair().verifier }, 'invalid_grant'],
      [{ clientId: FIRST_PARTY_CLIENT_ID, redirectUri: CB }, 'invalid_grant'],
      [{ resource: `${BASE}/api` }, 'invalid_target'],
      [{ resource: '/mcp' }, 'invalid_target'],
    ] as Array<[Record<string, string>, string]>) {
      const res = await exchange({ code: c.code, verifier: c.verifier, clientId, ...o })
      expect([o, res.status, res.body.error, typeof res.body.error_description]).toEqual([o, 400, error, 'string'])
    }
    const res = await exchange({ code: c.code, verifier: c.verifier, clientId, resource: `${BASE}/mcp` })
    expect(res.status).toBe(200)
    expect(OAuthTokenResponse.parse(res.body)).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'specs:read' })
    expect([res.body.access_token.slice(0, 5), res.body.refresh_token.slice(0, 5), res.headers.get('cache-control'), res.headers.get('pragma')]).toEqual(['ngat_', 'ngrt_', 'no-store', 'no-cache'])
    expect(await verifyFor(res.body.access_token)).toMatchObject({ kind: 'oauth', userId: person.userId, clientId, clientName: 'Token probe', scopes: ['specs:read'], resource: `${BASE}/mcp` })
    expect(await verifyFor(res.body.access_token, '/api')).toBeNull()
    // the code again: refused, and the tokens it gave stop working
    const again = await exchange({ code: c.code, verifier: c.verifier, clientId })
    expect([again.status, again.body.error]).toEqual([400, 'invalid_grant'])
    expect(await verifyFor(res.body.access_token)).toBeNull()
    expect((await refresh({ refreshToken: res.body.refresh_token, clientId })).body.error).toBe('invalid_grant')
    // the hashes are stored, never the tokens
    const stored = JSON.stringify(await w.t.admin`select * from oauth_tokens t join oauth_grants g on g.id = t.grant_id where g.user_id = ${person.userId}`)
    expect(stored).not.toMatch(/ngat_|ngrt_|ngac_/)
  })

  test('a code works for 60 seconds; malformed requests are invalid_request, unknown grant types unsupported_grant_type', async () => {
    const clientId = await aClient('Token expiry probe')
    const person = await w.signIn(uniqueEmail('token-expiry'))
    const c = await codeFor({ clientId, person })
    w.clock.now += 61_000
    expect((await exchange({ code: c.code, verifier: c.verifier, clientId })).body.error).toBe('invalid_grant')
    expect((await form('/api/v1/oauth/token', { grant_type: 'password', client_id: clientId })).body.error).toBe('unsupported_grant_type')
    expect((await form('/api/v1/oauth/token', { client_id: clientId })).body.error).toBe('invalid_request')
    expect((await form('/api/v1/oauth/token', { grant_type: 'authorization_code', client_id: clientId, code: c.code })).body.error).toBe('invalid_request')
    const twice = await w.fetch(`${BASE}/api/v1/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&grant_type=refresh_token&client_id=${clientId}` })
    expect([twice.status, ((await twice.json()) as { error: string }).error]).toEqual([400, 'invalid_request'])
    const json = await w.fetch(`${BASE}/api/v1/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(json.status).toBe(415)
  })

  test('a refresh rotates; the old token again within 10 s is only refused, later it revokes the grant and is audited', async () => {
    const clientId = await aClient('Refresh probe')
    const person = await w.signIn(uniqueEmail('token-refresh'))
    const c = await codeFor({ clientId, person })
    const one = (await exchange({ code: c.code, verifier: c.verifier, clientId })).body
    const two = await refresh({ refreshToken: one.refresh_token, clientId })
    expect([two.status, two.body.scope]).toEqual([200, 'specs:read specs:write'])
    expect(two.body.refresh_token).not.toBe(one.refresh_token)
    expect(await verifyFor(two.body.access_token)).not.toBeNull()
    // within 10 seconds: two requests of the client racing
    w.clock.now += 5_000
    expect((await refresh({ refreshToken: one.refresh_token, clientId })).body.error).toBe('invalid_grant')
    expect(await verifyFor(two.body.access_token)).not.toBeNull()
    // another client's refresh token
    expect((await refresh({ refreshToken: two.body.refresh_token, clientId: FIRST_PARTY_CLIENT_ID })).body.error).toBe('invalid_grant')
    // later: a stolen token in use; everything of the grant stops
    w.clock.now += 6_000
    expect((await refresh({ refreshToken: one.refresh_token, clientId })).body.error).toBe('invalid_grant')
    expect(await verifyFor(two.body.access_token)).toBeNull()
    expect((await refresh({ refreshToken: two.body.refresh_token, clientId })).body.error).toBe('invalid_grant')
    const [grant] = (await w.t.admin`select id, revoked_reason from oauth_grants where user_id = ${person.userId} and client_id = ${clientId}`) as Array<Record<string, any>>
    expect(grant!.revoked_reason).toBe('refresh_reuse')
    expect((await oauthAudit(grant!.id)).map((r) => [r.action, r.actor_type, r.org_id])).toEqual([
      ['oauth.grant_created', 'user', null],
      ['oauth.grant_revoked', 'system', null],
      ['oauth.refresh_reuse', 'system', null],
    ])
  })

  test('what a newer release allowed stays with the program: this one gives nothing for it, and neither a refresh nor a new consent takes it away', async () => {
    const person = await w.signIn(uniqueEmail('token-newer'))
    const clientId = await aClient('Of tomorrow')
    const one = await issueTestGrant({ db: w.t.db, userId: person.userId, clientId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const give = async (scopes: string) => {
      await w.t.admin`update oauth_tokens set scopes = ${scopes}::text[] where grant_id = ${one.grantId}`
      await w.t.admin`update oauth_grants set scopes = ${scopes}::text[] where id = ${one.grantId}`
    }
    const listed = async () => (await w.call(person, 'GET', '/api/v1/me/oauth-grants')).body.grants.map((grant: { scopes: string[] }) => grant.scopes)
    const inNewest = async () => ((await w.t.admin`select distinct scopes from oauth_tokens where grant_id = ${one.grantId} and created_at = (select max(created_at) from oauth_tokens where grant_id = ${one.grantId})`) as Array<{ scopes: string[] }>).map(({ scopes }) => scopes)
    await give('{specs:read,of_tomorrow:read}')
    w.clock.now += 1_000
    const next = await refresh({ refreshToken: one.refreshToken, clientId })
    expect([next.status, next.body.scope]).toEqual([200, 'specs:read'])
    expect(await inNewest()).toEqual([['specs:read', 'of_tomorrow:read']])
    // whoever asks for fewer gets those alone
    w.clock.now += 1_000
    expect((await refresh({ refreshToken: next.body.refresh_token, clientId, scope: 'specs:read' })).body.scope).toBe('specs:read')
    expect(await inNewest()).toEqual([['specs:read']])

    // a code that was given for it there and is exchanged here
    w.clock.now += 1_000
    const code = await codeFor({ clientId, person, scope: 'specs:read' })
    await w.t.admin`update oauth_codes set scopes = '{specs:read,of_tomorrow:read}'::text[] where grant_id = ${one.grantId}`
    const given = await exchange({ code: code.code, verifier: code.verifier, clientId })
    expect([given.status, given.body.scope]).toEqual([200, 'specs:read'])
    expect(await inNewest()).toEqual([['specs:read', 'of_tomorrow:read']])

    // one that has nothing else can still be seen and disconnected
    await give('{of_tomorrow:read}')
    expect(await listed()).toEqual([[]])
    await codeFor({ clientId, person, scope: 'specs:read' })
    expect(await listed()).toEqual([['specs:read']])
    expect(((await w.t.admin`select scopes from oauth_grants where id = ${one.grantId}`) as Array<{ scopes: string[] }>).map(({ scopes }) => scopes)).toEqual([['specs:read', 'of_tomorrow:read']])
    expect((await w.call(person, 'DELETE', `/api/v1/me/oauth-grants/${one.grantId}`)).status).toBe(204)
  })

  test('a refresh may narrow its scopes, never widen them; it switches resources only within the grant and the client', async () => {
    const person = await w.signIn(uniqueEmail('token-narrow'))
    const desktop = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp', '/api'], now: new Date(w.clock.now) })
    const narrow = await refresh({ refreshToken: desktop.refreshToken, clientId: FIRST_PARTY_CLIENT_ID, scope: 'specs:read' })
    expect([narrow.status, narrow.body.scope]).toEqual([200, 'specs:read'])
    expect((await refresh({ refreshToken: narrow.body.refresh_token, clientId: FIRST_PARTY_CLIENT_ID, scope: 'specs:read specs:write' })).body.error).toBe('invalid_scope')
    // the first-party client moves between /mcp and /api with its refresh token
    const api = await refresh({ refreshToken: narrow.body.refresh_token, clientId: FIRST_PARTY_CLIENT_ID, resource: `${BASE}/api` })
    expect(api.status).toBe(200)
    expect(await verifyFor(api.body.access_token, '/api')).toMatchObject({ resource: `${BASE}/api`, scopes: ['specs:read'] })
    expect(await verifyFor(api.body.access_token, '/mcp')).toBeNull()
    const mcp = await refresh({ refreshToken: api.body.refresh_token, clientId: FIRST_PARTY_CLIENT_ID, resource: `${BASE}/mcp` })
    expect(await verifyFor(mcp.body.access_token, '/mcp')).not.toBeNull()
    // a registered client has /mcp only
    const clientId = await aClient('Narrow probe')
    const c = await codeFor({ clientId, person })
    const pair = (await exchange({ code: c.code, verifier: c.verifier, clientId })).body
    expect((await refresh({ refreshToken: pair.refresh_token, clientId, resource: `${BASE}/api` })).body.error).toBe('invalid_target')
    expect((await refresh({ refreshToken: pair.refresh_token, clientId, resource: 'https://other.example/mcp' })).body.error).toBe('invalid_target')
  })
})

describe('revocation (M2)', () => {
  test('200 whatever the token; an access token revokes itself, a refresh token its family; another client changes nothing', async () => {
    const person = await w.signIn(uniqueEmail('revoke'))
    expect((await form('/api/v1/oauth/revoke', { token: 'ngat_unknown', client_id: FIRST_PARTY_CLIENT_ID })).status).toBe(200)
    expect((await form('/api/v1/oauth/revoke', { token: 'something else' })).status).toBe(200)
    const missing = await form('/api/v1/oauth/revoke', { client_id: FIRST_PARTY_CLIENT_ID })
    expect([missing.status, missing.body.error]).toEqual([400, 'invalid_request'])

    const g = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    // another client: nothing happens
    expect((await form('/api/v1/oauth/revoke', { token: g.accessToken, client_id: 'ngc_another' })).status).toBe(200)
    expect(await verifyFor(g.accessToken)).not.toBeNull()
    // the access token alone
    expect((await form('/api/v1/oauth/revoke', { token: g.accessToken, client_id: FIRST_PARTY_CLIENT_ID })).status).toBe(200)
    expect(await verifyFor(g.accessToken)).toBeNull()
    const next = await refresh({ refreshToken: g.refreshToken, clientId: FIRST_PARTY_CLIENT_ID })
    expect(next.status).toBe(200)
    // the refresh token: its whole family
    expect((await form('/api/v1/oauth/revoke', { token: next.body.refresh_token, client_id: FIRST_PARTY_CLIENT_ID })).status).toBe(200)
    expect(await verifyFor(next.body.access_token)).toBeNull()
    expect((await refresh({ refreshToken: next.body.refresh_token, clientId: FIRST_PARTY_CLIENT_ID })).body.error).toBe('invalid_grant')
  })
})

describe('who a token is (M2)', () => {
  test('a token stops at its expiry, when its person is disabled and when its grant is revoked', async () => {
    const [p1, p2, p3] = [await w.signIn(uniqueEmail('verify-ttl')), await w.signIn(uniqueEmail('verify-user')), await w.signIn(uniqueEmail('verify-grant'))]
    const now = () => new Date(w.clock.now)
    const ttl = await issueTestGrant({ db: w.t.db, userId: p1.userId, scopes: ['specs:read'], resources: ['/mcp'], now: now() })
    w.clock.now += 3_599_000
    expect(await verifyFor(ttl.accessToken)).not.toBeNull()
    w.clock.now += 1_000
    expect(await verifyFor(ttl.accessToken)).toBeNull()

    const user = await issueTestGrant({ db: w.t.db, userId: p2.userId, scopes: ['specs:read'], resources: ['/mcp'], now: now() })
    expect(await verifyFor(user.accessToken)).not.toBeNull()
    await w.t.admin`update users set disabled_at = ${now()} where id = ${p2.userId}`
    expect(await verifyFor(user.accessToken)).toBeNull()
    expect((await refresh({ refreshToken: user.refreshToken, clientId: FIRST_PARTY_CLIENT_ID })).body.error).toBe('invalid_grant')
    await w.t.admin`update users set disabled_at = null where id = ${p2.userId}`

    const grant = await issueTestGrant({ db: w.t.db, userId: p3.userId, scopes: ['specs:read'], resources: ['/mcp'], now: now() })
    await w.t.admin`update oauth_grants set revoked_at = ${now()}, revoked_reason = 'person' where id = ${grant.grantId}`
    expect(await verifyFor(grant.accessToken)).toBeNull()
  })

  test('an /api token is its person on session_or_token routes, within its scopes; /mcp tokens and a cookie with it are refused', async () => {
    const owner = await w.signIn(uniqueEmail('verify-route'))
    const org = await createOrg(w, owner, 'OAuth route org', `oauth-route-${Date.now().toString(36)}`)
    const api = await issueTestGrant({ db: w.t.db, userId: owner.userId, scopes: ['specs:read'], resources: ['/api'], now: new Date(w.clock.now) })
    const mcp = await issueTestGrant({ db: w.t.db, userId: owner.userId, clientId: await aClient('Route probe'), scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const get = (token: string, headers: Record<string, string> = {}) => w.call(null, 'GET', `/api/v1/orgs/${org.id}`, undefined, { authorization: `Bearer ${token}`, ...headers })
    // authenticated as the person, but no OAuth scope reaches this route yet
    const scoped = await get(api.accessToken)
    expect([scoped.status, scoped.headers.get('www-authenticate')]).toEqual([403, 'Bearer error="insufficient_scope", scope="org:read"'])
    const wrong = await get(mcp.accessToken)
    expect([wrong.status, wrong.headers.get('www-authenticate')]).toEqual([401, `Bearer error="invalid_token", resource_metadata="${BASE}/.well-known/oauth-protected-resource/api"`])
    expect((await get(api.accessToken, { cookie: owner.cookie })).status).toBe(400)
    // a session-only route
    expect((await w.call(null, 'GET', '/api/v1/me', undefined, { authorization: `Bearer ${api.accessToken}` })).status).toBe(401)
    const lines = JSON.stringify(w.logs())
    expect(lines).toContain('"event":"oauth_auth_failed"')
    expect(lines).toContain('"reason":"wrong_resource"')
  })

  test('the helper issueTestGrant extends a live grant as a second consent would', async () => {
    const person = await w.signIn(uniqueEmail('helper-grant'))
    const now = new Date(w.clock.now)
    const one = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read'], resources: ['/mcp'], now })
    const two = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:write'], resources: ['/api'], resource: '/api', now })
    expect(two.grantId).toBe(one.grantId)
    const [g] = (await w.t.admin`select scopes, resources from oauth_grants where id = ${one.grantId}`) as Array<Record<string, any>>
    expect(g).toEqual({ scopes: ['specs:read', 'specs:write'], resources: ['/mcp', '/api'] })
    expect(await verifyFor(two.accessToken, '/api')).toMatchObject({ scopes: ['specs:write'] })
    await expect(issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read'], resources: ['/mcp'], resource: '/api' })).rejects.toThrow('not one of')
  })
})

/**
 * The OAuth 2.0 Security Best Current Practice (RFC 9700) for public clients, one test per item that applies here; the
 * cases in the describes above go further.
 */
describe('OAuth 2.0 Security BCP for public clients (M3)', () => {
  const metadata = async () => (await w.call(null, 'GET', '/.well-known/oauth-authorization-server')).body

  test('BCP: PKCE is required, with S256 only', async () => {
    const clientId = await aClient('BCP PKCE')
    const { challenge } = pkcePair()
    const ask = async (q: Record<string, string | undefined>) => {
      const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, state: 's', ...q }))
      return new URL(res.headers.get('location') ?? 'http://nothing').searchParams.get('error')
    }
    expect(await ask({})).toBe('invalid_request')
    expect(await ask({ code_challenge: challenge, code_challenge_method: 'plain' })).toBe('invalid_request')
    expect((await metadata()).code_challenge_methods_supported).toEqual(['S256'])
    const person = await w.signIn(uniqueEmail('bcp-pkce'))
    const c = await codeFor({ clientId, person, scope: 'specs:read' })
    expect((await exchange({ code: c.code, verifier: pkcePair().verifier, clientId })).body.error).toBe('invalid_grant')
  })

  test('BCP: redirect URIs are matched exactly (loopback ports aside)', async () => {
    const clientId = await aClient('BCP redirect')
    const { challenge } = pkcePair()
    for (const uri of [`${CB}/more`, `${CB}?x=1`, 'http://localhost:9999/CB', 'https://localhost:9999/cb']) {
      const res = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: uri, code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))
      expect([uri, res.headers.get('location')]).toEqual([uri, '/oauth/error?code=invalid_redirect_uri'])
    }
    const person = await w.signIn(uniqueEmail('bcp-redirect'))
    const c = await codeFor({ clientId, person, scope: 'specs:read', redirectUri: 'http://localhost:4321/cb' })
    expect((await exchange({ code: c.code, verifier: c.verifier, clientId, redirectUri: CB })).body.error).toBe('invalid_grant')
  })

  test('BCP: no implicit grant and no password grant', async () => {
    const clientId = await aClient('BCP implicit')
    const { challenge } = pkcePair()
    const res = await w.call(null, 'GET', authorizePath({ response_type: 'token', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('unsupported_response_type')
    const m = await metadata()
    expect([m.response_types_supported, m.grant_types_supported]).toEqual([['code'], ['authorization_code', 'refresh_token']])
    expect((await form('/api/v1/oauth/token', { grant_type: 'password', client_id: clientId, username: 'a', password: 'b' })).body.error).toBe('unsupported_grant_type')
  })

  test('BCP: refresh tokens rotate, and an old one used again after the grace revokes the grant', async () => {
    const clientId = await aClient('BCP rotation')
    const person = await w.signIn(uniqueEmail('bcp-rotation'))
    const c = await codeFor({ clientId, person, scope: 'specs:read' })
    const first = (await exchange({ code: c.code, verifier: c.verifier, clientId })).body
    const second = (await refresh({ refreshToken: first.refresh_token, clientId })).body
    expect(second.refresh_token).not.toBe(first.refresh_token)
    w.clock.now += 11_000
    expect((await refresh({ refreshToken: first.refresh_token, clientId })).body.error).toBe('invalid_grant')
    expect(await verifyFor(second.access_token)).toBeNull()
  })

  test('BCP: the authorization response carries iss (mix-up defence, RFC 9207)', async () => {
    const clientId = await aClient('BCP iss')
    const person = await w.signIn(uniqueEmail('bcp-iss'))
    const c = await codeFor({ clientId, person, scope: 'specs:read' })
    expect(c.back.searchParams.get('iss')).toBe(ISS)
    expect((await metadata()).authorization_response_iss_parameter_supported).toBe(true)
  })
})

describe('Connected apps, controls and deletion (M3)', () => {
  const grantsOf = (p: Person, app: Pick<WorldApp, 'call'> = w) => app.call(p, 'GET', '/api/v1/me/oauth-grants')

  test("Connected apps lists a person's live grants with the app, scopes and what it last said; Revoke stops every token on the next call", async () => {
    const p = await w.signIn(uniqueEmail('connected'))
    const other = await w.signIn(uniqueEmail('connected-other'))
    const clientId = (await register({ ...CLIENT, client_name: 'Connected probe', client_uri: 'https://probe.example.com/about' })).body.client_id as string
    const desktop = await issueTestGrant({ db: w.t.db, userId: p.userId, scopes: ['specs:read'], resources: ['/mcp', '/api'], now: new Date(w.clock.now) })
    w.clock.now += 1_000
    const c = await codeFor({ clientId, person: p, scope: 'specs:read specs:write' })
    const ua = 'ProbeClient/2.1 (+https://probe.example.com)'
    const tokens = await form('/api/v1/oauth/token', { grant_type: 'authorization_code', code: c.code, client_id: clientId, redirect_uri: CB, code_verifier: c.verifier }, w, BASE, { 'user-agent': ua })
    expect(tokens.status).toBe(200)

    const list = await grantsOf(p)
    expect([list.status, list.headers.get('cache-control'), list.body.limit, list.body.endedByLimit]).toEqual([200, 'no-store', 50, []])
    expect(list.body.grants.map((g: any) => g.client.id)).toEqual([clientId, FIRST_PARTY_CLIENT_ID])
    const grantId = list.body.grants[0].id as string
    expect(list.body.grants[0]).toMatchObject({
      client: { id: clientId, name: 'Connected probe', kind: 'registered', host: 'probe.example.com', verified: false },
      scopes: ['specs:read', 'specs:write'],
      resources: ['/mcp'],
      lastClientInfo: { userAgent: ua },
    })
    expect(list.body.grants[1]).toMatchObject({ id: desktop.grantId, client: { id: FIRST_PARTY_CLIENT_ID, kind: 'first_party', host: null, verified: true }, resources: ['/mcp', '/api'], lastClientInfo: null })
    expect(list.text).not.toMatch(/ng(at|rt|ac)_/)

    // Another person sees none of them and cannot revoke them; an OAuth token cannot use Connected apps at all
    expect((await grantsOf(other)).body.grants).toEqual([])
    expect((await w.call(other, 'DELETE', `/api/v1/me/oauth-grants/${grantId}`)).status).toBe(404)
    expect(await verifyFor(tokens.body.access_token)).not.toBeNull()
    expect((await w.call(null, 'GET', '/api/v1/me/oauth-grants', undefined, { authorization: `Bearer ${desktop.accessToken}` })).status).toBe(401)
    expect((await w.call(null, 'GET', '/api/v1/me/oauth-grants')).status).toBe(401)

    const gone = await w.call(p, 'DELETE', `/api/v1/me/oauth-grants/${grantId}`)
    expect(gone.status).toBe(204)
    expect(await verifyFor(tokens.body.access_token)).toBeNull()
    expect((await refresh({ refreshToken: tokens.body.refresh_token, clientId })).body.error).toBe('invalid_grant')
    expect((await grantsOf(p)).body.grants.map((g: any) => g.id)).toEqual([desktop.grantId])
    expect((await w.call(p, 'DELETE', `/api/v1/me/oauth-grants/${grantId}`)).status).toBe(404)
    expect(await verifyFor(desktop.accessToken)).not.toBeNull()
    expect((await oauthAudit(grantId)).filter((r) => r.action === 'oauth.grant_revoked')).toEqual([
      { action: 'oauth.grant_revoked', org_id: null, actor_type: 'user', actor_id: p.userId, target_type: 'oauth_grant', target_id: grantId, details: { client_id: clientId, client_kind: 'registered', reason: 'person' } },
    ])
  })

  test('the 51st grant of a person ends the one used longest ago; Connected apps names that app until it is connected again', async () => {
    const p = await w.signIn(uniqueEmail('limit'))
    const at = (minutesAgo: number) => new Date(w.clock.now - minutesAgo * 60_000)
    const run = Date.now().toString(36)
    const clients: string[] = []
    for (let i = 0; i < 50; i++) {
      const id = `ngc_limit${i}_${run}`
      clients.push(id)
      await w.t.admin`insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources) values (${id}, 'registered', ${`Limit app ${i}`}, array['http://localhost:9999/cb'], array['/mcp'])`
      await w.t.admin`insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at)
        values (${crypto.randomUUID()}, ${p.userId}, ${id}, array['specs:read'], array['/mcp'], ${at(500)}, ${at(100 - i)})`
    }
    const newcomer = await aClient('Limit newcomer')
    await codeFor({ clientId: newcomer, person: p, scope: 'specs:read' })
    const list = (await grantsOf(p)).body
    expect(list.grants).toHaveLength(50)
    expect(list.grants[0].client.id).toBe(newcomer)
    expect(list.grants.map((g: any) => g.client.id)).not.toContain(clients[0])
    expect(list.endedByLimit).toEqual([{ id: expect.any(String), client: { id: clients[0], name: 'Limit app 0', kind: 'registered', host: null, verified: false }, revokedAt: new Date(w.clock.now).toISOString() }])
    expect((await oauthAudit(list.endedByLimit[0].id)).map((r) => [r.action, r.actor_type, r.details.reason])).toEqual([['oauth.grant_revoked', 'user', 'grant_limit']])
    // Connected again (another consent): no longer named
    await issueTestGrant({ db: w.t.db, userId: p.userId, clientId: clients[0], scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    expect((await grantsOf(p)).body.endedByLimit).toEqual([])
  })

  test('specs.oauth_registration off: registration answers 503 and a new metadata document the error page; stored clients and the desktop app keep working', async () => {
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.oauth_registration', { enabled: false }]])), logger })
    await flags.start()
    let fetched = 0
    try {
      const off = w.app({ deps: { flags } })
      const p = await w.signIn(uniqueEmail('kill-switch'))
      const clientId = await aClient('Kill switch probe')
      const c = await codeFor({ clientId, person: p, scope: 'specs:read' })
      const pair = (await exchange({ code: c.code, verifier: c.verifier, clientId })).body
      const desktop = await issueTestGrant({ db: w.t.db, userId: p.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })

      const reg = await off.call(null, 'POST', '/api/v1/oauth/register', CLIENT)
      expect([reg.status, reg.body, reg.headers.get('access-control-allow-origin')]).toEqual([503, { error: 'temporarily_unavailable', error_description: 'Client registration is turned off for now' }, '*'])
      expect(off.deps.metrics.registry.render()).toMatch(/oauth_registrations_total\{result="disabled"\} 1\b/)

      setClientDocumentFetcherForTests(async () => {
        fetched++
        throw new Error('nothing is fetched while registration is off')
      })
      const { challenge } = pkcePair()
      const ask = (clientIdAsked: string, redirectUri: string) =>
        off.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientIdAsked, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))
      const doc = await ask('https://new-tool.example/oauth/client.json', 'http://127.0.0.1/callback')
      expect([doc.status, doc.headers.get('location'), fetched]).toEqual([302, '/oauth/error?code=registration_disabled', 0])

      // A stored client signs in, refreshes and verifies; so does the desktop app
      expect((await ask(clientId, CB)).headers.get('location')).toStartWith('/oauth/consent?request=')
      const r1 = await form('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: pair.refresh_token, client_id: clientId }, off)
      expect(r1.status).toBe(200)
      expect(await off.deps.oauth.verifier.verifyAccessToken(r1.body.access_token, '/mcp')).not.toBeNull()
      const r2 = await form('/api/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: desktop.refreshToken, client_id: FIRST_PARTY_CLIENT_ID }, off)
      expect(r2.status).toBe(200)
      expect(await off.deps.oauth.verifier.verifyAccessToken(r2.body.access_token, '/mcp')).not.toBeNull()
    } finally {
      setClientDocumentFetcherForTests(null)
      await flags.stop()
    }
  })

  test("OPS-07's deletion step oauth.person revokes and deletes a person's grants, is safe to run twice, and runs in every person's deletion", async () => {
    const p = await w.signIn(uniqueEmail('deleted'))
    const keep = await w.signIn(uniqueEmail('kept'))
    const clientId = await aClient('Deletion probe')
    const c = await codeFor({ clientId, person: p, scope: 'specs:read' })
    const one = (await exchange({ code: c.code, verifier: c.verifier, clientId })).body
    const two = await issueTestGrant({ db: w.t.db, userId: p.userId, scopes: ['specs:read'], resources: ['/mcp', '/api'], now: new Date(w.clock.now) })
    const kept = await issueTestGrant({ db: w.t.db, userId: keep.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    // A request the person opened and did not decide
    const { challenge } = pkcePair()
    const opened = await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))
    expect((await w.call(p, 'GET', `/api/v1/oauth/requests/${new URL(opened.headers.get('location')!, BASE).searchParams.get('request')}`)).status).toBe(200)

    const rowsOf = async () => {
      const [r] = (await w.t.admin`select
        (select count(*)::int from oauth_grants where user_id = ${p.userId}) as grants,
        (select count(*)::int from oauth_requests where user_id = ${p.userId}) as requests,
        (select count(*)::int from oauth_tokens t join oauth_grants g on g.id = t.grant_id where g.user_id = ${p.userId}) as tokens`) as Array<Record<string, number>>
      return r
    }
    expect(await rowsOf()).toEqual({ grants: 2, requests: 2, tokens: 4 })
    const grantIds = ((await w.t.admin`select id from oauth_grants where user_id = ${p.userId}`) as Array<{ id: string }>).map((g) => g.id)

    const first = await deleteOAuthPerson(w.t.db, w.deps.auditSink, p.userId, new Date(w.clock.now))
    expect(first).toEqual({ grants_revoked: 2, grants_deleted: 2, tokens_deleted: 4, codes_deleted: 1, requests_deleted: 2 })
    expect(await rowsOf()).toEqual({ grants: 0, requests: 0, tokens: 0 })
    expect(await verifyFor(one.access_token)).toBeNull()
    expect(await verifyFor(two.accessToken)).toBeNull()
    expect((await refresh({ refreshToken: two.refreshToken, clientId: FIRST_PARTY_CLIENT_ID })).body.error).toBe('invalid_grant')
    expect(await verifyFor(kept.accessToken)).not.toBeNull()
    const revoked = (await w.t.admin`select org_id, actor_type, actor_id, target_id, details from audit_events
      where action = 'oauth.grant_revoked' and target_id = any(${textArray(grantIds)}::text[]) order by target_id`) as Array<Record<string, any>>
    expect(revoked).toEqual(
      grantIds
        .sort()
        .map((id) => ({ org_id: null, actor_type: 'system', actor_id: 'privacy.deletion', target_id: id, details: expect.objectContaining({ reason: 'account_deleted' }) })),
    )

    expect(await deleteOAuthPerson(w.t.db, w.deps.auditSink, p.userId, new Date(w.clock.now))).toEqual({ grants_revoked: 0, grants_deleted: 0, tokens_deleted: 0, codes_deleted: 0, requests_deleted: 0 })

    registerOAuthDeletionStep()
    registerOAuthDeletionStep()
    const steps = stepsFor('user').map((s) => s.name)
    expect(steps.indexOf(OAUTH_DELETION_STEP)).toBeGreaterThan(steps.indexOf('credentials'))
    expect(steps.indexOf(OAUTH_DELETION_STEP)).toBeLessThan(steps.indexOf('rows'))
    expect(stepsFor('org').map((s) => s.name)).not.toContain(OAUTH_DELETION_STEP)
  })

  test('an operator revokes every grant of a client, turns it off and on again (bun run admin oauth …)', async () => {
    const [a, b] = [await w.signIn(uniqueEmail('operator-a')), await w.signIn(uniqueEmail('operator-b'))]
    const clientId = await aClient('Operator probe')
    const pairs = []
    for (const person of [a, b]) {
      const c = await codeFor({ clientId, person, scope: 'specs:read' })
      pairs.push((await exchange({ code: c.code, verifier: c.verifier, clientId })).body)
    }
    const out: string[] = []
    const err: string[] = []
    const admin = (args: string[]) =>
      runAdmin(['oauth', ...args, '--reason', 'INC-7 leaked tokens', '--operator', 'ops@nexgile.test'], {}, {
        io: { out: (l) => void out.push(l), err: (l) => void err.push(l) },
        db: w.t.db,
        config: w.config,
        now: () => new Date(w.clock.now),
      })
    const { challenge } = pkcePair()
    const authorize = async () =>
      (await w.call(null, 'GET', authorizePath({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))).headers.get('location') ?? ''

    expect(await admin(['revoke-client', '--client', clientId])).toBe(0)
    expect(out.at(-1)).toBe(`client ${clientId}: 2 grant(s) revoked; their tokens stop working on the next request`)
    for (const pair of pairs) {
      expect(await verifyFor(pair.access_token)).toBeNull()
      expect((await refresh({ refreshToken: pair.refresh_token, clientId })).body.error).toBe('invalid_grant')
    }
    expect(await authorize()).toStartWith('/oauth/consent?request=')

    expect(await admin(['revoke-client', '--client', clientId, '--disable'])).toBe(0)
    expect(await authorize()).toBe('/oauth/error?code=client_disabled')
    expect(await admin(['revoke-client', '--client', FIRST_PARTY_CLIENT_ID, '--disable'])).toBe(1)
    expect(err.at(-1)).toStartWith("admin: Nexgile's own client cannot be turned off")
    expect(await admin(['revoke-client', '--client', 'ngc_nobodyHasThisClientId'])).toBe(1)
    expect(await admin(['enable-client', '--client', clientId])).toBe(0)
    expect(await authorize()).toStartWith('/oauth/consent?request=')
    expect(await admin(['enable-client', '--client', clientId])).toBe(0)
    expect(out.at(-1)).toBe(`client ${clientId} is not turned off; nothing was changed`)

    const changes = (await w.t.admin`select org_id, actor_type, actor_id, target_type, details from audit_events where action = 'oauth.client_changed' and target_id = ${clientId} order by occurred_at, id`) as Array<Record<string, any>>
    const common = { org_id: null, actor_type: 'operator', actor_id: 'ops@nexgile.test', target_type: 'oauth_client' }
    const details = { client_id: clientId, client_kind: 'registered', reason: 'INC-7 leaked tokens' }
    expect(changes).toEqual([
      { ...common, details: { ...details, disabled: false, grants_revoked: 2 } },
      { ...common, details: { ...details, disabled: true, grants_revoked: 0 } },
      { ...common, details: { ...details, disabled: false, grants_revoked: 0 } },
    ])
    const grants = (await w.t.admin`select a.actor_type, a.details->>'reason' as reason from audit_events a
      join oauth_grants g on g.id::text = a.target_id where a.action = 'oauth.grant_revoked' and g.client_id = ${clientId}`) as Array<Record<string, any>>
    expect(grants).toEqual([
      { actor_type: 'operator', reason: 'admin' },
      { actor_type: 'operator', reason: 'admin' },
    ])
  })
})

/**
 * Clients signing in end to end (acceptance criteria of HND-06 step 13): the MCP SDK's `auth()` by registration and by
 * client ID metadata document, and the desktop's two flows from `packages/shared/src/auth/oauth.ts` unchanged. The
 * server answers at `https://specs.nexgile.test` (the desktop's discovery fetches only https, non-private hosts), served
 * in process: the global fetch sends that host to the app and everything else (the fake identity provider, the
 * desktop's loopback callback server) to the network. HND-01's MCP endpoint answers at `/mcp` (its `whoami` tool names
 * the token's person, and the desktop's two sign-ins end with `list_work_items`); `openUrl` is replaced (mock.module) by the browser step of `approveConsentForTest`.
 */
describe('clients signing in end to end (M2)', () => {
  const HOST = 'https://specs.nexgile.test'
  let desk: WorldApp
  let browser: (url: string) => Promise<void> = async () => {
    throw new Error('no browser step set')
  }
  const realFetch = globalThis.fetch
  const deskFetch = (url: string | URL, init?: RequestInit) => desk.fetch(String(url), init)
  const verifyDesk = (token: string) => desk.deps.oauth.verifier.verifyAccessToken(token, `${HOST}/mcp`)
  /** `tools/call whoami` on HND-01's MCP endpoint, with `token` when given. */
  const callMcp = (token?: string) =>
    desk.fetch(`${HOST}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: {} } }),
    })
  /** HND-01: the desktop's sign-in ends with `tools/call list_work_items`; a new person has no items. */
  const listWorkItems = async (token: string) => {
    const res = await desk.fetch(`${HOST}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_work_items', arguments: {} } }),
    })
    const body = (await res.json()) as { result?: { isError?: boolean; structuredContent?: unknown } }
    return { status: res.status, isError: body.result?.isError ?? false, structuredContent: body.result?.structuredContent }
  }
  const documents = new Map<string, unknown>()
  /** A person signed in through the main app (the fake identity provider answers only loopback redirect URIs), with the session under this host's cookie name. */
  const deskPerson = async (email: string) => {
    const s = await w.signIn(email)
    return { ...s, cookie: `${cookieNames(desk.config).session}=${s.token}` }
  }
  const consent = async (authorizeUrl: string, email: string) => approveConsentForTest({ baseUrl: HOST, authorizeUrl, email, person: await deskPerson(email), fetch: desk.fetch })

  beforeAll(async () => {
    desk = w.app({ config: { publicUrl: HOST, publicOrigin: HOST, allowedOrigins: [HOST] } })
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!url.startsWith(`${HOST}/`)) return realFetch(input, init)
        if (input instanceof Request) return desk.fetch(url, { method: input.method, headers: input.headers, ...(input.body ? { body: await input.text() } : {}) })
        return desk.fetch(url, init)
      },
      { preconnect: realFetch.preconnect },
    ) as typeof fetch
    await mock.module('../../../packages/shared/src/utils/open-url.ts', () => ({
      openUrl: (url: string) => browser(url),
      openUrlWith: async () => {},
      openInE2eBrowser: async () => false,
      e2eBrowserScript: () => null,
    }))
    setClientDocumentFetcherForTests(async (url) => {
      const doc = documents.get(url)
      if (!doc) throw new Error(`no document served at ${url}`)
      return { status: 200, headers: new Headers({ 'cache-control': 'max-age=600', 'content-type': 'application/json' }), body: JSON.stringify(doc) }
    })
  })
  afterAll(() => {
    globalThis.fetch = realFetch
    mock.restore()
  })

  /** An in-memory OAuthClientProvider of the SDK; `redirectToAuthorization` keeps the URL. */
  function sdkProvider(redirectUrl: string, clientMetadataUrl?: string) {
    const kept: { info?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier: string; authorizeUrl?: URL } = { verifier: '' }
    const provider: OAuthClientProvider = {
      get redirectUrl() {
        return redirectUrl
      },
      ...(clientMetadataUrl ? { clientMetadataUrl } : {}),
      get clientMetadata() {
        return { client_name: 'SDK probe', redirect_uris: [redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
      },
      state: () => guardedValue(),
      clientInformation: () => kept.info,
      saveClientInformation: (info) => void (kept.info = info),
      tokens: () => kept.tokens,
      saveTokens: (t) => void (kept.tokens = t),
      redirectToAuthorization: (url) => void (kept.authorizeUrl = url),
      saveCodeVerifier: (v) => void (kept.verifier = v),
      codeVerifier: () => kept.verifier,
    }
    return { provider, kept }
  }

  async function sdkSignIn(provider: OAuthClientProvider, kept: { authorizeUrl?: URL }, email: string) {
    expect(await auth(provider, { serverUrl: `${HOST}/mcp`, fetchFn: deskFetch })).toBe('REDIRECT')
    const asked = kept.authorizeUrl!
    expect([asked.origin, asked.pathname, asked.searchParams.get('resource'), asked.searchParams.get('code_challenge_method')]).toEqual([HOST, '/api/v1/oauth/authorize', `${HOST}/mcp`, 'S256'])
    const { redirectTo } = await consent(asked.href, email)
    const back = new URL(redirectTo)
    expect(back.searchParams.get('iss')).toBe(HOST)
    expect(await auth(provider, { serverUrl: `${HOST}/mcp`, authorizationCode: back.searchParams.get('code')!, fetchFn: deskFetch })).toBe('AUTHORIZED')
  }

  test('an oauth route without a token answers 401 naming its resource metadata; with the token it is the person', async () => {
    const none = await callMcp()
    expect([none.status, none.headers.get('www-authenticate')]).toEqual([401, `Bearer resource_metadata="${HOST}/.well-known/oauth-protected-resource/mcp"`])
    const person = await deskPerson(uniqueEmail('e2e-probe'))
    const g = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const ok = await callMcp(g.accessToken)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { result: { structuredContent: { user: { id: string } } } }).result.structuredContent.user.id).toBe(person.userId)
  })

  test("the SDK's auth() signs in by dynamic registration, and the token passes verifyAccessToken for <url>/mcp", async () => {
    const email = uniqueEmail('e2e-sdk-reg')
    const { provider, kept } = sdkProvider('http://localhost:7777/callback')
    await sdkSignIn(provider, kept, email)
    expect(kept.info?.client_id).toMatch(/^ngc_/)
    const p = await verifyDesk(kept.tokens!.access_token)
    expect(p).toMatchObject({ clientId: kept.info!.client_id, clientName: 'SDK probe', resource: `${HOST}/mcp`, scopes: ['specs:read', 'specs:write'] })
    expect((await callMcp(kept.tokens!.access_token)).status).toBe(200)
    // the SDK refreshes with the same resource
    kept.tokens = { ...kept.tokens!, access_token: 'expired' }
    expect(await auth(provider, { serverUrl: `${HOST}/mcp`, fetchFn: deskFetch })).toBe('AUTHORIZED')
    expect(await verifyDesk(kept.tokens!.access_token)).not.toBeNull()
  })

  test("the SDK's auth() signs in with a client ID metadata document, without registering", async () => {
    const docUrl = 'https://sdk-tool.example/oauth/client.json'
    documents.set(docUrl, { client_id: docUrl, client_name: 'SDK document probe', redirect_uris: ['http://127.0.0.1:7778/callback'], token_endpoint_auth_method: 'none' })
    const { provider, kept } = sdkProvider('http://127.0.0.1:7778/callback', docUrl)
    await sdkSignIn(provider, kept, uniqueEmail('e2e-sdk-doc'))
    expect(kept.info?.client_id).toBe(docUrl)
    expect(await verifyDesk(kept.tokens!.access_token)).toMatchObject({ clientId: docUrl, clientName: 'SDK document probe', resource: `${HOST}/mcp` })
    const [{ n }] = (await w.t.admin`select count(*)::int as n from oauth_clients where id = ${docUrl} and kind = 'metadata_document'`) as Array<{ n: number }>
    expect(n).toBe(1)
  })

  test("the desktop's CraftOAuth.authenticate() signs in (registration, consent, token with resource) and refreshes", async () => {
    const shared = (await import(SHARED_OAUTH)) as SharedOAuth
    const email = uniqueEmail('e2e-craft')
    let asked: URL | null = null
    browser = async (url) => {
      asked = new URL(url)
      const { redirectTo } = await consent(url, email)
      // the browser follows the redirect to the desktop's callback server on this computer
      const res = await realFetch(redirectTo)
      expect(res.status).toBe(200)
      await res.text()
    }
    const status: string[] = []
    const craft = new shared.CraftOAuth({ mcpUrl: `${HOST}/mcp` }, { onStatus: (m) => void status.push(m), onError: (m) => void status.push(m) })
    const { tokens, clientId } = await craft.authenticate()
    expect(asked!.searchParams.get('resource')).toBe(`${HOST}/mcp`)
    expect(asked!.searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:89(1[4-9]|2[0-4])\/oauth\/callback$/)
    expect(clientId).toMatch(/^ngc_/)
    const p = await verifyDesk(tokens.accessToken)
    expect(p).toMatchObject({ clientId, clientName: 'Nexgile Code', resource: `${HOST}/mcp` })
    expect((await callMcp(tokens.accessToken)).status).toBe(200)
    expect(await listWorkItems(tokens.accessToken)).toEqual({ status: 200, isError: false, structuredContent: { items: [], nextCursor: null } })
    const refreshed = await craft.refreshAccessToken(tokens.refreshToken!, clientId)
    expect(await verifyDesk(refreshed.accessToken)).toMatchObject({ clientId })
    expect(refreshed.refreshToken).not.toBe(tokens.refreshToken)
    expect(status.join('\n')).toContain('Scoping authorization to resource')
  })

  test("the desktop's prepareMcpOAuth and exchangeMcpOAuth sign in with http://localhost:<port>/callback", async () => {
    const shared = (await import(SHARED_OAUTH)) as SharedOAuth
    const flow = await shared.prepareMcpOAuth(`${HOST}/mcp`, { callbackUrl: 'http://localhost:6477/callback' })
    expect([flow.resource, flow.redirectUri, flow.clientId.startsWith('ngc_')]).toEqual([`${HOST}/mcp`, 'http://localhost:6477/callback', true])
    const { redirectTo } = await consent(flow.authUrl, uniqueEmail('e2e-prepare'))
    const back = new URL(redirectTo)
    expect([`${back.origin}${back.pathname}`, back.searchParams.get('state')]).toEqual(['http://localhost:6477/callback', flow.state])
    const result = await shared.exchangeMcpOAuth({ ...flow, code: back.searchParams.get('code')! })
    expect(result.success).toBe(true)
    expect(await verifyDesk(result.accessToken!)).toMatchObject({ clientId: flow.clientId, clientName: 'Nexgile Code' })
    expect(await listWorkItems(result.accessToken!)).toEqual({ status: 200, isError: false, structuredContent: { items: [], nextCursor: null } })
  })

  test("the manual check's probe (scripts/oauth-probe.ts) registers, signs in through the consent page and prints the token response masked", async () => {
    const email = uniqueEmail('e2e-oauth-probe')
    let asked: URL | null = null
    let callback: { status: number; page: string } | null = null
    const lines: string[] = []
    const code = await runOAuthProbe(parseOAuthProbeArgs(['--resource', `${HOST}/mcp`, '--timeout-seconds', '30']), {
      out: (line) => void lines.push(line),
      open: async (url) => {
        asked = new URL(url)
        const { redirectTo } = await consent(url, email)
        // the browser follows the redirect to the probe's callback server on this computer
        const res = await realFetch(redirectTo)
        callback = { status: res.status, page: await res.text() }
      },
    })
    const text = lines.join('\n')
    expect(code).toBe(0)
    expect(callback!).toEqual({ status: 200, page: expect.stringContaining('Signed in') })
    expect([asked!.searchParams.get('resource'), asked!.searchParams.get('code_challenge_method'), asked!.searchParams.get('scope')]).toEqual([`${HOST}/mcp`, 'S256', 'specs:read specs:write'])
    expect(asked!.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(text).toContain(`issuer: ${HOST}`)
    expect(text).toContain('\nSigned in\n')
    expect(JSON.parse(text.slice(text.indexOf('{')))).toEqual({ access_token: 'ngat_… (48 characters)', token_type: 'Bearer', expires_in: 3600, refresh_token: 'ngrt_… (48 characters)', scope: 'specs:read specs:write' })
    expect(text).not.toMatch(/ng(at|rt|ac)_[A-Za-z0-9_-]{20}/)
    // Connected apps lists it under its name, as a client that registered itself
    const person = await deskPerson(email)
    const listed = await desk.fetch(`${HOST}/api/v1/me/oauth-grants`, { headers: { cookie: person.cookie } })
    const { grants } = (await listed.json()) as { grants: Array<{ client: { id: string; name: string; kind: string; verified: boolean }; scopes: string[] }> }
    expect(grants.map((g) => [g.client.id, g.client.name, g.client.kind, g.client.verified, g.scopes])).toEqual([[asked!.searchParams.get('client_id')!, 'Nexgile OAuth probe', 'registered', false, ['specs:read', 'specs:write']]])
  })

  test('no token, code, verifier or state is in a log line of either app', async () => {
    const lines = [...w.logs(), ...desk.logs()].map((e) => JSON.stringify(e)).join('\n')
    expect(lines).not.toMatch(/ng(at|rt|ac)_[A-Za-z0-9_-]{20}/)
    // The PKCE verifiers and states above are guarded values: orgsWorld's close() searches logs, answers and audit rows.
    expect(lines).toContain('"event":"oauth_token_issued"')
  })
})

// ------------------------------------------------------------------------------------------------------------------

/** After every test above (bun runs a file's tests in order): what the whole run wrote. */
describe('audit rows and metrics of the whole run (M3)', () => {
  const ACTORS: Record<string, string[]> = {
    'oauth.client_registered': ['anonymous'],
    'oauth.grant_created': ['user'],
    'oauth.grant_extended': ['user'],
    'oauth.grant_revoked': ['user', 'system', 'operator'],
    'oauth.refresh_reuse': ['system'],
    'oauth.consent_denied': ['user'],
    'oauth.client_changed': ['operator'],
  }

  test("every oauth.* audit row has no organisation, its action's actor type, target and details, and no token, code or redirect query", async () => {
    const rows = (await w.t.admin`select action, org_id, actor_type, target_type, details from audit_events where action like 'oauth.%'`) as Array<Record<string, any>>
    expect([...new Set(rows.map((r) => r.action))].sort()).toEqual(Object.keys(ACTORS).sort())
    for (const r of rows) {
      const spec = auditActionSpec(r.action as AuditAction)
      expect([r.action, r.org_id, ACTORS[r.action]!.includes(r.actor_type), r.target_type, spec.details.safeParse(r.details).success]).toEqual([r.action, null, true, spec.targetType, true])
      expect(JSON.stringify(r.details)).not.toMatch(/ng(at|rt|ac)_|[?&](code|state)=|redirect/)
    }
    const reasons = new Set(rows.filter((r) => r.action === 'oauth.grant_revoked').map((r) => r.details.reason))
    expect([...reasons].sort()).toEqual(['account_deleted', 'admin', 'grant_limit', 'person', 'refresh_reuse'])
  })

  test('/metrics has the OAuth counters, and no label value shaped like a UUID', async () => {
    const text = w.deps.metrics.registry.render()
    for (const name of ['oauth_registrations_total', 'oauth_resource_defaulted_total', 'oauth_tokens_issued_total', 'oauth_verify_total', 'oauth_refresh_reuse_total']) expect(text).toContain(`# TYPE ${name} counter`)
    expect(text).toMatch(/oauth_refresh_reuse_total [1-9]/)
    expect(text).toMatch(/oauth_verify_total\{outcome="grant_revoked"\} [1-9]/)
    expect(text).not.toMatch(/="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/i)
  })
})

/** `packages/shared/src/auth/oauth.ts`, imported at run time so this package's type check does not follow it. */
const SHARED_OAUTH = '../../../packages/shared/src/auth/oauth.ts'
interface SharedOAuth {
  CraftOAuth: new (
    config: { mcpUrl: string; scopes?: string[] },
    callbacks: { onStatus(m: string): void; onError(m: string): void },
  ) => {
    authenticate(): Promise<{ tokens: { accessToken: string; refreshToken?: string }; clientId: string }>
    refreshAccessToken(refreshToken: string, clientId: string): Promise<{ accessToken: string; refreshToken?: string }>
  }
  prepareMcpOAuth(mcpUrl: string, options: { callbackPort?: number; callbackUrl?: string; scopes?: string[] }): Promise<{
    authUrl: string
    state: string
    codeVerifier: string
    tokenEndpoint: string
    clientId: string
    clientSecret?: string
    redirectUri: string
    resource?: string
    provider: 'mcp'
  }>
  exchangeMcpOAuth(params: Record<string, unknown> & { code: string }): Promise<{ success: boolean; accessToken?: string; refreshToken?: string; error?: string }>
}
