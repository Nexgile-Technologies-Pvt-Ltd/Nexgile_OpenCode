/**
 * SRC-2.1 (#894) against PostgreSQL and the made-up document systems (`test/fakes/`): the connections of an
 * organisation to SharePoint and Confluence.
 *
 * - Owners and Admins only, 404 for another organisation, the switch, and every route's answer against its schema.
 * - Each kind with each credential; what is refused, with its field and reason, and that nothing is stored then; a place
 *   that is closed is stored and said; one name, 20 connections, 20 tries and 60 checks an hour.
 * - What a credential may do besides reading: named, stored only once the person accepts it, and told from then on.
 * - The credential: encrypted under its row's own label, replaced only by one that reads the same, told when it ends.
 * - Pausing and resuming with sources and an open run; removing with the copies and without them, by its job.
 * - What a connector uses (`openConnection`, `noteConnection`).
 * - Last: no credential of this file is in an answer, a log line, an audit row, a job or a `pg_dump`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_RIGHTS, KnowledgeConnectionList, KnowledgeConnectionResult, type KnowledgeConnection } from '@nexgile/platform-client'
import { madeUpCertificate } from '../../../test/fakes/certificate.ts'
import { createFakeConfluence, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { createOrg, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { eraseOrgAudit } from '../../audit/erase.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import { createSourceRemovalHandler } from '../connections/removal.ts'
import { CONNECTION_CHECKS_PER_ORG_HOUR, CONNECTION_TRIES_PER_ORG_HOUR, noteConnection, openConnection, type ConnectionDeps } from '../connections/service.ts'
import { CREDENTIAL_LABEL, credentialOf } from '../connections/store.ts'
import { createPurgeHandler } from '../purge.ts'
import { PURGE_JOB, SOURCE_REMOVE_JOB } from '../queue.ts'
import { startSync } from '../sync.ts'

setDefaultTimeout(60_000)

const PUBLIC = ['93.184.215.14']
const TENANT = 'fabrikam.onmicrosoft.test'
const SITE = 'https://fabrikam.sharepoint.com/sites/handbook'
const CLOSED_SITE = 'https://fabrikam.sharepoint.com/sites/people'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let app: WorldApp
let deps: ConnectionDeps
let graph: FakeGraph
let cloud: FakeConfluence
let own: FakeConfluence
let server: SourceServer
let net: FakeNetwork
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const capture = createCapturingLogger({ level: 'debug' })
const apps: WorldApp[] = []
const seen: string[] = []
/** Every credential of this file, for the last test. */
const secrets: string[] = []
let n = 0
/** The counters of an hour and a minute start again with each test. */
const freshLimits = () => new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
let limits: MemoryRateLimitStore
const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }

const made = (stem: string) => {
  const value = `made-up-${stem}-${crypto.randomUUID()}`
  secrets.push(value)
  return value
}
const secret = made('secret')
const cloudToken = made('cloud')
const ownToken = made('own')
const clientId = crypto.randomUUID()

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kconn')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Handbook', key: 'HAN', description: 'SRC-2', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )

  const now = () => w.clock.now
  graph = createFakeGraph({ now })
  cloud = createFakeConfluence({ product: 'cloud', now })
  own = createFakeConfluence({ product: 'datacenter', now })
  server = await serveSources([graph, cloud, own], { now })
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: PUBLIC, port: server.port })
  net.route('wiki.internal.test', { addresses: ['10.0.0.5'], port: server.port })
  graph.app({ clientId, secret, permissions: ['Sites.Selected'] })
  graph.site('/sites/handbook', 'Handbook').grant(clientId, 'read')
  graph.site('/sites/handbook', 'Handbook').library('Documents').addFile('A.md', 'a')
  graph.site('/sites/people', 'People').library('Documents')
  for (const [wiki, token] of [
    [cloud, cloudToken],
    [own, ownToken],
  ] as const) {
    const reader = wiki.person('Reader', 'reader@fabrikam.test', { username: 'reader' })
    wiki.token(token, { account: reader, ...(wiki === cloud ? { scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] } : {}) })
    wiki.space('SHOP', 'Shop handbook').addPage({ title: 'Orders', body: '<p>x</p>' })
    wiki.space('TEAM', 'Team notes', { readers: [{ person: wiki.person('Other', 'other@fabrikam.test') }] })
  }

  deps = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } }
  app = w.app({ deps: { knowledgeConnections: deps, rateLimitStore } })
  apps.push(app)
}, 120_000)
afterAll(async () => {
  server?.stop()
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`delete from knowledge_connections where org_id in (${A}, ${c.orgB.id})`
  await w.t.admin`delete from knowledge_sources where org_id = ${A}`
  limits = freshLimits()
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

const base = (orgId = A) => `/api/v1/orgs/${orgId}/knowledge-connections`
async function call(who: Person | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, on: WorldApp = app): Promise<Answer> {
  const a = await on.call(who, method, path, body, headers)
  seen.push(a.text)
  if (path.includes('/knowledge-connections') && a.status < 300 && a.status !== 204) (method === 'GET' && path.endsWith('/knowledge-connections') ? KnowledgeConnectionList : KnowledgeConnectionResult).parse(a.body)
  return a
}
const sharepoint = (over: Record<string, unknown> = {}) => ({ kind: 'sharepoint', name: `SharePoint ${++n}`, tenant: TENANT, clientId, credential: { secret }, places: [SITE], ...over })
const cloudBody = (over: Record<string, unknown> = {}) => ({ kind: 'confluence_cloud', name: `Cloud ${++n}`, address: 'https://fabrikam.atlassian.net', credential: { token: cloudToken }, places: ['SHOP'], ...over })
const ownBody = (over: Record<string, unknown> = {}) => ({ kind: 'confluence_datacenter', name: `Own ${++n}`, address: 'https://confluence.fabrikam.test', credential: { token: ownToken }, places: ['SHOP'], ...over })
async function connection(body: Record<string, unknown> = sharepoint(), who: Person = P.owner): Promise<KnowledgeConnection> {
  const a = await call(who, 'POST', base(), body)
  if (a.status !== 201) throw new Error(`creating answered ${a.status} ${a.text}`)
  return a.body.connection as KnowledgeConnection
}
const get = async (id: string) => (await call(P.owner, 'GET', `${base()}/${id}`)).body.connection as KnowledgeConnection
const reasonOf = (a: Answer) => [a.status, a.body.error?.details?.[0]?.path, a.body.error?.details?.[0]?.reason]
const audits = async (action: string, target?: string) =>
  ((await w.t.admin`select action, details, outcome, target_id from audit_events where org_id = ${A} and action = ${`specs.knowledge.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; outcome: string; target_id: string | null }>).filter((r) => target === undefined || r.target_id === target)
const stored = async () => Number(((await w.t.admin`select count(*)::int as n from knowledge_connections where org_id = ${A}`) as Array<{ n: number }>)[0]!.n)
const signIns = () => server.seen.filter((r) => r.host === 'login.microsoftonline.com').length

/** A source that reads through the connection, as SRC-3 will make one, with `files` files of `versions` versions. */
async function sourceOf(connectionId: string, files = 0, versions = 1): Promise<{ id: string; files: string[]; objects: string[] }> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, change_marker, readers_rule) values (${id}, ${A}, ${project}, 'sharepoint', ${`Library ${++n}`}, ${connectionId}, ${Buffer.from('marker')}, 'everyone')`
  const out: string[] = []
  const objects: string[] = []
  for (let i = 0; i < files; i++) {
    const name = `original-${++n}.md`
    let fileId = ''
    for (let v = 1; v <= versions; v++) {
      const bytes = new TextEncoder().encode(`# ${name}\n\nversion ${v}`)
      const asked = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`, { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] })
      const up = asked.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
      const put = await w.fetch(up.url, { method: 'PUT', headers: { ...up.headers, 'content-length': String(bytes.byteLength) }, body: bytes })
      expect(put.status).toBe(200)
      expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/objects/${up.objectId}/complete`)).status).toBe(200)
      await w.deps.objects.verify(A, up.objectId)
      fileId = up.fileId
      objects.push(up.objectId)
    }
    await w.t.admin`update knowledge_files set source_id = ${id}, external_id = ${`x-${fileId}`} where id = ${fileId}`
    out.push(fileId)
  }
  return { id, files: out, objects }
}
const sourceRow = async (id: string) => ((await w.t.admin`select state, connection_id, change_marker, next_sync_at from knowledge_sources where id = ${id}`) as Array<{ state: string; connection_id: string | null; change_marker: Uint8Array | null; next_sync_at: Date | null }>)[0]

