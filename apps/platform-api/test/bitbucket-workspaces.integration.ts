/**
 * What a workspace gets for the repositories of a Bitbucket connection (RPO-4, #973), against PostgreSQL, the made-up Bitbucket
 * Cloud, the fake GitHub and the fake runner provider, driven like a runner (register, then `git-credentials` with its session
 * token on the internal listener):
 *
 * - the access token of a workspace, a project or a repository, with its last day and `authScheme: 'bearer'`: it clones and
 *   pushes at Bitbucket as the password of `x-token-auth`; one that may only read says so in its scopes, and Bitbucket
 *   refuses its push;
 * - the folder, the clone address and the credential's list agree;
 * - what gives no token names its reason, and the other connections of the workspace still get theirs: a token that is not
 *   valid or past its day, and the kill switch (`turned_off`); nobody is asked for either;
 * - two workspaces of Bitbucket share the host `bitbucket.org`: two entries, told apart by their base address;
 * - the runner's egress list holds Bitbucket's Git host and its REST host, and only for such a workspace;
 * - each delivery is audited with its provider and counted; no token is in a log, an audit row or a job.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { GitCredentialsResponse } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../src/modules/git/connections.ts'
import { workspaceTokenHosts } from '../src/modules/git/token-credentials.ts'
import { egressAllowList, registerWorkspaceEgressHosts, runnerEnvContext } from '../src/modules/runners/env.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST, type FakeBitbucketCloud, type FakeBitbucketWorkspace, type FakeTokenKind } from './fakes/fake-bitbucket-cloud.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'
import { githubConfigOf } from './helpers/github.ts'
import { testFixtures } from './helpers/github-world.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000

let w: OrgsWorld
let gh: FakeGitHub
let ctx: TwoOrgContext
let provider: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let bitbucket: FakeBitbucketCloud
let server: SourceServer
let metrics: ReturnType<typeof createHttpMetrics>
let removeHosts: () => void = () => {}
const captured = createCapturingLogger({ level: 'debug' })
const enabled = { on: true }
const handedOut = new Set<string>()
let n = 0
const A = () => ctx.orgA.id

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  ctx = await twoOrgs(w, 'bbw')
  const net = createFakeNetwork()
  bitbucket = createFakeBitbucketCloud({ now: () => w.clock.now })
  server = await serveSources([bitbucket], { now: () => w.clock.now })
  for (const host of [API_HOST, WEB_HOST]) net.route(host, { addresses: ['104.192.142.25'], port: server.port })
  const base = testConfig()
  const cfg: PlatformConfig = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  metrics = createHttpMetrics()
  provider = new FakeRunnerProvider({ registers: true })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => w.clock.now) },
  })
  const gitTokens: GitTokenDeps = {
    ...createGitTokenDeps({ db: w.t.db, config: testConfig(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: captured.logger, keys: w.deps.keys, registry: metrics.registry, now: () => w.clock.now, bitbucketEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  gitTokens.bitbucket.sleep = async (ms) => void (w.clock.now += ms)
  app = w.app({ config: { runners: cfg.runners }, deps: { runners, metrics, gitTokens } })
  // as main.ts registers it
  removeHosts = registerWorkspaceEgressHosts((orgId, workspaceId) => w.t.db.withOrg(orgId, (tx) => workspaceTokenHosts(tx, workspaceId)))
})
afterAll(async () => {
  removeHosts()
  provider?.close()
  await gh?.stop()
  await server?.stop()
  if (!w) return
  const texts = [...captured.lines, ...app.logs().map((e) => JSON.stringify(e))]
  for (const r of (await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>) texts.push(r.t)
  for (const r of (await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>) texts.push(r.t)
  await w.close()
  expect([...handedOut].filter((v) => texts.some((t) => t.includes(v)))).toEqual([])
  expect(handedOut.size).toBeGreaterThan(4)
})

interface Connected {
  id: string
  /** The workspace at Bitbucket. */
  account: string
  fake: FakeBitbucketWorkspace
  /** What the connection is for. */
  baseUrl: string
  token: string
  repos: Array<{ id: string; fullName: string }>
}

