/**
 * What a workspace gets for the repositories of an Azure DevOps connection (RPO-3.3, #972), against PostgreSQL, the
 * made-up Azure DevOps and Microsoft Entra ID, the fake GitHub and the fake runner provider, driven like a runner
 * (register, then `git-credentials` with its session token on the internal listener):
 *
 * - a service principal's connection hands out the access token Entra gave (its end, `authScheme: 'bearer'`), which clones
 *   and pushes at Azure DevOps, is used again until shortly before its end, and never the client secret; a connection with
 *   a personal access token hands out that one (`basic`), with its last day;
 * - names with spaces, umlauts and `&`: the folder, the clone address and the credential's list agree;
 * - what gives no token names its reason, and the other connections of the workspace still get theirs: a credential that is
 *   not valid (no host is asked), one Microsoft refuses (the daily check records it, not this), Entra not answering
 *   (`unreachable`: the next ask works) and the kill switch (`turned_off`);
 * - two organisations of Azure DevOps share the host `dev.azure.com`: two entries, told apart by their base address;
 * - the runner's egress list holds `dev.azure.com` and none of the hosts only this service asks;
 * - each delivery is audited with its provider and counted; no token or secret is in a log, an audit row or a job.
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
import { createFakeAzureDevOps, DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST, type FakeAzureDevOps, type FakeAzureOrganisation } from './fakes/fake-azure-devops.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'
import { githubConfigOf } from './helpers/github.ts'
import { testFixtures } from './helpers/github-world.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000
const PROJECT = 'Rückgaben & Zahlung'

let w: OrgsWorld
let gh: FakeGitHub
let ctx: TwoOrgContext
let provider: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let azure: FakeAzureDevOps
let server: SourceServer
let metrics: ReturnType<typeof createHttpMetrics>
let removeHosts: () => void = () => {}
const captured = createCapturingLogger({ level: 'debug' })
const enabled = { on: true }
/** Client secrets and personal tokens: only the latter are ever handed out. */
const clientSecrets: string[] = []
const handedOut = new Set<string>()
let n = 0
const A = () => ctx.orgA.id

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  ctx = await twoOrgs(w, 'azw')
  const net = createFakeNetwork()
  azure = createFakeAzureDevOps({ now: () => w.clock.now })
  server = await serveSources([azure], { now: () => w.clock.now })
  for (const host of [DEVOPS_HOST, ENTITLEMENTS_HOST, LOGIN_HOST]) net.route(host, { addresses: ['13.107.42.20'], port: server.port })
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
    ...createGitTokenDeps({ db: w.t.db, config: testConfig(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: captured.logger, keys: w.deps.keys, registry: metrics.registry, now: () => w.clock.now, azureEnabled: () => enabled.on }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  gitTokens.azure.sleep = async (ms) => void (w.clock.now += ms)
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
  expect([...handedOut, ...clientSecrets].filter((v) => texts.some((t) => t.includes(v)))).toEqual([])
  expect(handedOut.size).toBeGreaterThan(4)
  // the secret of a service principal never leaves this service
  expect(clientSecrets.filter((s) => handedOut.has(s))).toEqual([])
  expect(clientSecrets.length).toBeGreaterThan(3)
})

interface Connected {
  id: string
  /** The organisation at Azure DevOps. */
  account: string
  fake: FakeAzureOrganisation
  clientId: string | null
  repos: Array<{ id: string; fullName: string }>
}

