/**
 * SAG-07 M2 on PostgreSQL: the hosted code index's platform side. Signed `push` webhooks go through the real route
 * (OPS-01's fake GitHub signs nothing here: the App's webhook secret does) and PLT-05's `github.webhook` job to the
 * Git event bus, where the code index subscriber enqueues `code_index.refresh` jobs; the jobs, the status route, the
 * rebuild route and `searchCode` call PLT-15's `createFakeRunnerCalls`, which plays each workspace's runner (its
 * index per repository, a refusal, a timeout, a lost connection).
 *
 * Covered (#397): a push to the default branch refreshes each running workspace that checks the repository out, once
 * per push; other branches, tags, deletions and other repositories change nothing; a stopped workspace is never woken,
 * its pending commit is the newest push and counted once per push, and its first status after the start clears it;
 * the runner's refusal, timeout and lost connection; an error stored as a code and a sentence without a path or a
 * secret; `searchCode` (hits masked, null when asleep, indexing, refused or switched off); the status route (live,
 * cached, access, 401, another organisation); Rebuild index (202 with the audit row and a full refresh acting for the
 * person, 409, 404, 403, 400, idempotency, 429, 401, another organisation); the kill switch `specs.code_index`
 * (pushes, queued jobs, the rebuild route, searches, then on again); and that no metric label is UUID-shaped and no
 * path or key reaches a log line, an audit row, a job payload or a kept status. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { REPOSITORY_SUBMODULES } from '@nexgile/platform-client'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { CodeIndexRepoStatus, CodeIndexSearchResult } from '@nexgile/shared/protocol'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { sign, testFixtures } from '../../../test/helpers/github-world.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { RunnerCalls } from '../../modules/runners/call-runner.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { pushKey } from '../../modules/git/push.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { codeIndexEnvOf, REFRESH_TIMEOUT_MS, STATUS_TIMEOUT_MS, type CodeIndexEnv } from '../env.ts'
import { refreshDedupeKey, registerCodeIndexPushes, REFRESH_JOB } from '../push-events.ts'
import { registerCodeIndexJobs, runRefreshJob } from '../refresh-job.ts'
import { searchCode, searchCodeAcross } from '../search.ts'

setDefaultTimeout(30_000)

const ENGINE_WS = 'engine-ws-code-index'
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
/** A fake AWS access key id, built at run time so no key shape is in the source. */
const AWS_KEY = ['AK', 'IA', 'QQQQ', 'TESTKEYEXAMP'].join('')
/** The runner's folder of a checkout: never in a kept status, a log line or an answer. */
const RUNNER_PATH = '/data/workspace/cix-secret-folder/src/payments/charge.ts'

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let runner: FakeRunnerCalls
let env: CodeIndexEnv
let queue: JobQueue
let removePushes: () => void
/** Every other app of this file (their log lines join the scan). */
const apps: WorldApp[] = []
const flag = { on: true }
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider' | 'stranger', Person>
let A = ''
let B = ''

/** Org A's installation and repositories (`app` defaults to main, `lib` to trunk), and org B's one repository. */
const repo = { app: '', lib: '', other: '' }
const names = { app: '', lib: '', other: '' }
const external = { installation: 0, app: 0, lib: 0, otherInstallation: 0, other: 0 }

const sha = (n: number) => n.toString(16).padStart(40, 'c')
let commits = 0
const nextCommit = () => sha(0x1000 + ++commits)

// ---- the fake runner: one index per workspace and repository ----

interface FakeIndex {
  state: 'idle' | 'indexing' | 'ready' | 'error'
  commit: string
  fileCount: number
  lastError?: CodeIndexRepoStatus['lastError']
  leftOut?: unknown
  submodules?: unknown
  fileTotal?: unknown
  areas?: unknown
}
/** workspace id → repository full name → its index on that workspace's runner. */
const indexes = new Map<string, Map<string, FakeIndex>>()
/** What the next `codebaseIndex:refresh` does instead of answering (null: it answers). */
let refreshFails: ((args: unknown[]) => never) | null = null
let statusFails: (() => never) | null = null
/** What `codebaseIndex:search` answers. */
let searchAnswer: (req: { repository: string; query: string; maxHits: number; maxChars: number }) => Partial<CodeIndexSearchResult> = (req) => ({ repository: req.repository, commit: '', hits: [], otherFiles: [], terms: [] })

const indexOf = (workspaceId: string, repository: string): FakeIndex => {
  let ws = indexes.get(workspaceId)
  if (!ws) indexes.set(workspaceId, (ws = new Map()))
  let ix = ws.get(repository)
  if (!ix) ws.set(repository, (ix = { state: 'idle', commit: '', fileCount: 0 }))
  return ix
}

const statusOf = (repository: string, ix: FakeIndex): CodeIndexRepoStatus => ({
  repository,
  root: RUNNER_PATH,
  state: ix.state,
  fileCount: ix.fileCount,
  fileTotal: (ix.fileTotal ?? ix.fileCount) as number,
  chunkCount: ix.fileCount * 3,
  symbolCount: ix.fileCount * 2,
  truncated: ix.areas !== undefined,
  ...(ix.areas ? { areas: ix.areas as CodeIndexRepoStatus['areas'] } : {}),
  watching: false,
  updatedAt: w.clock.now,
  commit: ix.commit,
  ...(ix.lastError ? { lastError: ix.lastError } : {}),
  ...(ix.leftOut ? { leftOut: ix.leftOut as CodeIndexRepoStatus['leftOut'] } : {}),
  ...(ix.submodules ? { submodules: ix.submodules as CodeIndexRepoStatus['submodules'] } : {}),
  error: `git said something about ${RUNNER_PATH}`,
})

