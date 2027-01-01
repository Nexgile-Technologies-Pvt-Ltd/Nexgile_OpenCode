/**
 * RPO-2.2 on PostgreSQL with PLT-06's fake GitLab and a real repository in it: what a push to a GitLab repository starts,
 * through the real webhook route and job, or found by the look every 15 minutes, with the real subscribers of the Git event
 * bus (the code index, the link rechecks, the automations' trigger).
 *
 * - The webhook with both kinds of proof: a push of the default branch asks for the index, checks the links of the projects
 *   and runs the automation; another branch, a new one, a deleted one and a tag each do what they do on GitHub.
 * - "Only when a linked file changed": a push of 45 commits, a forced push and a renamed file are compared on GitLab.
 * - A delivery that comes again, a second webhook for the same push, and a push that the look found first start nothing twice.
 * - `get_push_changes`, the agent's tool, on a GitLab repository: files, diffs, renames, GitLab's limits and failures.
 * - The look: every 15 minutes; not for 14 days without use, not when a webhook reported a push within a day, not with the
 *   kill switch off; the first look starts nothing; GitLab's rate limit, errors and a refused token change nothing.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from './fakes/fake-gitlab.ts'
import { createFakeNetwork } from './fakes/fake-network.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'
import { automationsEnvOf } from '../src/automations/routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../src/automations/triggers/index.ts'
import { PUSH_JOB } from '../src/automations/triggers/queue.ts'
import { REFRESH_JOB, registerCodeIndexPushes } from '../src/code-index/push-events.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import type { AppDeps } from '../src/http/deps.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createGitTokenDeps } from '../src/modules/git/connections.ts'
import type { GitEvent } from '../src/modules/git/event-bus.ts'
import { pushOf } from '../src/modules/git/push.ts'
import { PUSH_FOUND_JOB, PUSH_LOOK_JOB, PUSH_SWEEP_JOB, registerPushLook } from '../src/modules/git/push-look.ts'
import { GITLAB_WEBHOOK_JOB, registerGitLabWebhookJob } from '../src/modules/git/gitlab-webhooks.ts'
import { keepLook } from '../src/modules/git/repository-heads.ts'
import { TOKEN_SYNC_JOB } from '../src/modules/git/token-jobs.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { png } from '../src/specs/__tests__/attachment-fixtures.ts'
import { recordSpecsEvent } from '../src/specs/activity.ts'
import { materializeInTx, runMaterializedHandlers } from '../src/specs/collab/materialize.ts'
import { startDesignDocs } from '../src/specs/design-docs/index.ts'
import { LINK_RECHECK_JOB, registerLinkRecheckPushes } from '../src/specs/design-docs/push-rechecks.ts'
import { pushLookDeps } from '../src/specs/repo-sync/hosts.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const QUARTER = 900_000
const ZERO = '0'.repeat(40)

let w: OrgsWorld
let app: WorldApp
let deps: AppDeps
let gitlab: FakeGitLab
let queue: JobQueue
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const metrics = new MetricsRegistry()
const published: GitEvent[] = []
const secrets: string[] = []
const stops: Array<() => void> = []
let pushesOn = true
const org = () => `/api/v1/orgs/${A}`

/** Claims and runs every due job of a kind as the worker does; the error of each that failed, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('gitlab-pushes-test', [kind], 200, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'gitlab-pushes-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'gitlab-pushes-test', err)
      out.push(err as Error)
    }
  }
  return out
}

beforeAll(async () => {
  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  w = await orgsWorld()
  const c = await twoOrgs(w, 'glpush')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  const gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: w.deps.auditSink, logger: log.logger, keys: w.deps.keys, registry: metrics, now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  deps = { ...w.deps, gitTokens, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  // as main.ts registers them for the worker role
  const bus = deps.git.bus
  registerGitLabWebhookJob(registry, () => ({ ...gitTokens, pushesEnabled: () => pushesOn }), () => bus)
  registerPushLook(registry, () => ({ ...pushLookDeps(deps), enabled: () => pushesOn, registry: metrics }))
  registerAutomationJobs(registry, () => automationsEnvOf(deps))
  stops.push(startAutomationTriggers({ db: w.t.db, logger: log.logger, bus }))
  stops.push(registerCodeIndexPushes({ bus, db: w.t.db, logger: log.logger, enabled: () => true }))
  stops.push(registerLinkRecheckPushes({ bus, db: w.t.db, logger: log.logger, enabled: () => true }))
  stops.push(startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now }))
  stops.push(bus.subscribe('gitlab-pushes-test', { provider: 'gitlab' }, async (e) => void published.push(e)))
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  gitlab?.stop()
  if (w) {
    const lines = [...log.lines, ...app.logs().map((e) => JSON.stringify(e))].join('\n')
    // no token, branch or path in a log line
    for (const word of [...secrets, 'src/orders', 'feature/secret-plan']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
}, 60_000)

beforeEach(() => {
  pushesOn = true
  // clear of the hourly limits of the routes
  w.clock.now += 7_201_000
})

let n = 0

interface Repo {
  projectId: number
  repositoryId: string
  installationId: string
  key: Uint8Array | null
  secret: string | null
}

/** A GitLab project with a repository and its connection, with a webhook (signed, or with a secret token) or without one. */
async function repository(webhook: 'signed' | 'secret' | 'none', files: Record<string, string> = { 'src/orders.ts': 'export const orders = 1\n', 'src/tax.ts': 'export const tax = 1\n' }): Promise<Repo> {
  const projectId = 9100 + ++n
  gitlab.addProject({ id: projectId, path: `shop-${n}`, groupId: 77 })
  gitlab.seedRepository(projectId, files)
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(token)
  gitlab.addToken(token, { kind: 'project', targetId: projectId, scopes: ['read_api', 'read_repository'] })
  const created = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: `Shop ${n}` })
  if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
  const installationId = created.body.installation.id as string
  const out: Repo = { projectId, installationId, repositoryId: created.body.repositories[0].id, key: null, secret: null }
  if (webhook === 'none') return out
  const signing = newSigningToken()
  const hook = await app.call(P.owner, 'POST', `${org()}/git/connections/${installationId}/webhook`, webhook === 'signed' ? { signingToken: signing.text } : {})
  expect(hook.status).toBe(200)
  if (webhook === 'signed') out.key = signing.key
  else out.secret = hook.body.secretToken as string
  secrets.push(webhook === 'signed' ? signing.text : out.secret!)
  return out
}