describe('who may', () => {
  test('Owners and Admins; an Editor and a Viewer get 403 on every route, another organisation 404, nobody 401', async () => {
    const mine = await connection()
    const routes: Array<[string, string, unknown?]> = [
      ['GET', ''],
      ['POST', '', sharepoint()],
      ['GET', `/${mine.id}`],
      ['PATCH', `/${mine.id}`, { name: 'Taken over' }],
      ['POST', `/${mine.id}/check`],
      ['PUT', `/${mine.id}/credential`, { credential: { secret } }],
      ['POST', `/${mine.id}/pause`],
      ['POST', `/${mine.id}/resume`],
      ['DELETE', `/${mine.id}?copies=delete`],
    ]
    server.forget()
    for (const [method, path, body] of routes) {
      for (const who of [P.editor, P.viewer]) expect([method, path, (await call(who, method, base() + path, body)).status]).toEqual([method, path, 403])
      expect([method, path, (await call(P.outsider, method, base() + path, body)).status]).toEqual([method, path, 404])
      expect([method, path, (await call(null, method, base() + path, body)).status]).toEqual([method, path, 401])
      // the outsider's own organisation does not have it either
      if (path.startsWith(`/${mine.id}`)) expect([method, path, (await call(P.outsider, method, base(c.orgB.id) + path, body)).status]).toEqual([method, path, 404])
    }
    expect(server.requests).toBe(0)
    expect(await get(mine.id)).toEqual(mine)
    expect((await call(P.outsider, 'GET', base(c.orgB.id))).body).toEqual({ connections: [] })
    for (const [method, path, body] of routes.slice(0, 1).concat(routes.slice(2))) expect((await call(P.admin, method, base() + path, body)).status).toBe(method === 'DELETE' ? 204 : 200)
  })

  test("an Editor of a project sees the connection's name and tenant at its source (SRC-8), and nothing else of it", async () => {
    const mine = await connection(sharepoint({ name: 'Company handbook' }))
    await sourceOf(mine.id)
    const list = await call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`)
    expect(list.body.sources).toHaveLength(1)
    expect(list.body.sources[0]).toMatchObject({ kind: 'sharepoint', connectionName: 'Company handbook', connectionAt: TENANT })
    for (const hidden of [clientId, SITE, mine.id]) expect(list.text).not.toContain(hidden)
    expect((await call(P.editor, 'GET', `${base()}/${mine.id}`)).status).toBe(403)
  })

  test('an id that is none, an unknown one', async () => {
    expect((await call(P.owner, 'GET', `${base()}/not-an-id`)).status).toBe(400)
    for (const [method, path, body] of [['GET', ''], ['POST', '/check'], ['PUT', '/credential', { credential: { secret } }], ['PATCH', '', { name: 'x' }], ['POST', '/pause'], ['POST', '/resume'], ['DELETE', '?copies=keep']] as const)
      expect((await call(P.owner, method, `${base()}/${crypto.randomUUID()}${path}`, body)).status).toBe(404)
  })

  test('while the switch is off nothing is called: 403; what is there can still be seen, paused and removed', async () => {
    const mine = await connection()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_connections', { enabled: false }]])), logger: capture.logger })
    await flags.start()
    const off = w.app({ deps: { flags, rateLimitStore, knowledgeConnections: { ...deps, enabled: (orgId) => flags.isEnabled('specs.knowledge_connections', { orgId }) } } })
    apps.push(off)
    server.forget()
    for (const [method, path, body] of [['POST', '', sharepoint()], ['PATCH', `/${mine.id}`, { places: [] }], ['POST', `/${mine.id}/check`], ['PUT', `/${mine.id}/credential`, { credential: { secret } }], ['POST', `/${mine.id}/resume`]] as const) {
      const a = await call(P.owner, method, base() + path, body, {}, off)
      expect([method, path, a.status, a.body.error?.code]).toEqual([method, path, 403, 'feature_disabled'])
    }
    await expect(openConnection({ ...deps, enabled: () => false }, A, mine.id, AbortSignal.timeout(1000))).rejects.toMatchObject({ code: 'unreachable' })
    expect(server.requests).toBe(0)
    expect((await call(P.owner, 'GET', base(), undefined, {}, off)).body.connections).toHaveLength(1)
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/pause`, undefined, {}, off)).body.connection.state).toBe('paused')
    expect((await call(P.owner, 'DELETE', `${base()}/${mine.id}?copies=keep`, undefined, {}, off)).status).toBe(204)
    expect(server.requests).toBe(0)
  })
})