/** A workspace of Bitbucket with these repositories (project and name), connected with an access token of the workspace, of the first one's project, or of the first one. */
async function connect(o: { account?: string; by?: FakeTokenKind; repos?: Array<[string, string]>; expiresAt?: string; scopes?: string[] } = {}): Promise<Connected> {
  const account = o.account ?? `contoso-${++n}`
  const fake = bitbucket.workspace(account)
  const repos = o.repos ?? [['SHOP', 'web.shop']]
  for (const [project, name] of repos) fake.repository(name, { project }).write('main', { 'README.md': `# ${name}\n` })
  const [project, name] = repos[0]!
  const by = o.by ?? 'workspace'
  const target = by === 'repository' ? `${account}/${name}` : by === 'project' ? `${account}/${project}` : account
  const token = `ATCTT3xFfGN0${randomBytes(18).toString('base64url')}`
  bitbucket.token(token, { kind: by, target, scopes: o.scopes ?? ['repository:write', 'pullrequest:write'] })
  const address = by === 'repository' ? `https://bitbucket.org/${account}/${name}` : by === 'project' ? `https://bitbucket.org/${account}/workspace/projects/${project}` : `https://bitbucket.org/${account}`
  // an organisation connects ten an hour at most (`git-connections`)
  w.clock.now += 7 * 60_000
  const a = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/git/connections`, { provider: 'bitbucket', baseUrl: address, label: account, token, ...(o.expiresAt ? { expiresAt: o.expiresAt } : {}) }, { 'Idempotency-Key': randomUUID() })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return { id: a.body.installation.id, account, fake, baseUrl: `https://bitbucket.org/${account}`, token, repos: a.body.repositories.map((r: { id: string; fullName: string }) => ({ id: r.id, fullName: r.fullName })) }
}

let github: { id: string; fullName: string } | null = null
/** A repository of the fake GitHub's installation 42, as rows. */
async function githubRepository(): Promise<{ id: string; fullName: string }> {
  if (github) return github
  const [inst, id, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  const granted = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${inst}, ${A()}, 'github', '42', 'octo-org', 'Organization', 'selected', ${granted}::jsonb, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A()}, ${inst}, 'github', '50001', 'octo-org/alpha', 'main', true, ${`${gh.webUrl}/octo-org/alpha`}, ${`${gh.webUrl}/octo-org/alpha.git`}, ${now})`
  return (github = { id, fullName: 'octo-org/alpha' })
}

async function rc(route: string, token: string, body?: unknown): Promise<Answer> {
  const res = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : {}, text, headers: res.headers }
}

interface Entry { provider: string; host: string; username: string; token: string; expiresAt: string | null; repositories: string[]; baseUrl?: string; scopes?: string[]; authScheme?: string }
interface Missing { provider: string; host: string; repositories: string[]; reason: string; message: string }
interface Running { id: string; session: string; instanceId: string; repositories: Array<{ provider?: string; fullName: string; mountPath: string; cloneUrl: string }> }

/** A workspace with these repositories, its runner registered. */
async function running(repositoryIds: string[]): Promise<Running> {
  const res = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: `bbw-${++n}`, repositoryIds })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await runners.reconciler!.reconcileOne(A(), id)
    if (provider.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(A(), id)
  const reg = await rc('register', provider.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  const [inst] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} and stopped_at is null`) as Array<{ id: string }>
  const session = reg.body.sessionToken as string
  const ws = await app.request('/internal/v1/runner/workspace', { listener: 'internal', method: 'GET', headers: { authorization: `Bearer ${session}` } })
  if (ws.status !== 200) throw new Error(`workspace answered ${ws.status}`)
  return { id, session, instanceId: inst!.id, repositories: ((await ws.json()) as { repositories: Running['repositories'] }).repositories }
}