interface Used {
  projectId: string
  automationId: string
  workspaceId: string
}

/** A project connected to the repository with a design that links `src/orders.ts`, an automation, and a workspace that has it checked out. */
async function used(repo: Repo, trigger: Record<string, unknown> = {}): Promise<Used> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, actor, { name: `GitLab pushes ${n}`, key: `GP${n}`, description: 'RPO-2.2', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      return p.id
    },
    { userId: P.owner.userId },
  )
  const connected = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: repo.repositoryId })
  expect(connected.status).toBe(201)
  const doc = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'orders', title: 'Orders', scope: 'service' })
  expect(doc.status).toBe(201)
  const written = await w.t.db.withOrg(
    A,
    (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: doc.body.id, markdown: '# Orders\n\nThe code is in #[[file:src/orders.ts]].\n', actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }),
    { userId: P.editor.userId },
  )
  if (written.status !== 'changed') throw new Error(`not written: ${written.status}`)
  await runMaterializedHandlers(written.event, log.logger)
  const automation = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/automations`, {
    name: 'On a push',
    trigger: { type: 'code_push', repositoryId: repo.repositoryId, ...trigger },
    action: { type: 'agent_job', kind: 'refine', target: 'steering-tech' },
  })
  if (automation.status !== 201) throw new Error(`the automation answered ${automation.status} ${automation.text}`)
  return { projectId, automationId: automation.body.automation.id, workspaceId: await workspace(repo.repositoryId) }
}

async function workspace(repositoryId: string, lastActiveAt = new Date(w.clock.now)): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, last_active_at)
    values (${id}, ${A}, ${`gp-${id.slice(-8)}`}, ${P.owner.userId}, 'interactive', 'stopped', 'stopped', ${lastActiveAt}, 'fake', ${lastActiveAt}, ${lastActiveAt})`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${repositoryId}, 0)`
  return id
}

/** Posts a delivery to the webhook route, as GitLab would. */
async function deliver(repo: Repo, hook: { event: string; body: unknown }, webhookId?: string): Promise<number> {
  const d = gitlabWebhook({ ...hook, ...(webhookId ? { webhookId } : {}), ...(repo.key ? { signingKey: repo.key } : { secretToken: repo.secret! }), timestamp: Math.floor(w.clock.now / 1000) })
  const res = await app.fetch(`${BASE}/api/v1/webhooks/gitlab/${repo.installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  await res.body?.cancel()
  return res.status
}

/** The webhook of a push of the default branch (or `ref`), and the job that publishes it. */
async function pushed(repo: Repo, before: string | null, after: string | null, ref = 'refs/heads/main', webhookId?: string): Promise<void> {
  expect(await deliver(repo, gitlab.pushHook(repo.projectId, ref, before, after), webhookId)).toBeLessThan(300)
  expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
}

/** One turn of the schedule: the sweep, the looks it queues, and what they found. */
async function look(): Promise<void> {
  await queue.enqueue({ kind: PUSH_SWEEP_JOB, payload: {}, dedupeKey: `test-sweep:${crypto.randomUUID()}` })
  for (const kind of [PUSH_SWEEP_JOB, PUSH_LOOK_JOB, PUSH_FOUND_JOB]) expect((await run(kind)).filter(Boolean)).toEqual([])
}

