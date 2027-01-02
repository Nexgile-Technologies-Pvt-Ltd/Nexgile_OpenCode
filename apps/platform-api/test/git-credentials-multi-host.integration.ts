/**
 * PLT-15's `git-credentials` with GitLab and generic connections beside GitHub (PLT-06 step 8), against PostgreSQL,
 * the fake GitHub and the fake runner provider, driven like a runner (register, then `git-credentials` with its session
 * token on the internal listener):
 *
 * - a workspace with one GitLab and one GitHub repository gets two entries, each listing only that workspace's
 *   repositories on its host; one with GitHub repositories only gets no GitLab entry; each delivery is audited
 *   `git.token.issued` with the provider (and the host for GitLab) and counted in `git_credentials_issued_total`;
 * - a connection whose token is invalid, expired or past `token_expires_at` is listed in `unavailable` with PLT-06's
 *   message, and the other entries (GitHub's) are still handed out (RUN-19);
 * - `register` names GitLab subgroup projects with their provider, at `/data/workspace/<path>`, or under their host when
 *   that folder would clash with a GitHub repository's (RUN-19);
 * - the heartbeat's `gitTokensVersion` is another one when a token is replaced or works no more;
 * - a subset of repositories names only its connections; another workspace's GitLab repository is 403;
 * - the runner's egress allow-list (PLT-07's `registerWorkspaceEgressHosts`) holds the hosts of the workspace's
 *   GitLab and generic connections and no other organisation's;
 * - no token handed out is in a log line, an audit row or a job payload.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { encryptToken, insertCredential, replaceToken } from '../src/modules/git/token-store.ts'
import { workspaceTokenHosts } from '../src/modules/git/token-credentials.ts'
import { registerWorkspaceEgressHosts, runnerEnvContext, egressAllowList } from '../src/modules/runners/env.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { githubConfigOf } from './helpers/github.ts'
import { testFixtures } from './helpers/github-world.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let gh: FakeGitHub
let ctx: TwoOrgContext
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let cfg: PlatformConfig
let metrics: ReturnType<typeof createHttpMetrics>
const captured = createCapturingLogger({ env: 'test', version: 'test' })
const handedOut = new Set<string>()
let n = 0
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
let removeHosts: () => void = () => {}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  ctx = await twoOrgs(w, 'mh')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider({ registers: true })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => w.clock.now) },
  })
  app = w.app({ config: { runners: cfg.runners }, deps: { runners, metrics } })
  // as main.ts registers it
  removeHosts = registerWorkspaceEgressHosts((orgId, workspaceId) => w.t.db.withOrg(orgId, (tx) => workspaceTokenHosts(tx, workspaceId)))
})
afterAll(async () => {
  removeHosts()
  fake?.close()
  await gh?.stop()
  if (w) {
    const texts = [...captured.lines, ...app.logs().map((e) => JSON.stringify(e))]
    for (const r of (await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>) texts.push(r.t)
    for (const r of (await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>) texts.push(r.t)
    await w.close()
    expect([...handedOut].filter((v) => texts.some((t) => t.includes(v)))).toEqual([])
    expect(handedOut.size).toBeGreaterThan(3)
  }
})

/** The fake GitHub's installation 42 (`octo-org`) for A, or 43 (`octo-hidden`) for B, as rows. */
const attached = new Map<string, { ids: string[]; names: string[] }>()
async function githubRepos(orgId: string): Promise<{ ids: string[]; names: string[] }> {
  const known = attached.get(orgId)
  if (known) return known
  const [external, account, repos] =
    orgId === A() ? (['42', 'octo-org', [['octo-org/alpha', 50_001], ['octo-org/beta', 50_002]]] as const) : (['43', 'octo-hidden', [['octo-hidden/secret', 50_101]]] as const)
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const granted = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${external}, ${account}, 'Organization', 'selected', ${granted}::jsonb, ${now}, ${now})`
  const out = { ids: [] as string[], names: [] as string[] }
  for (const [fullName, externalId] of repos) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${orgId}, ${inst}, 'github', ${String(externalId)}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
    out.ids.push(id)
    out.names.push(fullName)
  }
  attached.set(orgId, out)
  return out
}

interface Connection {
  id: string
  host: string
  token: string
  expiresAt: Date | null
  repoIds: string[]
  names: string[]
}

/** A GitLab (or generic) connection of the organisation with its token encrypted as the create route stores it. */
async function connection(orgId: string, o: { provider?: 'gitlab' | 'generic'; host?: string; repos?: number; state?: 'valid' | 'invalid' | 'expired'; expiresAt?: Date | null; names?: string[] } = {}): Promise<Connection> {
  const k = ++n
  const id = Bun.randomUUIDv7()
  const provider = o.provider ?? 'gitlab'
  const host = o.host ?? `gitlab-${k}.test`
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  const now = new Date(w.clock.now)
  const expiresAt = o.expiresAt === undefined ? new Date(w.clock.now + 200 * 86_400_000) : o.expiresAt
  const out: Connection = { id, host, token, expiresAt, repoIds: [], names: [] }
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${id}, ${orgId}, ${provider}, ${id}, ${`team-${k}`}, ${provider === 'gitlab' ? 'group' : 'server'}, 'selected', ${'{}'}::jsonb, ${now}, ${now})`
  await w.t.db.withOrg(orgId, async (tx) => {
    await insertCredential(tx, {
      installationId: id,
      baseUrl: `https://${host}`,
      host,
      username: provider === 'gitlab' ? 'nexgile' : 'ci-bot',
      label: `Connection ${k}`,
      tokenEncrypted: await encryptToken(tx, (t, c, p) => w.deps.keys.encryptForOrg(t, c, p), id, token),
      scopes: ['read_api', 'read_repository', 'write_repository'],
      canPush: true,
      targetId: provider === 'gitlab' ? 900 + k : null,
      tokenExpiresAt: expiresAt,
      validatedAt: now,
    })
  })
  if (o.state && o.state !== 'valid') await w.t.admin`update git_token_credentials set state = ${o.state} where installation_id = ${id}`
  for (let i = 0; i < (o.names?.length ?? o.repos ?? 1); i++) {
    const repoId = Bun.randomUUIDv7()
    const fullName = o.names?.[i] ?? `team-${k}/repo-${i}`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repoId}, ${orgId}, ${id}, ${provider}, ${`${700 + i}@${id}`}, ${fullName}, 'main', true, ${`https://${host}/${fullName}`}, ${`https://${host}/${fullName}.git`}, ${now})`
    out.repoIds.push(repoId)
    out.names.push(fullName)
  }
  return out
}

async function rc(route: string, token: string, body?: unknown): Promise<Answer> {
  const res = await app.request(`/internal/v1/runner/${route}`, {
    listener: 'internal',
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : {}, text, headers: res.headers }
}

/** A workspace with these repositories, its runner registered: the session token a runner would hold. */
async function running(orgId: string, repositoryIds: string[], who: Person = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner): Promise<{ id: string; session: string; instanceId: string }> {
  const res = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `mh-${++n}`, repositoryIds })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await runners.reconciler!.reconcileOne(orgId, id)
    if (fake.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(orgId, id)
  const reg = await rc('register', fake.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') break
    w.clock.now += 1000
  }
  const [inst] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} and stopped_at is null`) as Array<{ id: string }>
  return { id, session: reg.body.sessionToken as string, instanceId: inst!.id }
}