describe('making a connection', () => {
  test('SharePoint with a secret: signed in, the site read, and stored without the secret in sight', async () => {
    const ends = new Date(w.clock.now + 90 * 86_400_000).toISOString()
    const mine = await connection(sharepoint({ name: '  Company handbook ', tenant: 'Fabrikam.OnMicrosoft.test', clientId: clientId.toUpperCase(), credentialExpiresAt: ends, places: [`${SITE}/SitePages/Home.aspx`, CLOSED_SITE] }))
    expect(mine).toMatchObject({
      kind: 'sharepoint', name: 'Company handbook', state: 'ok', tenant: TENANT, clientId, address: null, credential: 'secret', credentialExpiresAt: ends, lastErrorCode: null, sourceCount: 0, fileCount: 0, createdBy: P.owner.userId, missingRights: [], excessRights: [],
      places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: false, readers: 'none' }, { ref: CLOSED_SITE, name: null, access: 'none', writable: false }],
    })
    expect(mine.lastCheckedAt).toBe(new Date(w.clock.now).toISOString())
    expect(await get(mine.id)).toEqual(mine)
    expect((await call(P.admin, 'GET', base())).body.connections).toEqual([mine])
    expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set([`ISV|Nexgile|Specs/${deps.version}`]))
    expect((await audits('connection_created', mine.id)).map((r) => [r.outcome, r.details])).toEqual([['success', { kind: 'sharepoint', sign_in: 'secret', expires_at: ends, places: 2, closed: 1, excess_rights: [], writable: 0 }]])
  })

  test('Confluence Cloud and Data Center with a token', async () => {
    const one = await connection(cloudBody({ address: 'fabrikam.atlassian.net/wiki/spaces/SHOP/overview', places: ['https://fabrikam.atlassian.net/wiki/spaces/SHOP', 'TEAM'] }), P.admin)
    expect(one).toMatchObject({ kind: 'confluence_cloud', state: 'ok', address: 'https://fabrikam.atlassian.net/wiki', tenant: null, clientId: null, credential: 'token', credentialExpiresAt: null, createdBy: P.admin.userId, places: [{ ref: 'SHOP', name: 'Shop handbook', access: 'read', writable: false }, { ref: 'TEAM', name: null, access: 'none', writable: false }] })
    const withEmail = await connection(cloudBody({ credential: { token: cloudToken, email: 'reader@fabrikam.test' } }))
    expect(withEmail.state).toBe('ok')
    const two = await connection(ownBody({ places: ['shop'] }))
    expect(two).toMatchObject({ kind: 'confluence_datacenter', address: 'https://confluence.fabrikam.test', state: 'ok', places: [{ ref: 'SHOP', name: 'Shop handbook', access: 'read', writable: false }] })
    // no answer has the site's internal ids or the account
    expect(JSON.stringify([one, withEmail, two])).not.toMatch(/cloudId|reader@fabrikam|"id":"\d+"/)
  })

  test('without a place yet, and with only closed ones: stored, and the second says so', async () => {
    expect(await connection(sharepoint({ places: [] }))).toMatchObject({ state: 'ok', places: [], lastErrorCode: null })
    expect(await connection(sharepoint({ places: [CLOSED_SITE] }))).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed', places: [{ ref: CLOSED_SITE, name: null, access: 'none', writable: false }] })
  })

  test('what the document system refuses: 400 with the field and the reason, one audit row without a name, nothing stored', async () => {
    const expired = crypto.randomUUID()
    graph.app({ clientId: expired, secret: made('old'), secretExpiresAt: w.clock.now - 1000, permissions: ['Sites.Selected'] })
    const narrow = made('narrow')
    cloud.token(narrow, { account: cloud.person('Narrow', 'narrow@fabrikam.test'), scopes: ['read:user:confluence'] })
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [sharepoint({ credential: { secret: made('wrong') } }), 'credential', 'credential_refused'],
      [sharepoint({ tenant: 'nobody.onmicrosoft.test' }), 'tenant', 'tenant_unknown'],
      [sharepoint({ clientId: crypto.randomUUID() }), 'clientId', 'app_unknown'],
      [sharepoint({ clientId: expired, credential: { secret: secrets.find((s) => s.startsWith('made-up-old-')) } }), 'credential', 'credential_expired'],
      [sharepoint({ credentialExpiresAt: new Date(w.clock.now - 1000).toISOString() }), 'credential', 'credential_expired'],
      [sharepoint({ places: [SITE, 'https://evil.test/sites/a'] }), 'places.1', 'place_invalid'],
      // as it is stored it has 1,120 signs and more
      [sharepoint({ places: [SITE, `https://contoso.sharepoint.com/sites/${'語'.repeat(120)}`] }), 'places.1', 'place_invalid'],
      [ownBody({ address: `https://confluence.fabrikam.test/${'語'.repeat(120)}` }), 'address', 'address_invalid'],
      [sharepoint({ credential: { certificate: 'none', privateKey: made('key') } }), 'credential.certificate', 'certificate_invalid'],
      [cloudBody({ credential: { token: made('wrong') } }), 'credential', 'credential_refused'],
      [cloudBody({ credential: { token: narrow } }), 'credential', 'rights_missing'],
      [cloudBody({ address: 'https://wiki.fabrikam.test' }), 'address', 'address_invalid'],
      [cloudBody({ places: ['two words'] }), 'places.0', 'place_invalid'],
      [ownBody({ credential: { token: made('wrong') } }), 'credential', 'credential_refused'],
      [ownBody({ address: 'https://nowhere.fabrikam.test' }), 'address', 'address_unknown'],
      [ownBody({ address: 'https://confluence.fabrikam.test/another' }), 'address', 'not_confluence'],
      [ownBody({ address: 'http://confluence.fabrikam.test' }), 'address', 'address_invalid'],
    ]
    const before = (await audits('connection_refused')).length
    for (const [body, field, reason] of cases) expect([reason, reasonOf(await call(P.owner, 'POST', base(), body))]).toEqual([reason, [400, field, reason]])
    const rows = (await audits('connection_refused')).slice(before)
    expect(rows.map((r) => [r.outcome, r.target_id, r.details])).toEqual(cases.map(([body, , reason]) => ['failure', null, { kind: body.kind, reason, operation: 'create' }]))
    expect(await stored()).toBe(0)
    expect(await audits('connection_created')).not.toContainEqual(expect.objectContaining({ target_id: null }))
  })

  test('an address in a private network is refused before anything is sent, and logged without the address', async () => {
    const at = capture.lines.length
    for (const address of ['https://wiki.internal.test', 'https://127.0.0.1', 'https://169.254.169.254/latest', 'https://[::1]:8443', 'https://10.1.2.3'])
      expect([address, reasonOf(await call(P.owner, 'POST', base(), ownBody({ address })))]).toEqual([address, [400, 'address', 'address_private']])
    expect(net.calls).toEqual([])
    expect(server.requests).toBe(0)
    expect(await stored()).toBe(0)
    const lines = capture.lines.slice(at).filter((l) => l.includes('knowledge.connection_ssrf_refused'))
    expect(lines).toHaveLength(5)
    expect(lines.join('\n')).not.toMatch(/internal\.test|169\.254|10\.1\.2\.3|127\.0\.0\.1/)
  })

  test('a document system that does not answer, asks to wait, or fails', async () => {
    const forever = { times: Number.POSITIVE_INFINITY }
    for (const [host, fault, body, reason] of [
      ['login.microsoftonline.com', { kind: 'cut' }, sharepoint(), 'unreachable'],
      ['graph.microsoft.com', { kind: 'status', status: 503 }, sharepoint(), 'unreachable'],
      ['graph.microsoft.com', { kind: 'slow', ms: 3000 }, sharepoint(), 'unreachable'],
      ['confluence.fabrikam.test', { kind: 'status', status: 429, retryAfter: 30 }, ownBody(), 'too_many_requests'],
    ] as const) {
      server.clearFaults()
      server.fail({ host, ...forever }, fault as never)
      expect(reasonOf(await call(P.owner, 'POST', base(), body))).toEqual([400, body.kind === 'sharepoint' ? 'tenant' : 'address', reason])
    }
    expect(await stored()).toBe(0)
  })

  test('a body that is not of its kind is refused by the contract', async () => {
    for (const body of [
      sharepoint({ credential: { token: cloudToken } }),
      sharepoint({ tenant: 'not a tenant' }),
      sharepoint({ tenant: 'common' }),
      sharepoint({ clientId: 'x' }),
      sharepoint({ name: ' ' }),
      sharepoint({ name: 'x'.repeat(101) }),
      sharepoint({ name: 'a\u0000b' }),
      sharepoint({ credential: { secret: 'has a space' } }),
      sharepoint({ credential: { secret: 'x'.repeat(2049) } }),
      sharepoint({ places: Array.from({ length: KNOWLEDGE_CONNECTION_LIMITS.places + 1 }, (_, i) => `${SITE}${i}`) }),
      sharepoint({ address: 'https://x.test' }),
      ownBody({ credential: { token: ownToken, email: 'a@b.test' } }),
      cloudBody({ address: '' }),
      { ...cloudBody(), kind: 'google_drive' },
      {},
    ])
      expect([body, (await call(P.owner, 'POST', base(), body)).status]).toEqual([body, 400])
    expect(server.requests).toBe(0)
  })

  test('names in other scripts and at their longest', async () => {
    for (const name of ['社内ハンドブック 📚', 'مستندات الشركة', 'Ü'.repeat(100), "O'Brien \"docs\" <b>"]) expect((await connection(sharepoint({ name, places: [] }))).name).toBe(name)
  })

  test('one name, in any case: refused before anything is called; twice at the same moment makes one', async () => {
    const mine = await connection(sharepoint({ name: 'Handbook' }))
    server.forget()
    const again = await call(P.owner, 'POST', base(), sharepoint({ name: 'hANDBOOK' }))
    expect([again.status, again.body.error.code, again.body.error.details.field]).toEqual([409, 'name_taken', 'name'])
    expect(server.requests).toBe(0)
    const both = await Promise.all([1, 2].map(() => call(P.owner, 'POST', base(), sharepoint({ name: 'Twice' }))))
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    const other = await connection(sharepoint({ name: 'Other' }))
    expect((await call(P.owner, 'PATCH', `${base()}/${other.id}`, { name: 'HANDBOOK' })).body.error.code).toBe('name_taken')
    // its own name in another case is no clash
    expect((await call(P.owner, 'PATCH', `${base()}/${mine.id}`, { name: 'HANDBOOK' })).body.connection.name).toBe('HANDBOOK')
  })

  test('a double press with one Idempotency-Key makes one connection and calls once', async () => {
    const body = sharepoint()
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const first = await call(P.owner, 'POST', base(), body, headers)
    const calls = server.requests
    const second = await call(P.owner, 'POST', base(), body, headers)
    expect([first.status, second.status, second.body.connection.id]).toEqual([201, 201, first.body.connection.id])
    expect(server.requests).toBe(calls)
    expect(await stored()).toBe(1)
  })

  test('20 connections an organisation', async () => {
    await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted)
      select gen_random_uuid(), ${A}, 'sharepoint', 'Filled ' || i, '{"credential":"secret","places":[]}', '\\x00' from generate_series(1, ${KNOWLEDGE_CONNECTION_LIMITS.perOrg - 1}) i`
    await connection()
    server.forget()
    const a = await call(P.owner, 'POST', base(), sharepoint())
    expect([a.status, a.body.error.code, a.body.error.details]).toEqual([422, 'limit_reached', { limit: 'knowledge_connections', max: 20 }])
    expect(server.requests).toBe(0)
    expect((await call(P.owner, 'GET', base())).body.connections).toHaveLength(20)
  })

  test('20 tries and 60 checks an hour for the organisation, whoever makes them', async () => {
    // from the start of an hour: 60 checks take five minutes here, and a new hour counts the old one only in part
    const hour = 3_600_000
    w.clock.now = Math.ceil(w.clock.now / hour) * hour
    const mine = await connection()
    const wrong = made('wrong')
    const answers: number[] = []
    for (let i = 1; i < CONNECTION_TRIES_PER_ORG_HOUR; i++) answers.push((await call(i % 2 ? P.owner : P.admin, 'POST', base(), sharepoint({ credential: { secret: wrong } }))).status)
    expect(new Set(answers)).toEqual(new Set([400]))
    server.forget()
    const over = await call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret } })
    expect([over.status, over.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(server.requests).toBe(0)
    // checks have a number of their own; 30 changes a minute for each person
    // from the start of an hour, because the count starts again with each hour of the clock
    w.clock.now = Math.ceil(w.clock.now / 3_600_000) * 3_600_000
    const checks: number[] = []
    for (let i = 0; i < CONNECTION_CHECKS_PER_ORG_HOUR; i++) {
      w.clock.now += 5000
      checks.push((await call(i % 2 ? P.owner : P.admin, 'POST', `${base()}/${mine.id}/check`)).status)
    }
    expect(new Set(checks)).toEqual(new Set([200]))
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).status).toBe(429)
    // the other organisation has its own
    expect((await call(P.outsider, 'POST', base(c.orgB.id), sharepoint())).status).toBe(201)
  })
})

const openssl = spawnSync('openssl', ['version']).status === 0

test.skipIf(!openssl)('SharePoint with a certificate: its end is read from it, a wrong pair names the field', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'connection-route-'))
  const at = w.clock.now
  try {
    writeFileSync(join(dir, 'openssl.cnf'), '[req]\ndistinguished_name=dn\n[dn]\n')
    const pair = (name: string) => {
      const run = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-config', join(dir, 'openssl.cnf'), '-nodes', '-subj', '/CN=made-up', '-days', '1', '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`)])
      if (run.status !== 0) throw new Error(run.stderr.toString())
      const read = { certificate: readFileSync(join(dir, `${name}.crt`), 'utf8'), privateKey: readFileSync(join(dir, `${name}.key`), 'utf8') }
      secrets.push(read.privateKey.split('\n')[3]!)
      return read
    }
    const mineNow = pair('one')
    const other = pair('two')
    // the certificate is of today
    w.clock.now = Math.max(w.clock.now, Date.now() + 60_000)
    const id = crypto.randomUUID()
    graph.app({ clientId: id, certificate: mineNow.certificate, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(id, 'read')
    const mine = await connection(sharepoint({ clientId: id, credential: mineNow }))
    expect(mine).toMatchObject({ credential: 'certificate', state: 'ok' })
    expect(Math.round((Date.parse(mine.credentialExpiresAt!) - Date.now()) / 86_400_000)).toBe(1)
    expect(reasonOf(await call(P.owner, 'POST', base(), sharepoint({ clientId: id, credential: other })))).toEqual([400, 'credential', 'certificate_unknown'])
    expect(reasonOf(await call(P.owner, 'POST', base(), sharepoint({ clientId: id, credential: { ...mineNow, privateKey: other.privateKey } })))).toEqual([400, 'credential.privateKey', 'key_mismatch'])
    // what a tool writes beside the certificate counts in bytes, so that what is kept of it fits
    const described = { certificate: `${mineNow.certificate}${'語'.repeat(30_000)}`, privateKey: `${mineNow.privateKey}${'語'.repeat(30_000)}` }
    expect(await call(P.owner, 'POST', base(), sharepoint({ clientId: id, credential: described }))).toMatchObject({ status: 400, body: { error: { code: 'validation_failed' } } })
    // after its end nothing is called, and a new one is refused that has ended
    w.clock.now = Date.parse(mine.credentialExpiresAt!) + 1000
    server.forget()
    expect((await get(mine.id)).state).toBe('expired')
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toMatchObject({ state: 'expired', lastErrorCode: 'credential_expired' })
    expect(reasonOf(await call(P.owner, 'PUT', `${base()}/${mine.id}/credential`, { credential: mineNow }))).toEqual([400, 'credential', 'credential_expired'])
    expect(server.requests).toBe(0)
  } finally {
    w.clock.now = at
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('checking and changing', () => {
  test('a check stores what it found: a place that was opened, one that was closed, and a sign-in that fails', async () => {
    const site = graph.site(`/sites/late-${++n}`, 'Late')
    const ref = `https://fabrikam.sharepoint.com/sites/late-${n}`
    const mine = await connection(sharepoint({ places: [SITE, ref] }))
    expect(mine.places.map((p) => p.access)).toEqual(['read', 'none'])
    site.grant(clientId, 'read')
    w.clock.now += 60_000
    const after = (await call(P.admin, 'POST', `${base()}/${mine.id}/check`)).body.connection as KnowledgeConnection
    // the late site has no library, so there is nothing to say of who may open its files
    expect(after.places).toEqual([{ ref: SITE, name: 'Handbook', access: 'read', writable: false, readers: 'none' }, { ref, name: 'Late', access: 'read', writable: false }])
    expect(after.lastCheckedAt).toBe(new Date(w.clock.now).toISOString())
    server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'status', status: 503 })
    // the places keep what was known of them
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'unreachable', places: after.places })
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toMatchObject({ state: 'ok', lastErrorCode: null })
    expect((await audits('connection_checked', mine.id)).map((r) => r.details)).toEqual(['ok', 'unreachable', 'ok'].map((result) => ({ kind: 'sharepoint', result, places: 2, closed: 0, ...(result === 'ok' ? { excess_rights: [], writable: 0 } : {}) })))
  })

  test('an end date that has passed: expired, without a call', async () => {
    const mine = await connection(sharepoint({ credentialExpiresAt: new Date(w.clock.now + 60_000).toISOString() }))
    w.clock.now += 61_000
    server.forget()
    expect((await get(mine.id)).state).toBe('expired')
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection.state).toBe('expired')
    expect(server.requests).toBe(0)
    await expect(openConnection(deps, A, mine.id, AbortSignal.timeout(1000))).rejects.toMatchObject({ code: 'credential_expired' })
    // a new secret without an end date makes it work again
    expect((await call(P.owner, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret } })).body.connection).toMatchObject({ state: 'ok', credentialExpiresAt: null, lastErrorCode: null })
  })

  test('name and places: a rename calls nothing, a new place is read, one that is taken out is gone, the same list changes nothing', async () => {
    const mine = await connection()
    server.forget()
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { name: 'Renamed' })).body.connection).toMatchObject({ name: 'Renamed', places: mine.places })
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [SITE.toUpperCase().replace('HTTPS', 'https')] })).body.connection.places).toEqual(mine.places)
    expect(server.requests).toBe(0)
    const more = await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [CLOSED_SITE, SITE] })
    expect(more.body.connection.places).toEqual([{ ref: CLOSED_SITE, name: null, access: 'none', writable: false }, { ref: SITE, name: 'Handbook', access: 'read', writable: false, readers: 'none' }])
    expect(more.body.connection.state).toBe('ok')
    // two Admins at once (#1148): the one who saw one place is told that there are two, and takes none out unseen
    const asked = server.requests
    const late = await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { name: 'Late', places: [SITE], expected: { places: [SITE] } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { places: [CLOSED_SITE, SITE] } } } } })
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [SITE, CLOSED_SITE], expected: { places: [SITE, CLOSED_SITE] } })).body.connection).toMatchObject({ name: 'Renamed', state: 'ok' })
    expect(asked).toBeGreaterThan(0)
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [CLOSED_SITE] })).body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'places_closed' })
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [] })).body.connection).toMatchObject({ state: 'ok', places: [] })
    expect(reasonOf(await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: ['nonsense'] }))).toEqual([400, 'places.0', 'place_invalid'])
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, {})).status).toBe(400)
    // the tenant and the address of a connection never change
    expect((await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { tenant: 'other.test' })).status).toBe(400)
    expect((await audits('connection_updated', mine.id)).map((r) => r.details)).toEqual([
      { kind: 'sharepoint', changed: ['name'], places: 1 },
      { kind: 'sharepoint', changed: ['places'], places: 2 },
      { kind: 'sharepoint', changed: ['places'], places: 1 },
      { kind: 'sharepoint', changed: ['places'], places: 0 },
    ])
  })

  test('a place that is chosen while a check runs is kept', async () => {
    const mine = await connection()
    server.fail({ host: 'graph.microsoft.com', times: 1 }, { kind: 'slow', ms: 600 })
    const slow = call(P.owner, 'POST', `${base()}/${mine.id}/check`)
    await Bun.sleep(150)
    await call(P.admin, 'PATCH', `${base()}/${mine.id}`, { places: [SITE, CLOSED_SITE] })
    await slow
    expect((await get(mine.id)).places).toEqual([{ ref: SITE, name: 'Handbook', access: 'read', writable: false, readers: 'none' }, { ref: CLOSED_SITE, name: null, access: 'none', writable: false }])
  })

  test('a connection that is removed while its check runs answers 404 and stays removed', async () => {
    const mine = await connection()
    server.fail({ host: 'graph.microsoft.com', times: 1 }, { kind: 'slow', ms: 600 })
    const slow = call(P.owner, 'POST', `${base()}/${mine.id}/check`)
    await Bun.sleep(150)
    expect((await call(P.admin, 'DELETE', `${base()}/${mine.id}?copies=keep`)).status).toBe(204)
    expect((await slow).status).toBe(404)
    expect(await stored()).toBe(0)
  })
})

