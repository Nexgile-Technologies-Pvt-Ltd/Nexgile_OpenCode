/**
 * Repositories, branches, syncs and installation tokens (PLT-05 steps 5, 6 and 8) against OPS-01's fake GitHub
 * (with its stateless `ghs_<app id>_<JWT>` tokens) and PostgreSQL: the list and its filters, a 250-repository sync
 * over three pages and the removal of missing ones, the sync's own limit, GitHub's rate limit, the branch list and its
 * cache, narrowed and cached tokens, refusals before GitHub, the drift check's check run, the bot identity, the log and
 * table scan, and GitHub going away. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createBotIdentity } from '../src/modules/git/github/bot.ts'
import { GitHubClient } from '../src/modules/git/github/client.ts'
import { enqueueSync } from '../src/modules/git/github/sync.ts'
import { GitHubTokenRefusedError } from '../src/modules/git/github/tokens.ts'
import { BIG_REPOS, githubWorld, type GitHubWorld } from './helpers/github-world.ts'

let g: GitHubWorld
let inst42: string
let big: { org: { id: string; slug: string }; owner: GitHubWorld['members']['owner']; installationId: string }
beforeAll(async () => {
  g = await githubWorld({ statelessTokens: true })
  expect((await g.install(g.members.admin, g.org.id, { installation: 42 })).location).toContain('installed=1')
  inst42 = ((await g.w.t.admin`select id from git_installations where org_id = ${g.org.id}`) as Array<{ id: string }>)[0]!.id
  const o = await g.newOrg('big')
  expect((await g.install(o.owner, o.org.id, { installation: 44 })).location).toContain('installed=1')
  big = { ...o, installationId: ((await g.w.t.admin`select id from git_installations where org_id = ${o.org.id}`) as Array<{ id: string }>)[0]!.id }
  await g.until(15_000, async () => (await count(g.org.id)) === 3 && (await count(big.org.id)) === BIG_REPOS, 'both installations are synced')
})
afterAll(async () => {
  await g?.close()
})

async function count(orgId: string): Promise<number> {
  return (await g.w.t.admin`select count(*)::int as n from repositories where org_id = ${orgId} and removed_at is null`)[0].n as number
}

const repoId = async (externalId: number) => ((await g.w.t.admin`select id from repositories where external_id = ${String(externalId)}`) as Array<{ id: string }>)[0]!.id
/** No job due or running: the worker makes no GitHub call of its own while a test counts calls. */
const idle = () =>
  g.until(15_000, async () => ((await g.w.t.admin`select count(*)::int as n from jobs where status = 'running' or (status in ('queued', 'failed') and run_at <= now())`)[0] as { n: number }).n === 0, 'no job due')
const accessTokenCalls = () => g.fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/access_tokens')).length