/** An organisation of Azure DevOps with these repositories, connected by a service principal or a personal access token. */
async function connect(o: { account?: string; by?: 'principal' | 'token'; repos?: Array<[string, string]>; expiresAt?: string } = {}): Promise<Connected> {
  const account = o.account ?? `contoso-${++n}`
  const fake = azure.organisation(account)
  const repos = o.repos ?? [[PROJECT, 'Web Shop']]
  for (const project of new Set(repos.map(([p]) => p))) fake.project(project)
  for (const [project, name] of repos) fake.repository(project, name).write('main', { 'README.md': `# ${name}\n` })
  const projects = Object.fromEntries(repos.map(([p]) => [p, 'contributor' as const]))
  let signIn: Record<string, unknown>
  let clientId: string | null = null
  if (o.by === 'token') {
    const token = `made-up-${randomBytes(18).toString('base64url')}`
    fake.user('nexgile@contoso.test', { projects })
    fake.token(token, { person: 'nexgile@contoso.test' })
    signIn = { method: 'token', token, ...(o.expiresAt ? { expiresAt: o.expiresAt } : {}) }
  } else {
    clientId = randomUUID()
    const secret = `client-secret-${randomBytes(18).toString('base64url')}`
    clientSecrets.push(secret)
    azure.app({ clientId, secret })
    fake.user(clientId, { projects })
    signIn = { method: 'client_secret', tenant: azure.tenantName, clientId, secret }
  }
  // an organisation connects ten an hour at most (`git-connections`): eight here, so that no hour of the clock holds more
  w.clock.now += 8 * 60_000
  const a = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/git/connections`, { provider: 'azure_devops', baseUrl: `https://dev.azure.com/${account}`, label: account, signIn }, { 'Idempotency-Key': randomUUID() })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return { id: a.body.installation.id, account, fake, clientId, repos: a.body.repositories.map((r: { id: string; fullName: string }) => ({ id: r.id, fullName: r.fullName })) }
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
  const res = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: `azw-${++n}`, repositoryIds })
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