describe('more than reading', () => {
  const PEOPLE = 'https://fabrikam.sharepoint.com/sites/people'
  const wide = () => {
    const app = { clientId: crypto.randomUUID(), credential: { secret: made('wide') } }
    graph.app({ clientId: app.clientId, secret: app.credential.secret, permissions: ['Sites.Selected', 'Sites.ReadWrite.All'] })
    return app
  }
  const asked = (rights: string[], places: string[]) => ({ code: 'conflict', details: { reason: 'excess_rights', rights, places } })

  test('is named and nothing is stored until the person accepts it; then it says so until a check finds that it is over', async () => {
    const app = wide()
    const body = sharepoint({ ...app, places: [SITE, PEOPLE] })
    const first = await call(P.admin, 'POST', base(), body, { 'Idempotency-Key': crypto.randomUUID() })
    expect(first.status).toBe(409)
    expect(first.body.error).toMatchObject(asked(['Sites.ReadWrite.All'], ['Handbook', 'People']))
    // an explicit no is no yes
    expect((await call(P.admin, 'POST', base(), { ...body, acceptExcessRights: false })).status).toBe(409)
    expect(await stored()).toBe(0)
    const mine = await connection({ ...body, acceptExcessRights: true }, P.admin)
    expect(mine).toMatchObject({ state: 'ok', missingRights: [], excessRights: ['Sites.ReadWrite.All'], places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: true }, { ref: PEOPLE, name: 'People', access: 'read', writable: true }] })
    expect((await audits('connection_created', mine.id)).map((r) => [r.details.excess_rights, r.details.writable])).toEqual([[['Sites.ReadWrite.All'], 2]])
    // a check does not ask again; when the administrator has taken it away, the warning goes
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toEqual(mine)
    graph.app({ clientId: app.clientId, secret: app.credential.secret, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(app.clientId, 'read')
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toMatchObject({ state: 'ok', excessRights: [], places: [{ ref: SITE, name: 'Handbook', access: 'read', writable: false, readers: 'none' }, { ref: PEOPLE, name: 'People', access: 'none', writable: false }] })
    // and a check that fails keeps what is known of the rights
    server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'status', status: 503 })
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/check`)).body.connection).toMatchObject({ state: 'failing', excessRights: [], missingRights: [] })
  })

  test('a role that writes on one site, and an account of Confluence that may write in a space, are named by the place', async () => {
    const id = crypto.randomUUID()
    const value = made('role')
    graph.app({ clientId: id, secret: value, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(id, 'write')
    const site = await call(P.owner, 'POST', base(), sharepoint({ clientId: id, credential: { secret: value } }))
    expect([site.status, site.body.error]).toMatchObject([409, asked([], ['Handbook'])])
    const token = made('writer')
    own.token(token, { account: own.person('Writer', 'writer@fabrikam.test', { editor: true }) })
    const space = await call(P.owner, 'POST', base(), ownBody({ credential: { token } }))
    expect([space.status, space.body.error]).toMatchObject([409, asked([], ['Shop handbook'])])
    const scope = made('scope')
    cloud.token(scope, { account: cloud.person('Scope', 'scope@fabrikam.test'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'write:page:confluence'] })
    const wiki = await call(P.owner, 'POST', base(), cloudBody({ credential: { token: scope } }))
    expect([wiki.status, wiki.body.error]).toMatchObject([409, asked(['write:page:confluence'], [])])
    expect(await stored()).toBe(0)
    expect((await connection(ownBody({ credential: { token }, acceptExcessRights: true }))).places).toEqual([{ ref: 'SHOP', name: 'Shop handbook', access: 'read', writable: true, readers: 'none' }])
  })

  test('a new credential that could write asks too, and changes nothing before the yes', async () => {
    const mine = await connection()
    const app = wide()
    const url = `${base()}/${mine.id}/credential`
    const no = await call(P.owner, 'PUT', url, { credential: app.credential, clientId: app.clientId })
    expect([no.status, no.body.error]).toMatchObject([409, asked(['Sites.ReadWrite.All'], ['Handbook'])])
    expect(await get(mine.id)).toEqual(mine)
    expect((await call(P.owner, 'PUT', url, { credential: app.credential, clientId: app.clientId, acceptExcessRights: true })).body.connection).toMatchObject({ clientId: app.clientId, excessRights: ['Sites.ReadWrite.All'], places: [{ writable: true }] })
    expect((await audits('connection_credential_changed', mine.id)).map((r) => [r.details.excess_rights, r.details.writable])).toEqual([[['Sites.ReadWrite.All'], 1]])
    // back to one that only reads: nothing to accept, and the warning goes
    expect((await call(P.owner, 'PUT', url, { credential: { secret }, clientId })).body.connection).toMatchObject({ excessRights: [], places: [{ writable: false }] })
  })

  test('what is missing is named: a token without a scope is refused, an app without its permission is stored and says so', async () => {
    const token = made('no-labels')
    cloud.token(token, { account: cloud.person('Short', 'short@fabrikam.test'), scopes: KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud.filter((r) => !/label|attachment/.test(r)) })
    const refused = await call(P.owner, 'POST', base(), cloudBody({ credential: { token } }))
    expect(reasonOf(refused)).toEqual([400, 'credential', 'rights_missing'])
    expect(refused.body.error.details[0].rights).toEqual(['read:label:confluence', 'read:attachment:confluence'])
    const fine = await connection(cloudBody())
    expect((await call(P.owner, 'PUT', `${base()}/${fine.id}/credential`, { credential: { token } })).body.error.details[0].rights).toEqual(['read:label:confluence', 'read:attachment:confluence'])
    expect(await get(fine.id)).toEqual(fine)

    const id = crypto.randomUUID()
    const value = made('bare')
    graph.app({ clientId: id, secret: value, permissions: [] })
    const bare = await connection(sharepoint({ clientId: id, credential: { secret: value } }))
    expect(bare).toMatchObject({ state: 'failing', lastErrorCode: 'rights_missing', missingRights: ['Sites.Selected'], excessRights: [], places: [{ ref: SITE, access: 'none' }] })
    graph.app({ clientId: id, secret: value, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(id, 'read')
    expect((await call(P.owner, 'POST', `${base()}/${bare.id}/check`)).body.connection).toMatchObject({ state: 'ok', missingRights: [], places: [{ access: 'read' }] })
  })

  test('a connection that was stored before the check looked at the rights is shown without a warning', async () => {
    const mine = await connection()
    await w.t.admin`update knowledge_connections set config = (config - 'missingRights' - 'excessRights' - 'missingReaderRights') || jsonb_build_object('places', jsonb_build_array(jsonb_build_object('ref', ${SITE}::text, 'id', null, 'name', 'Handbook', 'access', 'read'))) where id = ${mine.id}`
    // what it was not asked for is not in the answer
    const { missingReaderRights: _, places, ...others } = mine
    expect(await get(mine.id)).toEqual({ ...others, places: places.map(({ readers: _readers, ...p }) => p) })
  })
})

describe('who may open the files there (SRC-6.3)', () => {
  const READERS = ['read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence']
  /** An app that has all it needs to be told who reads. */
  const full = (over: { role?: 'read' | 'fullcontrol'; permissions?: string[]; ofSharePoint?: string[] } = {}) => {
    const { certificate, privateKey } = madeUpCertificate()
    const app = { clientId: crypto.randomUUID(), credential: { certificate, privateKey } }
    graph.app({ clientId: app.clientId, certificate, permissions: over.permissions ?? ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: over.ofSharePoint ?? ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(app.clientId, over.role ?? 'fullcontrol')
    return app
  }

  test('SharePoint: full control is nothing to accept; what is missing for it is named, for the place and for the connection', async () => {
    const mine = await connection(sharepoint(full()))
    expect(mine).toMatchObject({ state: 'ok', excessRights: [], missingRights: [], missingReaderRights: [], places: [{ access: 'read', writable: true, readers: 'all' }] })
    const few = await connection(sharepoint(full({ permissions: ['Sites.Selected'], ofSharePoint: [] })))
    expect(few).toMatchObject({ state: 'ok', places: [{ readers: 'people' }] })
    expect(few.missingReaderRights).toEqual(['GroupMember.ReadBasic.All', 'User.ReadBasic.All'])
    const reads = await connection(sharepoint(full({ role: 'read' })))
    expect(reads).toMatchObject({ state: 'ok', missingReaderRights: [], places: [{ access: 'read', writable: false, readers: 'none' }] })
    // what is missing for the readers never stops the copying
    expect([few.lastErrorCode, reads.lastErrorCode]).toEqual([null, null])
    // a right beyond that one is a warning as ever
    const app = full({ permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All', 'Sites.ReadWrite.All'] })
    expect((await call(P.owner, 'POST', base(), sharepoint(app))).body.error).toMatchObject({ details: { reason: 'excess_rights', rights: ['Sites.ReadWrite.All'] } })
  })

  test('Confluence: with the scopes of the readers or without, of both products', async () => {
    expect(await connection(cloudBody())).toMatchObject({ state: 'ok', missingRights: [], missingReaderRights: READERS, places: [{ access: 'read' }] })
    const token = made('readers')
    cloud.token(token, { account: cloud.person('Reader', 'reader@fabrikam.test'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, ...READERS] })
    expect(await connection(cloudBody({ credential: { token } }))).toMatchObject({ state: 'ok', excessRights: [], missingReaderRights: [], places: [{ readers: 'all' }] })
    expect(await connection(ownBody())).toMatchObject({ state: 'ok', missingReaderRights: [], places: [{ readers: 'none' }] })
    const admin = made('admin')
    own.token(admin, { account: own.person('Keeper', 'keeper@fabrikam.test', { admin: true }) })
    expect(await connection(ownBody({ credential: { token: admin }, acceptExcessRights: true }))).toMatchObject({ state: 'ok', missingReaderRights: [], places: [{ readers: 'all' }] })
  })

  test('the key of the Atlassian organisation is tried, kept encrypted and in no answer; for a Data Center it is refused', async () => {
    const [token, key, wrong] = [made('with-key'), made('key'), made('wrong-key')]
    cloud.token(token, { account: cloud.person('Reader', 'reader@fabrikam.test'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, ...READERS] })
    cloud.organisationKey(key, { scopes: ['read:directories:admin'] })
    const mine = await connection(cloudBody({ credential: { token, organisationKey: key } }))
    expect(mine).toMatchObject({ state: 'ok', missingReaderRights: [] })
    const refused = await call(P.owner, 'POST', base(), cloudBody({ credential: { token, organisationKey: wrong } }))
    // a wrong key does not stop the connection: it is named among what is missing for the readers
    expect([refused.status, refused.body.connection?.missingReaderRights]).toEqual([201, ['read:directories:admin']])
    expect((await call(P.owner, 'POST', base(), ownBody({ credential: { token: ownToken, organisationKey: key } }))).status).toBe(400)
  })

  test('a check and a new credential make the sources of this connection due, and no other', async () => {
    const [mine, other] = [await connection(sharepoint(full())), await connection(sharepoint(full()))]
    const ids: string[] = []
    for (const [connectionId, rule] of [[mine.id, 'source'], [mine.id, 'everyone'], [other.id, 'source']] as const) {
      const { id } = await sourceOf(connectionId)
      await w.t.admin`update knowledge_sources set readers_rule = ${rule}, readers_next_at = ${rule === 'source' ? new Date(Date.now() + 86_400_000) : null} where id = ${id}`
      ids.push(id)
    }
    const due = async () => Promise.all(ids.map(async (id) => ((await w.t.admin`select readers_next_at <= now() as due from knowledge_sources where id = ${id}`) as Array<{ due: boolean | null }>)[0]!.due))
    expect(await due()).toEqual([false, null, false])
    expect((await call(P.admin, 'POST', `${base()}/${mine.id}/check`)).status).toBe(200)
    expect(await due()).toEqual([true, null, false])
    await w.t.admin`update knowledge_sources set readers_next_at = now() + interval '1 day' where id = ${ids[0]!}`
    const next = full()
    expect((await call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: next.credential, clientId: next.clientId })).status).toBe(200)
    expect(await due()).toEqual([true, null, false])
    // a check that finds the document system away changes nothing
    await w.t.admin`update knowledge_sources set readers_next_at = now() + interval '1 day' where id = ${ids[0]!}`
    server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'status', status: 503 })
    expect((await call(P.admin, 'POST', `${base()}/${mine.id}/check`)).body.connection.state).toBe('failing')
    expect(await due()).toEqual([false, null, false])
  })

  test('LST: what failed with the old credential goes on at once with the new one, or when the right is there again; while it works, and with one that is refused, nothing changes', async () => {
    const [mine, other] = [await connection(sharepoint(full())), await connection(sharepoint(full()))]
    const tomorrow = new Date(w.clock.now + 86_400_000)
    const all = [await sourceOf(mine.id), await sourceOf(mine.id), await sourceOf(other.id)]
    const wait = async () => w.t.admin`update knowledge_sources set next_sync_at = ${tomorrow} where id = any(${`{${all.map(({ id }) => id).join(',')}}`}::uuid[])`
    // a person paused the second one
    await wait()
    await w.t.admin`update knowledge_sources set state = 'paused', next_sync_at = null where id = ${all[1]!.id}`
    const due = async () => Promise.all(all.map(async ({ id }) => (await sourceRow(id))!.next_sync_at?.getTime() ?? null))
    const later = [tomorrow.getTime(), null, tomorrow.getTime()]
    const put = (body: { credential: unknown; clientId?: string }) => call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, body)
    const again = full()
    expect((await put({ credential: again.credential, clientId: again.clientId })).status).toBe(200)
    expect(await due()).toEqual(later)

    await noteConnection(deps, A, mine.id, 'credential_refused')
    expect((await put({ credential: { secret: made('wrong') } })).status).toBe(400)
    expect(await due()).toEqual(later)
    expect((await put({ credential: again.credential, clientId: again.clientId })).body.connection.state).toBe('ok')
    expect(await due()).toEqual([w.clock.now, null, tomorrow.getTime()])

    await wait()
    await w.t.admin`update knowledge_sources set next_sync_at = null where id = ${all[1]!.id}`
    await noteConnection(deps, A, mine.id, 'places_closed')
    expect((await call(P.admin, 'POST', `${base()}/${mine.id}/check`)).body.connection.state).toBe('ok')
    expect(await due()).toEqual([w.clock.now, null, tomorrow.getTime()])
  })
})

describe('the credential', () => {
  const read = (id: string, orgId = A) => w.t.db.withOrg(orgId, (tx) => credentialOf(tx, deps.decryptForOrg, id))

  test('is encrypted for its row: not readable in the table, under another label, or in another row', async () => {
    const mine = await connection()
    const other = await connection(cloudBody())
    expect((await read(mine.id))!.credential).toEqual({ secret })
    expect((await read(other.id))!.credential).toEqual({ token: cloudToken })
    const [row] = (await w.t.admin`select credential_encrypted as c, config::text as config from knowledge_connections where id = ${mine.id}`) as Array<{ c: Uint8Array; config: string }>
    expect(Buffer.from(row!.c).includes(Buffer.from(secret))).toBe(false)
    expect(row!.config).not.toContain(secret)
    await w.t.admin`update knowledge_connections set credential_encrypted = (select credential_encrypted from knowledge_connections where id = ${mine.id}) where id = ${other.id}`
    await expect(read(other.id)).rejects.toThrow()
    const { unpackEncrypted } = await import('../../notifications/email-data.ts')
    await expect(w.t.db.withOrg(A, (tx) => deps.decryptForOrg(tx, { label: 'git-token', id: mine.id }, unpackEncrypted(new Uint8Array(row!.c))))).rejects.toThrow()
    expect(new TextDecoder().decode(await w.t.db.withOrg(A, (tx) => deps.decryptForOrg(tx, { label: CREDENTIAL_LABEL, id: mine.id }, unpackEncrypted(new Uint8Array(row!.c)))))).toContain(secret)
    // another organisation's transaction does not see the row
    expect(await read(mine.id, c.orgB.id)).toBeNull()
  })

  test('a new one is tried first: a wrong one and one that reads less change nothing', async () => {
    const mine = await connection()
    const url = `${base()}/${mine.id}/credential`
    const wrong = made('wrong')
    expect(reasonOf(await call(P.owner, 'PUT', url, { credential: { secret: wrong } }))).toEqual([400, 'credential', 'credential_refused'])
    const poor = crypto.randomUUID()
    const poorSecret = made('poor')
    graph.app({ clientId: poor, secret: poorSecret, permissions: ['Sites.Selected'] })
    const less = await call(P.owner, 'PUT', url, { credential: { secret: poorSecret }, clientId: poor })
    expect(reasonOf(less)).toEqual([400, 'places', 'places_closed'])
    expect(less.body.error.details[0].message).toContain('Handbook')
    expect(await get(mine.id)).toEqual(mine)
    expect((await read(mine.id))!.credential).toEqual({ secret })
    // of another app that reads the same: taken over, and the old one is gone
    graph.site('/sites/handbook', 'Handbook').grant(poor, 'read')
    expect((await call(P.admin, 'PUT', url, { credential: { secret: poorSecret }, clientId: poor })).body.connection).toMatchObject({ id: mine.id, clientId: poor, state: 'ok', places: mine.places })
    expect((await read(mine.id))!.credential).toEqual({ secret: poorSecret })
    expect((await audits('connection_credential_changed', mine.id)).map((r) => r.details)).toEqual([{ kind: 'sharepoint', sign_in: 'secret', expires_at: null, excess_rights: [], writable: 0 }])
    expect((await audits('connection_refused', mine.id)).map((r) => r.details)).toEqual(['credential_refused', 'places_closed'].map((reason) => ({ kind: 'sharepoint', reason, operation: 'credential' })))
  })

  test('of another kind: 400 and no call', async () => {
    const mine = await connection()
    const wiki = await connection(ownBody())
    server.forget()
    expect((await call(P.owner, 'PUT', `${base()}/${mine.id}/credential`, { credential: { token: ownToken } })).body.error.details[0].path).toBe('credential')
    expect((await call(P.owner, 'PUT', `${base()}/${wiki.id}/credential`, { credential: { secret } })).status).toBe(400)
    expect((await call(P.owner, 'PUT', `${base()}/${wiki.id}/credential`, { credential: { token: ownToken, email: 'reader@fabrikam.test' } })).status).toBe(400)
    expect((await call(P.owner, 'PUT', `${base()}/${wiki.id}/credential`, { credential: { token: ownToken }, clientId })).body.error.details[0].path).toBe('clientId')
    expect(server.requests).toBe(0)
  })

  test('a check that was started with the old one does not overwrite what the new one found', async () => {
    const id = crypto.randomUUID()
    const first = made('first')
    const second = made('second')
    graph.app({ clientId: id, secret: first, permissions: ['Sites.Selected'] })
    graph.site('/sites/handbook', 'Handbook').grant(id, 'read')
    const mine = await connection(sharepoint({ clientId: id, credential: { secret: first } }))
    // the old secret stops, its check waits for the answer, and the new secret comes meanwhile
    graph.app({ clientId: id, secret: second, permissions: ['Sites.Selected'] })
    server.fail({ host: 'login.microsoftonline.com', times: 1 }, { kind: 'slow', ms: 700 })
    const slow = call(P.owner, 'POST', `${base()}/${mine.id}/check`)
    await Bun.sleep(150)
    expect((await call(P.admin, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret: second } })).body.connection.state).toBe('ok')
    expect((await slow).body.connection.state).toBe('ok')
    expect((await get(mine.id)).state).toBe('ok')
  })
})

describe('pausing', () => {
  test('stops the sources and an open run at once, calls nothing until it is resumed, and goes on where it was', async () => {
    const mine = await connection()
    const s = await sourceOf(mine.id, 2)
    const run = await w.t.db.withOrg(A, (tx) => startSync(tx, s.id, { now: new Date(w.clock.now) }))
    expect(run).not.toBeNull()
    // SRC-5: an original that failed before, which this run took over to try it again
    await w.t.admin`insert into knowledge_sync_items (org_id, source_id, external_id, run_id, action, state, item, error_code, again) values (${A}, ${s.id}, 'failed-before', ${run!.id}, 'copy', 'pending', '{}'::jsonb, 'unavailable', true)`
    const paused = await call(P.admin, 'POST', `${base()}/${mine.id}/pause`)
    expect((await w.t.admin`select state, error_code, again from knowledge_sync_items where source_id = ${s.id}`)[0]).toEqual({ state: 'failed', error_code: 'unavailable', again: true })
    expect(paused.body.connection).toMatchObject({ state: 'paused', sourceCount: 1, fileCount: 2 })
    expect(await sourceRow(s.id)).toMatchObject({ state: 'connection_paused', connection_id: mine.id })
    expect((await w.t.admin`select state, error_code, finished_at is not null as ended from knowledge_sync_runs where id = ${run!.id}`)[0]).toEqual({ state: 'stopped', error_code: 'source_paused', ended: true })
    server.forget()
    const check = await call(P.owner, 'POST', `${base()}/${mine.id}/check`)
    expect([check.status, check.body.error.details.reason]).toEqual([409, 'connection_paused'])
    await expect(openConnection(deps, A, mine.id, AbortSignal.timeout(1000))).rejects.toBeInstanceOf(ConnectionProblem)
    // places can be chosen meanwhile; they are looked at when it is resumed
    expect((await call(P.owner, 'PATCH', `${base()}/${mine.id}`, { places: [SITE, CLOSED_SITE] })).body.connection).toMatchObject({ state: 'paused', places: [{ access: 'read', writable: false }, { access: 'unknown' }] })
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/pause`)).body.connection.state).toBe('paused')
    expect(server.requests).toBe(0)
    // a new secret can come while it is paused, and does not start it
    expect((await call(P.owner, 'PUT', `${base()}/${mine.id}/credential`, { credential: { secret } })).body.connection.state).toBe('paused')
    const resumed = await call(P.admin, 'POST', `${base()}/${mine.id}/resume`)
    expect(resumed.body.connection).toMatchObject({ state: 'ok', places: [{ access: 'read', writable: false }, { access: 'none', writable: false }] })
    const row = await sourceRow(s.id)
    expect(row!.state).toBe('active')
    expect(row!.next_sync_at!.getTime()).toBe(w.clock.now)
    // SRC-5: it is not late for the time it was paused
    expect(((await w.t.admin`select sync_began_at from knowledge_sources where id = ${s.id}`)[0] as { sync_began_at: Date }).sync_began_at.getTime()).toBe(w.clock.now)
    expect(Buffer.from(row!.change_marker!).toString()).toBe('marker')
    expect((await call(P.admin, 'POST', `${base()}/${mine.id}/resume`)).body.connection.state).toBe('ok')
    expect((await audits('connection_paused', mine.id)).map((r) => r.details)).toEqual([{ kind: 'sharepoint', sources: 1 }])
    expect((await audits('connection_resumed', mine.id)).map((r) => r.details)).toEqual([{ kind: 'sharepoint', sources: 1 }])
  })

  test('resuming one that does not work any more: it goes on, and says why it fails', async () => {
    const mine = await connection(ownBody())
    await call(P.owner, 'POST', `${base()}/${mine.id}/pause`)
    server.fail({ host: 'confluence.fabrikam.test', times: 1 }, { kind: 'status', status: 401 })
    expect((await call(P.owner, 'POST', `${base()}/${mine.id}/resume`)).body.connection).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
  })
})