describe('repository list', () => {
  test('newest push first, filters by name and installation, pages with a cursor', async () => {
    // pushed_at differs per repository
    await g.w.t.admin`update repositories set pushed_at = now() - (external_id::int % 1000) * interval '1 minute' where org_id = ${big.org.id}`
    const seen: string[] = []
    let cursor: string | null = null
    for (let page = 0; page < 10; page++) {
      const res = await g.w.call(big.owner, 'GET', `/api/v1/orgs/${big.org.id}/repositories?limit=100${cursor ? `&cursor=${cursor}` : ''}`)
      expect(res.status).toBe(200)
      seen.push(...res.body.items.map((r: { fullName: string }) => r.fullName))
      cursor = res.body.nextCursor
      if (!cursor) break
    }
    expect(seen.length).toBe(BIG_REPOS)
    expect(new Set(seen).size).toBe(BIG_REPOS)
    // repo-000 has the newest push (0 minutes ago)
    expect(seen[0]).toBe('octo-big/repo-000')
    expect(seen.at(-1)).toBe('octo-big/repo-249')
    const filtered = await g.w.call(big.owner, 'GET', `/api/v1/orgs/${big.org.id}/repositories?query=REPO-24&limit=100`)
    expect(filtered.body.items.map((r: { fullName: string }) => r.fullName).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `octo-big/repo-24${i}`))
    const pct = await g.w.call(big.owner, 'GET', `/api/v1/orgs/${big.org.id}/repositories?query=%25&limit=5`)
    expect(pct.body.items).toEqual([])
    const byInst = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories?installationId=${inst42}`)
    expect(byInst.body.items.length).toBe(3)
    expect(byInst.body.items[0]).toMatchObject({ installationId: inst42, provider: 'github', cloneUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/octo-org\/\w+\.git$/) })
    const long = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories?query=${'a'.repeat(101)}`)
    expect(long.status).toBe(400)
    const badCursor = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories?cursor=nope`)
    expect(badCursor.status).toBe(400)
  })
})

describe('sync', () => {
  test('250 repositories over three pages; after 10 are removed on GitHub, a sync marks exactly those 10 removed', async () => {
    const pages = g.fake.requests.filter((r) => r.path === '/installation/repositories').length
    expect(pages).toBeGreaterThanOrEqual(3 + 1)
    // the installation reaches 10 fewer repositories (selection changes to `selected` on GitHub)
    const fixture = g.fixtures.installations.find((i) => i.id === 44)!
    const all = [...fixture.repositories]
    const gone = all.slice(0, 10)
    fixture.repositorySelection = 'selected'
    fixture.repositories = all.slice(10)
    try {
      await enqueueSync(g.w.deps.git, big.org.id, big.installationId, 'api', `test-${Date.now()}`)
      await g.until(10_000, async () => (await count(big.org.id)) === BIG_REPOS - 10, 'the sync removes 10')
      const removed = (await g.w.t.admin`select full_name from repositories where org_id = ${big.org.id} and removed_at is not null order by full_name`) as Array<{ full_name: string }>
      expect(removed.map((r) => r.full_name)).toEqual(gone)
      const audit = (await g.w.t.admin`select details from audit_events where org_id = ${big.org.id} and action = 'git.repositories.synced' order by occurred_at desc limit 1`) as Array<{ details: Record<string, unknown> }>
      // the 240 others count as updated: the list test above rewrote their pushed_at, and the sync puts GitHub's back
      expect(audit[0]!.details).toEqual({ provider: 'github', external_id: '44', trigger: 'api', total: 240, added: 0, updated: 240, removed: 10 })
    } finally {
      fixture.repositorySelection = 'all'
      fixture.repositories = all
    }
    // they come back with the next sync
    await enqueueSync(g.w.deps.git, big.org.id, big.installationId, 'api', `back-${Date.now()}`)
    await g.until(10_000, async () => (await count(big.org.id)) === BIG_REPOS, 'they come back')
    await idle()
    const back = (await g.w.t.admin`select details from audit_events where org_id = ${big.org.id} and action = 'git.repositories.synced' order by occurred_at desc limit 1`) as Array<{ details: Record<string, unknown> }>
    // the 10 come back as updated (their removal is undone); nothing else changed
    expect(back[0]!.details).toEqual({ provider: 'github', external_id: '44', trigger: 'api', total: 250, added: 0, updated: 10, removed: 0 })
  })

  test('POST …/repositories/sync: 202 with the installations; a second one within 5 minutes answers 429 with Retry-After', async () => {
    const first = await g.w.call(g.members.admin, 'POST', `/api/v1/orgs/${g.org.id}/repositories/sync`, { installationId: inst42 })
    expect(first.status).toBe(202)
    expect(first.body).toEqual({ installations: [inst42] })
    const second = await g.w.call(g.members.admin, 'POST', `/api/v1/orgs/${g.org.id}/repositories/sync`, {})
    expect(second.status).toBe(429)
    expect(second.body.error.code).toBe('rate_limited')
    const retryAfter = Number(second.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThan(0)
    expect(retryAfter).toBeLessThanOrEqual(300)
    // an installation of another organisation: 404
    const foreign = await g.w.call(g.members.admin, 'POST', `/api/v1/orgs/${g.org.id}/repositories/sync`, { installationId: big.installationId })
    expect(foreign.status).toBe(404)
    g.w.clock.now += 301_000
    try {
      expect((await g.w.call(g.members.admin, 'POST', `/api/v1/orgs/${g.org.id}/repositories/sync`, {})).status).toBe(202)
    } finally {
      g.w.clock.now -= 301_000
    }
  })

  test("GitHub's rate limit (403, x-ratelimit-remaining 0) reschedules the sync at the reset time; the list keeps answering", async () => {
    const resetSeconds = Math.floor(Date.now() / 1000) + 3600
    const remove = g.fake.fault({ path: '/installation/repositories', status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSeconds) }, body: { message: 'API rate limit exceeded' } })
    try {
      const jobId = await enqueueSync(g.w.deps.git, g.org.id, inst42, 'api', `rl-${Date.now()}`)
      await g.until(10_000, async () => ((await g.w.t.admin`select status from jobs where id = ${jobId}`)[0] as { status: string }).status === 'failed', 'the sync fails once')
      const job = (await g.w.t.admin`select status, attempts, run_at, last_error from jobs where id = ${jobId}`)[0] as { status: string; attempts: number; run_at: Date; last_error: string }
      expect(job.attempts).toBe(1)
      expect(Math.abs(job.run_at.getTime() - resetSeconds * 1000)).toBeLessThan(1000)
      expect(job.last_error).toContain('RetryJobAt')
      const list = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories`)
      expect(list.status).toBe(200)
      expect(list.body.items.length).toBe(3)
      const metrics = await g.w.request('/metrics', { listener: 'internal' }).then((r) => r.text())
      expect(metrics).toMatch(/github_rate_limit_remaining\{installation="42"\} 0/)
      await g.w.t.admin`update jobs set status = 'dead' where id = ${jobId}`
    } finally {
      remove()
    }
  })
})

