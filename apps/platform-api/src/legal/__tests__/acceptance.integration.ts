/**
 * Accepting the legal documents against PostgreSQL (OPS-14, #475): the 403 on every other route of a person who has
 * not accepted, the two routes of the acceptance screen (400, 401, 409, one row when accepted twice, the audit
 * events), a new version that asks again or only shows the banner, and the runner gateway's upgrade.
 *
 * The world's own app has the allow-all gate (test/helpers/test-app.ts), so people sign in there; `gated` is an app on
 * the same database and clock with the real gate, as main.ts has. HND-01's `POST /mcp` (route auth 'oauth') is called
 * with an HND-06 grant of a person who has not accepted. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ACCEPTED_DOCUMENTS, isNonJsonResponse, LEGAL_VERSIONS, LegalAcceptResponse, LegalRequiredResponse, ROUTES, type AcceptedDocument, type AnyRouteDef, type LegalVersion } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { BASE, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { isRefused, RawWs } from '../../../scripts/lib/raw-ws.ts'
import { splitByListener } from '../../http/bind-routes.ts'
import { ApiError } from '../../http/errors.ts'
import { SCIM_PATH } from '../../modules/directory/scim.ts'
import { createGateway } from '../../modules/gateway/index.ts'
import { startServers, WebSocketRouteRegistry } from '../../server.ts'
import { createLegalGate, LEGAL_EXEMPT_ROUTES } from '../acceptance.ts'

setDefaultTimeout(30_000)

const CURRENT = '2026-12-02'
const NEXT = '2027-03-01'
const ORIGIN = new URL(BASE).origin
const everything = ACCEPTED_DOCUMENTS.map((document) => ({ document, version: CURRENT }))

let w: OrgsWorld
let gated: WorldApp

const withNextTerms = (requiresReacceptance: boolean): Record<AcceptedDocument, readonly LegalVersion[]> => ({
  ...LEGAL_VERSIONS,
  terms: [...LEGAL_VERSIONS.terms, { version: NEXT, requiresReacceptance }],
})
const gatedApp = (versions?: Record<AcceptedDocument, readonly LegalVersion[]>) =>
  w.app({ config: { port: 0, internalPort: 0 }, deps: { legal: createLegalGate({ db: w.t.db, now: () => w.clock.now, ...(versions ? { versions } : {}) }) } })

const rows = async (userId: string) =>
  (await w.t.admin`select document, version, accepted_at from legal_acceptances where user_id = ${userId} order by document, version`) as Array<{ document: string; version: string; accepted_at: Date }>

/** A person signed in on the world's app, who has accepted nothing. */
const newPerson = (name: string) => w.signIn(uniqueEmail(name))

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = Date.parse(`${CURRENT}T12:00:00Z`)
  gated = gatedApp()
})

afterAll(async () => {
  await w?.close()
})