describe('removing', () => {
  const removalJobs = async (sourceId: string) => (await w.t.admin`select id, payload from jobs where kind = ${SOURCE_REMOVE_JOB} and payload->>'sourceId' = ${sourceId} order by created_at`) as Array<{ id: string; payload: Record<string, unknown> }>
  const run = (payload: Record<string, unknown>, runMs?: number) => createSourceRemovalHandler(runMs === undefined ? {} : { runMs })(payload, { orgId: A, db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) } as never)

  test('without the copies: the credential is gone, the files stay readable, the source says it is not connected', async () => {
    const mine = await connection()
    const s = await sourceOf(mine.id, 3)
    const files = async () => ((await call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge?limit=100`)).body.items as Array<{ id: string; source: { connectionName: string | null; disconnected: boolean } | null }>).filter((f) => s.files.includes(f.id))
    expect((await files()).map((f) => [f.source?.connectionName, f.source?.disconnected])).toEqual(s.files.map(() => [mine.name, false]))
    await w.t.db.withOrg(A, (tx) => startSync(tx, s.id, { now: new Date(w.clock.now) }))
    // SRC-5: a sync asks whether two files are gone, which nobody can say without the connection
    await w.t.admin`update knowledge_sources set withdrawal_id = ${Bun.randomUUIDv7()}, withdrawal_asked_at = now() where id = ${s.id}`
    await w.t.admin`update knowledge_files set source_id = ${s.id}, external_id = id::text, source_state = 'current', source_missing = 'asked' where id in (${s.files[0]!}, ${s.files[1]!})`
    expect((await call(P.owner, 'DELETE', `${base()}/${mine.id}?copies=keep`)).status).toBe(204)
    expect(await w.t.admin`select 1 from knowledge_files where source_missing is not null and source_id = ${s.id}`).toHaveLength(0)
    expect(await stored()).toBe(0)
    expect((await call(P.owner, 'GET', `${base()}/${mine.id}`)).status).toBe(404)
    expect(await sourceRow(s.id)).toEqual({ state: 'disconnected', connection_id: null, change_marker: null, next_sync_at: null })
    expect(await w.t.admin`select 1 from knowledge_sync_runs where source_id = ${s.id} and finished_at is null`).toHaveLength(0)
    // each file is still read, and says that its connection is gone: in its own answer and in the project's list
    for (const file of s.files) expect((await call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${file}`)).body.file.source).toMatchObject({ connectionName: null, disconnected: true, state: 'current' })
    expect((await files()).map((f) => [f.source?.connectionName, f.source?.disconnected])).toEqual(s.files.map(() => [null, true]))
    const list = await call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`)
    expect(list.body.sources[0]).toMatchObject({ id: s.id, state: 'disconnected', connectionName: null, fileCount: 3, withdrawnCount: 0, sync: { withdrawal: null } })
    expect(await removalJobs(s.id)).toEqual([])
    expect((await audits('connection_removed', mine.id)).map((r) => r.details)).toEqual([{ kind: 'sharepoint', copies: 'keep', sources: 1, files: 3 }])
    expect((await audits('source_disconnected', s.id)).map((r) => r.details)).toEqual([{ project_id: project, kind: 'sharepoint', files: 3 }])
    // nothing of it is started again
    expect((await call(P.editor, 'POST', `/api/v1/orgs/${A}/knowledge-sources/${s.id}/sync`)).status).toBe(409)
    // the rest can be taken away as a script's source is; its files stay
    expect((await call(P.editor, 'DELETE', `/api/v1/orgs/${A}/knowledge-sources/${s.id}`)).status).toBe(204)
    expect((await call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${s.files[0]}`)).status).toBe(200)
  })

  test('with the copies: the job deletes every file with its versions and bytes, then the source', async () => {
    const mine = await connection()
    const s = await sourceOf(mine.id, 2, 2)
    const kept = await sourceOf((await connection(ownBody())).id, 1)
    expect((await call(P.admin, 'DELETE', `${base()}/${mine.id}?copies=delete`)).status).toBe(204)
    expect(await sourceRow(s.id)).toMatchObject({ state: 'removing', connection_id: null })
    const [job, ...more] = await removalJobs(s.id)
    expect(more).toEqual([])
    expect(job!.payload).toEqual({ sourceId: s.id, step: 1 })
    expect(await run(job!.payload)).toEqual({ files: 2, done: true })
    expect(await sourceRow(s.id)).toBeUndefined()
    const purge = createPurgeHandler({ objects: w.deps.objects })
    for (const file of s.files) {
      expect((await call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge/${file}`)).status).toBe(404)
      const [p] = (await w.t.admin`select payload from jobs where kind = ${PURGE_JOB} and payload->>'fileId' = ${file}`) as Array<{ payload: Record<string, unknown> }>
      expect(await purge(p!.payload, { orgId: A, db: w.t.db, log: w.deps.logger })).toMatchObject({ status: 'purged' })
      expect(await w.t.admin`select 1 from knowledge_files where id = ${file}`).toHaveLength(0)
      expect(await w.t.admin`select 1 from knowledge_versions where file_id = ${file}`).toHaveLength(0)
    }
    for (const object of s.objects) await expect(w.deps.objects.read(A, object)).rejects.toThrow()
    // another connection's files are untouched
    expect((await call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge/${kept.files[0]}`)).status).toBe(200)
    expect((await audits('source_removed', s.id)).map((r) => r.details)).toEqual([{ project_id: project, kind: 'sharepoint', files: 2 }])
    // repeated, it finds nothing
    expect(await run(job!.payload)).toEqual({ files: 0, done: true })
    await expect(run({ sourceId: 'x', step: 1 })).rejects.toThrow(TypeError)
  })

  test('many files: 50 in a transaction, the rest in the next job when the time is over', async () => {
    const mine = await connection()
    const s = await sourceOf(mine.id)
    await w.t.admin`
      with made as (select gen_random_uuid() as id, gen_random_uuid() as object, i from generate_series(1, 120) i),
        o as (insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
          select object, ${A}, 'knowledge', 'objects', 'orgs/' || ${A} || '/knowledge/' || object, 'knowledge:' || id, 'm.md', 'text/markdown', 1, decode(repeat('00', 32), 'hex'), 'ready', ${P.owner.userId}, now() from made),
        f as (insert into knowledge_files (id, org_id, project_id, name, kind, status, source_id, external_id, created_by)
          select id, ${A}, ${project}, id || '.md', 'file', 'ready', ${s.id}, 'm-' || i, ${P.owner.userId} from made)
      insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256) select ${A}, id, 1, object, 'text/markdown', 1, repeat('0', 64) from made`
    await call(P.owner, 'DELETE', `${base()}/${mine.id}?copies=delete`)
    expect(await run((await removalJobs(s.id))[0]!.payload, 0)).toEqual({ files: 50, done: false })
    const second = (await removalJobs(s.id))[1]!
    expect(second.payload).toEqual({ sourceId: s.id, step: 2 })
    expect(await run(second.payload)).toEqual({ files: 70, done: true })
    expect(await w.t.admin`select 1 from knowledge_files where source_id = ${s.id} and status <> 'deleted'`).toHaveLength(0)
    expect(await sourceRow(s.id)).toBeUndefined()
  })

  test('the query says what happens to the copies: without it nothing is removed', async () => {
    const mine = await connection()
    expect((await call(P.owner, 'DELETE', `${base()}/${mine.id}`)).status).toBe(400)
    expect((await call(P.owner, 'DELETE', `${base()}/${mine.id}?copies=some`)).status).toBe(400)
    expect(await stored()).toBe(1)
  })

  test('twice at once: one removes it, the other gets 404', async () => {
    const mine = await connection()
    const s = await sourceOf(mine.id, 1)
    const both = await Promise.all([P.owner, P.admin].map((who) => call(who, 'DELETE', `${base()}/${mine.id}?copies=delete`)))
    expect(both.map((a) => a.status).sort()).toEqual([204, 404])
    expect(await removalJobs(s.id)).toHaveLength(1)
  })

  test("goes with the organisation; the person who made it may leave", async () => {
    const boss = await w.signIn(uniqueEmail('boss'))
    const gone = await createOrg(w, boss, 'Gone', `gone-${Date.now().toString(36)}`)
    expect((await call(boss, 'POST', base(gone.id), sharepoint())).status).toBe(201)
    // as privacy/deletion-job.ts deletes an organisation
    await w.t.admin`update organizations set deleted_at = now() where id = ${gone.id}`
    await w.t.db.system('privacy.deletion', async (tx) => {
      await eraseOrgAudit(tx, gone.id)
      await tx.named('test.org_delete')`delete from organizations where id = ${gone.id}`
    })
    expect(await w.t.admin`select 1 from knowledge_connections where org_id = ${gone.id}`).toHaveLength(0)
    const mine = await connection(sharepoint(), P.admin)
    await w.t.admin`update knowledge_connections set created_by = null where id = ${mine.id}`
    expect((await get(mine.id)).createdBy).toBeNull()
  })
})