const headOf = (repo: Repo, branch = 'main') => gitlab.commitFiles(repo.projectId, branch, {}, 'nothing')
const refreshes = async (u: Used) => ((await w.t.admin`select payload->>'commit' as commit from jobs where kind = ${REFRESH_JOB} and payload->>'workspaceId' = ${u.workspaceId} order by created_at, id`) as Array<{ commit: string }>).map((r) => r.commit)
const rechecks = async (u: Used) => ((await w.t.admin`select payload->>'commit' as commit from jobs where kind = ${LINK_RECHECK_JOB} and payload->>'projectId' = ${u.projectId} order by created_at, id`) as Array<{ commit: string }>).map((r) => r.commit)
async function runs(u: Used): Promise<Array<{ skipped: string | null; commit: string; before: string | null }>> {
  expect((await run(PUSH_JOB)).filter(Boolean)).toEqual([])
  return (await w.t.admin`
    select skipped_reason as skipped, trigger_summary->>'commit' as commit, trigger_summary->>'before' as before from automation_runs where automation_id = ${u.automationId} order by created_at, id`) as Array<{ skipped: string | null; commit: string; before: string | null }>
}
const row = async (repo: Repo) =>
  ((await w.t.admin`
    select head_branch as branch, head_commit as commit, head_source as source, head_checked_at as "checkedAt", push_reported_at as "reportedAt" from repositories where id = ${repo.repositoryId}`) as Array<{ branch: string | null; commit: string | null; source: string | null; checkedAt: Date | null; reportedAt: Date | null }>)[0]!
const asked = (repo: Repo) => gitlab.requests.filter((r) => r.includes(`/projects/${repo.projectId}/repository/branches/`)).length