function fakeRunner(): FakeRunnerCalls {
  const r = createFakeRunnerCalls()
  r.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  r.onCall('codebaseIndex:status', (args, call) => {
    statusFails?.()
    expect(args[0]).toBe(ENGINE_WS)
    return [...(indexes.get(call.target.workspaceId) ?? new Map<string, FakeIndex>()).entries()].map(([name, ix]) => statusOf(name, ix))
  })
  r.onCall('codebaseIndex:refresh', (args, call) => {
    refreshFails?.(args)
    const req = args[1] as { repository: string; commit: string; full?: boolean }
    const ix = indexOf(call.target.workspaceId, req.repository)
    Object.assign(ix, { state: 'ready', commit: req.commit, fileCount: req.full ? 40 : 41 })
    return statusOf(req.repository, ix)
  })
  r.onCall('codebaseIndex:search', (args) => searchAnswer(args[1] as never))
  return r
}

// ---- helpers ----

async function setup(): Promise<void> {
  const now = new Date(w.clock.now)
  const k = Date.now() % 1_000_000
  const insert = async (orgId: string, inst: string, instExternal: number, list: Array<{ key: 'app' | 'lib' | 'other'; name: string; branch: string; ext: number }>) => {
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${inst}, ${orgId}, 'github', ${String(instExternal)}, ${`cix-${instExternal}`}, 'organization', 'selected', ${now}, ${now})`
    for (const r of list) {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${orgId}, ${inst}, 'github', ${String(r.ext)}, ${r.name}, ${r.branch}, true, ${`http://127.0.0.1:4110/${r.name}`}, ${`http://127.0.0.1:4110/${r.name}.git`}, ${now})`
      repo[r.key] = id
      names[r.key] = r.name
      external[r.key] = r.ext
    }
  }
  external.installation = 31_000_000 + k
  external.otherInstallation = 32_000_000 + k
  await insert(A, Bun.randomUUIDv7(), external.installation, [
    { key: 'app', name: `cix-${k}/app`, branch: 'main', ext: 33_000_000 + k },
    { key: 'lib', name: `cix-${k}/lib`, branch: 'trunk', ext: 34_000_000 + k },
  ])
  await insert(B, Bun.randomUUIDv7(), external.otherInstallation, [{ key: 'other', name: `cix-b-${k}/app`, branch: 'main', ext: 35_000_000 + k }])
}

let wsCount = 0
/** A workspace of org A (owner P.owner, the editor added as `editor`), checking out `repos`, in `state`. */
async function workspace(state: 'running' | 'stopped', repos: string[] = [repo.app], orgId = A, owner = P.owner): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${orgId}, ${`cix-ws-${++wsCount}`}, ${owner.userId}, 'interactive', ${state}, ${state}, ${now}, 'fake', ${now})`
  let i = 0
  for (const r of repos) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${r}, ${i++})`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${orgId}, ${owner.userId}, 'owner', ${owner.userId}, ${now})`
  if (orgId === A) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${orgId}, ${P.editor.userId}, 'editor', ${owner.userId}, ${now})`
  return id
}

const setState = (id: string, state: 'running' | 'stopped') => w.t.admin`update workspaces set state = ${state}, desired_state = ${state} where id = ${id}`

async function row(workspaceId: string, repositoryId = repo.app): Promise<{ commit: string | null; pending: string | null; pushes: number; status: Record<string, unknown> | null; statusText: string | null }> {
  const [r] = (await w.t.admin`
    select index_commit, index_pending_commit, index_pending_pushes, index_status, index_status::text as status_text
    from workspace_repositories where workspace_id = ${workspaceId} and repository_id = ${repositoryId}`) as Array<Record<string, any>>
  return { commit: r!.index_commit, pending: r!.index_pending_commit, pushes: r!.index_pending_pushes, status: r!.index_status, statusText: r!.status_text }
}

/** A signed delivery to the webhook route. */
async function webhook(event: string, payload: Record<string, unknown>, deliveryId: string = Bun.randomUUIDv7()): Promise<string> {
  const body = JSON.stringify(payload)
  const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': deliveryId, 'x-hub-signature-256': sign(gh.webhookSecret, body), 'user-agent': 'GitHub-Hookshot/test' },
    body,
  })
  await res.body?.cancel()
  expect(res.status).toBeLessThan(300)
  return deliveryId
}

const pushPayload = (key: 'app' | 'lib' | 'other', ref: string, after: string, extra: Record<string, unknown> = {}) => ({
  ref,
  before: sha(1),
  after,
  installation: { id: key === 'other' ? external.otherInstallation : external.installation },
  repository: { id: external[key], full_name: names[key], private: true, default_branch: key === 'lib' ? 'trunk' : 'main' },
  ...extra,
})