describe('for the connectors', () => {
  test('a session of the stored connection reads; what a run came to is noted once', async () => {
    const mine = await connection(cloudBody())
    server.forget()
    const session = await openConnection(deps, A, mine.id, AbortSignal.timeout(5000))
    const res = await session.request('/api/v2/spaces?keys=SHOP')
    expect((res.json() as { results: Array<{ key: string }> }).results.map((s) => s.key)).toEqual(['SHOP'])
    // the site's id is stored, so the site is not asked for it again
    expect(server.seen.map((r) => r.host)).toEqual(['api.atlassian.com'])
    const at = capture.lines.length
    await noteConnection(deps, A, mine.id, 'credential_refused')
    await noteConnection(deps, A, mine.id, 'credential_refused')
    expect(await get(mine.id)).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    await noteConnection(deps, A, mine.id, null)
    expect(await get(mine.id)).toMatchObject({ state: 'ok', lastErrorCode: null })
    expect(capture.lines.slice(at).filter((l) => l.includes('knowledge.connection_state'))).toHaveLength(2)
    // not of another organisation, not a removed one, and a paused one stays paused
    await expect(openConnection(deps, c.orgB.id, mine.id, AbortSignal.timeout(1000))).rejects.toMatchObject({ code: 'credential_refused' })
    await noteConnection(deps, c.orgB.id, mine.id, 'unreachable')
    expect((await get(mine.id)).state).toBe('ok')
    await call(P.owner, 'POST', `${base()}/${mine.id}/pause`)
    await noteConnection(deps, A, mine.id, 'unreachable')
    expect(await get(mine.id)).toMatchObject({ state: 'paused', lastErrorCode: null })
  })
})