describe('a webhook', () => {
  for (const proof of ['signed', 'secret'] as const) {
    test(`with ${proof === 'signed' ? 'a signing token' : 'a secret token'}: a push of the default branch refreshes the index, checks the links again and runs the automation, once`, async () => {
      const repo = await repository(proof)
      const u = await used(repo)
      const before = headOf(repo)
      const after = gitlab.commitFiles(repo.projectId, 'main', { 'src/orders.ts': 'export const orders = 2\n' }, 'Orders')
      const id = `msg_${randomBytes(8).toString('hex')}`
      await pushed(repo, before, after, 'refs/heads/main', id)
      // GitLab sends a delivery again when the answer was slow
      await pushed(repo, before, after, 'refs/heads/main', id)
      // and a webhook of the group sends the same push under an id of its own
      await pushed(repo, before, after)
      expect(await refreshes(u)).toEqual([after])
      expect(await rechecks(u)).toEqual([after])
      expect(await runs(u)).toEqual([{ skipped: null, commit: after, before }])
      expect(published.filter((e) => e.repositoryId === repo.repositoryId)).toHaveLength(1)
      const at = new Date(w.clock.now)
      expect(await row(repo)).toEqual({ branch: 'main', commit: after, source: `${repo.installationId}:${id}`, checkedAt: at, reportedAt: at })
    })
  }

  test('another branch, a new one, a deleted one and a tag: told apart, and only the automation that asks for the branch runs', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const byBranch = await app.call(P.editor, 'POST', `${org()}/spec-projects/${u.projectId}/automations`, {
      name: 'On a feature branch',
      trigger: { type: 'code_push', repositoryId: repo.repositoryId, branches: ['feature/**'] },
      action: { type: 'agent_job', kind: 'refine', target: 'steering-tech' },
    })
    expect(byBranch.status).toBe(201)
    const feature: Used = { ...u, automationId: byBranch.body.automation.id }
    const ref = 'refs/heads/feature/secret-plan'
    const first = gitlab.commitFiles(repo.projectId, 'feature/secret-plan', { 'src/orders.ts': 'export const orders = 3\n' }, 'A plan', 'main')
    await pushed(repo, null, first, ref)
    const second = gitlab.commitFiles(repo.projectId, 'feature/secret-plan', { 'src/tax.ts': 'export const tax = 2\n' }, 'More')
    await pushed(repo, first, second, ref)
    await pushed(repo, second, null, ref)
    await pushed(repo, null, second, 'refs/tags/v1')
    expect(await runs(feature)).toEqual([
      { skipped: null, commit: first, before: null },
      { skipped: null, commit: second, before: first },
    ])
    expect(await runs(u)).toEqual([])
    expect(await refreshes(u)).toEqual([])
    expect(await rechecks(u)).toEqual([])
    expect(published.filter((e) => e.repositoryId === repo.repositoryId).map((e) => e.event)).toEqual(['Push Hook', 'Push Hook', 'Push Hook', 'Tag Push Hook'])
    // the default branch was not reported, so nothing is known of its head; the webhook works, so nobody looks
    expect(await row(repo)).toMatchObject({ commit: null, source: null, reportedAt: new Date(w.clock.now) })
    // the default branch deleted: nothing to read any more
    await pushed(repo, first, null)
    expect(await refreshes(u)).toEqual([])
    expect((await row(repo)).commit).toBeNull()
  })

  test('the default branch is another one now: the push that says so is checked on the new one at once, and the list is refreshed', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const after = gitlab.commitFiles(repo.projectId, 'trunk', { 'src/orders.ts': 'export const orders = 4\n' }, 'Orders', 'main')
    const hook = gitlab.pushHook(repo.projectId, 'refs/heads/trunk', null, after)
    expect(await deliver(repo, { ...hook, body: { ...hook.body, project: { ...(hook.body.project as object), default_branch: 'trunk' } } })).toBe(202)
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await rechecks(u)).toEqual([after])
    expect((await w.t.admin`select r.default_branch as branch, (select count(*)::int from jobs where kind = ${TOKEN_SYNC_JOB} and payload->>'installation_id' = ${repo.installationId}) as syncs from repositories r where r.id = ${repo.repositoryId}`)[0]).toEqual({ branch: 'trunk', syncs: 1 })
  })

  test('a project that was renamed or moved: the list is read again after its next push, and not after one under the name it knows', async () => {
    const repo = await repository('signed')
    const first = headOf(repo)
    await pushed(repo, first, headOf(repo))
    const syncs = async () => (await w.t.admin`select count(*)::int as n from jobs where kind = ${TOKEN_SYNC_JOB} and payload->>'installation_id' = ${repo.installationId}`)[0]!.n
    expect(await syncs()).toBe(0)
    const hook = gitlab.pushHook(repo.projectId, 'refs/heads/main', headOf(repo), headOf(repo))
    expect(await deliver(repo, { ...hook, body: { ...hook.body, project: { ...(hook.body.project as object), path_with_namespace: 'acme/moved/orders-next' } } })).toBe(202)
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await syncs()).toBe(1)
  })

  test('only when a linked file changed: 45 commits, a renamed file and a forced push are compared on GitLab', async () => {
    const repo = await repository('signed')
    const u = await used(repo, { linkedFilesOnly: true })
    let last = headOf(repo)
    const start = last
    // the linked file changes in the first of 45 commits; GitLab's message has the newest 20
    for (let i = 0; i < 45; i++) last = gitlab.commitFiles(repo.projectId, 'main', i === 0 ? { 'src/orders.ts': 'export const orders = 45\n' } : { [`docs/n-${i}.md`]: `${i}\n` }, `Commit ${i}`)
    const hook = gitlab.pushHook(repo.projectId, 'refs/heads/main', start, last)
    expect([(hook.body.commits as unknown[]).length, hook.body.total_commits_count]).toEqual([20, 45])
    expect(JSON.stringify(hook.body)).not.toContain('src/orders.ts')
    await pushed(repo, start, last)
    // files that no document links: the run is skipped, and says why
    const quiet = gitlab.commitFiles(repo.projectId, 'main', { 'docs/other.md': 'x\n' }, 'Docs')
    await pushed(repo, last, quiet)
    // renamed: GitLab names the new path only
    const text = 'export const orders = 45\n'
    const renamed = gitlab.commitFiles(repo.projectId, 'main', { 'src/orders.ts': null, 'src/sales.ts': text }, 'Rename')
    expect(gitlab.pushHook(repo.projectId, 'refs/heads/main', quiet, renamed).body.commits).toMatchObject([{ added: ['src/sales.ts'], modified: [], removed: [] }])
    await pushed(repo, quiet, renamed)
    expect(await runs(u)).toEqual([
      { skipped: null, commit: last, before: start },
      { skipped: 'no_linked_documents', commit: quiet, before: last },
      { skipped: null, commit: renamed, before: quiet },
    ])
    // forced back to where the file still had its name: no new commit, and GitLab's comparison names both paths
    Bun.spawnSync(['git', 'update-ref', 'refs/heads/main', quiet], { cwd: gitlab.repositoryPath(repo.projectId) })
    await pushed(repo, renamed, quiet)
    expect((await runs(u)).at(-1)).toEqual({ skipped: null, commit: quiet, before: renamed })
  })

  test('a comparison GitLab cut or cannot answer now: tried again, and never "nothing changed"', async () => {
    const repo = await repository('signed')
    const u = await used(repo, { linkedFilesOnly: true })
    const before = headOf(repo)
    const after = gitlab.commitFiles(repo.projectId, 'main', { 'docs/a.md': 'a\n', 'docs/b.md': 'b\n', 'docs/c.md': 'c\n' }, 'Docs')
    gitlab.failNext(1, 429, { retryAfter: '60', path: /compare/ })
    await pushed(repo, before, after)
    const [failed] = await run(PUSH_JOB)
    expect(failed).toBeInstanceOf(Error)
    expect(await runs(u)).toEqual([{ skipped: 'no_linked_documents', commit: after, before }])
    gitlab.set({ compareMaxFiles: 2 })
    try {
      const more = gitlab.commitFiles(repo.projectId, 'main', { 'docs/d.md': 'a\n', 'docs/e.md': 'b\n', 'docs/f.md': 'c\n' }, 'Docs')
      await pushed(repo, after, more)
      expect((await runs(u)).at(-1)).toEqual({ skipped: null, commit: more, before: after })
    } finally {
      gitlab.set({ compareMaxFiles: 3000 })
    }
  })

  test('a job that failed is tried again with the same push; a delivery that comes late is published and leaves the newer head', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const one = headOf(repo)
    const two = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '1\n' }, 'Two')
    let fail = true
    const off = deps.git.bus.subscribe('gitlab-pushes-broken', { provider: 'gitlab' }, async (e) => {
      if (fail && e.repositoryId === repo.repositoryId) throw new Error('not now (test)')
    })
    try {
      expect(await deliver(repo, gitlab.pushHook(repo.projectId, 'refs/heads/main', one, two))).toBe(202)
      expect((await run(GITLAB_WEBHOOK_JOB))[0]).toBeInstanceOf(Error)
      fail = false
      expect(await run(GITLAB_WEBHOOK_JOB)).toEqual([null])
    } finally {
      off()
    }
    expect(await runs(u)).toEqual([{ skipped: null, commit: two, before: one }])
    const three = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '2\n' }, 'Three')
    const four = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '3\n' }, 'Four')
    // the first of two pushes is worked on after the second
    expect(await deliver(repo, gitlab.pushHook(repo.projectId, 'refs/heads/main', two, three))).toBe(202)
    await w.t.admin`update jobs set run_at = now() + interval '1 hour', status = 'done' where kind = ${GITLAB_WEBHOOK_JOB} and status = 'queued'`
    w.clock.now += 5000
    await pushed(repo, three, four)
    await w.t.admin`update jobs set status = 'queued' where kind = ${GITLAB_WEBHOOK_JOB} and status = 'done' and run_at > now()`
    expect(await run(GITLAB_WEBHOOK_JOB)).toEqual([null])
    expect((await runs(u)).map((r) => r.commit)).toEqual([two, four, three])
    expect((await row(repo)).commit).toBe(four)
  })

  test('the switch off: a push ends ignored and starts nothing; on again, the look finds it as one push', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    pushesOn = false
    const after = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '1\n' }, 'While off')
    await pushed(repo, before, after)
    w.clock.now += QUARTER
    const calls = asked(repo)
    await look()
    expect(asked(repo)).toBe(calls)
    expect(await runs(u)).toEqual([])
    const [d] = (await w.t.admin`select status from webhook_deliveries where installation_external_id = ${repo.installationId}`) as Array<{ status: string }>
    expect(d!.status).toBe('ignored')
    pushesOn = true
    w.clock.now += QUARTER
    await look()
    expect(await runs(u)).toEqual([{ skipped: null, commit: after, before }])
  })
})