/** Runs every due job of `kind` the way the worker does; returns each one's error (null when it worked). */
async function runQueued(kind: string): Promise<Array<Error | null>> {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('code-index-test', [kind], 100, 60)) {
    const ctx: JobContext = {
      jobId: job.id,
      kind,
      orgId: job.orgId,
      attempt: job.attempt,
      maxAttempts: job.maxAttempts,
      log: log.logger,
      signal: new AbortController().signal,
      db: w.t.db,
      queue,
      now: () => new Date(w.clock.now),
    }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'code-index-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'code-index-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** Sends a push and runs its webhook job and the refresh jobs it enqueued. */
async function push(key: 'app' | 'lib' | 'other', ref: string, after: string, extra: Record<string, unknown> = {}, deliveryId?: string): Promise<{ deliveryId: string; refreshes: Array<Error | null> }> {
  const id = await webhook('push', pushPayload(key, ref, after, extra), deliveryId)
  const hooks = await runQueued(WEBHOOK_JOB)
  expect(hooks.filter(Boolean)).toEqual([])
  return { deliveryId: id, refreshes: await runQueued(REFRESH_JOB) }
}

const refreshJobsOf = async (workspaceId: string): Promise<Array<{ payload: Record<string, unknown>; dedupe: string | null }>> =>
  ((await w.t.admin`select payload, dedupe_key from jobs where kind = ${REFRESH_JOB} and payload->>'workspaceId' = ${workspaceId} order by created_at, id`) as Array<{ payload: Record<string, unknown>; dedupe_key: string | null }>).map(
    (r) => ({ payload: r.payload, dedupe: r.dedupe_key }),
  )

const callsTo = (workspaceId: string, channel?: string) => runner.calls.filter((x) => x.target.workspaceId === workspaceId && (!channel || x.channel === channel))

const statusPath = (orgId: string, ws: string) => `/api/v1/orgs/${orgId}/workspaces/${ws}/code-index`
const rebuildPath = (orgId: string, ws: string) => `/api/v1/orgs/${orgId}/workspaces/${ws}/code-index/rebuild`

async function auditRows(action: string, targetId: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select * from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, seq`) as Array<Record<string, any>>
}

function runnerCallsOf(r: FakeRunnerCalls): RunnerCalls {
  return { ...r.deps, openConnections: () => 0, close: () => {} }
}

/** Another app with the fake runner and its own rate limit store (a test that sends several rebuilds as one person). */
const freshApi = (): WorldApp => {
  const a = w.app({ deps: { runnerCalls: runnerCallsOf(runner) } })
  apps.push(a)
  return a
}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'cix')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  // an editor of the organisation who is not on any workspace's access list
  P.stranger = c.members.A.viewer
  await setup()
  runner = fakeRunner()
  api = w.app({ deps: { runnerCalls: runnerCallsOf(runner) } })
  env = { ...codeIndexEnvOf(api.deps), logger: log.logger, runnerCalls: runner.deps, enabled: () => flag.on, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  // as main.ts registers them for the worker role
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerCodeIndexJobs(registry, () => env)
  removePushes = registerCodeIndexPushes({ bus: w.deps.git.bus, db: w.t.db, logger: log.logger, enabled: () => flag.on })
}, 120_000)

afterAll(async () => {
  removePushes?.()
  await gh?.stop()
  if (!w) return
  // No runner path, key or runner text in a log line, an answer, an audit row, a job payload or a kept status
  const texts = [...log.lines, ...api.lines, ...w.lines, ...apps.flatMap((a) => a.lines)]
  const audit = (await w.t.admin`select details::text as t from audit_events where action like 'code_index.%'`) as Array<{ t: string }>
  const payloads = (await w.t.admin`select payload::text as t from jobs where kind = ${REFRESH_JOB}`) as Array<{ t: string }>
  const kept = (await w.t.admin`select coalesce(index_status::text, '') as t from workspace_repositories where org_id = ${A}`) as Array<{ t: string }>
  for (const r of [...audit, ...payloads, ...kept]) texts.push(r.t)
  const leaks = texts.filter((t) => t.includes('cix-secret-folder') || t.includes(AWS_KEY) || t.includes('git said'))
  await w.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(() => {
  flag.on = true
  refreshFails = null
  statusFails = null
  if (w) w.clock.now += 61_000
})

// ---- pushes ----

describe('a push to the default branch', () => {
  test('refreshes each running workspace that checks the repository out, acting for the automation and never waking one', async () => {
    const one = await workspace('running')
    const two = await workspace('running', [repo.lib, repo.app])
    const asleep = await workspace('stopped')
    const unrelated = await workspace('running', [repo.lib])
    const commit = nextCommit()
    const { refreshes, deliveryId } = await push('app', 'refs/heads/main', commit)
    expect(refreshes.filter(Boolean)).toEqual([])
    for (const ws of [one, two]) {
      const calls = callsTo(ws, 'codebaseIndex:refresh')
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ service: 'code-index', actingFor: { automation: 'code-index' }, wake: false, timeoutMs: REFRESH_TIMEOUT_MS })
      expect(calls[0]!.args).toEqual([ENGINE_WS, { repository: names.app, commit }])
      expect(await row(ws)).toMatchObject({ commit, pending: null, pushes: 0, status: { state: 'ready', fileCount: 41, commit } })
    }
    // the stopped workspace is not called (no wake), the other repository's workspace not at all
    expect(callsTo(asleep)).toEqual([])
    expect(callsTo(unrelated)).toEqual([])
    expect(await row(asleep)).toMatchObject({ commit: null, pending: commit, pushes: 1 })
    // one job per workspace, keyed by workspace, repository and push; ids and a commit only
    const jobs = await refreshJobsOf(one)
    expect(jobs).toEqual([{ payload: { workspaceId: one, repositoryId: repo.app, commit }, dedupe: refreshDedupeKey(one, repo.app, pushKey(commit, deliveryId)) }])
    expect(log.entries().filter((e) => e.event === 'code_index.refresh_requested' && e.workspace_id === one)).toEqual([
      expect.objectContaining({ commit: commit.slice(0, 12), repository_id: repo.app }),
    ])
  })

  test('the same push delivered again enqueues nothing more; #1265: a forced push back to a commit the branch had refreshes again', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    const first = await push('app', 'refs/heads/main', commit)
    await push('app', 'refs/heads/main', commit, {}, first.deliveryId)
    expect(await refreshJobsOf(ws)).toHaveLength(1)
    expect(callsTo(ws, 'codebaseIndex:refresh')).toHaveLength(1)
    const next = nextCommit()
    // forward, back by force, and forward again
    for (const to of [next, commit, next]) {
      await push('app', 'refs/heads/main', to, { forced: to === commit })
      expect(callsTo(ws, 'codebaseIndex:refresh').at(-1)!.args).toEqual([ENGINE_WS, { repository: names.app, commit: to }])
    }
    expect(callsTo(ws, 'codebaseIndex:refresh')).toHaveLength(4)
  })

  test("pushes to another branch, a tag, a deletion and another organisation's repository change nothing", async () => {
    const ws = await workspace('running')
    const before = await row(ws)
    await push('app', 'refs/heads/feature/x', nextCommit())
    await push('app', 'refs/heads/main-old', nextCommit())
    await push('app', 'refs/tags/v1.0.0', nextCommit())
    await push('app', 'refs/heads/main', '0'.repeat(40), { deleted: true })
    await push('other', 'refs/heads/main', nextCommit())
    expect(await refreshJobsOf(ws)).toEqual([])
    expect(callsTo(ws)).toEqual([])
    expect(await row(ws)).toEqual(before)
  })

  test("the default branch is the push's own (GitHub's at the time of the push), else the synced one", async () => {
    const ws = await workspace('running', [repo.lib])
    // lib's default branch is trunk: a push to main is another branch
    await push('lib', 'refs/heads/main', nextCommit())
    expect(callsTo(ws)).toEqual([])
    const trunk = nextCommit()
    await push('lib', 'refs/heads/trunk', trunk)
    expect((await row(ws, repo.lib)).commit).toBe(trunk)
    // the default branch was renamed on GitHub before the sync: the payload's wins
    const develop = nextCommit()
    await push('lib', 'refs/heads/develop', develop, { repository: { id: external.lib, full_name: names.lib, private: true, default_branch: 'develop' } })
    expect((await row(ws, repo.lib)).commit).toBe(develop)
    // a payload without it falls back to the synced column
    const synced = nextCommit()
    await push('lib', 'refs/heads/trunk', synced, { repository: { id: external.lib, full_name: names.lib, private: true } })
    expect((await row(ws, repo.lib)).commit).toBe(synced)
  })
})

describe('a stopped workspace', () => {
  test('keeps the newest push as pending, counts each push once, and clears it at its first status after the start', async () => {
    const ws = await workspace('stopped')
    const c1 = nextCommit()
    const c2 = nextCommit()
    const first = await push('app', 'refs/heads/main', c1)
    await push('app', 'refs/heads/main', c1, {}, first.deliveryId)
    await push('app', 'refs/heads/main', c2)
    expect(await row(ws)).toMatchObject({ commit: null, pending: c2, pushes: 2 })
    expect(callsTo(ws)).toEqual([])
    // the redelivered webhook added no job: two deferred refreshes, one per commit
    expect(log.entries().filter((e) => e.event === 'code_index.refresh_deferred' && e.workspace_id === ws)).toHaveLength(2)
    // the status route answers what was kept, without asking the runner
    const kept = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(kept.status, kept.text).toBe(200)
    expect(kept.body).toMatchObject({ cached: true, repositories: [{ repositoryId: repo.app, fullName: names.app, state: 'unknown', commit: null, pendingCommit: c2, pendingPushes: 2 }] })
    expect(callsTo(ws)).toEqual([])
    // started: the runner caught up to the default branch by itself; its status clears the pending commit
    await setState(ws, 'running')
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit: c2, fileCount: 12 })
    const live = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(live.body).toMatchObject({ cached: false, repositories: [{ state: 'ready', commit: c2, pendingCommit: null, pendingPushes: 0, fileCount: 12 }] })
    expect(await row(ws)).toMatchObject({ commit: c2, pending: null, pushes: 0 })
  })

  test('a status from before the pending commit keeps it; a push of the commit already indexed is not pending', async () => {
    const ws = await workspace('stopped')
    const old = nextCommit()
    const pushed = nextCommit()
    await setState(ws, 'running')
    await push('app', 'refs/heads/main', old)
    await setState(ws, 'stopped')
    await push('app', 'refs/heads/main', old, {}, undefined)
    expect(await row(ws)).toMatchObject({ commit: old, pending: null, pushes: 0 })
    await push('app', 'refs/heads/main', pushed)
    await setState(ws, 'running')
    // still building from the old commit at the start
    Object.assign(indexOf(ws, names.app), { state: 'indexing', commit: old })
    const res = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(res.body.repositories[0]).toMatchObject({ state: 'indexing', commit: old, pendingCommit: pushed, pendingPushes: 1 })
  })

  test('stopped between the read and the call: the push is kept as pending', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    refreshFails = () => {
      throw new RunnerCallError('workspace_unavailable', 'The workspace is not running.', 'stopped')
    }
    await push('app', 'refs/heads/main', commit)
    expect(await row(ws)).toMatchObject({ pending: commit, pushes: 1 })
  })
})

describe("the runner's failures", () => {
  const payload = (ws: string, commit: string) => ({ workspaceId: ws, repositoryId: repo.app, commit })
  const ctx = (attempt: number) => ({ orgId: A, attempt, maxAttempts: 4 })

  test('a refusal is kept as it is and not retried', async () => {
    const ws = await workspace('running')
    refreshFails = () => {
      throw Object.assign(new Error('unknown_repository: This repository is not checked out here.'), { data: { reason: 'unknown_repository' } })
    }
    expect(await runRefreshJob(env, payload(ws, nextCommit()), ctx(1))).toBe('refused')
    expect(await row(ws)).toMatchObject({ commit: null, pending: null, pushes: 0, status: null })
  })

  test('no answer within the timeout: the refresh goes on there', async () => {
    const ws = await workspace('running')
    refreshFails = () => {
      throw new RunnerCallError('timeout', 'The runner did not answer in time.', 'timeout')
    }
    expect(await runRefreshJob(env, payload(ws, nextCommit()), ctx(1))).toBe('timeout')
  })

  test('a lost connection is retried, and after the last attempt the push waits as pending', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    refreshFails = () => {
      throw new RunnerCallError('disconnected', 'The connection to the runner closed.', 'closed')
    }
    await expect(runRefreshJob(env, payload(ws, commit), ctx(1))).rejects.toBeInstanceOf(RunnerCallError)
    expect((await row(ws)).pending).toBeNull()
    expect(await runRefreshJob(env, payload(ws, commit), ctx(4))).toBe('unreachable')
    expect(await row(ws)).toMatchObject({ pending: commit, pushes: 1 })
  })

  test('a refresh that fails on a file keeps an error code and a sentence, with no path, runner folder or secret', async () => {
    const ws = await workspace('running')
    const good = nextCommit()
    await push('app', 'refs/heads/main', good)
    // the runner keeps the previous index and reports the failure in its status
    const ix = indexOf(ws, names.app)
    ix.lastError = { code: 'index_failed', message: `Could not read ${RUNNER_PATH}: permission denied (token=${AWS_KEY}) at src/payments/charge.ts`, at: w.clock.now }
    const res = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(res.body.repositories[0]).toMatchObject({ state: 'ready', commit: good, lastError: { code: 'index_failed' } })
    const message = res.body.repositories[0].lastError.message as string
    expect(message).toContain('Could not read')
    expect(message).not.toContain('cix-secret-folder')
    expect(message).not.toContain('charge.ts')
    expect(message).not.toContain(AWS_KEY)
    const kept = await row(ws)
    expect(kept.statusText).not.toContain('cix-secret-folder')
    expect(kept.statusText).not.toContain('charge.ts')
    expect(kept.statusText).not.toContain(AWS_KEY)
    // the runner's folder, its watcher and Git's own text are not kept
    expect(Object.keys(kept.status!).sort()).toEqual(['areas', 'chunkCount', 'commit', 'fileCount', 'fileTotal', 'lastError', 'leftOut', 'state', 'submodules', 'symbolCount', 'truncated', 'updatedAt'])
    delete ix.lastError
  })

  test('a job with a bad payload, or for a workspace or repository that is gone, does nothing', async () => {
    const ws = await workspace('running')
    expect(await runRefreshJob(env, { workspaceId: ws, repositoryId: repo.app, commit: '--upload-pack=touch /tmp/p' }, ctx(1))).toBe('invalid')
    expect(await runRefreshJob(env, { workspaceId: 'nope', repositoryId: repo.app, commit: nextCommit() }, ctx(1))).toBe('invalid')
    expect(await runRefreshJob(env, payload(Bun.randomUUIDv7(), nextCommit()), ctx(1))).toBe('gone')
    expect(await runRefreshJob(env, { ...payload(ws, nextCommit()), repositoryId: repo.lib }, ctx(1))).toBe('gone')
    // another organisation's job cannot reach this workspace (row-level security)
    expect(await runRefreshJob(env, payload(ws, nextCommit()), { orgId: B, attempt: 1, maxAttempts: 4 })).toBe('gone')
    expect(callsTo(ws)).toEqual([])
  })
})

// ---- the status route ----

describe('GET …/code-index', () => {
  test("asks the running workspace's runner for the caller, keeps the answer and never caches it in the browser", async () => {
    const ws = await workspace('running', [repo.app, repo.lib])
    const commit = nextCommit()
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit, fileCount: 7 })
    Object.assign(indexOf(ws, names.lib), { state: 'indexing', commit: '', fileCount: 0 })
    const res = await api.call(P.editor, 'GET', statusPath(A, ws))
    expect(res.status, res.text).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.body).toEqual({
      cached: false,
      repositories: [
        expect.objectContaining({ repositoryId: repo.app, fullName: names.app, state: 'ready', fileCount: 7, chunkCount: 21, symbolCount: 14, commit, pendingCommit: null, pendingPushes: 0, lastError: null, leftOut: null }),
        expect.objectContaining({ repositoryId: repo.lib, fullName: names.lib, state: 'indexing', commit: null, leftOut: null }),
      ],
    })
    expect(res.text).not.toContain('cix-secret-folder')
    expect(res.text).not.toContain('watching')
    const calls = callsTo(ws, 'codebaseIndex:status')
    expect(calls.at(-1)).toMatchObject({ service: 'code-index', actingFor: { userId: P.editor.userId }, wake: false, timeoutMs: STATUS_TIMEOUT_MS })
  })

  test("CIX-1: what the index left out is answered and kept as the runner counted it, with nothing that is not a count, a known reason or a plain label", async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    const groups = [
      { reason: 'unknown_type', label: '.xyz', files: 300 },
      { reason: 'dependency', label: 'node_modules', files: 100 },
      { reason: 'unknown_type', label: '', files: 4 },
      { reason: 'over_limit', label: null, files: 2 },
    ]
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit, fileCount: 7, leftOut: { files: 406, groups, asText: [{ label: 'BPMN', files: 2 }] } })
    const live = await api.call(P.editor, 'GET', statusPath(A, ws))
    // CIX-8: the files that are searched as plain text only, by their type
    expect(live.body.repositories[0].leftOut).toEqual({ files: 406, groups, asText: [{ label: 'BPMN', files: 2 }] })
    // the runner silent: the kept copy says the same
    statusFails = () => {
      throw new RunnerCallError('timeout', 'The runner did not answer in time.', 'timeout')
    }
    const kept = await api.call(P.editor, 'GET', statusPath(A, ws))
    expect(kept.body).toMatchObject({ cached: true, repositories: [{ leftOut: { files: 406, groups, asText: [{ label: 'BPMN', files: 2 }] } }] })
    statusFails = null

    // a runner that sends a path, a reason nobody knows, or no numbers: only what is usable is kept
    Object.assign(indexOf(ws, names.app), {
      leftOut: {
        files: 9,
        groups: [
          { reason: 'dependency', label: `${RUNNER_PATH}/node_modules`, files: 5 },
          { reason: 'made_up', label: '.a', files: 3 },
          { reason: 'binary', label: null, files: -1 },
          { reason: 'unknown_type', label: 'a\nb', files: 1 },
          null,
        ],
        asText: [{ label: 'DMN', files: 1 }, { label: `${RUNNER_PATH}/a.bpmn`, files: 1 }, { label: 'BPMN', files: 0 }, { label: 7, files: 1 }, null],
        path: RUNNER_PATH,
      },
    })
    const odd = await api.call(P.editor, 'GET', statusPath(A, ws))
    expect(odd.body.repositories[0].leftOut).toEqual({ files: 9, groups: [{ reason: 'dependency', label: null, files: 5 }, { reason: 'unknown_type', label: null, files: 1 }], asText: [{ label: 'DMN', files: 1 }] })
    expect((await row(ws)).statusText).not.toContain('cix-secret-folder')
    for (const leftOut of ['x', { files: 3 }, { files: 'many', groups: 'all' }]) {
      Object.assign(indexOf(ws, names.app), { leftOut })
      expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body.repositories[0].leftOut).toBeNull()
    }
  })

  test('RPO-6: how much of a large repository is indexed, by which folders, is answered and kept, with nothing that is no folder and no count', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    const areas = [
      { folder: 'systems/claims', files: 12_000, indexed: 12_000 },
      { folder: 'docs/日本語', open: true, files: 3, indexed: 1 },
    ]
    const answered = areas.map((a) => ({ open: false, ...a }))
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit, fileCount: 42_000, fileTotal: 90_000, areas })
    const live = await api.call(P.editor, 'GET', statusPath(A, ws))
    expect(live.body.repositories[0]).toMatchObject({ fileCount: 42_000, fileTotal: 90_000, truncated: true, areas: answered })
    statusFails = () => {
      throw new RunnerCallError('timeout', 'The runner did not answer in time.', 'timeout')
    }
    expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body).toMatchObject({ cached: true, repositories: [{ fileTotal: 90_000, truncated: true, areas: answered }] })
    statusFails = null

    Object.assign(indexOf(ws, names.app), {
      fileTotal: 'many',
      areas: [null, 'src', { folder: '' }, { folder: 'x'.repeat(1001), files: 1, indexed: 1 }, { folder: 'src', open: 'yes', files: -4, indexed: 1.5, secret: 1 }],
    })
    expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body.repositories[0]).toMatchObject({ fileTotal: null, areas: [{ folder: 'src', open: false, files: 0, indexed: 0 }] })
    expect((await row(ws)).statusText).not.toContain('secret')
    // more rows than a project and its runs can have
    Object.assign(indexOf(ws, names.app), { areas: Array.from({ length: 400 }, (_, i) => ({ folder: `f${i}`, files: 1, indexed: 1 })) })
    expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body.repositories[0].areas).toHaveLength(150)
    // the longest names there can be, in another script: what has room in the row is kept
    const deep = (i: number) => `${i}`.padStart(4, '0') + '請'.repeat(996)
    Object.assign(indexOf(ws, names.app), { areas: Array.from({ length: 150 }, (_, i) => ({ folder: deep(i), files: 1, indexed: 1 })), leftOut: { files: 40, groups: Array.from({ length: 40 }, (_, i) => ({ reason: 'dependency', label: `${i}`.padEnd(64, 'x'), files: 1 })) } })
    const long = await api.call(P.editor, 'GET', statusPath(A, ws))
    expect([long.status, long.body.repositories[0].areas.length, long.body.repositories[0].leftOut.groups.length]).toEqual([200, 50, 40])
    Object.assign(indexOf(ws, names.app), { areas: [{ folder: 'a\u0000b', files: 1, indexed: 1 }, { folder: 'a\ud800', files: 1, indexed: 1 }], leftOut: undefined })
    expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body.repositories[0].areas).toEqual([])
    // with room for all of them there is no list
    Object.assign(indexOf(ws, names.app), { fileTotal: undefined, areas: undefined })
    expect((await api.call(P.editor, 'GET', statusPath(A, ws))).body.repositories[0]).toMatchObject({ fileTotal: 42_000, areas: [], truncated: false })
  })

  test('RPO-11: the submodules and why one is not read are answered and kept, with nothing that is no path, no repository name and no known reason', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    const good = [
      { path: 'libs/core', repository: 'acme/core', host: null, state: 'not_connected' },
      { path: 'libs/tool', repository: 'other/tool', host: 'git.example.test:8443', state: 'other_host' },
      { path: 'libs/x', repository: null, host: null, state: 'refused' },
    ]
    Object.assign(indexOf(ws, names.app), {
      state: 'ready',
      commit,
      submodules: [
        ...good,
        // an address with a password, a runner's folder and a sentence are no names
        { path: 'libs/secret', repository: `https://u:${AWS_KEY}@git.example.test/a/b`, host: `u:${AWS_KEY}@git.example.test`, state: 'other_host', note: RUNNER_PATH },
        { path: RUNNER_PATH, repository: null, host: null, state: 'refused' },
        { path: '../outside', repository: null, host: null, state: 'refused' },
        { path: 'libs/odd', repository: 'a/b', host: null, state: 'odd' },
        null,
        'libs/text',
      ],
    })
    const want = [...good, { path: 'libs/secret', repository: null, host: null, state: 'other_host' }]
    const res = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(res.status, res.text).toBe(200)
    expect(res.body.repositories[0].submodules).toEqual(want)
    const kept = await row(ws)
    expect((kept.status as { submodules: unknown }).submodules).toEqual(want)
    for (const secret of [AWS_KEY, 'cix-secret-folder']) expect(kept.statusText).not.toContain(secret)

    // more than a repository has: the first ones, and never more than the column holds
    Object.assign(indexOf(ws, names.app), { submodules: Array.from({ length: 5_000 }, (_, i) => ({ path: `libs/${String(i).padStart(4, '0')}${'x'.repeat(500)}`, repository: 'acme/core', host: null, state: 'not_connected' })) })
    w.clock.now += 61_000
    const many = (await api.call(P.owner, 'GET', statusPath(A, ws))).body.repositories[0].submodules as unknown[]
    expect(many.length).toBeGreaterThan(10)
    // these have long names: fewer than a repository may have
    expect(many.length).toBeLessThan(REPOSITORY_SUBMODULES)
    expect(JSON.stringify(many).length).toBeLessThan(41_000)
    // none: nothing is said
    Object.assign(indexOf(ws, names.app), { submodules: undefined })
    w.clock.now += 61_000
    expect((await api.call(P.owner, 'GET', statusPath(A, ws))).body.repositories[0].submodules).toBeUndefined()
  })

  test('answers what it kept when the runner does not answer', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    await push('app', 'refs/heads/main', commit)
    statusFails = () => {
      throw new RunnerCallError('timeout', 'The runner did not answer in time.', 'timeout')
    }
    const res = await api.call(P.owner, 'GET', statusPath(A, ws))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ cached: true, repositories: [{ state: 'ready', commit }] })
  })

  test('access is as workspaces.get gives it: 401 signed out, 404 for another organisation, the same answer for a person not on the workspace', async () => {
    const ws = await workspace('stopped')
    expect((await api.call(null, 'GET', statusPath(A, ws))).status).toBe(401)
    expect((await api.call(P.outsider, 'GET', statusPath(A, ws))).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', statusPath(B, ws))).status).toBe(404)
    expect((await api.call(P.owner, 'GET', statusPath(A, Bun.randomUUIDv7()))).status).toBe(404)
    const get = await api.call(P.stranger, 'GET', `/api/v1/orgs/${A}/workspaces/${ws}`)
    const index = await api.call(P.stranger, 'GET', statusPath(A, ws))
    expect(get.status).toBeGreaterThanOrEqual(400)
    expect([index.status, index.body.error?.code]).toEqual([get.status, get.body.error?.code])
    expect(index.text).not.toContain(names.app)
  })
})