describe('git-credentials for Azure DevOps', () => {
  test("a service principal: Entra's access token with its end, for the repositories of the workspace only; it clones and pushes, and the client secret stays here", async () => {
    const c = await connect({ repos: [[PROJECT, 'Web Shop'], [PROJECT, 'Not in the workspace'], ['Shop', 'api']] })
    const [web, api] = [c.repos.find((r) => r.fullName.endsWith('Web Shop'))!, c.repos.find((r) => r.fullName.endsWith('api'))!]
    const r = await running([web.id, api.id])
    expect(r.repositories.map((x) => [x.provider, x.fullName, x.mountPath, x.cloneUrl])).toEqual([
      ['azure_devops', `${c.account}/${PROJECT}/Web Shop`, `/data/workspace/${c.account}/${PROJECT}/Web Shop`, `https://dev.azure.com/${c.account}/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop`],
      ['azure_devops', `${c.account}/Shop/api`, `/data/workspace/${c.account}/Shop/api`, `https://dev.azure.com/${c.account}/Shop/_git/api`],
    ])
    const got = await credentials(r)
    expect(got.unavailable).toEqual([])
    expect(got.credentials).toHaveLength(1)
    const entry = got.credentials[0]!
    expect({ ...entry, token: '', expiresAt: '' }).toEqual({
      provider: 'azure_devops',
      host: 'dev.azure.com',
      username: entry.username,
      token: '',
      expiresAt: '',
      repositories: [`${c.account}/${PROJECT}/Web Shop`, `${c.account}/Shop/api`].sort(),
      baseUrl: `https://dev.azure.com/${c.account}`,
      scopes: entry.scopes,
      authScheme: 'bearer',
    })
    const lasts = Date.parse(entry.expiresAt!) - w.clock.now
    expect(lasts).toBeGreaterThan(5 * 60_000)
    expect(lasts).toBeLessThanOrEqual(3600_000)
    for (const repo of r.repositories) for (const service of ['git-upload-pack', 'git-receive-pack'] as const) expect([repo.fullName, service, await gitAsks(service, repo.cloneUrl, entry)]).toEqual([repo.fullName, service, 200])
    expect(await issued(r)).toEqual([{ provider: 'azure_devops', external_id: c.id, repositories: 2, permission_set: 'runner', purpose: 'runner', cached: false, runner_instance_id: r.instanceId, host: 'dev.azure.com' }])
    expect(metrics.registry.render()).toContain('git_credentials_issued_total{provider="azure_devops"} 1')
  })

  test('the token is asked for once and used again until five minutes before its end, then there is a new one', async () => {
    const c = await connect()
    const r = await running([c.repos[0]!.id])
    const first = (await credentials(r)).credentials[0]!
    const before = azure.tokensGiven
    w.clock.now += 20 * 60_000
    const again = (await credentials(r)).credentials[0]!
    expect([again.token === first.token, again.expiresAt, azure.tokensGiven]).toEqual([true, first.expiresAt, before])
    w.clock.now = Date.parse(first.expiresAt!) - 4 * 60_000
    const fresh = (await credentials(r)).credentials[0]!
    expect([fresh.token === first.token, azure.tokensGiven]).toEqual([false, before + 1])
    expect(Date.parse(fresh.expiresAt!)).toBeGreaterThan(Date.parse(first.expiresAt!))
    expect(await gitAsks('git-upload-pack', r.repositories[0]!.cloneUrl, fresh)).toBe(200)
  })

  test('a personal access token: that one, sent as a password, with its last day; without a day it has no end', async () => {
    const ends = new Date(w.clock.now + 30 * DAY).toISOString()
    for (const expiresAt of [ends, undefined]) {
      const c = await connect({ by: 'token', ...(expiresAt ? { expiresAt } : {}) })
      const r = await running([c.repos[0]!.id])
      const given = azure.tokensGiven
      const { credentials: [entry], unavailable } = await credentials(r)
      expect(unavailable).toEqual([])
      expect([entry!.provider, entry!.authScheme, entry!.expiresAt, entry!.token.startsWith('made-up-')]).toEqual(['azure_devops', 'basic', expiresAt ?? null, true])
      expect(await gitAsks('git-receive-pack', r.repositories[0]!.cloneUrl, entry!)).toBe(200)
      expect(azure.tokensGiven).toBe(given)
    }
  })

  test('two organisations of Azure DevOps and one GitHub repository: three entries, told apart by their base address; a subset names only its connection', async () => {
    const g = await githubRepository()
    const [one, two] = [await connect(), await connect({ by: 'token' })]
    const r = await running([g.id, one.repos[0]!.id, two.repos[0]!.id])
    const all = await credentials(r)
    expect(all.unavailable).toEqual([])
    expect(all.credentials.map((c) => [c.provider, c.baseUrl ?? null, c.repositories]).sort()).toEqual([
      ['azure_devops', `https://dev.azure.com/${one.account}`, [one.repos[0]!.fullName]],
      ['azure_devops', `https://dev.azure.com/${two.account}`, [two.repos[0]!.fullName]],
      ['github', null, [g.fullName]],
    ].sort() as never)
    const subset = await credentials(r, { repositoryIds: [two.repos[0]!.id] })
    expect(subset.credentials.map((c) => c.repositories)).toEqual([[two.repos[0]!.fullName]])
    const other = await connect()
    expect((await rc('git-credentials', r.session, { repositoryIds: [other.repos[0]!.id] })).status).toBe(403)
    expect((await issued(r)).map((d) => d.provider).sort()).toEqual(['azure_devops', 'azure_devops', 'azure_devops', 'github'])
  })
})