describe("the project's settings", () => {
  test('its merge requests are followed: the repository names its host, and a re-scan is taken, once in ten minutes', async () => {
    const u = await used(await repository('none'))
    const settings = await app.call(P.owner, 'GET', `${org()}/spec-projects/${u.projectId}/settings`)
    expect(settings.status).toBe(200)
    const listed = settings.body.pullRequests.repositories as Array<{ id: string; provider: string; canComment: boolean }>
    expect(listed.map((r) => [r.provider, r.canComment])).toEqual([['gitlab', false]])
    const rescan = () => app.call(P.owner, 'POST', `${org()}/spec-projects/${u.projectId}/repositories/${listed[0]!.id}/rescan`)
    const taken = await rescan()
    expect([taken.status, taken.body.repositoryId]).toEqual([202, listed[0]!.id])
    const again = await rescan()
    expect([again.status, again.body.error.code]).toEqual([429, 'rescan_too_soon'])
    const connections = await app.call(P.editor, 'GET', `${org()}/spec-projects/${u.projectId}/repositories`)
    expect(connections.body.items.map((r: { provider: string }) => r.provider)).toEqual(['gitlab'])
  })
})

describe('get_push_changes', () => {
  type ToolResult = { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, any> }
  const callAs = async (who: Person, args: Record<string, unknown>, on: WorldApp = app): Promise<ToolResult> => {
    const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'GitLab pushes test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => on.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      return (await client.callTool({ name: 'get_push_changes', arguments: args })) as ToolResult
    } finally {
      await client.close()
    }
  }
  const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')
  const why = (r: ToolResult) => [r.structuredContent?.code, r.structuredContent?.details?.reason ?? r.structuredContent?.details?.flag]

  test('the files and diffs of a push to a GitLab repository, by id and by path; a rename; credentials masked; no word of GitHub', async () => {
    const repo = await repository('none')
    await used(repo)
    const before = headOf(repo)
    gitlab.commitFiles(repo.projectId, 'main', { 'src/tax.ts': null, 'src/duty.ts': 'export const tax = 1\n' }, 'Rename')
    const after = gitlab.commitFiles(repo.projectId, 'main', { 'src/orders.ts': `export const orders = 2\nconst apiKey = "sk-ant-${'a1b2c3d4'.repeat(4)}"\n`, 'logo.png': png(4, 4) }, 'Orders')
    for (const name of [repo.repositoryId, `acme/shop-${n}`.toUpperCase()]) {
      const r = await callAs(P.editor, { repository: name, before, after })
      expect(r.isError).toBeFalsy()
      const out = r.structuredContent!
      expect(out).toMatchObject({ repository: { id: repo.repositoryId, fullName: `acme/shop-${n}` }, status: 'ahead', commits: 2, complete: true })
      expect((out.files as Array<Record<string, unknown>>).map((f) => [f.path, f.previousPath, f.status, f.additions, f.deletions, f.patchOmitted])).toEqual([
        ['logo.png', null, 'added', 0, 0, 'not_given'],
        ['src/duty.ts', 'src/tax.ts', 'renamed', 0, 0, 'not_given'],
        ['src/orders.ts', null, 'modified', 2, 1, null],
      ])
      const text = textOf(r)
      expect(text).toContain('- added logo.png [no diff: not given]\n- renamed src/tax.ts → src/duty.ts [no diff: not given]\n- modified src/orders.ts (+2 −1)')
      expect(text).toContain('+export const orders = 2')
      expect(text).toContain('[REDACTED]')
      expect(text).not.toContain('a1b2c3d4')
      expect(text).not.toContain('GitHub')
    }
    // the other way round there is nothing from the merge base on; a commit GitLab does not have
    expect((await callAs(P.editor, { repository: repo.repositoryId, before: after, after: before })).structuredContent).toMatchObject({ status: 'behind', files: [] })
    const unknown = await callAs(P.editor, { repository: repo.repositoryId, before, after: 'e'.repeat(40) })
    expect(unknown.structuredContent!.code).toBe('not_found')
    expect(textOf(unknown)).toContain('GitLab has no commit')
  })

  test('a push of 301 files lists 300 and says so; a limit, an outage, a refused token, a switch and a repository that is gone each say their reason', async () => {
    const repo = await repository('none')
    await used(repo)
    const before = headOf(repo)
    const after = gitlab.commitFiles(repo.projectId, 'main', Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`gen/f-${String(i).padStart(3, '0')}.txt`, `${i}\n`])), 'Generated')
    const args = { repository: repo.repositoryId, before, after }
    const many = await callAs(P.editor, args)
    expect([many.structuredContent!.files.length, many.structuredContent!.complete, many.structuredContent!.diffBytes]).toEqual([300, false, 0])
    expect(textOf(many)).toContain('This list has at most 300 files: this push changed more')
    gitlab.failNext(1, 429, { retryAfter: '30', path: /compare/ })
    const limited = await callAs(P.editor, args)
    expect([limited.structuredContent!.code, textOf(limited).includes("GitLab's rate limit")]).toEqual(['rate_limited', true])
    for (const [status, reason] of [[502, 'gitlab_unavailable'], [401, 'gitlab_refused'], [400, 'gitlab_error']] as const) {
      gitlab.failNext(1, status, { path: /compare/ })
      expect({ status, why: why(await callAs(P.editor, args)) }).toEqual({ status, why: ['unavailable', reason] })
    }
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.gitlab_code', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    expect(why(await callAs(P.editor, args, w.app({ deps: { gitTokens: deps.gitTokens, flags } })))).toEqual(['feature_disabled', 'specs.gitlab_code'])
    flags.stop?.()
    await w.t.admin`update repositories set removed_at = now() where id = ${repo.repositoryId}`
    const gone = await callAs(P.editor, args)
    expect(gone.structuredContent!.code).toBe('repository_not_connected')
    expect(textOf(gone)).toContain("removed from the organisation's GitLab connection")
  })
})