// ---- Rebuild index ----

describe('POST …/code-index/rebuild', () => {
  test('as the owner: 202, the audit row, and a full refresh of the commit the runner has, acting for the person', async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    await push('app', 'refs/heads/main', commit)
    const res = await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })
    expect(res.status, res.text).toBe(202)
    expect(res.body).toEqual({ queued: true })
    const audit = await auditRows('code_index.rebuild_requested', ws)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ org_id: A, actor_type: 'user', actor_id: P.owner.userId, target_type: 'workspace', outcome: 'success', details: { workspace_id: ws, repository_id: repo.app } })
    const jobs = await refreshJobsOf(ws)
    expect(jobs.at(-1)!.payload).toEqual({ workspaceId: ws, repositoryId: repo.app, commit, full: true, requestedBy: P.owner.userId })
    expect(await runQueued(REFRESH_JOB)).toEqual([null])
    const refresh = callsTo(ws, 'codebaseIndex:refresh').at(-1)!
    expect(refresh.args).toEqual([ENGINE_WS, { repository: names.app, commit, full: true }])
    expect(refresh.actingFor).toEqual({ userId: P.owner.userId })
    expect(await row(ws)).toMatchObject({ commit, status: { fileCount: 40 } })
  })

  test('an organisation admin may; a workspace editor gets what workspaces.update gives; a viewer of the organisation too', async () => {
    const ws = await workspace('running')
    expect((await api.call(P.admin, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })).status).toBe(202)
    for (const who of [P.editor, P.stranger]) {
      const update = await api.call(who, 'PATCH', `/api/v1/orgs/${A}/workspaces/${ws}`, { name: 'renamed-by-someone' })
      const rebuild = await api.call(who, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })
      expect(update.status).toBeGreaterThanOrEqual(400)
      expect([rebuild.status, rebuild.body.error?.code]).toEqual([update.status, update.body.error?.code])
    }
    expect(await auditRows('code_index.rebuild_requested', ws)).toHaveLength(1)
  })

  test('409 while the workspace is not running, 404 for a repository it does not check out, 400 for a bad body', async () => {
    const api = freshApi()
    const ws = await workspace('stopped')
    const stopped = await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })
    expect([stopped.status, stopped.body.error?.code, stopped.body.error?.details?.reason]).toEqual([409, 'conflict', 'workspace_not_running'])
    await setState(ws, 'running')
    expect((await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.lib })).status).toBe(404)
    expect((await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.other })).status).toBe(404)
    expect((await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: 'not-a-uuid' })).status).toBe(400)
    expect((await api.call(P.owner, 'POST', rebuildPath(A, ws), {})).status).toBe(400)
    expect((await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app, extra: 1 })).status).toBe(400)
    expect(await auditRows('code_index.rebuild_requested', ws)).toEqual([])
    expect(await refreshJobsOf(ws)).toEqual([])
  })

  test('signed out 401; another organisation 404; the same Idempotency-Key answers once', async () => {
    const api = freshApi()
    const ws = await workspace('running')
    expect((await api.call(null, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })).status).toBe(401)
    expect((await api.call(P.outsider, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })).status).toBe(404)
    expect((await api.call(P.outsider, 'POST', rebuildPath(B, ws), { repositoryId: repo.app })).status).toBe(404)
    const key = { 'idempotency-key': `cix-${Bun.randomUUIDv7()}` }
    const first = await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app }, key)
    const again = await api.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app }, key)
    expect([first.status, again.status]).toEqual([202, 202])
    expect(await refreshJobsOf(ws)).toHaveLength(1)
    expect(await auditRows('code_index.rebuild_requested', ws)).toHaveLength(1)
  })

  test('the 7th rebuild in an hour answers 429', async () => {
    const limited = freshApi()
    const ws = await workspace('running')
    const answers: Answer[] = []
    for (let i = 0; i < 7; i++) answers.push(await limited.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app }))
    expect(answers.map((a) => a.status)).toEqual([202, 202, 202, 202, 202, 202, 429])
  })
})

