/**
 * Azure DevOps connections against PostgreSQL and the made-up Azure DevOps (RPO-3.1, #970): a service principal with a
 * certificate and with a secret, a personal access token, each thing that can be missing (named with its field and its
 * reason, nothing stored, audited), names with spaces and umlauts, 2,100 repositories, waits with status 200 and 429, a
 * private address, a new credential, roles, another organisation, the flag, branches, the sync with renames and removed
 * repositories, the daily check with its notices, detaching, what Specs and workspaces say to such a repository, and a
 * search of every answer, log line, audit row, job and a `pg_dump` for the credentials.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { createGitTokenDeps, syncConnection, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { keepPushReported } from '../src/modules/git/repository-heads.ts'
import { tokenCredential } from '../src/modules/git/token-credentials.ts'
import { tokenOf } from '../src/modules/git/token-store.ts'
import { validateConnection } from '../src/modules/git/token-validate.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { madeUpCertificate, type AppCertificate } from './fakes/certificate.ts'
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation } from './fakes/fake-azure-devops.ts'
import { createFakeNetwork, type FakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const PUBLIC = ['13.107.42.20']
const DAY = 86_400_000

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
/** Every answer of this file, and every secret it used, for the search at the end. */
const seen: string[] = []
const secrets = new Set<string>()
const servers: SourceServer[] = []
const apps: WorldApp[] = []

beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  for (const s of servers) await s.stop()
  await w?.close()
})

const secret = (prefix: string) => {
  const value = `${prefix}-${randomBytes(18).toString('base64url')}`
  secrets.add(value)
  return value
}
/** The longest line of the key's text: enough to find it, however the line ends were kept. */
const remember = (c: AppCertificate) => {
  secrets.add(c.privateKey.split('\n').filter((l) => !l.startsWith('-----')).sort((a, b) => b.length - a.length)[0]!)
  return c
}

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  net: FakeNetwork
  fake: FakeAzureDevOps
  contoso: FakeAzureOrganisation
  server: SourceServer
  deps: GitTokenDeps
  app: WorldApp
  metrics: MetricsRegistry
  clientId: string
  secret: string
  enabled: { on: boolean }
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `az${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = [await w.signIn(uniqueEmail(`owner-${tag}`)), await w.signIn(uniqueEmail(`admin-${tag}`)), await w.signIn(uniqueEmail(`editor-${tag}`)), await w.signIn(uniqueEmail(`viewer-${tag}`))]
  const org = await createOrg(w, owner, `Azure ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const net = createFakeNetwork()
  const fake = createFakeAzureDevOps({ now: () => w.clock.now })
  const server = await serveSources([fake], { now: () => w.clock.now })
  servers.push(server)
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: PUBLIC, port: server.port })
  const contoso = fake.organisation('contoso')
  contoso.project('Shop')
  contoso.repository('Shop', 'web')
  const clientId = randomUUID()
  const value = secret('client-secret')
  fake.app({ clientId, secret: value })
  contoso.user(clientId, { projects: { Shop: 'contributor' } })
  const metrics = new MetricsRegistry()
  const enabled = { on: true }
  const deps: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: testConfig(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger, keys: w.deps.keys, registry: metrics, notifier: w.deps.notifier, now: () => w.clock.now, azureEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps.azure.sleep = async (ms) => void (w.clock.now += ms)
  const app = w.app({ deps: { gitTokens: deps } })
  apps.push(app)
  return { org, owner, admin, editor, viewer, net, fake, contoso, server, deps, app, metrics, clientId, secret: value, enabled }
}

/** The routes whose successful answers are checked against their schemas. */
type CheckedRoute = 'git.connections.create' | 'git.connections.rotate' | 'repositories.list' | 'repositories.branches.list' | 'git.installations.list' | 'git.installations.detach'
const SCHEMA_CHECKED: Array<[string, RegExp, CheckedRoute]> = [
  ['POST', /\/git\/connections$/, 'git.connections.create'],
  ['PUT', /\/git\/connections\/[^/]+\/token$/, 'git.connections.rotate'],
  ['GET', /\/repositories\?/, 'repositories.list'],
  ['GET', /\/repositories\/[^/]+\/branches/, 'repositories.branches.list'],
  ['GET', /\/git\/installations$/, 'git.installations.list'],
  ['DELETE', /\/git\/installations\/[^/]+$/, 'git.installations.detach'],
]
async function call(s: Setup, who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const a = await s.app.call(who, method, `/api/v1/orgs/${s.org.id}${path}`, body, method === 'POST' ? { 'Idempotency-Key': randomUUID() } : undefined)
  seen.push(a.text)
  const route = SCHEMA_CHECKED.find(([m, re]) => m === method && re.test(path))
  if (route && a.status >= 200 && a.status < 300) ROUTES[route[2]].response.parse(a.body)
  return a
}

