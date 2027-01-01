/**
 * GitLab and generic connections against PostgreSQL (PLT-06 steps 1 to 7): create with a project token (listed with
 * `provider: 'gitlab'` and `canPush`), a missing scope, a personal token, the fallback without the self endpoint, the
 * network rules (loopback, metadata, http, user info, a private address with and without
 * PLATFORM_ALLOW_PRIVATE_GIT_HOSTS, a redirect, a host that answers after 11 s), a group of 2,100 projects with 100 ms a
 * page, generic servers (the default branch from `symref`, push per repository, wrong credentials, more and fewer
 * repositories), rotation (a refused token keeps the old one), roles, another organisation, the rate limit, branches,
 * the sync job, detaching, and a search of every answer, log line, audit row, job payload and a `pg_dump` for the
 * tokens. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { ROUTES, type GitHostProblem } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createGitTokenDeps, syncConnection, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { registerTokenValidateJobs, validateConnection } from '../src/modules/git/token-validate.ts'
import { registerTokenJobs } from '../src/modules/git/token-jobs.ts'
import { tokenOf } from '../src/modules/git/token-store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { createFakeGitHttp, type FakeGitHttp } from './fakes/fake-git-http.ts'
import { createFakeGitLab, type FakeGitLab } from './fakes/fake-gitlab.ts'
import { createFakeNetwork, type FakeNetwork } from './fakes/fake-network.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const PUBLIC = ['93.184.215.14']

let w: OrgsWorld
const capture = createCapturingLogger({ level: 'debug' })
/** Every answer of this file, for the token search. */
const seen: string[] = []
/** Every token value this file used. */
const tokens: string[] = []
const fakes: Array<{ stop(): void }> = []
/** Every app of this file, for their log lines. */
const apps: WorldApp[] = []
const workers: WorkerHandle[] = []
/** Last days of tokens, as GitLab names them: both are to come whenever this runs. */
const [IN_HALF_A_YEAR, IN_A_YEAR] = [180, 330].map((days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)) as [string, string]

beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  for (const wk of workers) await wk.stop()
  for (const f of fakes) f.stop()
  await w?.close()
})

const newToken = (prefix = 'glpat-') => {
  const t = `${prefix}${randomBytes(15).toString('base64url')}`
  tokens.push(t)
  return t
}

interface Setup {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  net: FakeNetwork
  gitlab: FakeGitLab
  gitTokens: GitTokenDeps
  app: WorldApp
  metrics: MetricsRegistry
}

