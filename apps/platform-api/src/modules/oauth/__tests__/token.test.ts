/** HND-06 steps 7 to 9: the form body rules, the refusals made before the database, the consent view and redirect URIs. */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { createLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { consentView, leftOutScopes, NOWHERE, redirectHostOf, type ToolPlaces } from '../consent.ts'
import { createOAuthMetrics } from '../metrics.ts'
import { withQuery, type ConsentRequest } from '../store.ts'
import { readForm, revokeRequest, tokenRequest, type FormRead } from '../token.ts'
import { newCredential } from '../tokens.ts'

const URL_ = 'https://nexgile.example'
const noDb = { system: async () => { throw new Error('no database in this test') } } as unknown as Db
const log = createLogger({ env: 'test', version: 't', format: 'json', level: 'error', write: () => {} })
const deps = () => ({
  db: noDb,
  audit: { record: async () => {} },
  publicUrl: URL_,
  lifetimes: { accessTokenTtlSeconds: 3600, refreshIdleDays: 30, refreshAbsoluteDays: 90 },
  metrics: createOAuthMetrics(new MetricsRegistry()),
  log,
  now: new Date('2026-12-02T10:00:00Z'),
  deviceOpen: false,
  meta: { ip: '10.0.0.1', userAgent: null, requestId: 'r' },
})
/** The organisations in which the threads of Cowork are open to other tools. */
const threadsIn = (...cowork: string[]): ToolPlaces => ({ ...NOWHERE, cowork })
const NOTHING_ON = { cowork: false, map: [] }
const form = (text: string) => readForm(text) as Extract<FormRead, { ok: true }>

describe('the form body', () => {
  test('each parameter at most once (RFC 6749 §3.2)', () => {
    const f = readForm('grant_type=refresh_token&refresh_token=a%2Bb&client_id=c')
    expect(f.ok && [f.get('grant_type'), f.get('refresh_token'), f.has('scope')]).toEqual(['refresh_token', 'a+b', false])
    const twice = readForm('client_id=a&client_id=b')
    expect(twice.ok).toBe(false)
    expect(!twice.ok && twice.description).toContain('client_id')
  })
})

describe('the token endpoint, before the database', () => {
  const cases: Array<[string, string, string]> = [
    ['no grant_type', 'client_id=c', 'invalid_request'],
    ['the implicit or password grant', 'grant_type=password&client_id=c', 'unsupported_grant_type'],
    ['no client_id', 'grant_type=refresh_token&refresh_token=x', 'invalid_request'],
    ['a code exchange without the verifier', `grant_type=authorization_code&client_id=c&code=${newCredential('code')}&redirect_uri=http%3A%2F%2Flocalhost%2Fcb`, 'invalid_request'],
    ['a code that is not one of ours', 'grant_type=authorization_code&client_id=c&code=abc&redirect_uri=x&code_verifier=v', 'invalid_grant'],
    ['an access token sent as a refresh token', `grant_type=refresh_token&client_id=c&refresh_token=${newCredential('access')}`, 'invalid_grant'],
    ['a resource of another server', `grant_type=refresh_token&client_id=c&refresh_token=${newCredential('refresh')}&resource=https%3A%2F%2Fevil.example%2Fmcp`, 'invalid_target'],
    ['a resource given as a path', `grant_type=refresh_token&client_id=c&refresh_token=${newCredential('refresh')}&resource=%2Fmcp`, 'invalid_target'],
    ['an unknown scope on refresh', `grant_type=refresh_token&client_id=c&refresh_token=${newCredential('refresh')}&scope=admin`, 'invalid_scope'],
  ]
  test('a sign-in with a code: refused while it is switched off, and only with a device code of ours', async () => {
    const body = `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:device_code')}&client_id=c`
    expect(await tokenRequest(deps(), form(`${body}&device_code=${newCredential('device')}`))).toMatchObject({ ok: false, status: 400, error: 'unauthorized_client' })
    const open = { ...deps(), deviceOpen: true }
    expect(await tokenRequest(open, form(body))).toMatchObject({ ok: false, status: 400, error: 'invalid_request' })
    expect(await tokenRequest(open, form(`${body}&device_code=${newCredential('access')}`))).toMatchObject({ ok: false, status: 400, error: 'invalid_grant' })
    expect(await tokenRequest(open, form(`${body}&device_code=${newCredential('device')}`))).toMatchObject({ ok: false, status: 503 })
  })

  for (const [name, body, error] of cases) {
    test(`${name}: ${error}`, async () => {
      const answer = await tokenRequest(deps(), form(body))
      expect(answer).toMatchObject({ ok: false, status: 400, error })
    })
  }

  test('a database failure answers 503 temporarily_unavailable', async () => {
    const answer = await tokenRequest(deps(), form(`grant_type=refresh_token&client_id=c&refresh_token=${newCredential('refresh')}`))
    expect(answer).toMatchObject({ ok: false, status: 503, error: 'temporarily_unavailable' })
  })
})

describe('revocation', () => {
  test('without token it is invalid_request; a code or a stranger string is 200 without a query', async () => {
    const d = { db: noDb, log, now: new Date() }
    expect(await revokeRequest(d, form('client_id=c'))).toBe(false)
    expect(await revokeRequest(d, form(`token=${newCredential('code')}`))).toBe(true)
    expect(await revokeRequest(d, form('token=hello'))).toBe(true)
  })
})

describe('redirect URIs of an answer', () => {
  test('withQuery adds parameters after the registered query, encoded', () => {
    expect(withQuery('http://localhost:6477/callback', { code: 'a', state: 'x y&z', iss: URL_ })).toBe(`http://localhost:6477/callback?code=a&state=x+y%26z&iss=${encodeURIComponent(URL_)}`)
    expect(withQuery('https://c.example/cb?tenant=1', { error: 'access_denied', state: null })).toBe('https://c.example/cb?tenant=1&error=access_denied')
    expect(withQuery('com.example.app:/cb', { code: 'a' })).toBe('com.example.app:/cb?code=a')
  })

  test('the host the consent page shows', () => {
    expect(redirectHostOf('http://localhost:6477/callback')).toBe('localhost')
    expect(redirectHostOf('https://client.example.com/cb')).toBe('client.example.com')
    expect(redirectHostOf('com.example.app:/cb')).toBe('com.example.app')
  })
})

describe('the consent view', () => {
  const base: ConsentRequest = {
    id: '0193a0a0-0000-7000-8000-000000000003',
    clientId: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA',
    clientName: 'Inspector',
    clientKind: 'registered',
    clientUri: 'https://inspector.example/about',
    clientRedirectUris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    redirectUri: 'http://localhost:6477/callback',
    scopes: ['specs:read', 'specs:write'],
    resources: ['/mcp'],
    expiresAt: new Date('2026-12-02T10:10:00Z'),
    grant: { scopes: ['specs:read'], resources: ['/mcp'] },
  }

  test('a registered client is not verified; loopback-only redirect URIs are warned about; granted scopes are marked', () => {
    expect(consentView(base)).toEqual({
      id: base.id,
      client: { id: base.clientId, name: 'Inspector', kind: 'registered', host: 'inspector.example', verified: false },
      redirectHost: 'localhost',
      loopbackOnly: true,
      scopes: [
        { scope: 'specs:read', granted: true },
        { scope: 'specs:write', granted: false },
      ],
      resources: ['/mcp'],
      covered: false,
      expiresAt: '2026-12-02T10:10:00.000Z',
    })
  })

  test('a metadata-document client shows its URL host; an https redirect URI is not warned about', () => {
    const v = consentView({ ...base, clientKind: 'metadata_document', clientId: 'https://app.example.org/client.json', clientRedirectUris: ['https://app.example.org/cb', 'http://localhost/cb'] })
    expect(v.client.host).toBe('app.example.org')
    expect(v.loopbackOnly).toBe(false)
  })

  test('only a first-party client is verified, never warned about, and covered by a grant that has everything', () => {
    const first = { ...base, clientKind: 'first_party' as const, clientId: 'nexgile-desktop-cloud', clientUri: null }
    expect(consentView(first)).toMatchObject({ client: { verified: true, host: null }, loopbackOnly: false, covered: false })
    expect(consentView({ ...first, grant: { scopes: ['specs:read', 'specs:write'], resources: ['/mcp', '/api'] } }).covered).toBe(true)
    expect(consentView({ ...first, resources: ['/mcp', '/api'], grant: { scopes: ['specs:read', 'specs:write'], resources: ['/mcp'] } }).covered).toBe(false)
    expect(consentView({ ...base, grant: { scopes: ['specs:read', 'specs:write'], resources: ['/mcp'] } }).covered).toBe(false)
  })

  test('the scopes of Cowork (DOR-3): where they count is named, a person without such an organisation is not asked for them, and one who is asked for nothing else is told so', () => {
    const all = { ...base, scopes: ['specs:read', 'specs:write', 'cowork:read', 'cowork:write'] as typeof base.scopes }
    const scopesIn = (view: ReturnType<typeof consentView>) => view.scopes.map(({ scope }) => scope)
    const there = consentView(all, threadsIn('Acme Dev'))
    expect([scopesIn(there), there.coworkIn]).toEqual([['specs:read', 'specs:write', 'cowork:read', 'cowork:write'], ['Acme Dev']])
    const notThere = consentView(all)
    expect(scopesIn(notThere)).toEqual(['specs:read', 'specs:write'])
    expect(notThere).not.toHaveProperty('coworkIn')
    const only = consentView({ ...base, scopes: ['cowork:read', 'cowork:write'] })
    expect([scopesIn(only), only.coworkIn]).toEqual([['cowork:read', 'cowork:write'], []])
    // who does not ask for them hears nothing of them
    expect(consentView(base, threadsIn('Acme Dev'))).toEqual(consentView(base))
    expect(consentView(all, threadsIn(...Array.from({ length: 30 }, (_, i) => `Org ${i}`))).coworkIn).toHaveLength(20)
    expect(leftOutScopes(all.scopes, NOTHING_ON)).toEqual(['cowork:read', 'cowork:write'])
    expect([leftOutScopes(all.scopes, { cowork: true, map: [] }), leftOutScopes(base.scopes, NOTHING_ON), leftOutScopes(['cowork:read'], NOTHING_ON)]).toEqual([[], [], []])
  })

  test('the scopes of the company map (USE-8): each counts for itself, and the page names the organisations whose map it is about', () => {
    const all = { ...base, scopes: ['specs:read', 'company_map:read', 'data:read', 'company_map:write'] as typeof base.scopes }
    const scopesIn = (view: ReturnType<typeof consentView>) => view.scopes.map(({ scope }) => scope)
    const there = consentView(all, { ...NOWHERE, map: ['Acme Dev'], mapScopes: ['company_map:read', 'company_map:write', 'data:read'] })
    expect([scopesIn(there), there.mapIn, 'coworkIn' in there]).toEqual([[...all.scopes], ['Acme Dev'], false])
    // no organisation of theirs lets other tools ask its systems: nobody is asked for that
    const onlyMap = consentView(all, { ...NOWHERE, map: ['Acme Dev'], mapScopes: ['company_map:read', 'company_map:write'] })
    expect(scopesIn(onlyMap)).toEqual(['specs:read', 'company_map:read', 'company_map:write'])
    expect(scopesIn(consentView(all, threadsIn('Acme Dev')))).toEqual(['specs:read'])
    expect(consentView(all)).not.toHaveProperty('mapIn')
    const only = consentView({ ...base, scopes: ['company_map:read'] })
    expect([scopesIn(only), only.mapIn]).toEqual([['company_map:read'], []])
    // the map is there, and its sources cannot be asked: a tool that wants nothing else finds nothing to allow
    const noData = consentView({ ...base, scopes: ['data:read'] }, { ...NOWHERE, map: ['Acme Dev'], mapScopes: ['company_map:read', 'company_map:write'] })
    expect([scopesIn(noData), noData.mapIn]).toEqual([['data:read'], []])
    expect(leftOutScopes(all.scopes, { cowork: true, map: ['company_map:read'] })).toEqual(['data:read', 'company_map:write'])
  })

  test('the terminal (CLI-2) asks for them as our own program: in the list, with the word to approve, and without the card of other tools', () => {
    const ours = { ...base, clientKind: 'first_party' as const, clientId: 'nexgile-desktop-cloud', clientUri: null, scopes: ['specs:read', 'cowork:read', 'cowork:write', 'cowork:approve'] as typeof base.scopes }
    const there = consentView(ours, threadsIn('Acme Dev'))
    expect(there.scopes.map(({ scope }) => scope)).toEqual(ours.scopes)
    expect(there).not.toHaveProperty('coworkIn')
    expect(leftOutScopes(ours.scopes, NOTHING_ON)).toEqual(['cowork:read', 'cowork:write', 'cowork:approve'])
    expect(consentView(ours).scopes.map(({ scope }) => scope)).toEqual(['specs:read'])
  })
})