describe('branches', () => {
  test('read live with an installation token, filtered by prefix, paged, cached 60 s', async () => {
    const alpha = await repoId(50_001)
    const reads = () => g.fake.requests.filter((r) => r.path === '/repos/octo-org/alpha/branches').length
    const before = reads()
    const res = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${alpha}/branches`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ items: [{ name: 'main', sha: expect.stringMatching(/^[0-9a-f]{40}$/), protected: false }], nextCursor: null })
    expect(reads()).toBe(before + 1)
    // cached: no second read within 60 s
    await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${alpha}/branches?query=MA`)
    expect(reads()).toBe(before + 1)
    const none = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${alpha}/branches?query=zz`)
    expect(none.body.items).toEqual([])
    g.w.clock.now += 61_000
    try {
      await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${alpha}/branches`)
      expect(reads()).toBe(before + 2)
    } finally {
      g.w.clock.now -= 61_000
    }
    // a removed repository, an unknown id
    expect((await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${Bun.randomUUIDv7()}/branches`)).status).toBe(404)
  })
})

describe('installation tokens', () => {
  test('1 of 3 repositories: GitHub gets one repository id and the narrowed permissions; a second call is cached', async () => {
    const tokens = g.w.deps.git.tokens!
    const alpha = await repoId(50_001)
    const calls = accessTokenCalls()
    const t1 = await tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [alpha], permissionSet: 'runner', purpose: 'runner' })
    expect(accessTokenCalls()).toBe(calls + 1)
    expect(t1.token).toMatch(/^ghs_100001_/)
    expect(Date.parse(t1.expiresAt) - Date.now()).toBeGreaterThan(55 * 60_000)
    expect(t1.repositories).toEqual(['octo-org/alpha'])
    const issued = g.fake.state.installationTokens.get(t1.token)!
    expect(issued.repositories).toEqual(['octo-org/alpha'])
    expect(issued.permissions).toEqual({ contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' })
    const t2 = await tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [alpha], permissionSet: 'runner', purpose: 'runner' })
    expect(t2.token).toBe(t1.token)
    expect(accessTokenCalls()).toBe(calls + 1)
    // another permission set is another token
    const t3 = await tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [alpha], permissionSet: 'spec_link_check' })
    expect(t3.token).not.toBe(t1.token)
    const audit = (await g.w.t.admin`select details from audit_events where org_id = ${g.org.id} and action = 'git.token.issued' and details->>'permission_set' = 'runner' order by occurred_at desc limit 2`) as Array<{ details: Record<string, unknown> }>
    expect(audit.map((a) => a.details)).toEqual([
      { provider: 'github', external_id: '42', repositories: 1, permission_set: 'runner', purpose: 'runner', cached: true },
      { provider: 'github', external_id: '42', repositories: 1, permission_set: 'runner', purpose: 'runner', cached: false },
    ])
    // the token clones the repository it names, and only that one (Git smart HTTP of the fake)
    // (async: the fake answers in this process, so a blocking spawn would wait for itself)
    const lsRemote = async (repo: string) => {
      const p = Bun.spawn(['git', 'ls-remote', `${g.fake.webUrl.replace('://', `://x-access-token:${t1.token}@`)}/${repo}.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
      const [code, out] = await Promise.all([p.exited, new Response(p.stdout).text()])
      return { code, out }
    }
    const ok = await lsRemote('octo-org/alpha')
    console.info(`[git ls-remote octo-org/alpha] exit ${ok.code}: ${ok.out.trim().split('\n').join(' | ')}`)
    expect(ok.code).toBe(0)
    expect(ok.out).toContain('HEAD')
    const beta = await lsRemote('octo-org/beta')
    console.info(`[git ls-remote octo-org/beta] exit ${beta.code}`)
    expect(beta.code).not.toBe(0)
  })

  test('refused before any GitHub call: another organisation’s repository or installation, workflows, more than the App, a runner asking for checks write', async () => {
    const tokens = g.w.deps.git.tokens!
    await idle()
    const calls = g.fake.requests.length
    const foreignRepo = await repoId(60_000)
    const refusals = await Promise.all([
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [foreignRepo], permissionSet: 'runner', purpose: 'runner' }),
      tokens.installationToken({ orgId: g.org.id, installationId: big.installationId, permissionSet: 'runner', purpose: 'runner' }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, permissions: { workflows: 'write' } as never }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, permissions: { statuses: 'write' } }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, permissions: { checks: 'write' }, purpose: 'runner' }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, permissionSet: 'drift_check', purpose: 'runner' }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [], permissionSet: 'runner' }),
      tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: Array.from({ length: 501 }, () => Bun.randomUUIDv7()), permissionSet: 'runner' }),
    ].map((p) => p.then(() => null, (e: unknown) => e)))
    expect(refusals.map((e) => (e instanceof GitHubTokenRefusedError ? e.reason : String(e)))).toEqual([
      'repository_not_in_installation',
      'installation_not_found',
      'permission_not_allowed',
      'permission_not_allowed',
      'permission_not_allowed',
      'permission_not_allowed',
      'no_repositories',
      'too_many_repositories',
    ])
    expect((refusals[2] as Error).message).toContain('workflows')
    expect(g.fake.requests.length).toBe(calls)
  })

  test('the drift_check set (platform-api only) creates and completes a check run', async () => {
    const tokens = g.w.deps.git.tokens!
    const alpha = await repoId(50_001)
    const t = await tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [alpha], permissionSet: 'drift_check' })
    expect(t.permissions.checks).toBe('write')
    const head = g.fake.state.sha('octo-org/alpha', 'main')!
    const created = await fetch(`${g.fake.apiUrl}/repos/octo-org/alpha/check-runs`, {
      method: 'POST',
      headers: { authorization: `token ${t.token}`, 'content-type': 'application/json', accept: 'application/vnd.github+json' },
      body: JSON.stringify({ name: 'Nexgile drift check', head_sha: head, status: 'in_progress' }),
    })
    expect(created.status).toBe(201)
    const run = (await created.json()) as { id: number }
    const done = await fetch(`${g.fake.apiUrl}/repos/octo-org/alpha/check-runs/${run.id}`, {
      method: 'PATCH',
      headers: { authorization: `token ${t.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'completed', conclusion: 'success' }),
    })
    expect(done.status).toBe(200)
    expect(((await done.json()) as { conclusion: string }).conclusion).toBe('success')
    // the runner set cannot
    const runner = await tokens.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [alpha], permissionSet: 'runner', purpose: 'runner' })
    const refused = await fetch(`${g.fake.apiUrl}/repos/octo-org/alpha/check-runs`, {
      method: 'POST',
      headers: { authorization: `token ${runner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'forged', head_sha: head, status: 'completed', conclusion: 'success' }),
    })
    expect(refused.status).toBe(403)
  })

  test('botIdentity() is the App bot with its noreply address, also on a GitHub Enterprise Server that tells nobody without a token', async () => {
    const t = await g.w.deps.git.tokens!.installationToken({ orgId: g.org.id, installationId: inst42, repositoryIds: [await repoId(50_001)], permissionSet: 'runner', purpose: 'runner' })
    const bot = {
      login: 'nexgile-test[bot]',
      userId: 100001042,
      commitName: 'nexgile-test[bot]',
      commitEmail: '100001042+nexgile-test[bot]@users.noreply.github.com',
    }
    expect(g.w.deps.git.botLogin).toBe(bot.login)
    expect(await g.w.deps.git.botIdentity(t.token)).toEqual(bot)
    const server = new GitHubClient({ apiUrl: `${g.fake.webUrl}/api/v3`, webUrl: g.fake.webUrl })
    await expect(server.request({ endpoint: 'users.get', path: '/users/nexgile-test%5Bbot%5D', auth: { kind: 'none' } })).rejects.toThrow('Requires authentication')
    expect(await createBotIdentity(server, 'nexgile-test')(t.token)).toEqual(bot)
  })
})