let k = 0
async function setup(o: { allowPrivate?: string[]; gitlabBase?: string } = {}): Promise<Setup> {
  const tag = `gt${++k}-${Date.now().toString(36)}`
  const owner = await w.signIn(uniqueEmail(`owner-${tag}`))
  const admin = await w.signIn(uniqueEmail(`admin-${tag}`))
  const editor = await w.signIn(uniqueEmail(`editor-${tag}`))
  const viewer = await w.signIn(uniqueEmail(`viewer-${tag}`))
  const org = await createOrg(w, owner, `Git ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  await addMember(w, org.id, viewer, 'viewer')
  const net = createFakeNetwork()
  const gitlab = createFakeGitLab({ baseUrl: o.gitlabBase ?? 'https://gitlab.test' })
  fakes.push(gitlab)
  net.route(new URL(gitlab.baseUrl).host, { addresses: PUBLIC, port: gitlab.port })
  const base = testConfig()
  const config: PlatformConfig = { ...base, gitHosts: { allowPrivateAddresses: o.allowPrivate ?? [] } }
  const metrics = new MetricsRegistry()
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: capture.logger, keys: w.deps.keys, registry: metrics, now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  const app = w.app({ config: { gitHosts: config.gitHosts }, deps: { gitTokens } })
  apps.push(app)
  return { org, owner, admin, editor, viewer, net, gitlab, gitTokens, app, metrics }
}

/** The routes whose successful answers this file checks against their schemas (the contract test cannot reach the fakes). */
type CheckedRoute = 'git.connections.create' | 'git.connections.rotate' | 'git.connections.repositories.add' | 'repositories.list' | 'repositories.branches.list' | 'git.installations.list' | 'git.installations.detach'
const SCHEMA_CHECKED: Array<[string, RegExp, CheckedRoute]> = [
  ['POST', /\/git\/connections$/, 'git.connections.create'],
  ['PUT', /\/git\/connections\/[^/]+\/token$/, 'git.connections.rotate'],
  ['POST', /\/git\/connections\/[^/]+\/repositories$/, 'git.connections.repositories.add'],
  ['GET', /\/repositories\?/, 'repositories.list'],
  ['GET', /\/repositories\/[^/]+\/branches/, 'repositories.branches.list'],
  ['GET', /\/git\/installations$/, 'git.installations.list'],
  ['DELETE', /\/git\/installations\/[^/]+$/, 'git.installations.detach'],
]
let schemaChecked = 0

async function call(s: Setup, who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer> {
  const a = await s.app.call(who, method, path, body, headers)
  seen.push(a.text)
  const route = SCHEMA_CHECKED.find(([m, re]) => m === method && re.test(path))
  if (route && a.status >= 200 && a.status < 300) {
    ROUTES[route[2]].response.parse(a.body)
    schemaChecked++
  }
  return a
}

const connections = (s: Setup, rest = '') => `/api/v1/orgs/${s.org.id}/git/connections${rest}`
const create = (s: Setup, body: Record<string, unknown>, who: Person = s.owner) => call(s, who, 'POST', connections(s), body, { 'Idempotency-Key': crypto.randomUUID() })
const rows = async (s: Setup) => ({
  installations: Number(((await w.t.admin`select count(*)::int as n from git_installations where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n),
  credentials: Number(((await w.t.admin`select count(*)::int as n from git_token_credentials where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n),
  repositories: Number(((await w.t.admin`select count(*)::int as n from repositories where org_id = ${s.org.id}`) as Array<{ n: number }>)[0]!.n),
})
const audits = async (s: Setup, action: string) => (await w.t.admin`select details, outcome, actor_id from audit_events where org_id = ${s.org.id} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; outcome: string; actor_id: string }>
const repoList = async (s: Setup, who: Person = s.owner) => (await call(s, who, 'GET', `/api/v1/orgs/${s.org.id}/repositories?limit=100`)).body.items as Array<Record<string, unknown>>

/** A project with a token for it on the fake GitLab. */
function aProject(s: Setup, scopes = ['read_api', 'read_repository', 'write_repository'], o: { id?: number; expiresAt?: string | null; bot?: boolean } = {}): { token: string; projectId: number } {
  const projectId = o.id ?? 4000 + k * 10
  s.gitlab.addGroup({ id: 77, fullPath: 'acme' })
  s.gitlab.addProject({ id: projectId, path: `app-${projectId}`, groupId: 77, defaultBranch: 'main' })
  const token = newToken()
  s.gitlab.addToken(token, { kind: 'project', targetId: projectId, scopes, expiresAt: o.expiresAt === undefined ? IN_A_YEAR : o.expiresAt, ...(o.bot === false ? { bot: false } : {}) })
  return { token, projectId }
}

const gitlabBody = (token: string, extra: Record<string, unknown> = {}) => ({ provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'GitLab', ...extra })

describe('GitLab connections', () => {
  test('a project token with read_api, read_repository and write_repository: 201, the project listed with provider gitlab and canPush, never the token', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const r = await create(s, gitlabBody(token, { label: ' Acme GitLab ' }))
    expect(r.status).toBe(201)
    expect(r.text).not.toContain(token)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.body.warnings).toEqual([])
    expect(r.body.installation).toMatchObject({
      provider: 'gitlab',
      accountLogin: `acme/app-${projectId}`,
      accountType: 'project',
      connection: { baseUrl: 'https://gitlab.test', host: 'gitlab.test', label: 'Acme GitLab', scopes: ['read_api', 'read_repository', 'write_repository'], canPush: true, credentialState: 'valid', tokenExpiresAt: `${IN_A_YEAR}T23:59:59.999Z`, lastError: null, webhook: false },
    })
    expect(r.body.repositories).toHaveLength(1)
    expect(r.body.repositories[0]).toMatchObject({ provider: 'gitlab', fullName: `acme/app-${projectId}`, host: 'gitlab.test', canPush: true, credentialState: 'valid', defaultBranch: 'main', cloneUrl: `https://gitlab.test/acme/app-${projectId}.git`, htmlUrl: `https://gitlab.test/acme/app-${projectId}` })

    const listed = await repoList(s)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ provider: 'gitlab', host: 'gitlab.test', canPush: true, credentialState: 'valid' })
    const installations = await call(s, s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/git/installations`)
    expect(installations.status).toBe(200)
    expect(installations.body.items[0].connection.credentialState).toBe('valid')

    const [created] = await audits(s, 'git.connection.created')
    expect(created!.details).toMatchObject({ provider: 'gitlab', host: 'gitlab.test', kind: 'project', scopes: ['read_api', 'read_repository', 'write_repository'], repositories: 1, validation_path: 'self' })
    // stored: the ciphertext, the installation's own id as external_id
    const [cred] = (await w.t.admin`select c.token_encrypted, i.external_id, i.id from git_token_credentials c join git_installations i on i.id = c.installation_id where c.org_id = ${s.org.id}`) as Array<{ token_encrypted: Uint8Array; external_id: string; id: string }>
    expect(cred!.external_id).toBe(cred!.id)
    expect(Buffer.from(cred!.token_encrypted).includes(Buffer.from(token))).toBe(false)
    expect(await w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.gitTokens.decryptForOrg, cred!.id))).toBe(token)
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="gitlab",result="valid"} 1')
  })

  test('another token of a project that is connected: 400 naming the token, twice at once too; removed, it can be connected again', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const other = aProject(s, undefined, { id: projectId }).token
    const both = await Promise.all([create(s, gitlabBody(token)), create(s, gitlabBody(other))])
    expect(both.map((r) => r.status).sort()).toEqual([201, 400])
    const refused = both.find((r) => r.status === 400)!
    expect(refused.body.error.details).toEqual([{ path: 'token', message: 'the project of this token is connected already', reason: 'already_connected' }])
    expect(await rows(s)).toEqual({ installations: 1, credentials: 1, repositories: 1 })
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.details.reason)).toEqual(['already_connected'])

    const second = aProject(s, undefined, { id: projectId + 1 })
    expect((await create(s, gitlabBody(second.token))).status).toBe(201)
    const id = both.find((r) => r.status === 201)!.body.installation.id as string
    expect((await call(s, s.admin, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${id}`, { confirm: `acme/app-${projectId}` })).status).toBe(200)
    expect((await create(s, gitlabBody(other))).status).toBe(201)
  })

  test('a project that is connected again is the repository it was; the same id at another GitLab is not', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const elsewhere = createFakeGitLab({ baseUrl: 'https://gitlab.example' })
    fakes.push(elsewhere)
    s.net.route('gitlab.example', { addresses: PUBLIC, port: elsewhere.port })
    const foreign = aProject({ ...s, gitlab: elsewhere }, undefined, { id: projectId }).token
    const detach = async (id: string) => expect((await call(s, s.admin, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${id}`, { confirm: `acme/app-${projectId}` })).status).toBe(200)
    const first = (await create(s, gitlabBody(token))).body
    // the first connection's webhook reported a push and the look read the branch
    const heard = new Date(Date.now() - 3_600_000)
    const heads = async () => (await w.t.admin`select push_reported_at as reported, head_commit as commit from repositories where id = ${first.repositories[0].id}`)[0]
    await w.t.admin`update repositories set push_reported_at = ${heard}, head_checked_at = ${heard}, head_branch = 'main', head_commit = ${'a'.repeat(40)}, head_source = 'x' where id = ${first.repositories[0].id}`
    await detach(first.installation.id)
    expect(await heads()).toEqual({ reported: heard, commit: 'a'.repeat(40) })
    const other = (await create(s, gitlabBody(foreign, { baseUrl: 'https://gitlab.example' }))).body
    expect(other.repositories[0].id).not.toBe(first.repositories[0].id)
    const again = (await create(s, gitlabBody(token))).body
    expect([again.repositories[0].id, again.installation.id === first.installation.id]).toEqual([first.repositories[0].id, false])
    // the new connection has no webhook yet, so the 15 minute look takes the repository at once, from the commit it knew
    expect(await heads()).toEqual({ reported: null, commit: 'a'.repeat(40) })
  })

  test('a token with only read_repository: 400 validation_failed naming read_api, nothing stored, the refusal audited', async () => {
    const s = await setup()
    const { token } = aProject(s, ['read_repository'])
    const r = await create(s, gitlabBody(token))
    expect(r.status).toBe(400)
    expect(r.body.error.code).toBe('validation_failed')
    expect(r.body.error.details).toEqual([{ path: 'token', message: 'missing scope read_api', reason: 'scope_missing' }])
    expect(r.text).not.toContain(token)
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
    const [refused] = await audits(s, 'git.connection.validation_failed')
    expect(refused).toMatchObject({ outcome: 'failure', details: { provider: 'gitlab', host: 'gitlab.test', reason: 'missing_scope', operation: 'create' } })
    // a token without read_repository is refused too
    const second = aProject(s, ['read_api'], { id: 4999 })
    const r2 = await create(s, gitlabBody(second.token))
    expect(r2.body.error.details).toEqual([{ path: 'token', message: 'missing scope read_repository', reason: 'scope_missing' }])
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
  })

  test('a personal access token, a revoked token and an unknown one: 400 naming token', async () => {
    const s = await setup()
    const personal = aProject(s, ['read_api', 'read_repository'], { bot: false })
    expect((await create(s, gitlabBody(personal.token))).body.error.details).toEqual([{ path: 'token', message: 'use a project or group access token, not a personal access token', reason: 'personal_token' }])
    const revoked = aProject(s, ['read_api', 'read_repository'], { id: 4998 })
    s.gitlab.revoke(revoked.token)
    expect((await create(s, gitlabBody(revoked.token))).body.error.details[0].path).toBe('token')
    expect((await create(s, gitlabBody(newToken()))).body.error.details[0].path).toBe('token')
    // a username is not taken for GitLab
    expect((await create(s, gitlabBody(personal.token, { username: 'someone' }))).body.error.details).toEqual([{ path: 'username', message: 'GitLab connections take no user name' }])
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
  })

  test('without the self endpoint: the fallback (/user, the project, smart HTTP) gives the scopes and push, and the audit row says so', async () => {
    const s = await setup()
    s.gitlab.set({ selfEndpoint: 'not_found' })
    const readOnly = aProject(s, ['read_api', 'read_repository'])
    const r = await create(s, gitlabBody(readOnly.token))
    expect(r.status).toBe(201)
    expect(r.body.installation.connection).toMatchObject({ scopes: ['read_api', 'read_repository'], canPush: false })
    expect(r.body.warnings).toEqual(['cannot_push'])
    const writer = aProject(s, ['read_api', 'read_repository', 'write_repository'], { id: 4997 })
    const r2 = await create(s, gitlabBody(writer.token))
    expect(r2.body.installation.connection).toMatchObject({ scopes: ['read_api', 'read_repository', 'write_repository'], canPush: true })
    expect((await audits(s, 'git.connection.created')).map((a) => a.details.validation_path)).toEqual(['fallback', 'fallback'])
    // without read_api the API refuses /user: missing read_api
    const noApi = aProject(s, ['read_repository'], { id: 4996 })
    expect((await create(s, gitlabBody(noApi.token))).body.error.details).toEqual([{ path: 'token', message: 'missing scope read_api', reason: 'scope_missing' }])
  })

  test('a GitLab under a sub-path keeps the path in baseUrl and the URLs', async () => {
    const s = await setup({ gitlabBase: 'https://code.test/gitlab' })
    const { token, projectId } = aProject(s)
    const r = await create(s, { provider: 'gitlab', baseUrl: 'https://CODE.test/gitlab/', token, label: 'sub-path' })
    expect(r.status).toBe(201)
    expect(r.body.installation.connection.baseUrl).toBe('https://code.test/gitlab')
    expect(r.body.repositories[0].cloneUrl).toBe(`https://code.test/gitlab/acme/app-${projectId}.git`)
  })

  test('a group token whose group holds 2,100 projects at 100 ms a page: 2000 repositories and project_limit_reached, in under 60 s', async () => {
    const s = await setup()
    s.gitlab.addGroup({ id: 900, fullPath: 'big' })
    s.gitlab.addGroup({ id: 901, fullPath: 'big/sub', parentId: 900 })
    s.gitlab.addProjects(900, 1500, 100_000)
    s.gitlab.addProjects(901, 600, 200_000)
    const token = newToken()
    s.gitlab.addToken(token, { kind: 'group', targetId: 900, scopes: ['read_api', 'read_repository', 'write_repository'], expiresAt: null })
    s.gitlab.set({ latencyMs: 100 })
    const started = performance.now()
    const r = await create(s, gitlabBody(token, { label: 'Big group' }))
    const ms = performance.now() - started
    console.log(`[git-tokens] group of 2,100 projects at 100 ms a page: created in ${(ms / 1000).toFixed(1)} s`)
    expect(r.status).toBe(201)
    expect(r.body.installation).toMatchObject({ accountType: 'group', accountLogin: 'big' })
    expect(r.body.installation.connection.tokenExpiresAt).toBeNull()
    expect(r.body.repositories).toHaveLength(2000)
    expect(r.body.warnings).toEqual(['project_limit_reached'])
    expect(ms).toBeLessThan(60_000)
    expect((await rows(s)).repositories).toBe(2000)
    // newest activity first, subgroups included: the group's 100 oldest are the ones left out
    const names = new Set((r.body.repositories as Array<{ fullName: string }>).map((p) => p.fullName))
    expect(names.has('big/p-0001')).toBe(true)
    expect(names.has('big/sub/p-0001')).toBe(true)
    expect(names.has('big/p-1400')).toBe(true)
    expect(names.has('big/p-1401')).toBe(false)
  }, 90_000)
})