async function credentials(r: Running, body?: unknown): Promise<{ credentials: Entry[]; unavailable: Missing[] }> {
  const res = await rc('git-credentials', r.session, body)
  if (res.status !== 200) throw new Error(`git-credentials answered ${res.status} ${res.text}`)
  GitCredentialsResponse.parse(res.body)
  for (const c of res.body.credentials as Entry[]) handedOut.add(c.token)
  return { credentials: res.body.credentials, unavailable: res.body.unavailable ?? [] }
}
const issued = async (r: Running) =>
  ((await w.t.admin`select details from audit_events where org_id = ${A()} and action = 'git.token.issued' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((x) => x.details).filter((d) => d.runner_instance_id === r.instanceId)

/** What Git asks before a clone or a push, with the credential's user name and token. */
async function gitAsks(service: 'git-upload-pack' | 'git-receive-pack', cloneUrl: string, c: Entry): Promise<number> {
  const url = new URL(cloneUrl)
  const res = await fetch(`${server.url}${url.pathname}/info/refs?service=${service}`, { headers: { 'x-fake-host': url.host, authorization: `Basic ${Buffer.from(`${c.username}:${c.token}`).toString('base64')}` } })
  await res.arrayBuffer()
  return res.status
}

describe('git-credentials for Bitbucket', () => {
  test("a workspace's token with its last day, for the repositories of the workspace only; it clones and pushes", async () => {
    const ends = new Date(w.clock.now + 30 * DAY).toISOString()
    const c = await connect({ repos: [['SHOP', 'web.shop'], ['SHOP', 'not-in-the-workspace'], ['OPS', 'api']], expiresAt: ends })
    const [web, api] = [c.repos.find((r) => r.fullName.endsWith('web.shop'))!, c.repos.find((r) => r.fullName.endsWith('api'))!]
    const r = await running([web.id, api.id])
    expect(r.repositories.map((x) => [x.provider, x.fullName, x.mountPath, x.cloneUrl])).toEqual([
      ['bitbucket', `${c.account}/web.shop`, `/data/workspace/${c.account}/web.shop`, `https://bitbucket.org/${c.account}/web.shop.git`],
      ['bitbucket', `${c.account}/api`, `/data/workspace/${c.account}/api`, `https://bitbucket.org/${c.account}/api.git`],
    ])
    const got = await credentials(r)
    expect(got.unavailable).toEqual([])
    expect(got.credentials).toEqual([{
      provider: 'bitbucket',
      host: 'bitbucket.org',
      username: 'x-token-auth',
      token: c.token,
      expiresAt: ends,
      repositories: [`${c.account}/api`, `${c.account}/web.shop`],
      baseUrl: c.baseUrl,
      scopes: got.credentials[0]!.scopes!,
      authScheme: 'bearer',
    }])
    for (const repo of r.repositories) for (const service of ['git-upload-pack', 'git-receive-pack'] as const) expect([repo.fullName, service, await gitAsks(service, repo.cloneUrl, got.credentials[0]!)]).toEqual([repo.fullName, service, 200])
    expect(await issued(r)).toEqual([{ provider: 'bitbucket', external_id: c.id, repositories: 2, permission_set: 'runner', purpose: 'runner', cached: false, runner_instance_id: r.instanceId, host: 'bitbucket.org' }])
    expect(metrics.registry.render()).toContain('git_credentials_issued_total{provider="bitbucket"} 1')
  })

  test('the token of a project and that of one repository: for the same address of the workspace; without a day it has no end', async () => {
    for (const by of ['project', 'repository'] as const) {
      const c = await connect({ by, repos: [['SHOP', 'web'], ['OPS', 'infrastructure']] })
      expect(c.repos.map((x) => x.fullName)).toEqual([`${c.account}/web`])
      const r = await running([c.repos[0]!.id])
      const { credentials: [entry], unavailable } = await credentials(r)
      expect(unavailable).toEqual([])
      expect([by, entry!.token === c.token, entry!.expiresAt, entry!.repositories]).toEqual([by, true, null, [`${c.account}/web`]])
      expect(await gitAsks('git-receive-pack', r.repositories[0]!.cloneUrl, entry!)).toBe(200)
      expect(await gitAsks('git-upload-pack', `https://bitbucket.org/${c.account}/infrastructure.git`, entry!)).toBe(404)
    }
  })

  test('one that may only read: its scopes say so, it clones, and Bitbucket refuses its push', async () => {
    const c = await connect({ scopes: ['repository'] })
    const r = await running([c.repos[0]!.id])
    const { credentials: [entry] } = await credentials(r)
    expect(entry!.scopes).toEqual(['repository'])
    expect([await gitAsks('git-upload-pack', r.repositories[0]!.cloneUrl, entry!), await gitAsks('git-receive-pack', r.repositories[0]!.cloneUrl, entry!)]).toEqual([200, 403])
  })

  test('two workspaces of Bitbucket and one GitHub repository: three entries, told apart by their base address; a subset names only its connection', async () => {
    const g = await githubRepository()
    const [one, two] = [await connect(), await connect({ by: 'repository' })]
    const r = await running([g.id, one.repos[0]!.id, two.repos[0]!.id])
    const all = await credentials(r)
    expect(all.unavailable).toEqual([])
    const base = (c: Connected) => all.credentials.find((x) => x.repositories.includes(c.repos[0]!.fullName))!.baseUrl!
    expect(new Set([base(one), base(two)]).size).toBe(2)
    for (const c of [one, two]) expect(base(c).startsWith(c.baseUrl)).toBe(true)
    expect(all.credentials.map((c) => c.provider).sort()).toEqual(['bitbucket', 'bitbucket', 'github'])
    const subset = await credentials(r, { repositoryIds: [two.repos[0]!.id] })
    expect(subset.credentials.map((c) => c.repositories)).toEqual([[two.repos[0]!.fullName]])
    const other = await connect()
    expect((await rc('git-credentials', r.session, { repositoryIds: [other.repos[0]!.id] })).status).toBe(403)
    expect((await issued(r)).map((d) => d.provider).sort()).toEqual(['bitbucket', 'bitbucket', 'bitbucket', 'github'])
  })
})