describe('no token, and why', () => {
  const missing = (c: Connected, reason: string, message: string): Missing => ({ provider: 'azure_devops', host: 'dev.azure.com', repositories: [c.repos[0]!.fullName], reason, message })

  test('a credential that is not valid, or past its day, is not asked for: the owner or admin must replace it, and the other connection still gets its token', async () => {
    const good = await connect()
    for (const change of ['invalid', 'expired', 'past'] as const) {
      const bad = await connect()
      if (change === 'past') await w.t.admin`update git_token_credentials set token_expires_at = ${new Date(w.clock.now - 1000)} where installation_id = ${bad.id}`
      else await w.t.admin`update git_token_credentials set state = ${change} where installation_id = ${bad.id}`
      const r = await running([good.repos[0]!.id, bad.repos[0]!.id])
      const got = await credentials(r)
      expect([change, got.unavailable]).toEqual([change, [missing(bad, 'credential_invalid', 'The access token of the Git connection to dev.azure.com is not valid: an owner or admin must replace it.')]])
      expect(got.credentials.map((c) => c.baseUrl)).toEqual([`https://dev.azure.com/${good.account}`])
      expect(await issued(r)).toHaveLength(1)
    }
  })

  test('Microsoft refuses the sign-in: said with what to do and the state is left to the daily check', async () => {
    const c = await connect()
    const g = await githubRepository()
    const r = await running([g.id, c.repos[0]!.id])
    // the token it still has works to its end; after that Microsoft does not know the application
    w.clock.now += 3600_000
    azure.removeApp(c.clientId!)
    const got = await credentials(r)
    expect(got.unavailable).toEqual([missing(c, 'credential_invalid', `Azure DevOps did not take the sign-in of the connection to dev.azure.com/${c.account}: an owner or admin must replace it.`)])
    expect(got.credentials.map((x) => x.provider)).toEqual(['github'])
    expect(((await w.t.admin`select state from git_token_credentials where installation_id = ${c.id}`) as Array<{ state: string }>)[0]!.state).toBe('valid')
  })

  test('Microsoft Entra ID does not answer: this connection says so, the others are served, and the next ask works', async () => {
    const [c, other] = [await connect(), await connect({ by: 'token' })]
    const r = await running([c.repos[0]!.id, other.repos[0]!.id])
    w.clock.now += 3600_000
    const stop = server.fail({ host: LOGIN_HOST, times: Infinity }, { kind: 'cut' })
    const got = await credentials(r)
    expect(got.unavailable).toEqual([missing(c, 'unreachable', 'Microsoft Entra ID did not answer the sign-in of the Azure DevOps connection. Try again in a minute.')])
    expect(got.credentials.map((x) => x.baseUrl)).toEqual([`https://dev.azure.com/${other.account}`])
    stop()
    expect((await credentials(r)).unavailable).toEqual([])
  })

  test('the switch is off: said, nobody is asked; on again: as before', async () => {
    const [c, g] = [await connect({ by: 'token' }), await githubRepository()]
    const r = await running([g.id, c.repos[0]!.id])
    enabled.on = false
    server.forget()
    try {
      const got = await credentials(r)
      expect(got.unavailable).toEqual([missing(c, 'turned_off', 'Azure DevOps is turned off for now.')])
      expect(got.credentials.map((x) => x.provider)).toEqual(['github'])
      expect(server.requests).toBe(0)
    } finally {
      enabled.on = true
    }
    expect((await credentials(r)).credentials.map((x) => x.provider).sort()).toEqual(['azure_devops', 'github'])
  })
})

test("a folder that would hold a GitHub repository's goes under the host", async () => {
  const g = await githubRepository()
  const [owner, name] = g.fullName.split('/') as [string, string]
  const c = await connect({ account: owner, by: 'token', repos: [[name, 'web']] })
  const r = await running([g.id, c.repos[0]!.id])
  expect(r.repositories.map((x) => x.mountPath)).toEqual([`/data/workspace/${owner}/${name}`, `/data/workspace/dev.azure.com/${owner}/${name}/web`])
})

test("the runner's egress list holds dev.azure.com for a workspace with such a repository, and none of the hosts only this service asks", async () => {
  const [c, g] = [await connect(), await githubRepository()]
  const hosts = async (r: Running) => {
    const [ws] = (await w.t.admin`select * from workspaces where id = ${r.id}`) as Array<Record<string, any>>
    const context = await w.t.db.withOrg(A(), (tx) => runnerEnvContext(tx, { id: ws!.id, orgId: ws!.org_id, kind: ws!.kind, timeZone: ws!.time_zone } as never, r.instanceId))
    return { own: [...context.workspaceEgressHosts], all: egressAllowList(context) }
  }
  const withAzure = await hosts(await running([c.repos[0]!.id]))
  expect(withAzure.own).toEqual(['dev.azure.com'])
  expect(withAzure.all).toContain('dev.azure.com')
  for (const host of ['login.microsoftonline.com', 'vsaex.dev.azure.com', 'app.vssps.visualstudio.com', '*.dev.azure.com', '*.visualstudio.com']) expect(withAzure.all).not.toContain(host)
  const without = await hosts(await running([g.id]))
  expect(without.all).not.toContain('dev.azure.com')
})