describe('the network rules', () => {
  test('loopback, metadata, http, user info, a private address and a redirect are each refused with 400 naming baseUrl, and nothing is stored', async () => {
    const s = await setup()
    const { token } = aProject(s)
    s.net.route('internal.test', { addresses: ['10.0.0.5'], port: s.gitlab.port })
    const moved = createFakeGitLab({ baseUrl: 'https://moved.test' })
    fakes.push(moved)
    moved.set({ redirectTo: 'https://169.254.169.254/latest/meta-data/' })
    s.net.route('moved.test', { addresses: PUBLIC, port: moved.port })
    const cases: Array<[string, RegExp, GitHostProblem]> = [
      ['https://127.0.0.1', /loopback/, 'address_blocked'],
      ['https://169.254.169.254', /link-local/, 'address_blocked'],
      ['https://[::ffff:127.0.0.1]', /loopback/, 'address_blocked'],
      ['http://gitlab.example.com', /https/, 'address_invalid'],
      ['https://user:pw@gitlab.example.com', /user name or password/, 'address_invalid'],
      ['https://internal.test', /private/, 'address_blocked'],
      ['https://moved.test', /redirect/, 'redirect'],
      ['https://nowhere.test', /does not resolve/, 'address_unknown'],
    ]
    for (const [baseUrl, message, reason] of cases) {
      const r = await create(s, gitlabBody(token, { baseUrl }))
      expect(r.status, baseUrl).toBe(400)
      expect(r.body.error.details[0].path, baseUrl).toBe('baseUrl')
      expect(r.body.error.details[0].message, baseUrl).toMatch(message)
      expect(r.body.error.details[0].reason, baseUrl).toBe(reason)
    }
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
    // the address check happens before any connection: only the redirecting host was called
    expect(s.net.calls.map((u) => new URL(u).host)).toEqual(['moved.test'])
    expect(capture.entries().filter((e) => e.event === 'git_ssrf_refused' && e.org_id === s.org.id).length).toBe(4)
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.details.reason)).toEqual(['address_blocked', 'address_blocked', 'address_blocked', 'base_url_invalid', 'base_url_invalid', 'address_blocked', 'redirect', 'dns_failed'])
  })

  test('with PLATFORM_ALLOW_PRIVATE_GIT_HOSTS=10.0.0.0/8 the host at 10.0.0.5 is accepted; 192.168.1.9 still is not', async () => {
    const s = await setup({ allowPrivate: ['10.0.0.0/8'] })
    s.gitlab.addGroup({ id: 77, fullPath: 'acme' })
    s.gitlab.addProject({ id: 4100, path: 'internal', groupId: 77 })
    const token = newToken()
    s.gitlab.addToken(token, { kind: 'project', targetId: 4100, scopes: ['read_api', 'read_repository'] })
    s.net.route('gitlab.test', { addresses: ['10.0.0.5'], port: s.gitlab.port })
    const r = await create(s, gitlabBody(token))
    expect(r.status).toBe(201)
    expect(r.body.installation.connection.host).toBe('gitlab.test')
    s.net.route('other.test', { addresses: ['192.168.1.9'], port: s.gitlab.port })
    const refused = await create(s, gitlabBody(token, { baseUrl: 'https://other.test' }))
    expect(refused.status).toBe(400)
    expect(refused.body.error.details[0].message).toMatch(/private/)
  })

  test('a GitLab that waits 11 s: the create answers 400 naming baseUrl after about 10 s, and nothing is stored', async () => {
    const s = await setup()
    const { token } = aProject(s)
    s.gitlab.set({ latencyMs: 11_000 })
    const started = performance.now()
    const r = await create(s, gitlabBody(token))
    const ms = performance.now() - started
    expect(r.status).toBe(400)
    expect(r.body.error.details).toEqual([{ path: 'baseUrl', message: 'host did not answer within 10 s', reason: 'unreachable' }])
    expect(ms).toBeGreaterThan(9_500)
    expect(ms).toBeLessThan(11_000)
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
    s.gitlab.set({ latencyMs: 0 })
  }, 30_000)

  test('a GitLab answering 502: 400 naming baseUrl, and the validation counted as unreachable', async () => {
    const s = await setup()
    const { token } = aProject(s)
    s.gitlab.set({ failWith: 502 })
    const r = await create(s, gitlabBody(token))
    expect(r.body.error.details).toEqual([{ path: 'baseUrl', message: 'host answered with a server error', reason: 'unreachable' }])
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="gitlab",result="unreachable"} 1')
  })

  test('a GitLab that asks to slow down: 400 with the reason, not a token or an address that is wrong', async () => {
    const s = await setup()
    const { token } = aProject(s)
    s.gitlab.set({ failWith: 429 })
    const r = await create(s, gitlabBody(token))
    expect(r.body.error.details).toEqual([{ path: 'baseUrl', message: 'host asks to slow down', reason: 'too_many_requests' }])
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
  })

  test('the address of a group in place of the server: 400 naming the address, not the token as one of a person', async () => {
    const s = await setup()
    const { token } = aProject(s)
    const r = await create(s, gitlabBody(token, { baseUrl: 'https://gitlab.test/acme' }))
    expect(r.body.error.details).toEqual([{ path: 'baseUrl', message: 'host does not answer like a GitLab API (404)', reason: 'not_gitlab' }])
  })
})