describe('no token, and why', () => {
  const missing = (c: Connected, reason: string, message: string): Missing => ({ provider: 'bitbucket', host: 'bitbucket.org', repositories: [c.repos[0]!.fullName], reason, message })

  test('a token that is not valid, or past its day, is not handed out: the owner or admin must replace it, and the other connection still gets its token', async () => {
    const good = await connect()
    for (const change of ['invalid', 'expired', 'past'] as const) {
      const bad = await connect()
      if (change === 'past') await w.t.admin`update git_token_credentials set token_expires_at = ${new Date(w.clock.now - 1000)} where installation_id = ${bad.id}`
      else await w.t.admin`update git_token_credentials set state = ${change} where installation_id = ${bad.id}`
      const r = await running([good.repos[0]!.id, bad.repos[0]!.id])
      const got = await credentials(r)
      expect([change, got.unavailable]).toEqual([change, [missing(bad, 'credential_invalid', 'The access token of the Git connection to bitbucket.org is not valid: an owner or admin must replace it.')]])
      expect(got.credentials.map((c) => c.token === good.token)).toEqual([true])
      expect(await issued(r)).toHaveLength(1)
    }
  })

  test('the switch is off: said, nobody is asked; on again: as before', async () => {
    const [c, g] = [await connect(), await githubRepository()]
    const r = await running([g.id, c.repos[0]!.id])
    enabled.on = false
    server.forget()
    try {
      const got = await credentials(r)
      expect(got.unavailable).toEqual([missing(c, 'turned_off', 'Bitbucket is turned off for now.')])
      expect(got.credentials.map((x) => x.provider)).toEqual(['github'])
      expect(server.requests).toBe(0)
    } finally {
      enabled.on = true
    }
    expect((await credentials(r)).credentials.map((x) => x.provider).sort()).toEqual(['bitbucket', 'github'])
  })
})

test("a folder that would hold a GitHub repository's goes under the host", async () => {
  const g = await githubRepository()
  const [owner, name] = g.fullName.split('/') as [string, string]
  const c = await connect({ account: owner, repos: [['SHOP', name]] })
  const r = await running([g.id, c.repos[0]!.id])
  expect(r.repositories.map((x) => x.mountPath)).toEqual([`/data/workspace/${owner}/${name}`, `/data/workspace/bitbucket.org/${owner}/${name}`])
})

test("the runner's egress list holds Bitbucket's two hosts for a workspace with such a repository, and for no other", async () => {
  const [c, g] = [await connect(), await githubRepository()]
  const hosts = async (r: Running) => {
    const [ws] = (await w.t.admin`select * from workspaces where id = ${r.id}`) as Array<Record<string, any>>
    const context = await w.t.db.withOrg(A(), (tx) => runnerEnvContext(tx, { id: ws!.id, orgId: ws!.org_id, kind: ws!.kind, timeZone: ws!.time_zone } as never, r.instanceId))
    return { own: [...context.workspaceEgressHosts].sort(), all: egressAllowList(context) }
  }
  const withBitbucket = await hosts(await running([c.repos[0]!.id]))
  expect(withBitbucket.own).toEqual(['api.bitbucket.org', 'bitbucket.org'])
  for (const host of withBitbucket.own) expect(withBitbucket.all).toContain(host)
  for (const host of ['*.bitbucket.org', 'id.atlassian.com', 'api.atlassian.com']) expect(withBitbucket.all).not.toContain(host)
  const without = await hosts(await running([g.id]))
  for (const host of withBitbucket.own) expect(without.all).not.toContain(host)
})