// ---- searchCode ----

describe('searchCode', () => {
  const input = (ws: string, over: Record<string, unknown> = {}) => ({ orgId: A, workspaceId: ws, repository: names.app, query: 'charge customer card', ...over })

  test("a ready index answers its hits with the repository, every text masked again", async () => {
    const ws = await workspace('running')
    const commit = nextCommit()
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit, fileCount: 3 })
    searchAnswer = (req) => ({
      repository: req.repository,
      commit,
      hits: [
        { path: 'src/payments/charge.ts', startLine: 4, endLine: 12, score: 3, symbols: ['chargeCustomer'], text: `export function chargeCustomer() {\n  const key = '${AWS_KEY}'\n}` },
        { path: 'src/payments/refund.ts', startLine: 1, endLine: 3, score: 1, symbols: [], text: 'export function refund() {}' },
      ],
      otherFiles: [],
      terms: ['charge'],
    })
    const hits = await searchCode(env, input(ws, { repository: names.app.toUpperCase(), maxHits: 99, maxChars: 99_999 }))
    expect(hits?.map((h) => [h.repository, h.path, h.startLine, h.endLine])).toEqual([
      [names.app.toUpperCase(), 'src/payments/charge.ts', 4, 12],
      [names.app.toUpperCase(), 'src/payments/refund.ts', 1, 3],
    ])
    expect(hits![0]!.text).not.toContain(AWS_KEY)
    expect(hits![0]!.text).toContain('chargeCustomer')
    // the runner's own name, the limits clamped to the protocol's, acting for the automation, never waking
    const search = callsTo(ws, 'codebaseIndex:search').at(-1)!
    expect(search).toMatchObject({ service: 'code-index', actingFor: { automation: 'code-index' }, wake: false })
    expect(search.args[1]).toEqual({ repository: names.app, query: 'charge customer card', maxHits: 20, maxChars: 20_000 })
    expect(log.entries().filter((e) => e.event === 'code_index.search').at(-1)).toMatchObject({ result: 'hits', hits: 2 })
    expect(log.lines.join('\n')).not.toContain('charge customer card')
  })

  test('null, and the caller goes on, when the workspace sleeps, the index is not ready, the runner refuses or the switch is off', async () => {
    const asleep = await workspace('stopped')
    expect(await searchCode(env, input(asleep))).toBeNull()
    expect(callsTo(asleep)).toEqual([])

    const building = await workspace('running')
    Object.assign(indexOf(building, names.app), { state: 'indexing', commit: '' })
    expect(await searchCode(env, input(building))).toBeNull()
    expect(callsTo(building, 'codebaseIndex:search')).toEqual([])

    const unknown = await workspace('running')
    expect(await searchCode(env, input(unknown))).toBeNull()

    const refusing = await workspace('running')
    Object.assign(indexOf(refusing, names.app), { state: 'ready', commit: nextCommit() })
    searchAnswer = () => {
      throw Object.assign(new Error('invalid_argument: The query is too long.'), { data: { reason: 'invalid_argument' } })
    }
    expect(await searchCode(env, input(refusing))).toBeNull()

    flag.on = false
    const before = runner.calls.length
    expect(await searchCode(env, input(refusing))).toBeNull()
    expect(runner.calls.length).toBe(before)
    const results = log.entries().filter((e) => e.event === 'code_index.search').slice(-5).map((e) => e.result)
    expect(results).toEqual(['asleep', 'indexing', 'indexing', 'error', 'disabled'])
  })

  test('across repositories: null only when none had an index to use; hits merged within the limits', async () => {
    const ws = await workspace('running', [repo.app, repo.lib])
    Object.assign(indexOf(ws, names.app), { state: 'ready', commit: nextCommit() })
    Object.assign(indexOf(ws, names.lib), { state: 'indexing', commit: '' })
    searchAnswer = (req) => ({ repository: req.repository, commit: '', hits: [1, 2, 3].map((i) => ({ path: `src/f${i}.ts`, startLine: i, endLine: i, score: 1, symbols: [], text: 'x'.repeat(2500) })), otherFiles: [], terms: [] })
    const hits = await searchCodeAcross(env, { orgId: A, workspaceId: ws, repositories: [names.app, names.lib], query: 'x', maxHits: 5, maxChars: 6000 })
    expect(hits?.map((h) => h.path)).toEqual(['src/f1.ts', 'src/f2.ts'])
    expect(await searchCodeAcross(env, { orgId: A, workspaceId: ws, repositories: [names.lib], query: 'x', maxHits: 5, maxChars: 6000 })).toBeNull()
  })
})