/** A generic server on `git.test` with repositories `team/<name>.git`. */
function aGenericServer(s: Setup): { server: FakeGitHttp; user: string; token: string } {
  const server = createFakeGitHttp()
  fakes.push(server)
  s.net.route('git.test', { addresses: PUBLIC, port: server.port })
  const token = newToken('gitea-')
  server.addRepository('team/app.git', { branches: { trunk: 'e'.repeat(40), feature: 'f'.repeat(40) }, head: 'trunk' })
  server.addRepository('team/lib.git', { branches: { main: '1'.repeat(40) }, head: 'main' })
  server.addRepository('team/empty.git', { branches: {}, head: null })
  server.grant('team/app.git', 'ci-bot', token, { push: true })
  server.grant('team/lib.git', 'ci-bot', token)
  server.grant('team/empty.git', 'ci-bot', token, { push: true })
  return { server, user: 'ci-bot', token }
}

const genericBody = (g: { user: string; token: string }, cloneUrls: string[], extra: Record<string, unknown> = {}) => ({ provider: 'generic', baseUrl: 'https://git.test', token: g.token, username: g.user, label: 'Gitea', cloneUrls, ...extra })

describe('generic connections', () => {
  test('the default branch comes from symref, push per repository, the empty repository has none; wrong credentials store nothing', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    const wrong = await create(s, genericBody({ user: g.user, token: newToken('gitea-') }, ['https://git.test/team/app.git']))
    expect(wrong.status).toBe(400)
    expect(wrong.body.error.details).toEqual([{ path: 'token', message: 'the server refused the credentials for https://git.test/team/app.git', reason: 'token_refused' }])
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })
    const missing = await create(s, genericBody(g, ['https://git.test/team/nothing.git']))
    expect(missing.body.error.details).toEqual([{ path: 'cloneUrls', message: 'no repository at https://git.test/team/nothing.git', reason: 'repository_unknown', url: 'https://git.test/team/nothing.git' }])
    const otherHost = await create(s, genericBody(g, ['https://elsewhere.test/team/app.git']))
    expect(otherHost.body.error.details).toEqual([{ path: 'cloneUrls', message: 'https://elsewhere.test/team/app.git must be on git.test', reason: 'repository_invalid', url: 'https://elsewhere.test/team/app.git' }])
    expect((await create(s, genericBody(g, ['https://git.test/team/app.git'], { username: undefined }))).body.error.details).toEqual([{ path: 'username', message: 'a generic connection needs the user name of its token', reason: 'username_missing' }])
    expect(await rows(s)).toEqual({ installations: 0, credentials: 0, repositories: 0 })

    const r = await create(s, genericBody(g, ['https://git.test/team/app.git', 'https://git.test/team/lib', 'https://git.test/team/empty.git', 'https://git.test/team/app.git/']))
    expect(r.status).toBe(201)
    expect(r.text).not.toContain(g.token)
    expect(r.body.installation).toMatchObject({ provider: 'generic', accountLogin: 'git.test', accountType: 'server', connection: { canPush: false, scopes: ['read_repository'] } })
    expect(r.body.warnings).toEqual(['cannot_push'])
    const byName = Object.fromEntries((r.body.repositories as Array<{ fullName: string }>).map((x) => [x.fullName, x]))
    expect(Object.keys(byName).sort()).toEqual(['team/app', 'team/empty', 'team/lib'])
    expect(byName['team/app']).toMatchObject({ defaultBranch: 'trunk', canPush: true, host: 'git.test', cloneUrl: 'https://git.test/team/app.git', provider: 'generic' })
    expect(byName['team/lib']).toMatchObject({ defaultBranch: 'main', canPush: false, cloneUrl: 'https://git.test/team/lib' })
    expect(byName['team/empty']).toMatchObject({ defaultBranch: null, canPush: true })
    expect(g.server.requests.every((q) => q.user === 'ci-bot')).toBe(true)
  })

  test('a repository that the user may not see is named, and its refusal says nothing about the sign-in or the others', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    g.server.addRepository('team/secret.git', { branches: { main: '2'.repeat(40) }, head: 'main' })
    const at = (name: string) => `https://git.test/team/${name}.git`
    const unknown = [{ path: 'cloneUrls', message: `no repository at ${at('secret')} for this user`, reason: 'repository_unknown', url: at('secret') }]
    for (const urls of [[at('app'), at('secret')], [at('secret'), at('app')]]) expect((await create(s, genericBody(g, urls))).body.error.details).toEqual(unknown)
    // a password that is wrong is not tried at every address
    const before = g.server.requests.length
    const wrong = await create(s, genericBody({ user: g.user, token: newToken('gitea-') }, ['app', 'lib', 'empty', 'secret'].map(at)))
    expect(wrong.body.error.details).toEqual([{ path: 'token', message: `the server refused the credentials for ${at('app')}`, reason: 'token_refused' }])
    expect(g.server.requests.length - before).toBe(3)

    // the user loses one of two: the connection stays, and what changed in the other is still read
    const id = (await create(s, genericBody(g, [at('app'), at('lib')]))).body.installation.id as string
    g.server.addRepository('team/lib.git', { branches: { main: '1'.repeat(40) }, head: 'main' })
    expect(await validateConnection(withNotifier(s), s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
    expect((await credentialRow(id)).last_error).toBe(`no repository at ${at('lib')} for this user`)
    g.server.addRepository('team/app.git', { branches: { next: '3'.repeat(40) }, head: 'next' })
    g.server.grant('team/app.git', g.user, g.token, { push: true })
    expect(await syncConnection(s.gitTokens, s.org.id, id)).toEqual({ removed: [], total: 1 })
    expect((await w.t.admin`select full_name, default_branch from repositories where installation_id = ${id} and removed_at is null order by 1`).map((r: Record<string, unknown>) => ({ ...r }))).toEqual([{ full_name: 'team/app', default_branch: 'next' }, { full_name: 'team/lib', default_branch: 'main' }])
  })

  test('to a connection that works: a repository that its user may not see is named, and one that is there already is no new one', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    g.server.addRepository('team/secret.git', { branches: { main: '2'.repeat(40) }, head: 'main' })
    const [app, secret] = ['https://git.test/team/app.git', 'https://git.test/team/secret.git']
    const id = (await create(s, genericBody(g, [app!]))).body.installation.id as string
    const add = (url: string) => call(s, s.admin, 'POST', connections(s, `/${id}/repositories`), { cloneUrls: [url] }, { 'Idempotency-Key': crypto.randomUUID() })
    expect((await add(secret!)).body.error.details).toEqual([{ path: 'cloneUrls', message: `no repository at ${secret} for this user`, reason: 'repository_unknown', url: secret }])
    const again = await add(app!)
    expect([again.status, again.body.repositories]).toEqual([201, []])
    expect((await repoList(s)).map((x) => x.fullName)).toEqual(['team/app'])
  })

  test('a repository that another connection has: 400 naming its address, for a new connection and for one more repository', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    expect((await create(s, genericBody(g, ['https://git.test/team/app.git']))).status).toBe(201)
    const refused = [{ path: 'cloneUrls', message: 'another connection has this repository already', reason: 'already_connected', url: 'https://git.test/team/app.git' }]
    expect((await create(s, genericBody(g, ['https://git.test/team/lib.git', 'https://git.test/team/app.git']))).body.error.details).toEqual(refused)
    const lib = await create(s, genericBody(g, ['https://git.test/team/lib.git']))
    expect(lib.status).toBe(201)
    const more = (url: string) => call(s, s.admin, 'POST', connections(s, `/${lib.body.installation.id}/repositories`), { cloneUrls: [url] }, { 'Idempotency-Key': crypto.randomUUID() })
    expect((await more('https://git.test/team/app.git')).body.error.details).toEqual(refused)
    // its own repository once more changes nothing
    expect((await more('https://git.test/team/lib.git')).status).toBe(201)
    expect((await repoList(s)).map((x) => x.fullName).sort()).toEqual(['team/app', 'team/lib'])
  })

  test('a server that is connected again: its repository is the one it was, by its address', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    const first = (await create(s, genericBody(g, ['https://git.test/team/app.git']))).body
    expect((await call(s, s.owner, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${first.installation.id}`, { confirm: first.installation.accountLogin })).status).toBe(200)
    const again = (await create(s, genericBody(g, ['https://git.test/team/lib.git', 'https://git.test/team/app.git']))).body
    const id = (body: typeof again, name: string) => (body.repositories as Array<{ id: string; fullName: string }>).find((r) => r.fullName === name)?.id
    expect(id(again, 'team/app')).toBe(id(first, 'team/app')!)
    expect(again.repositories).toHaveLength(2)
  })

  test('more repositories and one less: added after a probe, removed with the hook queued; GitLab connections refuse both', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    const r = await create(s, genericBody(g, ['https://git.test/team/app.git']))
    const id = r.body.installation.id as string
    const added = await call(s, s.admin, 'POST', connections(s, `/${id}/repositories`), { cloneUrls: ['https://git.test/team/lib.git'] }, { 'Idempotency-Key': crypto.randomUUID() })
    expect(added.status).toBe(201)
    expect(added.body.repositories.map((x: { fullName: string }) => x.fullName)).toEqual(['team/lib'])
    expect(added.body.warnings).toEqual(['cannot_push'])
    expect((await repoList(s)).map((x) => x.fullName).sort()).toEqual(['team/app', 'team/lib'])
    const lib = (await repoList(s)).find((x) => x.fullName === 'team/lib')!
    const removed = await call(s, s.admin, 'DELETE', connections(s, `/${id}/repositories/${lib.id}`))
    expect(removed.status).toBe(204)
    expect((await repoList(s)).map((x) => x.fullName)).toEqual(['team/app'])
    expect((await call(s, s.admin, 'DELETE', connections(s, `/${id}/repositories/${lib.id}`))).status).toBe(404)
    const jobs = (await w.t.admin`select payload from jobs where kind = 'git.repositories.removed' and org_id = ${s.org.id}`) as Array<{ payload: Record<string, unknown> }>
    expect(jobs.map((j) => j.payload.reason)).toEqual(['removed_from_installation'])
    expect((await audits(s, 'git.connection.repositories_changed')).map((a) => a.details)).toEqual([{ added: 1, removed: 0 }, { added: 0, removed: 1 }])

    const { token } = aProject(s)
    const gl = await create(s, gitlabBody(token))
    const refused = await call(s, s.admin, 'POST', connections(s, `/${gl.body.installation.id}/repositories`), { cloneUrls: ['https://gitlab.test/acme/x.git'] })
    expect(refused.status).toBe(409)
    expect(refused.body.error.details.reason).toBe('not_generic')
  })

  test('branches of a GitLab project and a generic repository through repositories.branches.list', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    await create(s, genericBody(g, ['https://git.test/team/app.git']))
    const { token } = aProject(s)
    await create(s, gitlabBody(token))
    const repos = await repoList(s, s.viewer)
    const generic = repos.find((x) => x.provider === 'generic')!
    const gitlab = repos.find((x) => x.provider === 'gitlab')!
    const gb = await call(s, s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/repositories/${generic.id}/branches`)
    expect(gb.status).toBe(200)
    expect(gb.body.items).toEqual([
      { name: 'feature', sha: 'f'.repeat(40), protected: false },
      { name: 'trunk', sha: 'e'.repeat(40), protected: false },
    ])
    const lb = await call(s, s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/repositories/${gitlab.id}/branches?query=dev`)
    expect(lb.body.items).toEqual([{ name: 'develop', sha: 'c'.repeat(40), protected: false }])
  })

  test('the branches of a repository that was deleted at its host answer 404, not that the host is out of reach', async () => {
    const s = await setup()
    const g = aGenericServer(s)
    await create(s, genericBody(g, ['https://git.test/team/app.git']))
    const [repo] = await repoList(s, s.viewer)
    g.server.removeRepository('team/app.git')
    const gone = await call(s, s.viewer, 'GET', `/api/v1/orgs/${s.org.id}/repositories/${repo!.id}/branches`)
    expect([gone.status, gone.body.error.code]).toEqual([404, 'not_found'])
  })
})

describe('rotation', () => {
  test('a refused new token answers 400 and the old one stays; an accepted one replaces it in one transaction, and neither is anywhere', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const r = await create(s, gitlabBody(token))
    const id = r.body.installation.id as string
    const stored = () => w.t.db.withOrg(s.org.id, (tx) => tokenOf(tx, s.gitTokens.decryptForOrg, id))

    const refusedToken = newToken()
    const refused = await call(s, s.admin, 'PUT', connections(s, `/${id}/token`), { token: refusedToken })
    expect(refused.status).toBe(400)
    expect(refused.body.error.details[0].path).toBe('token')
    expect(await stored()).toBe(token)
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.details.operation)).toEqual(['rotate'])

    // a token of another project is not this connection's
    const other = aProject(s, undefined, { id: projectId + 1 })
    const elsewhere = await call(s, s.admin, 'PUT', connections(s, `/${id}/token`), { token: other.token })
    expect(elsewhere.body.error.details).toEqual([{ path: 'token', message: "the new token reaches another project than this connection's", reason: 'other_target' }])
    expect(await stored()).toBe(token)

    const next = newToken()
    s.gitlab.addToken(next, { kind: 'project', targetId: projectId, scopes: ['read_api', 'read_repository'], expiresAt: IN_HALF_A_YEAR })
    w.clock.now += 60_000
    const rotated = await call(s, s.admin, 'PUT', connections(s, `/${id}/token`), { token: next })
    expect(rotated.status).toBe(200)
    expect(rotated.body.installation.connection).toMatchObject({ scopes: ['read_api', 'read_repository'], canPush: false, tokenExpiresAt: `${IN_HALF_A_YEAR}T23:59:59.999Z` })
    expect(rotated.body.warnings).toEqual(['cannot_push'])
    expect(await stored()).toBe(next)
    const [row] = (await w.t.admin`select rotated_at from git_token_credentials where installation_id = ${id}`) as Array<{ rotated_at: Date | null }>
    expect(row!.rotated_at?.getTime()).toBe(w.clock.now)
    expect((await audits(s, 'git.connection.token_rotated'))[0]!.details).toMatchObject({ provider: 'gitlab', host: 'gitlab.test', scopes: ['read_api', 'read_repository'] })
    expect((await repoList(s))[0]).toMatchObject({ canPush: false })

    // generic: a new token for the same user, proven on the connection's repositories
    const g = aGenericServer(s)
    const gc = await create(s, genericBody(g, ['https://git.test/team/app.git']))
    const fresh = newToken('gitea-')
    g.server.grant('team/app.git', 'ci-bot', fresh)
    const gr = await call(s, s.admin, 'PUT', connections(s, `/${gc.body.installation.id}/token`), { token: fresh })
    expect(gr.status).toBe(200)
    expect(gr.body.repositories[0]).toMatchObject({ fullName: 'team/app', canPush: false })
  })

})

describe('who may do what', () => {
  test('an editor and a viewer get 403 on create and rotate with an authz.denied row each; the viewer lists the repositories', async () => {
    const s = await setup()
    const { token } = aProject(s)
    const r = await create(s, gitlabBody(token))
    const id = r.body.installation.id as string
    for (const who of [s.editor, s.viewer]) {
      expect((await create(s, gitlabBody(token), who)).status).toBe(403)
      expect((await call(s, who, 'PUT', connections(s, `/${id}/token`), { token })).status).toBe(403)
      expect((await call(s, who, 'DELETE', connections(s, `/${id}/repositories/${r.body.repositories[0].id}`))).status).toBe(403)
    }
    const denied = (await w.t.admin`select actor_id, details from audit_events where org_id = ${s.org.id} and action = 'authz.denied'`) as Array<{ actor_id: string; details: Record<string, unknown> }>
    expect(denied.filter((d) => d.actor_id === s.editor.userId).length).toBe(3)
    expect(denied.filter((d) => d.actor_id === s.viewer.userId).length).toBe(3)
    expect((await repoList(s, s.viewer)).length).toBe(1)
    // signed out
    expect((await call(s, null, 'POST', connections(s), gitlabBody(token))).status).toBe(401)
  })

  test("an admin of another organisation gets 404 for this organisation's connection, and the routes are counted per organisation", async () => {
    const s = await setup()
    const { token } = aProject(s)
    const r = await create(s, gitlabBody(token))
    const id = r.body.installation.id as string
    const b = await setup()
    for (const [method, path, body] of [
      ['PUT', `/api/v1/orgs/${b.org.id}/git/connections/${id}/token`, { token }],
      ['POST', `/api/v1/orgs/${b.org.id}/git/connections/${id}/repositories`, { cloneUrls: ['https://gitlab.test/a/b.git'] }],
      ['DELETE', `/api/v1/orgs/${b.org.id}/git/connections/${id}/repositories/${r.body.repositories[0].id}`, undefined],
      ['PUT', `/api/v1/orgs/${s.org.id}/git/connections/${id}/token`, { token }],
    ] as const) {
      const a = await call(b, b.owner, method, path, body)
      expect(a.status, `${method} ${path}`).toBe(404)
      expect(a.text).not.toContain(id)
    }
    // ten creates an hour per organisation, refused ones included: the eleventh is 429 before any host is called
    for (let i = 0; i < 9; i++) expect((await create(s, gitlabBody(token, { baseUrl: 'https://127.0.0.1' }))).status).toBe(400)
    const calls = s.net.calls.length
    const limited = await create(s, gitlabBody(token))
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(s.net.calls.length).toBe(calls)
  })
})

describe('sync and detach', () => {
  test('repositories.sync queues git.tokens.sync; the job drops a project no longer in the group and queues the removed hook with its time', async () => {
    const s = await setup()
    s.gitlab.addGroup({ id: 300, fullPath: 'team' })
    s.gitlab.addProjects(300, 3, 30_000)
    const token = newToken()
    s.gitlab.addToken(token, { kind: 'group', targetId: 300, scopes: ['read_api', 'read_repository'] })
    const r = await create(s, gitlabBody(token))
    expect(r.body.repositories).toHaveLength(3)
    const id = r.body.installation.id as string
    // the fake loses one project and gains one
    const fresh = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
    fakes.push(fresh)
    fresh.addGroup({ id: 300, fullPath: 'team' })
    fresh.addProjects(300, 2, 30_000)
    fresh.addProject({ id: 30_100, path: 'new-one', groupId: 300 })
    fresh.addToken(token, { kind: 'group', targetId: 300, scopes: ['read_api', 'read_repository'] })
    s.net.route('gitlab.test', { addresses: PUBLIC, port: fresh.port })

    const sync = await call(s, s.admin, 'POST', `/api/v1/orgs/${s.org.id}/repositories/sync`, { installationId: id })
    expect(sync.status).toBe(202)
    expect(sync.body.installations).toEqual([id])
    // only the sync of one connection (the 6-hourly sync_all would run every organisation's connections of this file)
    const all = new JobRegistry()
    registerTokenJobs(all, () => s.gitTokens)
    const registry = new JobRegistry()
    registry.register('git.tokens.sync', all.get('git.tokens.sync')!)
    const wk = startWorker({ logger: capture.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 50, concurrency: 1, lockSeconds: 30 }, registry })
    workers.push(wk)
    const started = performance.now()
    let names: string[] = []
    while (performance.now() - started < 10_000) {
      names = (await repoList(s)).map((x) => x.fullName as string).sort()
      if (names.includes('team/new-one')) break
      await Bun.sleep(50)
    }
    expect(names).toEqual(['team/new-one', 'team/p-0001', 'team/p-0002'])
    const [removedJob] = (await w.t.admin`select payload from jobs where kind = 'git.repositories.removed' and org_id = ${s.org.id}`) as Array<{ payload: { removed_at: string; reason: string } }>
    expect(removedJob!.payload.reason).toBe('sync')
    const [removedRow] = (await w.t.admin`select removed_at from repositories where org_id = ${s.org.id} and full_name = 'team/p-0003'`) as Array<{ removed_at: Date }>
    expect(new Date(removedJob!.payload.removed_at).getTime()).toBe(removedRow!.removed_at.getTime())
  }, 30_000)

  test('a group past the limit: a quiet project in use stays in the list and is not removed, a quiet one that nobody uses makes room', async () => {
    const s = await setup()
    s.gitlab.addGroup({ id: 910, fullPath: 'firm' })
    for (const [id, path] of [[91_001, 'mainframe'], [91_002, 'forgotten']] as const) s.gitlab.addProject({ id, path, groupId: 910, lastActivityAt: '2019-03-01T08:00:00.000Z' })
    const token = newToken()
    s.gitlab.addToken(token, { kind: 'group', targetId: 910, scopes: ['read_api', 'read_repository'] })
    const r = await create(s, gitlabBody(token))
    expect(r.body.warnings).toEqual(['cannot_push'])
    const id = r.body.installation.id as string
    const idOf = (name: string) => (r.body.repositories as Array<{ id: string; fullName: string }>).find((x) => x.fullName === name)!.id
    const project = await call(s, s.owner, 'POST', `/api/v1/orgs/${s.org.id}/spec-projects`, { name: 'The older system', key: 'OLD', visibility: 'organisation' })
    expect(project.status).toBe(201)
    const projectId = (project.body.project ?? project.body).id as string
    expect((await call(s, s.owner, 'POST', `/api/v1/orgs/${s.org.id}/spec-projects/${projectId}/repositories`, { gitRepositoryId: idOf('firm/mainframe') })).status).toBe(201)
    // the group grows by 2,000 projects that somebody worked on since
    s.gitlab.addProjects(910, 2000, 300_000)
    expect(await syncConnection(s.gitTokens, s.org.id, id)).toEqual({ removed: [idOf('firm/forgotten')], total: 2000 })
    expect(await syncConnection(s.gitTokens, s.org.id, id)).toEqual({ removed: [], total: 2000 })
    const left = await w.t.admin<Array<{ full_name: string }>>`select full_name from repositories where installation_id = ${id} and removed_at is null and full_name not like 'firm/p-%'`
    expect(left.map((x) => x.full_name)).toEqual(['firm/mainframe'])
  }, 60_000)

  test('detaching a connection deletes its credential and answers where the token is revoked', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const r = await create(s, gitlabBody(token))
    const id = r.body.installation.id as string
    const d = await call(s, s.owner, 'DELETE', `/api/v1/orgs/${s.org.id}/git/installations/${id}`, { confirm: `acme/app-${projectId}` })
    expect(d.status).toBe(200)
    expect(d.body).toEqual({ uninstallUrl: `https://gitlab.test/acme/app-${projectId}/-/settings/access_tokens`, repositoriesRemoved: 1 })
    expect((await rows(s)).credentials).toBe(0)
    expect(await repoList(s)).toEqual([])
    expect((await call(s, s.owner, 'PUT', connections(s, `/${id}/token`), { token })).status).toBe(404)
  })
})