const bySecret = (s: Setup, extra: Record<string, unknown> = {}) => ({ method: 'client_secret', tenant: s.fake.tenantName, clientId: s.clientId, secret: s.secret, ...extra })
const body = (signIn: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', label: 'Contoso', signIn, ...extra })
const create = (s: Setup, signIn: Record<string, unknown> = bySecret(s), extra: Record<string, unknown> = {}, who: Person | null = s.owner) => call(s, who, 'POST', '/git/connections', body(signIn, extra))
const rotate = (s: Setup, id: string, signIn: Record<string, unknown>, who: Person = s.owner) => call(s, who, 'PUT', `/git/connections/${id}/token`, { signIn })
const count = async (s: Setup) => Number(((await w.t.admin`select (select count(*) from git_installations where org_id = ${s.org.id}) + (select count(*) from git_token_credentials where org_id = ${s.org.id}) + (select count(*) from repositories where org_id = ${s.org.id}) as n`) as Array<{ n: string }>)[0]!.n)
const audits = async (s: Setup, action: string) => (await w.t.admin`select details, outcome, actor_id, actor_type from audit_events where org_id = ${s.org.id} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; outcome: string; actor_id: string | null; actor_type: string }>
const repoList = async (s: Setup, who: Person = s.owner) => (await call(s, who, 'GET', '/repositories?limit=100')).body.items as Array<Record<string, any>>
const credentialRow = async (id: string) =>
  ((await w.t.admin`select state, last_error, sign_in, tenant, client_id, base_url, host, token_expires_at, token_encrypted, username, scopes from git_token_credentials where installation_id = ${id}`) as Array<Record<string, any>>)[0]!
const notices = async (s: Setup, type: string) => (await w.t.admin`select user_id, dedupe_key, payload from notifications where org_id = ${s.org.id} and type = ${type} order by dedupe_key, user_id`) as Array<{ user_id: string; dedupe_key: string; payload: Record<string, unknown> }>
const problem = (a: Answer) => {
  const [d] = a.body.error.details as Array<{ path: string; reason?: string; message: string }>
  return `${a.status} ${d!.reason} at ${d!.path}`
}

describe('connecting an organisation', () => {
  test('a service principal with a certificate: the repositories with their names, addresses and push rights; its end is the certificate\'s; the key is stored encrypted only', async () => {
    const s = await setup()
    const certificate = remember(madeUpCertificate())
    s.fake.certificateApp(s.clientId, certificate)
    s.contoso.project('Online Shop (DE)')
    s.contoso.repository('Online Shop (DE)', 'Übersicht & Kasse', { defaultBranch: 'release/2026.1' })
    s.contoso.repository('Shop', "Mia's app").denyPush.add(s.clientId)
    s.contoso.user(s.clientId, { projects: { Shop: 'contributor', 'Online Shop (DE)': 'reader' } })
    const r = await create(s, { method: 'certificate', tenant: s.fake.tenantId.toUpperCase(), clientId: s.clientId.toUpperCase(), ...certificate }, { baseUrl: 'https://contoso.visualstudio.com/', label: ' Contoso DevOps ' })
    expect(r.status).toBe(201)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.body.warnings).toEqual([])
    expect(r.body.installation).toMatchObject({
      provider: 'azure_devops', accountLogin: 'contoso', accountType: 'organization',
      connection: { baseUrl: 'https://dev.azure.com/contoso', host: 'dev.azure.com', label: 'Contoso DevOps', canPush: true, credentialState: 'valid', lastError: null, webhook: false, signIn: 'certificate', clientId: s.clientId },
    })
    expect((r.body.repositories as Array<Record<string, unknown>>).map((x) => [x.fullName, x.cloneUrl, x.defaultBranch, x.canPush, x.provider, x.host])).toEqual([
      ['contoso/Online Shop (DE)/Übersicht & Kasse', 'https://dev.azure.com/contoso/Online%20Shop%20(DE)/_git/%C3%9Cbersicht%20%26%20Kasse', 'release/2026.1', false, 'azure_devops', 'dev.azure.com'],
      ["contoso/Shop/Mia's app", "https://dev.azure.com/contoso/Shop/_git/Mia's%20app", 'main', false, 'azure_devops', 'dev.azure.com'],
      ['contoso/Shop/web', 'https://dev.azure.com/contoso/Shop/_git/web', 'main', true, 'azure_devops', 'dev.azure.com'],
    ])
    expect((await repoList(s, s.viewer)).map((x) => x.fullName)).toEqual(['contoso/Online Shop (DE)/Übersicht & Kasse', "contoso/Shop/Mia's app", 'contoso/Shop/web'])

    const id = r.body.installation.id as string
    const row = await credentialRow(id)
    expect([row.sign_in, row.tenant, row.client_id, row.state, row.scopes]).toEqual(['certificate', s.fake.tenantId, s.clientId, 'valid', ['code:read', 'build:read']])
    expect(row.token_expires_at.toISOString()).toBe(r.body.installation.connection.tokenExpiresAt)
    expect(Buffer.from(row.token_encrypted).includes(Buffer.from('PRIVATE KEY'))).toBe(false)
    expect(JSON.parse((await w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.deps.decryptForOrg, id)))!)).toMatchObject({ privateKey: expect.stringContaining('PRIVATE KEY') })
    const [created] = await audits(s, 'git.connection.created')
    expect(created).toMatchObject({ outcome: 'success', actor_id: s.owner.userId, details: { provider: 'azure_devops', host: 'dev.azure.com', kind: 'organization', sign_in: 'certificate', scopes: ['code:read', 'build:read'], repositories: 3, validation_path: 'organization' } })
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="azure_devops",result="valid"} 1')
  })

  test('a client secret with the day it ends, and the organisation by its name alone', async () => {
    const s = await setup()
    const expiresAt = `${new Date(w.clock.now + 180 * DAY).toISOString().slice(0, 10)}T23:59:59.999Z`
    const r = await create(s, bySecret(s, { expiresAt }), { baseUrl: ' contoso ' })
    expect(r.status).toBe(201)
    expect(r.body.installation.connection).toMatchObject({ baseUrl: 'https://dev.azure.com/contoso', signIn: 'client_secret', tenant: 'fabrikam.onmicrosoft.com', clientId: s.clientId, tokenExpiresAt: expiresAt })
    expect(await credentialRow(r.body.installation.id)).toMatchObject({ sign_in: 'client_secret', tenant: 'fabrikam.onmicrosoft.com' })
  })

  test('a personal access token works too: it says that it is one, and reads only what its person may', async () => {
    const s = await setup()
    const value = secret('personal-token')
    s.contoso.user('olivia@fabrikam.test', { projects: { Shop: 'reader' } })
    s.contoso.token(value, { person: 'olivia@fabrikam.test' })
    const r = await create(s, { method: 'token', token: value })
    expect(r.status).toBe(201)
    expect(r.body.warnings).toEqual(['cannot_push'])
    expect(r.body.installation.connection).toMatchObject({ signIn: 'token', tenant: null, clientId: null, tokenExpiresAt: null, canPush: false, scopes: ['code:read'] })
    // PRQ-8: a token that may read builds too is known by the next check
    s.contoso.token(value, { person: 'olivia@fabrikam.test', scopes: ['vso.code', 'vso.build'] })
    await validateConnection(s.deps, s.org.id, r.body.installation.id)
    expect((await call(s, s.owner, 'GET', '/git/installations')).body.items[0].connection).toMatchObject({ canPush: false, scopes: ['code:read', 'build:read'] })
    expect(s.server.seen.some((q) => q.host === LOGIN_HOST)).toBe(false)
  })

  test('each thing that is missing is named with its field and reason, nothing is stored, and the refusal is audited', async () => {
    const s = await setup()
    const certificate = remember(madeUpCertificate())
    const past = new Date(w.clock.now - DAY).toISOString()
    const cases: Array<[string, () => Record<string, unknown>, Record<string, unknown>?]> = [
      ['400 tenant_unknown at signIn.tenant', () => bySecret(s, { tenant: 'nobody.onmicrosoft.com' })],
      ['400 app_unknown at signIn.clientId', () => bySecret(s, { clientId: randomUUID() })],
      ['400 credential_refused at signIn.secret', () => bySecret(s, { secret: secret('wrong-secret') })],
      ['400 certificate_unknown at signIn.certificate', () => ({ method: 'certificate', tenant: s.fake.tenantName, clientId: s.clientId, ...certificate })],
      ['400 key_mismatch at signIn.privateKey', () => ({ method: 'certificate', tenant: s.fake.tenantName, clientId: s.clientId, ...certificate, privateKey: remember(madeUpCertificate()).privateKey })],
      ['400 credential_expired at signIn.expiresAt', () => bySecret(s, { expiresAt: past })],
      ['400 token_refused at signIn.token', () => ({ method: 'token', token: secret('wrong-token') })],
      ['400 organisation_unknown at baseUrl', () => bySecret(s), { baseUrl: 'https://dev.azure.com/nobody' }],
      ['400 organisation_invalid at baseUrl', () => bySecret(s), { baseUrl: 'https://github.com/contoso' }],
    ]
    for (const [expected, signIn, extra] of cases) expect(problem(await create(s, signIn(), extra)), expected).toBe(expected)
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => [a.outcome, a.details.provider, a.details.reason, a.details.operation])).toEqual(cases.map(([e]) => ['failure', 'azure_devops', e.split(' ')[1], 'create']))
    expect(await count(s)).toBe(0)
    expect(s.metrics.render()).toMatch(/git_token_validations_total\{provider="azure_devops",result="invalid"\} 8/)
  })

  test('not a user of the organisation, the access level Stakeholder, no project: each is named, and each works once it is given', async () => {
    const s = await setup()
    s.contoso.removeUser(s.clientId)
    const outside = await create(s)
    expect(problem(outside)).toBe('400 not_in_organisation at signIn.clientId')
    expect(outside.body.error.details[0].message).toContain('settings under Users')
    s.contoso.user(s.clientId, { level: 'stakeholder', projects: {} })
    const level = await create(s)
    expect(problem(level)).toBe('400 access_level at signIn.clientId')
    expect(level.body.error.details[0].message).toContain('Give it Basic')
    s.contoso.user(s.clientId, { level: 'express' })
    expect(problem(await create(s))).toBe('400 no_project at signIn.clientId')
    expect(await count(s)).toBe(0)
    s.contoso.user(s.clientId, { projects: { Shop: 'reader' } })
    expect((await create(s)).status).toBe(201)
  })

  test('a body that mixes the two kinds is refused before anything is called', async () => {
    const s = await setup()
    for (const wrong of [
      { ...body(bySecret(s)), token: secret('extra-token') },
      { provider: 'azure_devops', baseUrl: 'contoso', label: 'x', token: secret('extra-token') },
      { provider: 'gitlab', baseUrl: 'https://gitlab.com', label: 'x', token: secret('extra-token'), signIn: bySecret(s) },
      body(bySecret(s, { clientId: 'not-a-guid' })),
      body(bySecret(s, { tenant: 'a/b' })),
      body({ method: 'certificate', tenant: s.fake.tenantName, clientId: s.clientId, certificate: 'x' }),
      body({ method: 'password', password: 'x' }),
      body(bySecret(s), { label: '' }),
    ]) {
      const r = await call(s, s.owner, 'POST', '/git/connections', wrong)
      expect([r.status, r.body.error.code], JSON.stringify(Object.keys(wrong))).toEqual([400, 'validation_failed'])
    }
    expect(s.server.requests).toBe(0)
  })

  test('2,100 repositories: 2,000 are listed with the warning; a sync keeps them when a new one comes earlier in the alphabet', async () => {
    const s = await setup()
    s.contoso.fill('Shop', 2100)
    const started = performance.now()
    const r = await create(s)
    console.log(`[azure-devops] 2,101 repositories connected in ${((performance.now() - started) / 1000).toFixed(1)} s`)
    expect([r.status, r.body.repositories.length, r.body.warnings]).toEqual([201, 2000, ['project_limit_reached']])
    const id = r.body.installation.id as string
    s.contoso.repository('Shop', 'a-new-one')
    expect(await syncConnection(s.deps, s.org.id, id)).toEqual({ removed: [], total: 2000 })
    // the card goes on saying so after the sync, which has no answer of its own
    const listed = async () => (await call(s, s.owner, 'GET', '/git/installations')).body.items[0].connection.limitReached
    expect(await listed()).toBe(true)
    s.contoso.removeRepository('Shop', 'r-0007')
    const synced = await syncConnection(s.deps, s.org.id, id)
    expect([synced!.removed.length, synced!.total]).toEqual([1, 2000])
    const [{ n }] = (await w.t.admin`select count(*)::int as n from repositories where org_id = ${s.org.id} and removed_at is null and full_name = 'contoso/Shop/a-new-one'`) as unknown as [{ n: number }]
    expect(n).toBe(1)
  }, 60_000)
})

describe('what Azure DevOps asks for, and the network', () => {
  test('Retry-After with status 200 is waited for between the calls of one check', async () => {
    const s = await setup()
    s.fake.throttle({ retryAfter: 4 }, 2)
    const before = w.clock.now
    expect((await create(s)).status).toBe(201)
    expect(w.clock.now - before).toBe(8_000)
  })

  test('a longer wait, 429 and an error of the server: 400 that says so, nothing stored, and not the credential\'s fault', async () => {
    const s = await setup()
    s.server.fail({ path: 'connectionData' }, { kind: 'status', status: 429, retryAfter: 300 })
    const busy = await create(s)
    expect(problem(busy)).toBe('400 too_many_requests at baseUrl')
    expect(busy.body.error.details[0].message).toBe('Azure DevOps asks us to wait 300 seconds.')
    w.clock.now += 301_000
    s.server.fail({ path: 'connectionData' }, { kind: 'status', status: 500 })
    expect(problem(await create(s))).toBe('400 unreachable at baseUrl')
    s.server.fail({ host: LOGIN_HOST }, { kind: 'cut' })
    s.fake.endTokens()
    w.clock.now += 3_600_000
    expect(problem(await create(s))).toBe('400 unreachable at baseUrl')
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="azure_devops",result="unreachable"} 3')
    expect(await count(s)).toBe(0)
  })

  test('a host that resolves to a private address is refused before anything is sent to it', async () => {
    const s = await setup()
    s.net.route(DEVOPS_HOST, { addresses: ['10.1.2.3'], port: s.server.port })
    expect(problem(await create(s))).toBe('400 address_blocked at baseUrl')
    expect(s.server.seen.map((q) => q.host)).toEqual([LOGIN_HOST])
    expect(capture.entries().filter((e) => e.event === 'git_ssrf_refused' && e.org_id === s.org.id)).toHaveLength(1)
    s.net.route(LOGIN_HOST, { addresses: ['169.254.169.254'], port: s.server.port })
    s.server.forget()
    w.clock.now += 3_600_000
    expect(problem(await create(s))).toBe('400 address_blocked at baseUrl')
    expect(s.server.requests).toBe(0)
  })
})

describe('who may, and the switch', () => {
  test('owners and admins connect; an editor, a viewer, a person of another organisation and nobody do not; the list hides nothing it should not', async () => {
    const s = await setup()
    expect((await create(s, bySecret(s), {}, s.editor)).status).toBe(403)
    expect((await create(s, bySecret(s), {}, s.viewer)).status).toBe(403)
    expect((await create(s, bySecret(s), {}, null)).status).toBe(401)
    const other = await setup()
    expect((await create(s, bySecret(s), {}, other.owner)).status).toBe(404)
    expect(s.server.requests).toBe(0)
    const r = await create(s, bySecret(s), {}, s.admin)
    expect(r.status).toBe(201)
    const id = r.body.installation.id as string
    expect((await rotate(s, id, bySecret(s), s.editor)).status).toBe(403)
    expect((await call(other, other.owner, 'PUT', `/git/connections/${id}/token`, { signIn: bySecret(s) })).status).toBe(404)
    expect((await call(other, other.owner, 'GET', '/git/installations')).body.items).toEqual([])
    const listed = await call(s, s.viewer, 'GET', '/git/installations')
    expect(listed.body.items[0].connection).toMatchObject({ signIn: 'client_secret', credentialState: 'valid' })
  })

  test('switched off: connecting, a new credential and branches answer 403 feature_disabled, sync and the daily check ask nothing; the list and removing go on', async () => {
    const s = await setup()
    const r = await create(s)
    const id = r.body.installation.id as string
    s.enabled.on = false
    s.server.forget()
    const off = (a: Answer) => [a.status, a.body.error.code, a.body.error.details.flag]
    expect(off(await create(s))).toEqual([403, 'feature_disabled', 'cloud.azure_devops'])
    expect(off(await rotate(s, id, bySecret(s)))).toEqual([403, 'feature_disabled', 'cloud.azure_devops'])
    expect(off(await call(s, s.viewer, 'GET', `/repositories/${r.body.repositories[0].id}/branches`))).toEqual([403, 'feature_disabled', 'cloud.azure_devops'])
    expect(await syncConnection(s.deps, s.org.id, id)).toBeNull()
    expect(await validateConnection(s.deps, s.org.id, id)).toBeNull()
    expect(s.server.requests).toBe(0)
    expect((await repoList(s)).length).toBe(1)
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'contoso' })).status).toBe(200)
  })
})

describe('a new credential', () => {
  test('a refused one leaves the old one; a certificate in place of a secret; the audit row says which kind', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    const stored = () => w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.deps.decryptForOrg, id))
    expect(problem(await rotate(s, id, bySecret(s, { secret: secret('wrong-secret') })))).toBe('400 credential_refused at signIn.secret')
    expect(await stored()).toBe(s.secret)
    expect(problem(await call(s, s.owner, 'PUT', `/git/connections/${id}/token`, { token: secret('gitlab-style') }))).toBe('400 sign_in_missing at signIn')
    expect((await call(s, s.owner, 'PUT', `/git/connections/${id}/token`, {})).status).toBe(400)
    const certificate = remember(madeUpCertificate())
    s.fake.certificateApp(s.clientId, certificate)
    s.contoso.repository('Shop', 'api')
    const r = await rotate(s, id, { method: 'certificate', tenant: s.fake.tenantName, clientId: s.clientId, ...certificate }, s.admin)
    expect(r.status).toBe(200)
    expect(r.body.installation.connection).toMatchObject({ signIn: 'certificate', credentialState: 'valid' })
    expect(r.body.repositories.map((x: { fullName: string }) => x.fullName)).toEqual(['contoso/Shop/api', 'contoso/Shop/web'])
    expect((await audits(s, 'git.connection.token_rotated')).map((a) => [a.actor_id, a.details.sign_in, a.details.provider])).toEqual([[s.admin.userId, 'certificate', 'azure_devops']])
    // the old secret is gone
    expect(await stored()).not.toContain(s.secret)
    // a personal token in its place: the plain columns of the application go with it
    const value = secret('personal-token')
    s.contoso.user('olivia@fabrikam.test', { projects: { Shop: 'contributor' } })
    s.contoso.token(value, { person: 'olivia@fabrikam.test' })
    expect((await rotate(s, id, { method: 'token', token: value })).status).toBe(200)
    expect(await credentialRow(id)).toMatchObject({ sign_in: 'token', tenant: null, client_id: null, token_expires_at: null })
  })

  test('a GitLab-style token for an Azure DevOps connection and a sign-in for a GitLab one are both refused', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect((await call(s, s.owner, 'POST', `/git/connections/${id}/repositories`, { cloneUrls: ['https://dev.azure.com/contoso/Shop/_git/web'] })).body.error.details.reason).toBe('not_generic')
    expect((await call(s, s.owner, 'POST', `/git/connections/${id}/webhook`, {})).status).toBeGreaterThanOrEqual(400)
  })
})

describe('repositories and branches', () => {
  test('a renamed repository and project keep their rows; a removed one is marked removed and the hook runs; one that comes back is the same', async () => {
    const s = await setup()
    const project = s.contoso.project('Shop')
    const api = s.contoso.repository('Shop', 'api')
    s.contoso.repository('Shop', 'old')
    const id = (await create(s)).body.installation.id as string
    const before = new Map((await repoList(s)).map((r) => [r.fullName, r.id]))
    api.name = 'orders api'
    project.rename('Store')
    s.contoso.removeRepository('Store', 'old')
    const removed: Date[] = []
    expect(await syncConnection(s.deps, s.org.id, id, { onRemoved: async (_tx, at) => void removed.push(at) })).toMatchObject({ removed: [before.get('contoso/Shop/old')], total: 2 })
    expect(removed).toHaveLength(1)
    const after = await repoList(s)
    expect(after.map((r) => [r.fullName, r.id, r.cloneUrl]).sort()).toEqual([
      ['contoso/Store/orders api', before.get('contoso/Shop/api'), 'https://dev.azure.com/contoso/Store/_git/orders%20api'],
      ['contoso/Store/web', before.get('contoso/Shop/web'), 'https://dev.azure.com/contoso/Store/_git/web'],
    ])
  })

  test('a sync keeps when a repository was last pushed to: the list of Azure DevOps does not say it, a service hook or the look did', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    const web = (await repoList(s)).find((r) => r.fullName === 'contoso/Shop/web')!
    expect(web.pushedAt).toBeNull()
    const at = new Date('2026-12-24T09:00:00.000Z')
    await w.t.db.withOrg(s.org.id, (tx) => keepPushReported(tx, web.id, at, null))
    expect((await repoList(s)).find((r) => r.id === web.id)!.pushedAt).toBe(at.toISOString())
    await syncConnection(s.deps, s.org.id, id)
    expect((await repoList(s)).find((r) => r.id === web.id)!.pushedAt).toBe(at.toISOString())
  })

  test('a sync brings the connection\'s right to push up to date, given or taken since the check', async () => {
    const s = await setup()
    s.contoso.user(s.clientId, { projects: { Shop: 'reader' } })
    const id = (await create(s)).body.installation.id as string
    const card = async () => (await call(s, s.owner, 'GET', '/git/installations')).body.items[0].connection
    expect([(await card()).canPush, (await card()).limitReached]).toEqual([false, undefined])
    s.contoso.user(s.clientId, { projects: { Shop: 'contributor' } })
    await syncConnection(s.deps, s.org.id, id)
    expect([(await card()).canPush, (await repoList(s)).map((r) => r.canPush)]).toEqual([true, [true]])
    s.contoso.user(s.clientId, { projects: { Shop: 'reader' } })
    await syncConnection(s.deps, s.org.id, id)
    expect((await card()).canPush).toBe(false)
  })

  test('a sync that is refused has the connection checked, one that got no answer has not', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    const refused: string[] = []
    const onRefused = async (tx: { orgId: string }) => void refused.push(tx.orgId)
    s.server.fail({ path: '/_apis/git/repositories' }, { kind: 'status', status: 500 })
    expect([await syncConnection(s.deps, s.org.id, id, { onRefused }), refused]).toEqual([null, []])
    s.contoso.removeUser(s.clientId)
    expect([await syncConnection(s.deps, s.org.id, id, { onRefused }), refused]).toEqual([null, [s.org.id]])
  })

  test('a sync that is refused, held back too long or cut changes nothing', async () => {
    const s = await setup()
    s.contoso.repository('Shop', 'api')
    const id = (await create(s)).body.installation.id as string
    for (const fault of [{ kind: 'status', status: 429, retryAfter: 3000 }, { kind: 'status', status: 500 }, { kind: 'cut', afterBytes: 40 }] as const) {
      s.server.fail({ path: '/_apis/git/repositories' }, fault)
      expect(await syncConnection(s.deps, s.org.id, id), JSON.stringify(fault)).toBeNull()
      w.clock.now += 3_001_000
    }
    s.contoso.removeUser(s.clientId)
    expect(await syncConnection(s.deps, s.org.id, id)).toBeNull()
    expect(await repoList(s)).toHaveLength(2)
  })

  test('branches in order, a filter, a repository that was turned off, a refused credential and a wait', async () => {
    const s = await setup()
    const web = s.contoso.repository('Shop', 'web')
    web.branches['feature/Größe #1'] = 'b'.repeat(40)
    web.locked.add('main')
    const repo = (await create(s)).body.repositories[0].id as string
    const branches = (query = '') => call(s, s.viewer, 'GET', `/repositories/${repo}/branches${query}`)
    expect((await branches()).body.items).toEqual([
      { name: 'feature/Größe #1', sha: 'b'.repeat(40), protected: false },
      { name: 'main', sha: web.branches.main, protected: true },
    ])
    expect((await branches('?query=FEATURE/gr%C3%B6')).body.items).toHaveLength(1)
    // the list is kept for a minute
    w.clock.now += 61_000
    s.server.fail({ path: '/refs' }, { kind: 'status', status: 429, retryAfter: 60 })
    const busy = await branches()
    expect([busy.status, busy.headers.get('retry-after'), busy.body.error.details.reason]).toEqual([503, '60', 'git_host_unavailable'])
    w.clock.now += 61_000
    s.contoso.removeUser(s.clientId)
    const refused = await branches()
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'credential_invalid'])
  })
})

describe('the daily check', () => {
  test('nothing wrong; then the secret ends: one notice for owners and admins, the state and the reason shown, audited; a new secret puts it right', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    s.fake.app({ clientId: s.clientId, secret: s.secret, secretExpiresAt: w.clock.now })
    w.clock.now += 3_600_000
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'expired', state: 'expired' })
    expect(await validateConnection(s.deps, s.org.id, id)).toMatchObject({ state: 'expired' })
    const told = await notices(s, 'git.token_invalid')
    expect(told.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(told[0]!.payload).toMatchObject({ installationId: id, host: 'dev.azure.com', label: 'Contoso' })
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => [a.actor_type, a.details])).toEqual([['system', { provider: 'azure_devops', host: 'dev.azure.com', reason: 'credential_expired', operation: 'daily' }]])
    const shown = (await call(s, s.editor, 'GET', '/git/installations')).body.items[0].connection
    expect(shown.credentialState).toBe('expired')
    expect(shown.lastError).toContain('has expired')
    const next = secret('client-secret')
    s.fake.app({ clientId: s.clientId, secret: next })
    expect((await rotate(s, id, bySecret(s, { secret: next }))).body.installation.connection).toMatchObject({ credentialState: 'valid', lastError: null })
  })

  test('the day a secret ends is announced 14 and 3 days before, once each, and it is expired after it without a call', async () => {
    const s = await setup()
    const start = w.clock.now
    const ends = new Date(start + 20 * DAY)
    const id = (await create(s, bySecret(s, { expiresAt: ends.toISOString() }))).body.installation.id as string
    await validateConnection(s.deps, s.org.id, id)
    expect(await notices(s, 'git.token_expiring')).toEqual([])
    w.clock.now = start + 7 * DAY
    await validateConnection(s.deps, s.org.id, id)
    await validateConnection(s.deps, s.org.id, id)
    w.clock.now = start + 18 * DAY
    await validateConnection(s.deps, s.org.id, id)
    const told = await notices(s, 'git.token_expiring')
    // the key is git-token-expiring:<connection>:<days>:<the day it ends>
    expect(told.map((n) => n.dedupe_key.split(':')[2])).toEqual(['14', '14', '3', '3'])
    expect(told[0]!.payload).toEqual({ installationId: id, host: 'dev.azure.com', label: 'Contoso', expiresAt: ends.toISOString() })
    w.clock.now = start + 21 * DAY
    s.server.forget()
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'expired', state: 'expired' })
    expect(s.server.requests).toBe(0)
    w.clock.now = start
  })

  test('taken out of the organisation: invalid with what to do; Azure DevOps down: the state stays', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    s.server.fail({ path: 'connectionData' }, { kind: 'status', status: 503, retryAfter: 900 })
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
    expect(await credentialRow(id)).toMatchObject({ state: 'valid', last_error: 'Azure DevOps asks us to wait 900 seconds.' })
    expect(await notices(s, 'git.token_invalid')).toEqual([])
    w.clock.now += 901_000
    s.contoso.removeUser(s.clientId)
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    expect((await credentialRow(id)).last_error).toContain('not a user of the organisation contoso')
  })
})

describe('what does not work with such a repository says so', () => {
  test('a credential is not handed out without a token that Microsoft gave for it', async () => {
    const s = await setup()
    const r = await create(s)
    const err = await w.t.db.withOrg(s.org.id, (tx) => tokenCredential(s.deps, tx, r.body.installation.id, ['contoso/Shop/web'], { runnerInstanceId: 'x', requestId: 'x' })).catch((e: unknown) => e as Error)
    expect((err as Error).message).toBe('The access token of the Git connection to dev.azure.com is not valid: an owner or admin must replace it.')
    expect(await audits(s, 'git.token.issued')).toEqual([])
  })

  test('a project can have it; while the switch is off, exports, imports, code links and coverage say so, and no host is asked', async () => {
    const s = await setup()
    const repo = (await create(s)).body.repositories[0].id as string
    const project = await call(s, s.owner, 'POST', '/spec-projects', { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
    expect(project.status).toBe(201)
    const at = `/spec-projects/${project.body.id}`
    const connected = await call(s, s.owner, 'POST', `${at}/repositories`, { gitRepositoryId: repo })
    expect([connected.status, connected.body.provider]).toEqual([201, 'azure_devops'])
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.azure_devops', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    s.app = w.app({ deps: { gitTokens: s.deps, flags } })
    apps.push(s.app)
    s.server.forget()
    for (const path of ['exports', 'imports']) {
      const r = await call(s, s.owner, 'POST', `${at}/${path}`, { repositoryId: connected.body.id })
      expect([path, r.status, r.body.error.code, r.body.error.details.flag]).toEqual([path, 403, 'feature_disabled', 'cloud.azure_devops'])
    }
    const paths = await call(s, s.owner, 'GET', `${at}/repositories/${connected.body.id}/paths?q=src`)
    expect([paths.status, paths.body.error.details.reason]).toEqual([409, 'provider_not_supported'])
    const coverage = await call(s, s.owner, 'GET', `${at}/code-coverage`)
    expect(coverage.body.repositories.map((x: { provider: string; error: string }) => [x.provider, x.error])).toEqual([['azure_devops', 'paused']])
    expect(s.server.requests).toBe(0)
    flags.stop?.()
  })
})

test('detaching deletes the credential and says where the application is taken out', async () => {
  const s = await setup()
  const id = (await create(s)).body.installation.id as string
  const wrong = await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'fabrikam' })
  expect(wrong.status).toBe(400)
  const d = await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'contoso' })
  expect(d.body).toEqual({ uninstallUrl: 'https://dev.azure.com/contoso/_settings/users', repositoriesRemoved: 1 })
  expect(((await w.t.admin`select count(*)::int as n from git_token_credentials where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  expect(await repoList(s)).toEqual([])
  expect((await rotate(s, id, bySecret(s))).status).toBe(404)
  expect((await audits(s, 'git.installation.detached')).length).toBe(1)
})