// ---- the kill switch ----

describe('specs.code_index', () => {
  test('off: a push enqueues nothing, a queued refresh does nothing, Rebuild index answers 403; on again, the next push refreshes', async () => {
    const ws = await workspace('running')
    flag.on = false
    await push('app', 'refs/heads/main', nextCommit())
    expect(await refreshJobsOf(ws)).toEqual([])
    expect(log.entries().filter((e) => e.event === 'code_index.refresh_skipped').length).toBeGreaterThan(0)
    expect(await runRefreshJob(env, { workspaceId: ws, repositoryId: repo.app, commit: nextCommit() }, { orgId: A, attempt: 1, maxAttempts: 4 })).toBe('disabled')
    expect(callsTo(ws)).toEqual([])

    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_index', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags, runnerCalls: runnerCallsOf(runner) } })
    apps.push(off)
    const refused = await off.call(P.owner, 'POST', rebuildPath(A, ws), { repositoryId: repo.app })
    expect([refused.status, refused.body.error?.code]).toEqual([403, 'feature_disabled'])
    // the status stays readable
    expect((await off.call(P.owner, 'GET', statusPath(A, ws))).status).toBe(200)
    flags.stop?.()

    flag.on = true
    const commit = nextCommit()
    await push('app', 'refs/heads/main', commit)
    expect((await row(ws)).commit).toBe(commit)
  })
})

// ---- metrics ----

test('the code index metrics carry results only: no label value is UUID-shaped', async () => {
  const text = api.deps.metrics.registry.render()
  const lines = text.split('\n').filter((l) => l.startsWith('code_index_'))
  expect(lines.some((l) => l.startsWith('code_index_refresh_jobs_total{result="refreshed"}'))).toBe(true)
  expect(lines.some((l) => l.startsWith('code_index_search_total{result="hits"}'))).toBe(true)
  expect(lines.some((l) => l.startsWith('code_index_search_seconds_count'))).toBe(true)
  expect(text.split('\n').filter((l) => !l.startsWith('#') && UUID_TEXT.test(l))).toEqual([])
})