describe('the credentials', () => {
  // last: every credential of the file has been used by now
  test('are in no answer, log line, audit row, job, idempotency row or pg_dump; neither are names, addresses and tenants in the logs and audit rows', async () => {
    await connection(sharepoint({ name: 'Zebra library' }))
    await connection(ownBody({ name: 'Okapi wiki' }))
    const all = [...new Set(secrets)]
    expect(all.length).toBeGreaterThan(10)
    const logs = [...capture.lines, ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e)))].join('\n')
    expect(logs).toContain('knowledge.connection_created')
    const auditText = JSON.stringify(await w.t.admin`select * from audit_events`)
    const jobText = JSON.stringify(await w.t.admin`select kind, payload, last_error from jobs`)
    const answers = seen.join('\n')
    const dump = Bun.spawnSync(['pg_dump', '--data-only', '--no-owner', w.t.url], { stdout: 'pipe', stderr: 'pipe' })
    expect(dump.exitCode).toBe(0)
    const dumpText = dump.stdout.toString()
    expect(dumpText).toContain('Zebra library')
    for (const value of all)
      for (const [where, text] of Object.entries({ answers, logs, auditText, jobText, dumpText }))
        for (const form of [value, Buffer.from(value).toString('hex'), Buffer.from(value).toString('base64').replace(/=+$/, '').slice(0, -2)]) expect(text.includes(form), `${where} hold a credential`).toBe(false)
    for (const value of ['Zebra library', 'Okapi wiki', TENANT, 'fabrikam.sharepoint.com', 'fabrikam.atlassian.net', 'confluence.fabrikam.test', clientId]) {
      expect(logs.includes(value), `a log line has ${value}`).toBe(false)
      expect(auditText.includes(value), `an audit row has ${value}`).toBe(false)
      expect(jobText.includes(value), `a job has ${value}`).toBe(false)
    }
    expect(signIns()).toBeGreaterThan(0)
  })
})