/** The org's connection row: state, last_error, validated_at, expiry. */
const credentialRow = async (id: string) =>
  ((await w.t.admin`select state, last_error, validated_at, token_expires_at, scopes, can_push from git_token_credentials where installation_id = ${id}`) as Array<{ state: string; last_error: string | null; validated_at: Date; token_expires_at: Date | null; scopes: string[]; can_push: boolean }>)[0]!
const notices = async (s: Setup, type: string) => (await w.t.admin`select user_id, dedupe_key, payload from notifications where org_id = ${s.org.id} and type = ${type} order by user_id, dedupe_key`) as Array<{ user_id: string; dedupe_key: string; payload: Record<string, unknown> }>
const withNotifier = (s: Setup): GitTokenDeps => ({ ...s.gitTokens, notifier: w.deps.notifier })

describe('the daily validation', () => {
  test('a token that expires in 10 days: one git.token_expiring per owner and admin, none more when the job runs again that day; at 3 days left, one more', async () => {
    const s = await setup()
    const expires = new Date(w.clock.now + 10 * 86_400_000).toISOString().slice(0, 10)
    const { token, projectId } = aProject(s, undefined, { expiresAt: expires })
    const id = (await create(s, gitlabBody(token))).body.installation.id as string
    const deps = withNotifier(s)
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'valid', state: 'valid' })
    const first = await notices(s, 'git.token_expiring')
    expect(first.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(first.every((n) => n.dedupe_key === `git-token-expiring:${id}:14:${expires}`)).toBe(true)
    expect(first[0]!.payload).toEqual({ installationId: id, host: 'gitlab.test', label: 'GitLab', expiresAt: `${expires}T23:59:59.999Z` })
    // the editor and the viewer are not told
    w.clock.now += 8 * 86_400_000
    await validateConnection(deps, s.org.id, id)
    await validateConnection(deps, s.org.id, id)
    expect((await notices(s, 'git.token_expiring')).map((n) => n.dedupe_key).sort()).toEqual([14, 14, 3, 3].map((days) => `git-token-expiring:${id}:${days}:${expires}`))
    // the email goes out too (in-app on, email on)
    const emails = (await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${s.org.id} and template = 'git.token_expiring'`) as Array<{ n: number }>
    expect(emails[0]!.n).toBe(4)
    w.clock.now -= 8 * 86_400_000
    // the token that took its place ends too, and is told by its own days: nobody may think that the first warning was about it
    const later = new Date(w.clock.now + 12 * 86_400_000).toISOString().slice(0, 10)
    const next = newToken()
    s.gitlab.addToken(next, { kind: 'project', targetId: projectId, scopes: ['read_api', 'read_repository'], expiresAt: later })
    expect((await call(s, s.admin, 'PUT', connections(s, `/${id}/token`), { token: next })).status).toBe(200)
    await validateConnection(deps, s.org.id, id)
    await validateConnection(deps, s.org.id, id)
    expect((await notices(s, 'git.token_expiring')).filter((n) => n.payload.expiresAt === `${later}T23:59:59.999Z`).map((n) => n.dedupe_key)).toEqual([`git-token-expiring:${id}:14:${later}`, `git-token-expiring:${id}:14:${later}`])
  })

  test('the GitLab revokes the token: invalid, one git.token_invalid per owner and admin, audited; git-credentials then answers 409 (multi-host test)', async () => {
    const s = await setup()
    const { token, projectId } = aProject(s)
    const id = (await create(s, gitlabBody(token))).body.installation.id as string
    s.gitlab.revoke(token)
    const deps = withNotifier(s)
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    const row = await credentialRow(id)
    expect(row.state).toBe('invalid')
    expect(row.last_error).toBe('the token was refused (revoked, expired or wrong)')
    const told = await notices(s, 'git.token_invalid')
    expect(told.map((n) => n.user_id).sort()).toEqual([s.owner.userId, s.admin.userId].sort())
    expect(told[0]!.payload).toMatchObject({ installationId: id, host: 'gitlab.test', label: 'GitLab' })
    expect((await audits(s, 'git.connection.validation_failed')).map((a) => a.details)).toEqual([{ provider: 'gitlab', host: 'gitlab.test', reason: 'token_refused', operation: 'daily' }])
    // one made in the browser has its host as label, which another connection can have too: the account is named
    const other = aProject(s, undefined, { id: projectId + 1 })
    const { body } = await create(s, gitlabBody(other.token, { label: 'gitlab.test' }))
    s.gitlab.revoke(other.token)
    await validateConnection(deps, s.org.id, body.installation.id)
    const labels = (await notices(s, 'git.token_invalid')).filter((n) => n.payload.installationId === body.installation.id).map((n) => n.payload.label)
    expect(labels).toEqual([body.installation.accountLogin, body.installation.accountLogin])
    expect(labels[0]).not.toBe('gitlab.test')
    expect((await repoList(s))[0]).toMatchObject({ credentialState: 'invalid' })
    // a valid token again (rotated): valid, and an invalid one later is told again
    const next = newToken()
    s.gitlab.addToken(next, { kind: 'project', targetId: projectId, scopes: ['read_api', 'read_repository'] })
    expect((await call(s, s.admin, 'PUT', connections(s, `/${id}/token`), { token: next })).status).toBe(200)
    expect((await credentialRow(id)).state).toBe('valid')
    s.gitlab.revoke(next)
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'invalid', state: 'invalid' })
    expect((await notices(s, 'git.token_invalid')).filter((n) => n.payload.installationId === id)).toHaveLength(4)
  })

  test('the GitLab is down or answers 502: the connection stays valid with a last_error; nothing is told', async () => {
    const s = await setup()
    const { token } = aProject(s)
    const id = (await create(s, gitlabBody(token))).body.installation.id as string
    const deps = withNotifier(s)
    const before = await credentialRow(id)
    s.gitlab.set({ failWith: 502 })
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
    expect(await credentialRow(id)).toMatchObject({ state: 'valid', last_error: 'GitLab answered 502' })
    s.gitlab.set({ failWith: null })
    s.gitlab.stop()
    expect(await validateConnection(deps, s.org.id, id)).toEqual({ result: 'unreachable', state: 'valid' })
    const after = await credentialRow(id)
    expect(after).toMatchObject({ state: 'valid', last_error: 'host could not be reached' })
    expect(after.validated_at.getTime()).toBe(before.validated_at.getTime())
    expect(await notices(s, 'git.token_invalid')).toEqual([])
    expect(s.metrics.render()).toContain('git_token_validations_total{provider="gitlab",result="unreachable"} 2')
  })

  test('past token_expires_at: expired without calling the host; a generic server refusing the credentials: invalid', async () => {
    const s = await setup()
    const { token } = aProject(s, undefined, { expiresAt: new Date(w.clock.now + 86_400_000).toISOString().slice(0, 10) })
    const id = (await create(s, gitlabBody(token))).body.installation.id as string
    w.clock.now += 3 * 86_400_000
    const calls = s.gitlab.requests.length
    expect(await validateConnection(withNotifier(s), s.org.id, id)).toEqual({ result: 'expired', state: 'expired' })
    expect(s.gitlab.requests.length).toBe(calls)
    expect((await credentialRow(id)).state).toBe('expired')
    expect((await notices(s, 'git.token_invalid')).length).toBe(2)
    w.clock.now -= 3 * 86_400_000

    const g = aGenericServer(s)
    const gid = (await create(s, genericBody(g, ['https://git.test/team/app.git']))).body.installation.id as string
    expect(await validateConnection(withNotifier(s), s.org.id, gid)).toEqual({ result: 'valid', state: 'valid' })
    g.server.addRepository('team/app.git', { branches: { trunk: 'e'.repeat(40) }, head: 'trunk' })
    expect(await validateConnection(withNotifier(s), s.org.id, gid)).toEqual({ result: 'invalid', state: 'invalid' })
  })

  test('git.token.validate queues one validation per attached connection and day, and sets git_connections', async () => {
    const s = await setup()
    const { token } = aProject(s)
    await create(s, gitlabBody(token))
    const metrics = new MetricsRegistry()
    const registry = new JobRegistry()
    registerTokenValidateJobs(registry, () => s.gitTokens, metrics)
    const queued: Array<{ kind: string; dedupeKey?: string }> = []
    const ctx = { db: w.t.db, now: () => new Date(w.clock.now), log: capture.logger, queue: { enqueue: async (j: { kind: string; dedupeKey?: string }) => (queued.push(j), 'id') } }
    await registry.get('git.token.validate')!.handler({}, ctx as never)
    const all = (await w.t.admin`select count(*)::int as n from git_token_credentials c join git_installations i on i.id = c.installation_id where i.removed_at is null`) as Array<{ n: number }>
    expect(queued.length).toBe(all[0]!.n)
    expect(new Set(queued.map((q) => q.dedupeKey)).size).toBe(queued.length)
    expect(queued.every((q) => q.kind === 'git.token.validate_one' && q.dedupeKey!.endsWith(new Date(w.clock.now).toISOString().slice(0, 10)))).toBe(true)
    expect(metrics.render()).toMatch(/git_connections\{provider="gitlab",state="valid"\} [1-9]/)
    expect(registry.get('git.token.validate')!.schedule).toEqual({ everySeconds: 86_400 })
  })
})

describe('the tokens', () => {
  // last: every token of the file has been used by now
  test('no token value is in an answer, a log line, an audit row, a job payload or a pg_dump of the database', async () => {
    // the successful answers passed their routes' schemas on the way (call above)
    expect(schemaChecked).toBeGreaterThan(30)
    const all = [...new Set(tokens)]
    expect(all.length).toBeGreaterThan(10)
    const logs = [...capture.lines, ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e)))].join('\n')
    const auditText = JSON.stringify(await w.t.admin`select * from audit_events`)
    const jobText = JSON.stringify(await w.t.admin`select kind, payload, last_error from jobs`)
    const answers = seen.join('\n')
    const dump = Bun.spawnSync(['pg_dump', '--data-only', '--no-owner', w.t.url], { stdout: 'pipe', stderr: 'pipe' })
    expect(dump.exitCode).toBe(0)
    const dumpText = dump.stdout.toString()
    expect(dumpText).toContain('git_token_credentials')
    for (const t of all) {
      expect(answers.includes(t), 'an answer').toBe(false)
      expect(logs.includes(t), 'a log line').toBe(false)
      expect(auditText.includes(t), 'an audit row').toBe(false)
      expect(jobText.includes(t), 'a job payload').toBe(false)
      expect(dumpText.includes(t), 'the dump').toBe(false)
      // nor in base64 (bytea text in the dump is hex; JSON may hold base64)
      expect(dumpText.includes(Buffer.from(t).toString('hex')), 'the dump, as hex').toBe(false)
    }
  })
})
