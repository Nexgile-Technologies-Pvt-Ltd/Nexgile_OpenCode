/**
 * Connections to Bitbucket Cloud against PostgreSQL and the made-up Bitbucket (RPO-4, #973): a workspace, a project and one
 * repository with an access token, each thing that can be missing (named with its field and its reason, nothing stored,
 * audited), 2,100 repositories, waits, a private address, a new token, roles, another organisation, the flag, branches,
 * the sync with renames and removed repositories, the daily check with its notices, detaching, what Specs and workspaces
 * say to such a repository, and a search of every answer, log line, audit row, job and a `pg_dump` for the tokens.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { ROUTES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { createGitTokenDeps, syncConnection, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { tokenOf } from '../src/modules/git/token-store.ts'
import { validateConnection } from '../src/modules/git/token-validate.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST, type FakeBitbucketCloud, type FakeBitbucketToken, type FakeBitbucketWorkspace } from './fakes/fake-bitbucket-cloud.ts'
import { createFakeNetwork, type FakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000
const WORKSPACE = 'https://bitbucket.org/contoso'
const WRITES = ['repository:write', 'pullrequest:write']
/** As they are kept: with what each brings along. */
const SCOPES = ['repository:write', 'repository', 'pullrequest:write', 'pullrequest']

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
/** Every answer of this file, and every token it used, for the search at the end. */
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

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  net: FakeNetwork
  fake: FakeBitbucketCloud
  contoso: FakeBitbucketWorkspace
  server: SourceServer
  deps: GitTokenDeps
  app: WorldApp
  metrics: MetricsRegistry
  /** Of the workspace, with every scope that is used. */
  token: string
  enabled: { on: boolean }
}

const newToken = (fake: FakeBitbucketCloud, scopes: string[] = WRITES, more: Partial<FakeBitbucketToken> = {}) => {
  const value = `ATCTT3xFfGN0${randomBytes(18).toString('base64url')}`
  secrets.add(value)
  fake.token(value, { kind: 'workspace', target: 'contoso', scopes, ...more })
  return value
}