describe('the log and table scan (stateless ghs_<app id>_<JWT> tokens)', () => {
  test('no token, JWT, client secret, user token or webhook secret in logs, answers or any table', async () => {
    const report = await g.scan()
    expect([...g.fake.state.installationTokens.keys()].every((t) => /^ghs_100001_[\w-]+\.[\w-]+\.[\w-]+$/.test(t))).toBe(true)
    console.info(`[scan stateless] ${g.secrets().length} secret values in ${Object.values(report.searched).reduce((a, b) => a + b, 0)} texts: ${report.found.length} found`)
    expect(report.found).toEqual([])
  })
})

describe('GitHub stopped', () => {
  test('the list answers from the database, branches answer 503 with retryAfterSeconds, the sync job is retried', async () => {
    const alpha = await repoId(50_001)
    await g.fake.stop()
    g.w.deps.git.branchCache.clear()
    g.w.clock.now += 61_000
    try {
      const list = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories`)
      expect(list.status).toBe(200)
      expect(list.body.items.length).toBe(3)
      const branches = await g.w.call(g.members.viewer, 'GET', `/api/v1/orgs/${g.org.id}/repositories/${alpha}/branches`)
      expect(branches.status).toBe(503)
      expect(branches.body.error).toMatchObject({ code: 'unavailable', details: { reason: 'github_unavailable', retryAfterSeconds: 30 } })
      expect(branches.headers.get('retry-after')).toBe('30')
      g.w.deps.git.tokens!.forgetInstallation(inst42)
      const jobId = await enqueueSync(g.w.deps.git, g.org.id, inst42, 'api', `down-${Date.now()}`)
      await g.until(10_000, async () => ((await g.w.t.admin`select attempts from jobs where id = ${jobId}`)[0] as { attempts: number }).attempts === 1, 'attempt 1')
      await g.until(10_000, async () => ((await g.w.t.admin`select status from jobs where id = ${jobId}`)[0] as { status: string }).status === 'failed', 'attempt 1 fails')
      await g.dueNow([`github.repositories.sync`])
      await g.until(10_000, async () => ((await g.w.t.admin`select attempts, status from jobs where id = ${jobId}`)[0] as { attempts: number; status: string }).attempts === 2, 'attempt 2')
      const job = (await g.w.t.admin`select attempts, last_error from jobs where id = ${jobId}`)[0] as { attempts: number; last_error: string | null }
      expect(job.attempts).toBe(2)
      expect(await count(g.org.id)).toBe(3)
    } finally {
      g.w.clock.now -= 61_000
    }
  })
})