test('an organisation that is connected again: its repositories are the ones that projects have, also after a second time; one of another organisation is not', async () => {
  const s = await setup()
  s.contoso.repository('Shop', 'api')
  const other = s.fake.organisation('tailspin')
  other.project('Shop')
  other.repository('Shop', 'web')
  other.user(s.clientId, { projects: { Shop: 'contributor' } })
  const detach = async (id: string, confirm = 'contoso') => expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm })).status).toBe(200)
  const ids = async () => Object.fromEntries((await repoList(s)).map((r) => [r.fullName, r.id]))

  let id = (await create(s)).body.installation.id as string
  const before = await ids()
  const project = (await call(s, s.owner, 'POST', '/spec-projects', { name: 'Shop', key: 'SHOP', visibility: 'organisation' })).body.id as string
  const at = `/spec-projects/${project}/repositories`
  const connected = (await call(s, s.owner, 'POST', at, { gitRepositoryId: before['contoso/Shop/web'] })).body.id as string
  const removed = async () => ((await call(s, s.owner, 'GET', at)).body.items as Array<{ id: string; removed: boolean }>).map((r) => [r.id, r.removed])

  await detach(id)
  expect(await removed()).toEqual([[connected, true]])
  // another organisation with a repository of the same name brings nothing back
  const tailspin = (await create(s, bySecret(s), { baseUrl: 'https://dev.azure.com/tailspin' })).body.installation.id as string
  expect([await removed(), Object.keys(await ids())]).toEqual([[[connected, true]], ['tailspin/Shop/web']])
  await detach(tailspin, 'tailspin')

  s.contoso.repository('Shop', 'new')
  for (const _ of [1, 2]) {
    id = (await create(s, bySecret(s), { baseUrl: 'https://dev.azure.com/Contoso' })).body.installation.id as string
    expect(await removed()).toEqual([[connected, false]])
    const now = await ids()
    expect(Object.keys(now)).toHaveLength(3)
    expect(Object.entries(before).filter(([, repository]) => !Object.values(now).includes(repository))).toEqual([])
    // a refresh of the list keeps them
    expect(await syncConnection(s.deps, s.org.id, id)).toMatchObject({ removed: [], total: 3 })
    await detach(id, (await call(s, s.owner, 'GET', '/git/installations')).body.items[0].accountLogin)
  }
})

test('no secret, key or token is in an answer, a log line, an audit row, a job, a notice or a dump of the database', async () => {
  expect(secrets.size).toBeGreaterThan(25)
  const logs = [...capture.lines, ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e)))].join('\n')
  const auditText = JSON.stringify(await w.t.admin`select * from audit_events`)
  const jobText = JSON.stringify(await w.t.admin`select kind, payload, last_error from jobs`)
  const dump = Bun.spawnSync(['pg_dump', '--data-only', '--no-owner', w.t.url], { stdout: 'pipe', stderr: 'pipe' })
  expect(dump.exitCode).toBe(0)
  const places = { answers: seen.join('\n'), logs, auditText, jobText, dump: dump.stdout.toString() }
  expect(places.dump).toContain('git_token_credentials')
  for (const value of secrets) {
    for (const [name, text] of Object.entries(places)) {
      expect(text.includes(value), name).toBe(false)
      expect(text.includes(Buffer.from(value).toString('hex')), `${name}, as hex`).toBe(false)
    }
  }
  // nor a token of Microsoft's
  for (const [name, text] of Object.entries(places)) expect(/made-up\.[A-Za-z0-9_-]{10,}\./.test(text), name).toBe(false)
})