let k = 0
async function setup(): Promise<Setup> {
  const tag = `bb${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = [await w.signIn(uniqueEmail(`owner-${tag}`)), await w.signIn(uniqueEmail(`admin-${tag}`)), await w.signIn(uniqueEmail(`editor-${tag}`)), await w.signIn(uniqueEmail(`viewer-${tag}`))]
  const org = await createOrg(w, owner, `Bitbucket ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const net = createFakeNetwork()
  const fake = createFakeBitbucketCloud({ now: () => w.clock.now })
  const server = await serveSources([fake], { now: () => w.clock.now })
  servers.push(server)
  for (const host of [API_HOST, WEB_HOST]) net.route(host, { addresses: ['104.192.142.25'], port: server.port })
  const contoso = fake.workspace('contoso')
  contoso.project('SHOP')
  contoso.repository('web', { project: 'SHOP' }).write('main', { 'README.md': '# Web\n' })
  const metrics = new MetricsRegistry()
  const enabled = { on: true }
  const deps: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: testConfig(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger, keys: w.deps.keys, registry: metrics, notifier: w.deps.notifier, now: () => w.clock.now, bitbucketEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps.bitbucket.sleep = async (ms) => void (w.clock.now += ms)
  const app = w.app({ deps: { gitTokens: deps } })
  apps.push(app)
  return { org, owner, admin, editor, viewer, net, fake, contoso, server, deps, app, metrics, token: newToken(fake), enabled }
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

const create = (s: Setup, extra: Record<string, unknown> = {}, who: Person | null = s.owner) => call(s, who, 'POST', '/git/connections', { provider: 'bitbucket', baseUrl: WORKSPACE, label: 'Contoso', token: s.token, ...extra })
const rotate = (s: Setup, id: string, body: Record<string, unknown>, who: Person = s.owner) => call(s, who, 'PUT', `/git/connections/${id}/token`, body)
const count = async (s: Setup) => Number(((await w.t.admin`select (select count(*) from git_installations where org_id = ${s.org.id}) + (select count(*) from git_token_credentials where org_id = ${s.org.id}) + (select count(*) from repositories where org_id = ${s.org.id}) as n`) as Array<{ n: string }>)[0]!.n)
const audits = async (s: Setup, action: string) => (await w.t.admin`select details, outcome, actor_id, actor_type from audit_events where org_id = ${s.org.id} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; outcome: string; actor_id: string | null; actor_type: string }>
const repoList = async (s: Setup, who: Person = s.owner) => (await call(s, who, 'GET', '/repositories?limit=100')).body.items as Array<Record<string, any>>
const names = (list: ReadonlyArray<Record<string, any>>) => list.map((r) => r.fullName)
const credentialRow = async (id: string) =>
  ((await w.t.admin`select state, last_error, sign_in, base_url, host, token_expires_at, token_encrypted, username, scopes, can_push from git_token_credentials where installation_id = ${id}`) as Array<Record<string, any>>)[0]!
const notices = async (s: Setup, type: string) => (await w.t.admin`select user_id, dedupe_key, payload from notifications where org_id = ${s.org.id} and type = ${type} order by dedupe_key, user_id`) as Array<{ user_id: string; dedupe_key: string; payload: Record<string, unknown> }>
const problem = (a: Answer) => {
  const [d] = a.body.error.details as Array<{ path: string; reason?: string; message: string }>
  return `${a.status} ${d!.reason} at ${d!.path}`
}

describe('connecting', () => {
  test('a workspace: its repositories with their names, addresses and default branches; what the token may do; the token is stored encrypted only', async () => {
    const s = await setup()
    s.contoso.repository('infrastructure', { mainBranch: 'trunk', private: false }).write('trunk', { 'a.tf': '' })
    s.contoso.repository('empty', { mainBranch: null })
    const r = await create(s, { baseUrl: 'bitbucket.org/contoso/workspace/repositories/' })
    expect(r.status).toBe(201)
    expect(r.body.warnings).toEqual([])
    expect(r.body.installation).toMatchObject({
      provider: 'bitbucket', accountLogin: 'contoso', accountType: 'workspace',
      connection: { baseUrl: WORKSPACE, host: 'bitbucket.org', label: 'Contoso', signIn: 'token', canPush: true, credentialState: 'valid', tokenExpiresAt: null, lastError: null, webhook: false, scopes: SCOPES },
    })
    const of = (name: string) => (r.body.repositories as Array<Record<string, unknown>>).find((x) => x.fullName === name)
    expect(names(r.body.repositories)).toEqual(['contoso/empty', 'contoso/infrastructure', 'contoso/web'])
    expect(of('contoso/web')).toMatchObject({ provider: 'bitbucket', private: true, archived: false, defaultBranch: 'main', htmlUrl: 'https://bitbucket.org/contoso/web', cloneUrl: 'https://bitbucket.org/contoso/web.git' })
    expect(of('contoso/infrastructure')).toMatchObject({ private: false, defaultBranch: 'trunk' })
    expect(of('contoso/empty')).toMatchObject({ defaultBranch: null })
    const id = r.body.installation.id as string
    const row = await credentialRow(id)
    expect(row).toMatchObject({ state: 'valid', username: 'x-token-auth', sign_in: 'token' })
    expect(Buffer.from(row.token_encrypted).includes(Buffer.from(s.token))).toBe(false)
    expect(await w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.deps.decryptForOrg, id))).toBe(s.token)
    expect((await audits(s, 'git.connection.created')).map((a) => a.details)).toEqual([
      { provider: 'bitbucket', host: 'bitbucket.org', kind: 'workspace', scopes: SCOPES, expires_at: null, repositories: 3, validation_path: 'place' },
    ])
  })

  test('a project and one repository, by the address in the browser or the one to clone from; the day the token ends', async () => {
    const s = await setup()
    s.contoso.repository('tools')
    const project = await create(s, { baseUrl: `${WORKSPACE}/workspace/projects/SHOP` })
    expect([names(project.body.repositories), project.body.installation.accountLogin, project.body.installation.accountType]).toEqual([['contoso/web'], 'contoso/SHOP', 'project'])
    const ends = new Date(w.clock.now + 90 * DAY).toISOString()
    const one = await create(s, { baseUrl: 'https://ann@bitbucket.org/contoso/tools.git', token: newToken(s.fake, ['repository'], { kind: 'repository', target: 'contoso/tools' }), expiresAt: ends })
    expect(one.status).toBe(201)
    expect([names(one.body.repositories), one.body.installation.accountLogin, one.body.warnings]).toEqual([['contoso/tools'], 'contoso/tools', ['cannot_push']])
    expect(one.body.installation.connection).toMatchObject({ baseUrl: WORKSPACE, canPush: false, scopes: ['repository'], tokenExpiresAt: ends })
    // the same repository in two connections is two entries, each with the rights of its own token
    expect((await create(s)).status).toBe(201)
    expect(names(await repoList(s)).filter((n) => n === 'contoso/tools')).toHaveLength(2)
  })

  test('each thing that is missing is named with its field and reason, nothing is stored, and the refusal is audited', async () => {
    const s = await setup()
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ baseUrl: 'http://bitbucket.org/contoso' }, '400 address_invalid at baseUrl'],
      [{ baseUrl: 'contoso/web' }, '400 address_invalid at baseUrl'],
      // it may be a server of their own, which does not answer
      [{ baseUrl: 'https://bitbucket.example.com/projects/SHOP' }, '400 unreachable at baseUrl'],
      [{ baseUrl: 'https://bitbucket.org/nobody-has-it' }, '400 workspace_unknown at baseUrl'],
      [{ baseUrl: `${WORKSPACE}/nothing` }, '400 repository_unknown at baseUrl'],
      [{ baseUrl: `${WORKSPACE}/workspace/projects/NONE` }, '400 no_repository at baseUrl'],
      [{ token: 'ATCTTnot-a-token-of-anybody' }, '400 token_refused at token'],
      [{ token: newToken(s.fake, ['webhook']) }, '400 scope_missing at token'],
      [{ token: newToken(s.fake, WRITES, { kind: 'repository', target: 'contoso/web' }) }, '400 token_for_repository at baseUrl'],
      [{ expiresAt: new Date(w.clock.now - DAY).toISOString() }, '400 credential_expired at expiresAt'],
    ]
    for (const [extra, expected] of cases) expect(problem(await create(s, extra)), JSON.stringify(extra)).toBe(expected)
    expect(await count(s)).toBe(0)
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.details.reason)).toEqual(cases.map(([, said]) => said.split(' ')[1]!))
    // what belongs to the other hosts is refused by the shape of the request
    for (const extra of [{ username: 'ann' }, { cloneUrls: ['https://bitbucket.org/contoso/web.git'] }, { signIn: { method: 'token', token: s.token } }, { token: 'short' }, { label: '' }]) expect((await create(s, extra)).status, JSON.stringify(extra)).toBe(400)
    expect(await count(s)).toBe(0)
  })

  test('2,100 repositories: 2,000 are listed with the warning, and a sync takes none of them away for one that was changed later', async () => {
    const s = await setup()
    s.contoso.fill(2100)
    const r = await create(s)
    expect([r.status, r.body.repositories.length, r.body.warnings]).toEqual([201, 2000, ['project_limit_reached']])
    const listed = async () => (await w.t.admin<Array<{ full_name: string }>>`select full_name from repositories where org_id = ${s.org.id} and removed_at is null`).map((x) => x.full_name).sort()
    const slugs = (r.body.repositories as Array<{ fullName: string }>).map((x) => x.fullName.split('/')[1]!)
    const first = await listed()
    // a hundred that were not listed are the newest now, and one that is listed is gone
    w.clock.now += DAY
    for (let i = 0; i < 100; i++) s.contoso.repository(`new-${i}`, { mainBranch: null })
    s.contoso.removeRepository(slugs[0]!)
    await syncConnection(s.deps, s.org.id, r.body.installation.id)
    expect(await listed()).toEqual(first)
    // with fewer than the limit the list is whole again: what is not in it is gone
    for (const slug of slugs.slice(1, 301)) s.contoso.removeRepository(slug)
    await syncConnection(s.deps, s.org.id, r.body.installation.id)
    const now = await listed()
    expect(now.length).toBeLessThan(2000)
    expect([now.includes('contoso/new-99'), slugs.slice(0, 301).filter((slug) => now.includes(`contoso/${slug}`))]).toEqual([true, []])
  }, 60_000)

  test('a wait that is too long, an error of the server and a private address: 400 that says so, nothing stored, and not the token\'s fault', async () => {
    const s = await setup()
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429, retryAfter: 300 })
    const busy = await create(s)
    expect(problem(busy)).toBe('400 too_many_requests at baseUrl')
    expect(busy.body.error.details[0].message).toBe('Bitbucket asks us to wait 300 seconds.')
    w.clock.now += 301_000
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 500 })
    expect(problem(await create(s))).toBe('400 unreachable at baseUrl')
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="bitbucket",result="unreachable"} 2')
    s.net.route(API_HOST, { addresses: ['10.0.0.7'], port: s.server.port })
    s.server.forget()
    expect(problem(await create(s))).toBe('400 address_blocked at baseUrl')
    expect([s.server.requests, await count(s)]).toEqual([0, 0])
  })
})

describe('who may, and the switch', () => {
  test('owners and admins connect; an editor, a viewer, a person of another organisation and nobody do not', async () => {
    const s = await setup()
    expect((await create(s, {}, s.editor)).status).toBe(403)
    expect((await create(s, {}, s.viewer)).status).toBe(403)
    expect((await create(s, {}, null)).status).toBe(401)
    const other = await setup()
    expect((await create(s, {}, other.owner)).status).toBe(404)
    expect(s.server.requests).toBe(0)
    const r = await create(s, {}, s.admin)
    expect(r.status).toBe(201)
    const id = r.body.installation.id as string
    expect((await rotate(s, id, { token: s.token }, s.editor)).status).toBe(403)
    expect((await call(other, other.owner, 'PUT', `/git/connections/${id}/token`, { token: s.token })).status).toBe(404)
    expect((await call(other, other.owner, 'GET', '/git/installations')).body.items).toEqual([])
    expect((await call(s, s.viewer, 'GET', '/git/installations')).body.items[0].connection).toMatchObject({ signIn: 'token', credentialState: 'valid' })
  })

  test('switched off: connecting, a new token and branches answer 403 feature_disabled, sync and the daily check ask nothing; the list and removing go on', async () => {
    const s = await setup()
    const r = await create(s)
    const id = r.body.installation.id as string
    s.enabled.on = false
    s.server.forget()
    const off = (a: Answer) => [a.status, a.body.error.code, a.body.error.details.flag]
    expect(off(await create(s))).toEqual([403, 'feature_disabled', 'cloud.bitbucket'])
    expect(off(await rotate(s, id, { token: s.token }))).toEqual([403, 'feature_disabled', 'cloud.bitbucket'])
    expect(off(await call(s, s.viewer, 'GET', `/repositories/${r.body.repositories[0].id}/branches`))).toEqual([403, 'feature_disabled', 'cloud.bitbucket'])
    expect(await syncConnection(s.deps, s.org.id, id)).toBeNull()
    expect(await validateConnection(s.deps, s.org.id, id)).toBeNull()
    expect(s.server.requests).toBe(0)
    expect((await repoList(s)).length).toBe(1)
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'contoso' })).status).toBe(200)
  })
})

describe('a new token', () => {
  test('a refused one leaves the old one; one that reads only takes the right to push; the place stays the same', async () => {
    const s = await setup()
    s.contoso.repository('tools')
    const id = (await create(s, { baseUrl: `${WORKSPACE}/web` })).body.installation.id as string
    expect(problem(await rotate(s, id, { token: 'ATCTTnot-a-token-of-anybody' }))).toBe('400 token_refused at token')
    expect(await w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.deps.decryptForOrg, id))).toBe(s.token)
    const ends = new Date(w.clock.now + 30 * DAY).toISOString()
    const next = newToken(s.fake, ['repository'])
    const done = await rotate(s, id, { token: next, expiresAt: ends }, s.admin)
    expect(done.status).toBe(200)
    expect([done.body.warnings, names(done.body.repositories)]).toEqual([['cannot_push'], ['contoso/web']])
    expect(done.body.installation.connection).toMatchObject({ canPush: false, scopes: ['repository'], tokenExpiresAt: ends })
    // a token of which no day is given has none
    expect((await rotate(s, id, { token: s.token })).body.installation.connection).toMatchObject({ canPush: true, tokenExpiresAt: null })
    expect((await audits(s, 'git.connection.token_rotated')).map((a) => a.details)).toEqual([
      { provider: 'bitbucket', host: 'bitbucket.org', scopes: ['repository'], expires_at: ends },
      { provider: 'bitbucket', host: 'bitbucket.org', scopes: SCOPES, expires_at: null },
    ])
  })

  test('one that reads less says how many repositories left the list and stops their workspaces; one that reads as much says nothing', async () => {
    const s = await setup()
    s.contoso.repository('tools')
    const made = await create(s, { baseUrl: WORKSPACE })
    const id = made.body.installation.id as string
    expect(made.body).not.toHaveProperty('repositoriesRemoved')
    const all = names(made.body.repositories)
    expect(all).toContain('contoso/tools')
    const less = await rotate(s, id, { token: newToken(s.fake, WRITES, { kind: 'project', target: 'contoso/SHOP' }) })
    expect([less.status, names(less.body.repositories), less.body.repositoriesRemoved]).toEqual([200, ['contoso/web'], all.length - 1])
    const again = await rotate(s, id, { token: s.token })
    expect(names(again.body.repositories)).toEqual(all)
    expect(again.body).not.toHaveProperty('repositoriesRemoved')
    expect((await audits(s, 'git.connection.token_rotated')).map((a) => a.details.repositories_removed)).toEqual([all.length - 1, undefined])
    // the workspaces that use one of them are told, as after a sync
    const jobs = await w.t.admin<Array<{ payload: Record<string, unknown> }>>`select payload from jobs where kind = 'git.repositories.removed' and org_id = ${s.org.id}`
    expect(jobs.map((j) => j.payload)).toEqual([{ installation_id: id, reason: 'sync', removed_at: expect.any(String), by_user_id: s.owner.userId }])
  })

  test('what belongs to another host is refused: a user name, a sign-in, clone addresses, a signing key', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect(problem(await rotate(s, id, { token: s.token, username: 'ann' }))).toBe('400 username_not_allowed at username')
    expect((await rotate(s, id, { signIn: { method: 'token', token: s.token } })).status).toBe(400)
    const added = await call(s, s.owner, 'POST', `/git/connections/${id}/repositories`, { cloneUrls: ['https://bitbucket.org/contoso/web.git'] })
    expect([added.status, added.body.error.details.reason, added.body.error.message]).toEqual([409, 'not_generic', 'Bitbucket connections list their repositories themselves.'])
  })
})

describe('repositories and branches', () => {
  test('a renamed repository keeps its row; a removed one is marked removed and the hook runs; one that was moved to another project leaves a connection of the project', async () => {
    const s = await setup()
    const [api] = [s.contoso.repository('api', { project: 'SHOP' }), s.contoso.repository('old', { project: 'SHOP' })]
    s.contoso.project('OPS')
    const id = (await create(s, { baseUrl: `${WORKSPACE}/workspace/projects/SHOP` })).body.installation.id as string
    const before = new Map((await repoList(s)).map((r) => [r.fullName, r.id]))
    api.slug = 'orders-api'
    s.contoso.removeRepository('old')
    const removed: Date[] = []
    expect(await syncConnection(s.deps, s.org.id, id, { onRemoved: async (_tx, at) => void removed.push(at) })).toMatchObject({ removed: [before.get('contoso/old')], total: 2 })
    expect(removed).toHaveLength(1)
    expect((await repoList(s)).map((r) => [r.fullName, r.id, r.cloneUrl]).sort()).toEqual([
      ['contoso/orders-api', before.get('contoso/api'), 'https://bitbucket.org/contoso/orders-api.git'],
      ['contoso/web', before.get('contoso/web'), 'https://bitbucket.org/contoso/web.git'],
    ])
    api.project = 'OPS'
    expect(await syncConnection(s.deps, s.org.id, id)).toMatchObject({ removed: [before.get('contoso/api')], total: 1 })
  })

  test('a connection of one repository that got another name: the sync, the daily check and a new token still find it', async () => {
    const s = await setup()
    const mine = { kind: 'repository', target: 'contoso/web' } as const
    const made = await create(s, { baseUrl: `${WORKSPACE}/web`, token: newToken(s.fake, WRITES, mine) })
    const [{ id: repository }] = made.body.repositories
    const id = made.body.installation.id as string
    s.contoso.repository('web').slug = 'web-shop'
    expect(await syncConnection(s.deps, s.org.id, id)).toMatchObject({ removed: [], total: 1 })
    expect((await repoList(s)).map((r) => [r.id, r.fullName, r.cloneUrl])).toEqual([[repository, 'contoso/web-shop', 'https://bitbucket.org/contoso/web-shop.git']])
    expect(await validateConnection(s.deps, s.org.id, id)).toMatchObject({ result: 'valid', state: 'valid' })
    const r = await call(s, s.owner, 'PUT', `/git/connections/${id}/token`, { token: newToken(s.fake, WRITES, { ...mine, target: 'contoso/web-shop' }) })
    expect([r.status, r.body.repositories?.map((x: { id: string }) => x.id)]).toEqual([200, [repository]])
    // another repository that has the old name now is not taken for it
    s.contoso.repository('web')
    expect(await syncConnection(s.deps, s.org.id, id)).toMatchObject({ removed: [], total: 1 })
    expect((await repoList(s)).map((x) => x.fullName)).toEqual(['contoso/web-shop'])
  })

  test('a sync that is refused, held back too long or cut changes nothing', async () => {
    const s = await setup()
    s.contoso.repository('api')
    const id = (await create(s)).body.installation.id as string
    for (const fault of [{ kind: 'status', status: 429, retryAfter: 3000 }, { kind: 'status', status: 500 }, { kind: 'cut', afterBytes: 40 }] as const) {
      s.server.fail({ path: '/2.0/repositories' }, fault)
      expect(await syncConnection(s.deps, s.org.id, id), JSON.stringify(fault)).toBeNull()
      w.clock.now += 3_001_000
    }
    s.fake.revoke(s.token)
    expect(await syncConnection(s.deps, s.org.id, id)).toBeNull()
    expect(await repoList(s)).toHaveLength(2)
  })

  test('branches in order, read with Git; a filter; a wait and a refused token', async () => {
    const s = await setup()
    const web = s.contoso.repository('web')
    web.write('feature/Größe-1', { 'a.md': 'a\n' })
    const repo = (await create(s)).body.repositories[0].id as string
    const branches = (query = '') => call(s, s.viewer, 'GET', `/repositories/${repo}/branches${query}`)
    s.server.forget()
    expect((await branches()).body.items).toEqual([
      { name: 'feature/Größe-1', sha: web.git.head('feature/Größe-1'), protected: false },
      { name: 'main', sha: web.git.head('main'), protected: false },
    ])
    expect(s.server.seen.map((r) => r.host)).toEqual([WEB_HOST])
    expect((await branches('?query=FEATURE/gr%C3%B6')).body.items).toHaveLength(1)
    // the list is kept for a minute
    w.clock.now += 61_000
    s.server.fail({ host: WEB_HOST }, { kind: 'status', status: 503 })
    const down = await branches()
    expect([down.status, down.body.error.details.reason]).toEqual([503, 'git_host_unavailable'])
    w.clock.now += 61_000
    s.fake.revoke(s.token)
    const refused = await branches()
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'credential_invalid'])
  })
})

describe('the daily check', () => {
  test('nothing wrong; then the token is revoked: one notice for owners and admins, the state and the reason shown, audited; a new token puts it right', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    s.fake.revoke(s.token)
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    expect(await validateConnection(s.deps, s.org.id, id)).toMatchObject({ state: 'invalid' })
    const told = await notices(s, 'git.token_invalid')
    expect(told.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(told[0]!.payload).toMatchObject({ installationId: id, host: 'bitbucket.org', label: 'Contoso' })
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => [a.actor_type, a.details])).toEqual([['system', { provider: 'bitbucket', host: 'bitbucket.org', reason: 'token_refused', operation: 'daily' }]])
    const shown = (await call(s, s.editor, 'GET', '/git/installations')).body.items[0].connection
    expect(shown).toMatchObject({ credentialState: 'invalid', lastError: 'Bitbucket refused the token: it is wrong, it has ended or it was revoked.' })
    expect((await rotate(s, id, { token: newToken(s.fake) })).body.installation.connection).toMatchObject({ credentialState: 'valid', lastError: null })
  })

  test('the day a token ends is announced 14 and 3 days before, once each, and it is expired after it without a call', async () => {
    const s = await setup()
    const start = w.clock.now
    const ends = new Date(start + 20 * DAY)
    const id = (await create(s, { expiresAt: ends.toISOString() })).body.installation.id as string
    for (const days of [0, 7, 7, 18]) {
      w.clock.now = start + days * DAY
      await validateConnection(s.deps, s.org.id, id)
    }
    const told = await notices(s, 'git.token_expiring')
    // the key is git-token-expiring:<connection>:<days>:<the day it ends>
    expect(told.map((n) => n.dedupe_key.split(':')[2])).toEqual(['14', '14', '3', '3'])
    expect(told[0]!.payload).toEqual({ installationId: id, host: 'bitbucket.org', label: 'Contoso', expiresAt: ends.toISOString() })
    w.clock.now = start + 21 * DAY
    s.server.forget()
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'expired', state: 'expired' })
    expect(s.server.requests).toBe(0)
    w.clock.now = start
  })

  test('scopes that changed are noted; Bitbucket down: the state stays', async () => {
    const s = await setup()
    const id = (await create(s)).body.installation.id as string
    s.fake.token(s.token, { kind: 'workspace', target: 'contoso', scopes: ['repository'] })
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    expect(await credentialRow(id)).toMatchObject({ can_push: false, scopes: ['repository'] })
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 503, retryAfter: 900 })
    expect(await validateConnection(s.deps, s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
    expect(await credentialRow(id)).toMatchObject({ state: 'valid', last_error: 'Bitbucket asks us to wait 900 seconds.' })
    expect(await notices(s, 'git.token_invalid')).toEqual([])
    w.clock.now += 901_000
  })
})

test('a project can have such a repository; while the switch is off, exports, imports, code links and coverage say so, and no host is asked', async () => {
  const s = await setup()
  const repo = (await create(s)).body.repositories[0].id as string
  const project = await call(s, s.owner, 'POST', '/spec-projects', { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
  expect(project.status).toBe(201)
  const at = `/spec-projects/${project.body.id}`
  const connected = await call(s, s.owner, 'POST', `${at}/repositories`, { gitRepositoryId: repo })
  expect([connected.status, connected.body.provider]).toEqual([201, 'bitbucket'])
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.bitbucket', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  s.app = w.app({ deps: { gitTokens: s.deps, flags } })
  apps.push(s.app)
  s.server.forget()
  for (const path of ['exports', 'imports']) {
    const r = await call(s, s.owner, 'POST', `${at}/${path}`, { repositoryId: connected.body.id })
    expect([path, r.status, r.body.error.code, r.body.error.details.flag]).toEqual([path, 403, 'feature_disabled', 'cloud.bitbucket'])
  }
  const paths = await call(s, s.owner, 'GET', `${at}/repositories/${connected.body.id}/paths?q=src`)
  expect([paths.status, paths.body.error.details.reason]).toEqual([409, 'provider_not_supported'])
  const coverage = await call(s, s.owner, 'GET', `${at}/code-coverage`)
  expect(coverage.body.repositories.map((x: { provider: string; error: string }) => [x.provider, x.error])).toEqual([['bitbucket', 'paused']])
  expect(s.server.requests).toBe(0)
  flags.stop?.()
})

test('detaching deletes the token and says where it is revoked', async () => {
  const s = await setup()
  const places = [
    [WORKSPACE, 'contoso', '/workspace/settings/access-tokens'],
    [`${WORKSPACE}/workspace/projects/SHOP`, 'contoso/SHOP', '/workspace/projects/SHOP/settings/access-tokens'],
    [`${WORKSPACE}/web`, 'contoso/web', '/web/admin/access-tokens'],
  ] as const
  for (const [baseUrl, confirm, page] of places) {
    const id = (await create(s, { baseUrl })).body.installation.id as string
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm: 'fabrikam' })).status).toBe(400)
    expect((await call(s, s.owner, 'DELETE', `/git/installations/${id}`, { confirm })).body).toEqual({ uninstallUrl: `${WORKSPACE}${page}`, repositoriesRemoved: 1 })
    expect((await rotate(s, id, { token: s.token })).status).toBe(404)
  }
  expect(((await w.t.admin`select count(*)::int as n from git_token_credentials where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  expect(await repoList(s)).toEqual([])
  expect((await audits(s, 'git.installation.detached')).length).toBe(3)
})

test('no token is in an answer, a log line, an audit row, a job, a notice or a dump of the database', async () => {
  expect(secrets.size).toBeGreaterThan(20)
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
})