const issued = async (orgId: string, instanceId: string) =>
  ((await w.t.admin`select details from audit_events where org_id = ${orgId} and action = 'git.token.issued' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>)
    .map((r) => r.details)
    .filter((d) => d.runner_instance_id === instanceId)

/** What the heartbeat says of the workspace's Git tokens. */
const beat = async (session: string) => {
  const answer = await rc('heartbeat', session, { state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 1, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: '1.4.0-test' })
  expect(answer.status).toBe(200)
  return answer.body.gitTokensVersion as string | undefined
}

describe('git-credentials with GitLab and generic connections', () => {
  test('one GitLab and one GitHub repository: two entries, each with only the workspace repositories of its host; both audited with the provider', async () => {
    const g = await githubRepos(A())
    const c = await connection(A(), { repos: 2 })
    const r = await running(A(), [g.ids[0]!, c.repoIds[0]!])
    const res = await rc('git-credentials', r.session)
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
    const byProvider: Record<string, any> = Object.fromEntries((res.body.credentials as Array<{ provider: string }>).map((x) => [x.provider, x]))
    expect(Object.keys(byProvider).sort()).toEqual(['github', 'gitlab'])
    expect(byProvider.gitlab).toEqual({ provider: 'gitlab', host: c.host, username: 'nexgile', token: c.token, expiresAt: c.expiresAt!.toISOString(), repositories: [c.names[0]], baseUrl: `https://${c.host}`, scopes: ['read_api', 'read_repository', 'write_repository'] })
    expect(res.body.unavailable).toBeUndefined()
    expect(byProvider.github.repositories).toEqual([g.names[0]])
    handedOut.add(c.token)
    handedOut.add(byProvider.github.token)
    const audits = await issued(A(), r.instanceId)
    expect(audits.map((a) => a.provider).sort()).toEqual(['github', 'gitlab'])
    expect(audits.find((a) => a.provider === 'gitlab')).toEqual({ provider: 'gitlab', external_id: c.id, repositories: 1, permission_set: 'runner', purpose: 'runner', cached: false, runner_instance_id: r.instanceId, host: c.host })
    expect(app.deps.metrics.registry.render()).toContain('git_credentials_issued_total{provider="gitlab"} 1')
  })

  test('GitHub repositories only: no GitLab entry, even with a GitLab connection in the organisation', async () => {
    const g = await githubRepos(A())
    await connection(A())
    const r = await running(A(), [g.ids[1]!])
    const res = await rc('git-credentials', r.session)
    expect(res.body.credentials.map((x: { provider: string }) => x.provider)).toEqual(['github'])
    handedOut.add(res.body.credentials[0].token)
    expect(await beat(r.session)).toBeUndefined()
  })

  test('the heartbeat says that a token was replaced, or works no more, and nothing of it (LST)', async () => {
    const g = await githubRepos(A())
    const [c, other] = [await connection(A()), await connection(A())]
    const r = await running(A(), [g.ids[0]!, c.repoIds[0]!])
    const replace = async (one: Connection) => {
      const token = `glpat-${randomBytes(15).toString('base64url')}`
      w.clock.now += 1_000
      await w.t.db.withOrg(A(), async (tx) => replaceToken(tx, one.id, { tokenEncrypted: await encryptToken(tx, (t, k, p) => w.deps.keys.encryptForOrg(t, k, p), one.id, token), username: 'nexgile', scopes: ['api'], canPush: true, tokenExpiresAt: null, validatedAt: new Date(w.clock.now) }))
      return token
    }
    const first = await beat(r.session)
    expect(first).toMatch(/^gt_[\w-]{22}$/)
    expect(await beat(r.session)).toBe(first)
    await replace(other)
    expect(await beat(r.session)).toBe(first)

    const token = await replace(c)
    const second = await beat(r.session)
    expect(second).not.toBe(first)
    const given = await rc('git-credentials', r.session)
    expect(given.body.credentials.find((x: { provider: string }) => x.provider === 'gitlab').token).toBe(token)
    for (const x of given.body.credentials as Array<{ token: string }>) handedOut.add(x.token)

    await w.t.admin`update git_token_credentials set state = 'invalid' where installation_id = ${c.id}`
    const third = await beat(r.session)
    expect([first, second, undefined]).not.toContain(third)
  })

  test('two connections and a generic server: one entry each; a subset names only its connections; another workspace repository is 403', async () => {
    const one = await connection(A(), { repos: 2 })
    const two = await connection(A())
    const server = await connection(A(), { provider: 'generic', host: 'git.example.test:8443' })
    const r = await running(A(), [...one.repoIds, two.repoIds[0]!, server.repoIds[0]!])
    const all = await rc('git-credentials', r.session)
    expect(all.status).toBe(200)
    const hosts = (all.body.credentials as Array<{ host: string; repositories: string[]; username: string; provider: string }>).map((x) => [x.provider, x.host, x.username, x.repositories]).sort()
    expect(hosts).toEqual(
      [
        ['generic', 'git.example.test:8443', 'ci-bot', [server.names[0]]],
        ['gitlab', one.host, 'nexgile', [...one.names].sort()],
        ['gitlab', two.host, 'nexgile', [two.names[0]]],
      ].sort(),
    )
    for (const x of all.body.credentials as Array<{ token: string }>) handedOut.add(x.token)
    const subset = await rc('git-credentials', r.session, { repositoryIds: [one.repoIds[1]!] })
    expect(subset.body.credentials).toHaveLength(1)
    expect(subset.body.credentials[0]).toMatchObject({ host: one.host, repositories: [one.names[1]] })
    const other = await connection(A())
    expect((await rc('git-credentials', r.session, { repositoryIds: [other.repoIds[0]!] })).status).toBe(403)
  })

  test('an invalid, expired or past-expiry token is listed as unavailable with its message; nothing of it is handed out or audited', async () => {
    for (const o of [{ state: 'invalid' as const }, { state: 'expired' as const }, { expiresAt: new Date(w.clock.now - 1000) }]) {
      const c = await connection(A(), o)
      const r = await running(A(), [c.repoIds[0]!])
      const res = await rc('git-credentials', r.session)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        credentials: [],
        unavailable: [{ provider: 'gitlab', host: c.host, repositories: [c.names[0]], reason: 'credential_invalid', message: `The access token of the Git connection to ${c.host} is not valid: an owner or admin must replace it.` }],
      })
      expect(res.text).not.toContain(c.token)
      expect(await issued(A(), r.instanceId)).toEqual([])
    }
  })

  test("an invalid GitLab token beside GitHub and a valid connection: GitHub's and the valid one's entries are still handed out (RUN-19)", async () => {
    const g = await githubRepos(A())
    const bad = await connection(A(), { state: 'invalid' })
    const good = await connection(A())
    const r = await running(A(), [g.ids[0]!, bad.repoIds[0]!, good.repoIds[0]!])
    const res = await rc('git-credentials', r.session)
    expect(res.status).toBe(200)
    expect((res.body.credentials as Array<{ provider: string; host: string }>).map((x) => `${x.provider} ${x.host}`).sort()).toEqual([`github ${new URL(gh.webUrl).host}`, `gitlab ${good.host}`].sort())
    expect(res.body.unavailable).toMatchObject([{ host: bad.host, repositories: [bad.names[0]], reason: 'credential_invalid' }])
    expect(res.text).not.toContain(bad.token)
    for (const x of res.body.credentials as Array<{ token: string }>) handedOut.add(x.token)
    expect((await issued(A(), r.instanceId)).map((a) => a.provider).sort()).toEqual(['github', 'gitlab'])
  })

  test('register names GitLab subgroup projects with their provider; a folder that clashes with a GitHub repository goes under the host (RUN-19)', async () => {
    const g = await githubRepos(A())
    const [ghOwner, ghName] = g.names[0]!.split('/') as [string, string]
    const c = await connection(A(), { names: ['acme/platform/api', `${ghOwner}/${ghName}/tools`, `${ghOwner}/${ghName}`] })
    const r = await running(A(), [g.ids[0]!, ...c.repoIds])
    const ws = await app.request('/internal/v1/runner/workspace', { listener: 'internal', method: 'GET', headers: { authorization: `Bearer ${r.session}` } })
    expect(ws.status).toBe(200)
    const repos = ((await ws.json()) as { repositories: Array<{ provider?: string; fullName: string; mountPath: string }> }).repositories
    expect(repos.map((x) => [x.provider ?? null, x.fullName, x.mountPath])).toEqual([
      [null, g.names[0], `/data/workspace/${g.names[0]}`],
      ['gitlab', 'acme/platform/api', '/data/workspace/acme/platform/api'],
      ['gitlab', `${ghOwner}/${ghName}/tools`, `/data/workspace/${c.host}/${ghOwner}/${ghName}/tools`],
      // under the host it would hold the project above (a generic server can have both): the next free host folder
      ['gitlab', `${ghOwner}/${ghName}`, `/data/workspace/${c.host}_2/${ghOwner}/${ghName}`],
    ])
    expect(new Set(repos.map((x) => x.mountPath.toLowerCase())).size).toBe(repos.length)
    const creds = await rc('git-credentials', r.session)
    const gitlab = (creds.body.credentials as Array<{ provider: string; repositories: string[]; token: string }>).find((x) => x.provider === 'gitlab')!
    expect(gitlab.repositories).toEqual([...c.names].sort())
    for (const x of creds.body.credentials as Array<{ token: string }>) handedOut.add(x.token)
  })

  test("the runner's egress allow-list holds its workspace's GitLab and generic hosts, not another workspace's or organisation's", async () => {
    const g = await githubRepos(A())
    const mine = await connection(A(), { host: 'gitlab.mine.test' })
    const server = await connection(A(), { provider: 'generic', host: 'git.mine.test:8443' })
    const notMine = await connection(A(), { host: 'gitlab.elsewhere.test' })
    const theirs = await connection(B(), { host: 'gitlab.theirs.test' })
    const r = await running(A(), [g.ids[0]!, mine.repoIds[0]!, server.repoIds[0]!])
    const [ws] = (await w.t.admin`select * from workspaces where id = ${r.id}`) as Array<Record<string, any>>
    const context = await w.t.db.withOrg(A(), (tx) => runnerEnvContext(tx, { id: ws!.id, orgId: ws!.org_id, kind: ws!.kind, timeZone: ws!.time_zone } as never, r.instanceId))
    expect([...context.workspaceEgressHosts].sort()).toEqual(['git.mine.test:8443', 'gitlab.mine.test'])
    const list = egressAllowList(context)
    expect(list).toContain('gitlab.mine.test')
    expect(list).toContain('git.mine.test:8443')
    expect(list).not.toContain(notMine.host)
    expect(list).not.toContain(theirs.host)
  })
})