describe('the look every 15 minutes, without a webhook', () => {
  test('the first look starts nothing; a push within the next 15 minutes is found once, with the commit before it', async () => {
    const repo = await repository('none')
    const u = await used(repo, { linkedFilesOnly: true })
    const before = headOf(repo)
    await look()
    expect(await row(repo)).toEqual({ branch: 'main', commit: before, source: null, checkedAt: new Date(w.clock.now), reportedAt: null })
    expect([await refreshes(u), await rechecks(u), await runs(u)]).toEqual([[], [], []])
    // two pushes in one period are one: from the commit known before to the newest one
    gitlab.commitFiles(repo.projectId, 'main', { 'src/orders.ts': 'export const orders = 5\n' }, 'Orders')
    const after = gitlab.commitFiles(repo.projectId, 'main', { 'docs/a.md': 'a\n' }, 'Docs')
    w.clock.now += QUARTER
    await look()
    expect(await refreshes(u)).toEqual([after])
    expect(await rechecks(u)).toEqual([after])
    // "only when a linked file changed" asks GitLab for the files of both
    expect(await runs(u)).toEqual([{ skipped: null, commit: after, before }])
    expect((await row(repo)).source).toStartWith(`look:${repo.repositoryId}:${after.slice(0, 12)}:`)
    const event = published.find((e) => e.repositoryId === repo.repositoryId)!
    expect(event).toMatchObject({ event: 'Push Hook', payload: null, push: { branch: 'main', change: 'updated', before, after, files: [], complete: false } })
    // nothing new: asked again, nothing started; and not twice within a period
    w.clock.now += QUARTER
    const calls = asked(repo)
    await look()
    await look()
    expect(asked(repo)).toBe(calls + 1)
    // the job that publishes, a second time: the subscribers know the delivery
    await w.t.admin`update jobs set status = 'queued', finished_at = null, attempts = 0 where kind = ${PUSH_FOUND_JOB} and payload->>'repository_id' = ${repo.repositoryId}`
    expect(await run(PUSH_FOUND_JOB)).toEqual([null])
    expect(await runs(u)).toHaveLength(1)
    expect(await refreshes(u)).toEqual([after])
    // back to a commit it had: that is a push too, and going there again later as well
    Bun.spawnSync(['git', 'update-ref', 'refs/heads/main', before], { cwd: gitlab.repositoryPath(repo.projectId) })
    w.clock.now += QUARTER
    await look()
    Bun.spawnSync(['git', 'update-ref', 'refs/heads/main', after], { cwd: gitlab.repositoryPath(repo.projectId) })
    w.clock.now += QUARTER
    await look()
    expect((await runs(u)).map((r) => [r.commit, r.before])).toEqual([
      [after, before],
      [before, after],
      [after, before],
    ])
  })

  test('a push the look and the webhook both see starts one thing, whichever is first', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const a = headOf(repo)
    await look()
    const b = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '1\n' }, 'B')
    w.clock.now += QUARTER
    await look()
    // the webhook's delivery was slow
    await pushed(repo, a, b)
    expect(await runs(u)).toEqual([{ skipped: null, commit: b, before: a }])
    // the webhook first: a day long nobody looks
    const c = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '2\n' }, 'C')
    await pushed(repo, b, c)
    const calls = asked(repo)
    for (const hours of [1, 22]) {
      w.clock.now += hours * 3_600_000
      await look()
    }
    expect(asked(repo)).toBe(calls)
    // a webhook that fell silent: looked at again after a day, and a push GitLab did not report is found
    const d = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '3\n' }, 'D')
    w.clock.now += 2 * 3_600_000
    await look()
    expect(asked(repo)).toBe(calls + 1)
    expect((await runs(u)).map((r) => r.commit)).toEqual([b, c, d])
    expect(await refreshes(u)).toEqual([b, c, d])
  })

  test('the head a delivery reports while a look is asking GitLab stays', async () => {
    const repo = await repository('signed')
    const u = await used(repo)
    const a = headOf(repo)
    await look()
    const b = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '1\n' }, 'B')
    w.clock.now += QUARTER
    gitlab.set({ latencyMs: 400 })
    const looking = look()
    await Bun.sleep(150)
    // both see the same push, at the same time
    const res = deliver(repo, gitlab.pushHook(repo.projectId, 'refs/heads/main', a, b))
    expect(await res).toBe(202)
    await run(GITLAB_WEBHOOK_JOB)
    await looking
    gitlab.set({ latencyMs: 0 })
    await run(PUSH_FOUND_JOB)
    expect((await runs(u)).map((r) => r.commit)).toEqual([b])
    expect((await row(repo)).commit).toBe(b)
    // and a look that read the branch before the delivery of a later push came takes the newer head back neither
    const c = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '2\n' }, 'C')
    await pushed(repo, b, c)
    const asRead = { id: repo.repositoryId, installationId: repo.installationId, defaultBranch: 'main', headBranch: 'main', headCommit: a }
    expect(await w.t.db.withOrg(A, (tx) => keepLook(tx, asRead, { commit: b, source: 'a-late-look', at: new Date(w.clock.now) }))).toBe('overtaken')
    expect((await row(repo)).commit).toBe(c)
  })

  test("GitLab's rate limit, an outage, a refused token and a branch that is gone: nothing is started or forgotten, and the next look goes on", async () => {
    const repo = await repository('none')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    const after = gitlab.commitFiles(repo.projectId, 'main', { 'src/a.ts': '1\n' }, 'A')
    for (const [status, o] of [[429, { retryAfter: '30' }], [503, {}], [404, {}], [403, {}]] as const) {
      gitlab.failNext(1, status, { ...o, path: new RegExp(`/projects/${repo.projectId}/`) })
      w.clock.now += QUARTER
      await look()
      expect({ status, commit: (await row(repo)).commit }).toEqual({ status, commit: before })
    }
    expect(await runs(u)).toEqual([])
    expect(log.lines.some((l) => l.includes('"stopped":"limited"'))).toBe(true)
    // a token the daily validation found invalid is not tried
    await w.t.admin`update git_token_credentials set state = 'invalid' where installation_id = ${repo.installationId}`
    const calls = asked(repo)
    w.clock.now += QUARTER
    await look()
    expect(asked(repo)).toBe(calls)
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${repo.installationId}`
    await look()
    expect(await runs(u)).toEqual([{ skipped: null, commit: after, before }])
  })

  test('a repository that left the connection, and another default branch: no push is made up, and what follows the code reads the new branch', async () => {
    const repo = await repository('none')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    // the default branch was changed on GitLab, and the sync noticed
    const dev = gitlab.commitFiles(repo.projectId, 'develop', { 'src/a.ts': 'dev\n' }, 'Develop', 'main')
    await w.t.admin`update repositories set default_branch = 'develop' where id = ${repo.repositoryId}`
    const heard: unknown[] = []
    const stopHearing = deps.git.bus.subscribe('test.switched', { provider: 'gitlab' }, async (e) => {
      const push = e.repositoryId === repo.repositoryId ? pushOf(e) : null
      if (push) heard.push({ branch: push.branch, before: push.before, after: push.after, again: push.again })
    })
    w.clock.now += QUARTER
    await look()
    expect(await row(repo)).toMatchObject({ branch: 'develop', commit: dev, source: expect.stringContaining(`look:${repo.repositoryId}:`) })
    expect(heard).toEqual([{ branch: 'develop', before, after: dev, again: true }])
    stopHearing()
    expect(await runs(u)).toEqual([])
    const more = gitlab.commitFiles(repo.projectId, 'develop', { 'src/a.ts': 'dev 2\n' }, 'More')
    w.clock.now += QUARTER
    await queue.enqueue({ kind: PUSH_SWEEP_JOB, payload: {}, dedupeKey: `test-sweep:${crypto.randomUUID()}` })
    await run(PUSH_SWEEP_JOB)
    await run(PUSH_LOOK_JOB)
    // removed between the look and the job that publishes
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${repo.repositoryId}`
    expect(await run(PUSH_FOUND_JOB)).toEqual([null])
    expect(await runs(u)).toEqual([])
    expect((await row(repo)).commit).toBe(more)
    expect(before).not.toBe(ZERO)
  })

  // the last test: the clock moves past the end of everyone's session
  test('nobody used it for 14 days: not looked at, unless the platform keeps an index of its code; a workspace or something happening in its project brings it back', async () => {
    const [quiet, kept, left] = [await repository('none'), await repository('none'), await repository('none')]
    const hosted = (r: typeof kept, state: string) => w.t.admin`
      insert into hosted_code_indexes (org_id, repository_id, state, changed_at) values (${A}, ${r.repositoryId}, ${state}, now()) on conflict (org_id, repository_id) do update set state = excluded.state`
    await hosted(kept, 'ready')
    await hosted(left, 'off')
    await look()
    // connected to nothing and in no workspace
    expect([asked(quiet), asked(kept), asked(left)]).toEqual([0, 1, 0])
    const inWorkspace = await repository('none')
    const ws = await workspace(inWorkspace.repositoryId)
    const inProject = await repository('none')
    const u = await used(inProject)
    await w.t.admin`delete from workspace_repositories where workspace_id = ${u.workspaceId}`
    await look()
    expect([asked(quiet), asked(inWorkspace), asked(inProject)]).toEqual([0, 1, 1])
    w.clock.now += 14 * DAY - 60_000
    await look()
    expect([asked(inWorkspace), asked(inProject)]).toEqual([2, 2])
    w.clock.now += QUARTER
    await look()
    expect([asked(quiet), asked(inWorkspace), asked(inProject)]).toEqual([0, 2, 2])
    // WIS-1: an index is to follow its repository for as long as it is kept
    expect([asked(kept), asked(left)]).toEqual([3, 0])
    await hosted(kept, 'over_limit')
    // used again
    await w.t.admin`update workspaces set last_active_at = ${new Date(w.clock.now)} where id = ${ws}`
    await w.t.db.withOrg(A, (tx) =>
      recordSpecsEvent(tx, sctx, { projectId: u.projectId, verb: 'specs.work_item.updated', objectType: 'work_item', objectId: crypto.randomUUID(), source: 'person', actorUserId: P.editor.userId, data: { item: 'GP-1', fields: ['title'] } }),
    )
    // the activity has the database's time, which is not the test's
    await w.t.admin`update spec_activity set at = ${new Date(w.clock.now)} where project_id = ${u.projectId} and object_type = 'work_item'`
    await look()
    expect([asked(quiet), asked(inWorkspace), asked(inProject)]).toEqual([0, 3, 3])
    // a deleted workspace and an archived project count for nothing
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = ${new Date(w.clock.now)} where id = ${ws}`
    await w.t.admin`update spec_projects set archived_at = ${new Date(w.clock.now)} where id = ${u.projectId}`
    w.clock.now += QUARTER
    await look()
    expect([asked(inWorkspace), asked(inProject)]).toEqual([3, 3])
    expect([asked(kept), asked(left)]).toEqual([3, 0])
  })
})