describe('a person who has not accepted', () => {
  let p: Person

  beforeAll(async () => {
    p = await newPerson('fresh')
  })

  test('gets 403 legal_not_accepted with the three documents on every route a person calls, but the acceptance screen\'s and sign-out', async () => {
    const table = splitByListener(ROUTES).public as Record<string, AnyRouteDef>
    const swept: string[] = []
    const directory: string[] = []
    const answered: Record<string, string> = {}
    for (const [id, route] of Object.entries(table)) {
      if ((route.auth !== 'session' && route.auth !== 'session_or_token') || LEGAL_EXEMPT_ROUTES.has(id)) continue
      // The gateway's WebSocket route (workspaces.rpc) has its own case below
      if (isNonJsonResponse(route.response) && route.response.kind === 'websocket') continue
      const path = route.path.replace(/:([A-Za-z]+)/g, () => crypto.randomUUID())
      const unsafe = route.method !== 'GET'
      const raw = route.rawBody?.contentTypes[0]
      const headers = { cookie: p.cookie, origin: ORIGIN, 'x-csrf-token': p.csrfToken }
      const form = new FormData()
      if (route.form) form.set(route.form.file, new File(['x'], 'x', { type: route.form.contentType }))
      const res = raw
        ? await gated.fetch(`${BASE}${path}`, { method: route.method, headers: { ...headers, 'content-type': raw }, body: 'x' })
        : route.form
          ? await gated.fetch(`${BASE}${path}`, { method: route.method, headers, body: form })
          : null
      const out = res ? { status: res.status, body: await res.json().catch(() => ({})) } : await gated.call(p, route.method, path, unsafe ? {} : undefined)
      swept.push(id)
      if (SCIM_PATH.test(path)) {
        // A company's directory reads each refusal in SCIM's own form, one sentence without a code or details
        expect([out.status, out.body], id).toEqual([403, { schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '403', detail: new ApiError('legal_not_accepted').message }])
        directory.push(id)
        continue
      }
      const code = (out.body as { error?: { code?: string; details?: { required?: Array<{ document: string }> } } }).error
      answered[id] = `${out.status} ${code?.code ?? ''} ${(code?.details?.required ?? []).map((r) => r.document).join(',')}`
    }
    const expected = `403 legal_not_accepted ${ACCEPTED_DOCUMENTS.join(',')}`
    expect(Object.entries(answered).filter(([, a]) => a !== expected)).toEqual([])
    console.log(`[OPS-14] ${swept.length} routes answered ${expected}`)
    expect(directory).toContain('scim.users.list')
    // Every route a signed-in person reaches was tried: me.get, the organisation routes, the token routes
    expect(swept.length).toBeGreaterThan(140)
    expect(swept).toContain('me.get')
    expect(swept).toContain('orgs.create')
    expect(swept).toContain('me.export.create')
    expect(await rows(p.userId)).toEqual([])
  })

  test('GET /api/v1/legal/required: the three documents, nothing updated, and the CSRF token /me would give', async () => {
    const res = await gated.call(p, 'GET', '/api/v1/legal/required')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(LegalRequiredResponse.parse(res.body)).toEqual({
      required: everything.map((r) => ({ ...r, url: `/legal/${r.document}` })),
      updated: [],
      csrfToken: p.csrfToken,
      newcomer: { email: p.email, displayName: expect.any(String) },
    })
  })

  test('only somebody who has accepted nothing and belongs nowhere is a newcomer; they may ask for their company before they accept', async () => {
    const one = await newPerson('newcomer')
    const newcomer = async () => (await gated.call(one, 'GET', '/api/v1/legal/required')).body.newcomer
    expect(await newcomer()).toMatchObject({ email: one.email })
    expect((await gated.call(one, 'GET', '/api/v1/me/company')).status).toBe(200)
    expect((await gated.call(one, 'POST', '/api/v1/me/company/join', { orgId: Bun.randomUUIDv7() })).body.error.code).toBe('legal_not_accepted')
    // The world without the gate gives them a space: a member is no newcomer
    expect((await w.call(one, 'POST', '/api/v1/me/personal-space')).status).toBe(200)
    expect(await newcomer()).toBeUndefined()
  })

  test('the gateway refuses the upgrade with 403 legal_not_accepted before looking at the workspace; after accepting it gets as far as the workspace (404)', async () => {
    const app = gatedApp()
    const gateway = createGateway(app.deps, { instanceId: `legal-${Date.now()}`, timers: false })
    const webSockets = new WebSocketRouteRegistry()
    webSockets.register(gateway.route)
    await gateway.start()
    const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
    const url = `ws://127.0.0.1:${servers.public.port}/api/v1/orgs/${crypto.randomUUID()}/workspaces/${crypto.randomUUID()}/rpc`
    try {
      const q = await newPerson('gateway')
      const refused = await RawWs.open(url, { headers: { Origin: ORIGIN, Cookie: q.cookie } })
      expect(isRefused(refused)).toBe(true)
      if (!isRefused(refused)) return refused.destroy()
      expect(refused.status).toBe(403)
      expect(JSON.parse(refused.body).error).toMatchObject({ code: 'legal_not_accepted', details: { required: everything.map((r) => ({ ...r, url: `/legal/${r.document}` })) } })
      expect((await w.call(q, 'POST', '/api/v1/legal/accept', everything)).status).toBe(200)
      const next = await RawWs.open(url, { headers: { Origin: ORIGIN, Cookie: q.cookie } })
      if (!isRefused(next)) {
        next.destroy()
        throw new Error('the upgrade to a workspace that does not exist was accepted')
      }
      expect([next.status, JSON.parse(next.body).error.code]).toEqual([404, 'not_found'])
    } finally {
      await gateway.shutdown()
      servers.forceClose()
    }
  })

  test('POST /mcp (HND-01) with an OAuth token: 403 legal_not_accepted with the three documents before any tool runs; after accepting, whoami answers', async () => {
    // The sweep above takes the routes a session reaches; /mcp is the only route a person reaches with an OAuth token
    expect(Object.entries(ROUTES as Record<string, AnyRouteDef>).filter(([, r]) => r.auth === 'oauth').map(([id, r]) => [id, r.method, r.path])).toEqual([['mcp.post', 'POST', '/mcp']])
    const q = await newPerson('mcp')
    const grant = await issueTestGrant({ db: w.t.db, userId: q.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const whoami = () =>
      gated.fetch(`${BASE}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${grant.accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: {} } }),
      })
    const toolCalls = async () => (await w.t.admin`select count(*)::int as n from audit_events where action = 'mcp.tool_called' and details->>'grantId' = ${grant.grantId}`)[0]!.n as number
    const refused = await whoami()
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: unknown }).error).toMatchObject({ code: 'legal_not_accepted', details: { required: everything.map((r) => ({ ...r, url: `/legal/${r.document}` })) } })
    expect(await toolCalls()).toBe(0)
    expect((await w.call(q, 'POST', '/api/v1/legal/accept', everything)).status).toBe(200)
    const answered = await whoami()
    expect(answered.status).toBe(200)
    const body = (await answered.json()) as { result?: { isError?: boolean; structuredContent?: { user?: { id?: string } } } }
    expect(body.result?.isError).toBeUndefined()
    expect(body.result?.structuredContent?.user?.id).toBe(q.userId)
    // The refused call ran no tool: the one that answered is the grant's only mcp.tool_called row
    expect(await toolCalls()).toBe(1)
  })
})

describe('POST /api/v1/legal/accept', () => {
  test('signed out: 401, and GET /api/v1/legal/required too', async () => {
    const accept = await gated.call(null, 'POST', '/api/v1/legal/accept', everything)
    expect([accept.status, accept.body.error?.code]).toEqual([401, 'unauthenticated'])
    const required = await gated.call(null, 'GET', '/api/v1/legal/required')
    expect([required.status, required.body.error?.code]).toEqual([401, 'unauthenticated'])
  })

  test('an unknown document, a document twice, nothing or more than three: 400 validation_failed, and no row', async () => {
    const p = await newPerson('bad-input')
    for (const body of [
      [{ document: 'cookies', version: CURRENT }],
      [{ document: 'terms', version: CURRENT }, { document: 'terms', version: CURRENT }],
      [],
      [...everything, { document: 'terms', version: CURRENT }],
      [{ document: 'terms', version: '2026-13-01' }],
      { document: 'terms', version: CURRENT },
    ]) {
      const res = await gated.call(p, 'POST', '/api/v1/legal/accept', body)
      expect({ body, status: res.status, code: res.body.error?.code }).toEqual({ body, status: 400, code: 'validation_failed' })
    }
    expect(await rows(p.userId)).toEqual([])
  })

  test('an outdated version: 409 legal_version_outdated naming the current one, and no row', async () => {
    const p = await newPerson('outdated')
    const res = await gated.call(p, 'POST', '/api/v1/legal/accept', [{ document: 'terms', version: '2026-01-01' }, { document: 'privacy', version: CURRENT }])
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'legal_version_outdated', details: { current: [{ document: 'terms', version: CURRENT, url: '/legal/terms' }] } })
    // A page opened before a new version was published sends the old one
    const later = gatedApp(withNextTerms(true))
    const stale = await later.call(p, 'POST', '/api/v1/legal/accept', [{ document: 'terms', version: CURRENT }])
    expect([stale.status, stale.body.error?.details]).toEqual([409, { current: [{ document: 'terms', version: NEXT, url: '/legal/terms' }] }])
    expect(await rows(p.userId)).toEqual([])
  })

  test('stores each version with its time, writes legal.accepted for each, and the person reaches the API; accepting again leaves one row', async () => {
    const p = await newPerson('accepts')
    const before = await auditRows(w.t.admin, null, 'legal.accepted')
    const first = await gated.call(p, 'POST', '/api/v1/legal/accept', [{ document: 'terms', version: CURRENT }])
    expect(first.status).toBe(200)
    expect(LegalAcceptResponse.parse(first.body)).toEqual({
      accepted: [{ document: 'terms', version: CURRENT, acceptedAt: new Date(w.clock.now).toISOString() }],
      required: [
        { document: 'acceptable-use', version: CURRENT, url: '/legal/acceptable-use' },
        { document: 'privacy', version: CURRENT, url: '/legal/privacy' },
      ],
    })
    // Still refused: two documents to go
    expect((await gated.call(p, 'GET', '/api/v1/me')).body.error?.details?.required?.map((r: { document: string }) => r.document)).toEqual(['acceptable-use', 'privacy'])

    const acceptedAt = new Date(w.clock.now).toISOString()
    w.clock.now += 60_000
    const all = await gated.call(p, 'POST', '/api/v1/legal/accept', everything)
    expect(all.status).toBe(200)
    // terms keeps its first time; the other two are new
    expect(all.body).toEqual({
      accepted: [
        { document: 'terms', version: CURRENT, acceptedAt },
        { document: 'acceptable-use', version: CURRENT, acceptedAt: new Date(w.clock.now).toISOString() },
        { document: 'privacy', version: CURRENT, acceptedAt: new Date(w.clock.now).toISOString() },
      ],
      required: [],
    })
    expect((await rows(p.userId)).map((r) => [r.document, r.version, new Date(r.accepted_at).toISOString()])).toEqual([
      ['acceptable-use', CURRENT, new Date(w.clock.now).toISOString()],
      ['privacy', CURRENT, new Date(w.clock.now).toISOString()],
      ['terms', CURRENT, acceptedAt],
    ])
    const events = (await auditRows(w.t.admin, null, 'legal.accepted')).slice(before.length)
    const byDocument = (a: { details: Record<string, unknown> }, b: { details: Record<string, unknown> }) => String(a.details.document).localeCompare(String(b.details.document))
    expect(events.sort(byDocument).map((e) => [e.actor_type, e.actor_id, e.target_type, e.target_id, e.details])).toEqual([
      ['user', p.userId, 'user', p.userId, { document: 'acceptable-use', version: CURRENT }],
      ['user', p.userId, 'user', p.userId, { document: 'privacy', version: CURRENT }],
      ['user', p.userId, 'user', p.userId, { document: 'terms', version: CURRENT }],
    ])

    // The person reaches the API now
    const me = await gated.call(p, 'GET', '/api/v1/me')
    expect([me.status, me.body.user?.id]).toEqual([200, p.userId])
    expect((await gated.call(p, 'GET', '/api/v1/orgs')).status).toBe(200)

    // The same versions again: 200, still one row each, no new event
    const again = await gated.call(p, 'POST', '/api/v1/legal/accept', everything)
    expect([again.status, again.body.required]).toEqual([200, []])
    expect(await rows(p.userId)).toHaveLength(3)
    expect((await auditRows(w.t.admin, null, 'legal.accepted')).slice(before.length)).toHaveLength(3)
    // The rows are the app's to add only
    await expect(w.t.db.withUser(p.userId, (tx) => tx.sql`delete from legal_acceptances where user_id = ${p.userId}`)).rejects.toThrow()
  })

  test("a person sees only their own rows (row-level security)", async () => {
    const a = await newPerson('rls-a')
    const b = await newPerson('rls-b')
    await w.call(a, 'POST', '/api/v1/legal/accept', everything)
    const seen = await w.t.db.withUser(b.userId, (tx) => tx.sql`select user_id from legal_acceptances where user_id = ${a.userId}`)
    expect(seen).toEqual([])
  })
})

describe('a new version', () => {
  test('with requiresReacceptance: the person is refused again at their next sign-in until they accept it', async () => {
    let p = await newPerson('reaccept')
    expect((await w.call(p, 'POST', '/api/v1/legal/accept', everything)).status).toBe(200)
    expect((await gated.call(p, 'GET', '/api/v1/me')).status).toBe(200)
    // Published: the next deploy runs with the new list; months later the person signs in again
    w.clock.now = Date.parse(`${NEXT}T09:00:00Z`)
    const next = gatedApp(withNextTerms(true))
    // (signed in on the world's app, whose sign-in helper would otherwise accept for them)
    p = await w.signIn(p.email)
    const me = await next.call(p, 'GET', '/api/v1/me')
    expect([me.status, me.body.error?.code, me.body.error?.details]).toEqual([403, 'legal_not_accepted', { required: [{ document: 'terms', version: NEXT, url: '/legal/terms' }] }])
    const required = await next.call(p, 'GET', '/api/v1/legal/required')
    expect([required.body.required, required.body.updated]).toEqual([[{ document: 'terms', version: NEXT, url: '/legal/terms' }], []])
    expect((await next.call(p, 'POST', '/api/v1/legal/accept', [{ document: 'terms', version: NEXT }])).status).toBe(200)
    expect((await next.call(p, 'GET', '/api/v1/me')).status).toBe(200)
    expect((await rows(p.userId)).filter((r) => r.document === 'terms').map((r) => r.version)).toEqual([CURRENT, NEXT])
    w.clock.now = Date.parse(`${CURRENT}T12:00:00Z`)
  })

  test('without it: nothing to accept, and the change is listed as updated for 30 days', async () => {
    let p = await newPerson('banner')
    expect((await w.call(p, 'POST', '/api/v1/legal/accept', everything)).status).toBe(200)
    const next = gatedApp(withNextTerms(false))
    w.clock.now = Date.parse(`${NEXT}T09:00:00Z`)
    p = await w.signIn(p.email)
    expect((await next.call(p, 'GET', '/api/v1/me')).status).toBe(200)
    const required = await next.call(p, 'GET', '/api/v1/legal/required')
    expect([required.body.required, required.body.updated]).toEqual([[], [{ document: 'terms', version: NEXT, url: '/legal/terms' }]])
    w.clock.now = Date.parse(`${NEXT}T09:00:00Z`) + 31 * 86_400_000
    p = await w.signIn(p.email)
    expect((await next.call(p, 'GET', '/api/v1/legal/required')).body.updated).toEqual([])
    // Someone new accepts the current version of each
    const q = await newPerson('banner-new')
    expect((await next.call(q, 'GET', '/api/v1/legal/required')).body.required.map((r: { document: string; version: string }) => [r.document, r.version])).toEqual([
      ['terms', NEXT],
      ['acceptable-use', CURRENT],
      ['privacy', CURRENT],
    ])
    w.clock.now = Date.parse(`${CURRENT}T12:00:00Z`)
  })
})

describe('sign-out', () => {
  test('works without accepting anything', async () => {
    const p = await newPerson('signout')
    const res = await gated.call(p, 'POST', '/api/v1/auth/sign-out')
    expect(res.status).toBeLessThan(400)
    expect((await gated.call(p, 'GET', '/api/v1/legal/required')).status).toBe(401)
  })
})
