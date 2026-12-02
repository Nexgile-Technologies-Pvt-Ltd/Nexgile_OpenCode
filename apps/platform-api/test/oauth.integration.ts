/**
 * The OAuth authorization server against PostgreSQL (HND-06, docs/cloud/oauth.md). M1: migration 0039 (the
 * first-party seed, the request role's privileges, the startup check that puts the seed back), dynamic client
 * registration over HTTP (201 without a secret, each refusal of acceptance criterion 4, the 10 per hour of one
 * address, the 1,000 per day of everyone, CORS `*`, no cookie read, the `oauth.client_registered` audit row), the
 * discovery documents, client ID metadata documents served from memory (`setClientDocumentFetcherForTests`), and the
 * daily `oauth.cleanup`, and the person's grants in their personal export (OPS-07). Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Tx } from '@nexgile/db'
import { FIRST_PARTY_CLIENT_ID } from '@nexgile/platform-client'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { cleanupOAuth, ensureFirstPartyClient, findClient, FIRST_PARTY_SEED, upsertDocumentClient } from '../src/modules/oauth/clients.ts'
import { lookupClient } from '../src/modules/oauth/client-lookup.ts'
import { REGISTRATIONS_PER_DAY } from '../src/modules/oauth/handlers.ts'
import { setClientDocumentFetcherForTests, type ClientDocumentResponse } from '../src/modules/oauth/metadata-document.ts'
import { OAUTH_EXPORT_PART, oauthGrantsPart, registerOAuthExportPart } from '../src/modules/oauth/export.ts'
import { createOAuthMetrics } from '../src/modules/oauth/metrics.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { PENDING_PARTS, registerExportPart, type ExportPartContext } from '../src/privacy/export-job.ts'
import { BASE, orgsWorld, uniqueEmail, type Answer, type OrgsWorld } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
const previousEnv = process.env.NEXGILE_ENV

beforeAll(async () => {
  // setClientDocumentFetcherForTests refuses outside NEXGILE_ENV=test; the runner does not set it.
  process.env.NEXGILE_ENV = 'test'
  w = await orgsWorld()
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
    expect(row!.allowed_resources).toEqual(['/mcp', '/api'])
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
    expect(row!.allowed_resources).toEqual(['/mcp', '/api'])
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

  test('the eleventh registration in an hour from one address is 429 with Retry-After; another address goes on', async () => {
    const ip = '10.77.1.1'
    for (let i = 0; i < 10; i++) expect((await register(CLIENT, ip)).status).toBe(201)
    const eleventh = await register(CLIENT, ip)
    expect(eleventh.status).toBe(429)
    expect(Number(eleventh.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(eleventh.headers.get('access-control-allow-origin')).toBe('*')
    // Refused registrations count toward the hour too, so probing redirect URIs cannot go on for ever.
    expect((await register({ ...CLIENT, redirect_uris: ['http://evil.example/cb'] }, ip)).status).toBe(429)
    expect((await register(CLIENT, '10.77.1.2')).status).toBe(201)
    w.clock.now += 3601_000
    expect((await register(CLIENT, ip)).status).toBe(201)
  })

  test('the 1,001st registration of a day from everyone together is refused, logged for OPS-04 and counted', async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
    const metrics = createOAuthMetrics(new MetricsRegistry())
    const app = w.app({ deps: { rateLimitStore: store, oauth: { metrics } } })
    for (let i = 0; i < REGISTRATIONS_PER_DAY - 1; i++) await store.hit('oauth.register|global', REGISTRATIONS_PER_DAY, 86_400)
    const last = await app.call(null, 'POST', '/api/v1/oauth/register', CLIENT)
    expect(last.status).toBe(201)
    const over = await app.call(null, 'POST', '/api/v1/oauth/register', CLIENT)
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(app.logs().filter((e) => e.event === 'oauth_registration_flood')).toHaveLength(1)
    expect(metrics.registrations.get({ result: 'rate_limited' })).toBe(1)
    expect(metrics.registrations.get({ result: 'created' })).toBe(1)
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
