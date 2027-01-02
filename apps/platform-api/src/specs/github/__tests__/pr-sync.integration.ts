/**
 * SPC-12 on PostgreSQL: pull requests that follow work items, end to end. OPS-01's fake GitHub changes its pull
 * requests through the `_dev/pulls` routes and sends their signed webhooks to the real webhook route (through a small
 * forwarder into this process's app); PLT-05's `github.webhook` job publishes them on the Git event bus, where the
 * subscriber records each delivery and queues one read per pull request; the read job asks the fake's GraphQL with a
 * real installation token and applies what it answers. SPC-02's co-editing service runs, so a status GitHub sets is
 * written to the task line's checkbox in tasks.md.
 *
 * Covered (#421): a key in the title links the pull request and moves the item, with one `github` event naming the
 * pull request, and the checkbox follows (AC1, within 10 s with a real worker); a draft on a branch naming the key, then
 * ready (AC2); two pull requests and merges, and `doneOnMerge` off (AC3); closing unmerged, and Canceled and Blocked
 * items never moved (AC4); a link a person removed is not made again (AC5); keys of other projects, in fenced code or
 * lower case in the title (AC6); the same delivery twice, deliveries out of order and late (AC7); checks and reviews
 * (AC8); a merge whose webhook never came, fixed by the reconciliation (AC9); a program's Done before and after a merge
 * (AC10); concurrent reads (AC11); the backfill when a repository is connected (AC12); the PR comment, kept to one, edited on unlink, titles escaped, skipped without pull requests write (AC13); two
 * organisations with the same project key (AC14); reads that time out, retried, then the reconciliation (AC16); the
 * kill switch (AC17); the installation deleted, with no GraphQL call after (AC15); `status` deliveries; the debounce;
 * delivery retention; the load of 1,000 deliveries in a minute for one installation. M3's routes: the re-scan (AC12, 429 within 10 minutes), an item's pull requests and the history's
 * pull request, the settings and their audit, and who may call them (AC18). Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, createJobQueue, type JobQueue } from '@nexgile/db'
import { WorkItemDetail } from '@nexgile/platform-client'
import { parseSpecMarkdown, readSpecTasks } from '@nexgile/spec-editor'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { startWorker } from '../../../jobs/worker.ts'
import { Lifecycle } from '../../../lifecycle.ts'
import { GitHubClient } from '../../../modules/git/github/client.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { RENAMED_JOB } from '../../../modules/git/renamed.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { specsActivityJobKind } from '../../activity.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { registerSpecsJobs } from '../../jobs.ts'
import { pullRequestBody } from '../../repo-sync/export.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { RECONCILE_JOB as TASKS_JOB } from '../../work-items/queue.ts'
import { addLink, updateWorkItem, type WorkItemsContext } from '../../work-items/service.ts'
import { registerWorkItemJobs, startWorkItems, workItemsEnv } from '../../work-items/sync.ts'
import { MARKER } from '../comment.ts'
import {
  BACKFILL_JOB,
  COMMENT_JOB,
  deleteOldDeliveries,
  handleDelivery,
  READ_JOB,
  readAndApply,
  reconcile,
  refreshComment,
  registerPrSyncJobs,
  repositoryIsBack,
  startPrSync,
  type PrSyncEnv,
} from '../pr-sync.ts'

setDefaultTimeout(60_000)

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let forwarder: ReturnType<typeof Bun.serve>
let collab: CollabService
let queue: JobQueue
let env: PrSyncEnv
let stopSync: () => void = () => {}
let stopWorkItems: () => void = () => {}
let sctx: SpecsContext
let wctx: WorkItemsContext
let A = ''
let B = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'ownerB' | 'viewerB', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
/** The webhooks the fake sends: answered 503 while `blocked` (a GitHub outage of deliveries). */
const hooks = { blocked: false }
const flag = { on: true }
const seen = { deliveries: [] as string[], graphql: [] as string[], corrections: 0, latency: [] as number[] }

const REPO = { alpha: 'octo-org/alpha', beta: 'octo-org/beta', gamma: 'octo-org/gamma', secret: 'octo-hidden/secret' }
const repoId = { alpha: '', beta: '', gamma: '', secret: '' }
const installationRow = { a: '', b: '' }
const project = { nex: '', ops: '', unc: '', bkf: '', nexB: '' }
let plan = { specId: '', documentId: '' }

const PLAN = `# Implementation Plan

- [ ] 1. Set up the project structure
  - Create the folders
- [ ] 2. Implement the data models
  - [x] 2.1 Create the User model
  - [ ] 2.2 Write unit tests for the User model
- [-] 3. Wire the API
`

const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. `took` gets each run's milliseconds. */
async function run(kind: string, took?: number[]): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('prs-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      const started = performance.now()
      await def.handler(job.payload, ctx)
      took?.push(performance.now() - started)
      await queue.complete(job.id, 'prs-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'prs-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** A change through the fake's `_dev/pulls` routes (its webhook goes to the platform); the fake's answer. */
async function dev(repo: string, path: string, body: Record<string, unknown> = {}): Promise<{ number: number; delivery: string; status: number }> {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${repo}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const out = (await res.json()) as { number: number; delivery: string; status: number }
  if (!hooks.blocked) expect(res.status).toBeLessThan(300)
  return out
}

/** The webhook jobs, then the reads they queued, then the PR comments; every job must work. */
async function deliver(): Promise<void> {
  expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
}

const open = (repo: string, title: string, opts: { head?: string; body?: string; draft?: boolean } = {}) =>
  dev(repo, '', { title, head: opts.head ?? `b-${Bun.randomUUIDv7().slice(-12)}`, ...(opts.body !== undefined ? { body: opts.body } : {}), ...(opts.draft ? { draft: true } : {}) }).then((r) => r.number)

async function item(key: string, orgId = A, who: Person = orgId === A ? P.viewer : P.viewerB): Promise<WorkItemDetail> {
  const res = await w.call(who, 'GET', `${org(orgId)}/work-items/${key}`)
  expect(res.status).toBe(200)
  return WorkItemDetail.parse(res.body)
}

const prLinks = async (key: string, orgId = A) => (await item(key, orgId)).links.filter((l) => l.kind === 'pull_request')

async function eventsOf(key: string, orgId = A): Promise<Array<{ source: string; sourceRef: string | null; field: string; old: unknown; new: unknown }>> {
  const id = (await item(key, orgId)).id
  return (await w.t.admin`select source, source_ref as "sourceRef", field, old, new from work_item_events where item_id = ${id} and field <> 'created' order by at, id`) as never
}

/** A work item of the project (made by the editor), set to `status` by a person when given; its key. */
async function newItem(projectId: string, title: string, status?: 'ready' | 'in_progress' | 'blocked' | 'canceled', orgId = A): Promise<string> {
  const who = orgId === A ? P.editor : P.ownerB
  const made = await w.call(who, 'POST', `${org(orgId)}/spec-projects/${projectId}/work-items`, { title })
  expect(made.status).toBe(201)
  const key = made.body.key as string
  if (status === 'canceled') expect((await w.call(who, 'POST', `${org(orgId)}/work-items/${key}/cancel`, {})).status).toBe(200)
  else if (status) {
    const res = await w.call(who, 'PATCH', `${org(orgId)}/work-items/${key}`, { version: 1, status, ...(status === 'blocked' ? { blockedReason: 'Waiting for the design review' } : {}) })
    expect(res.status).toBe(200)
  }
  return key
}

async function setPrSync(projectId: string, settings: Partial<{ moveItems: boolean; doneOnMerge: boolean; commentOnPr: boolean }>): Promise<void> {
  await w.t.admin`update spec_projects set settings = jsonb_set(settings, '{prSync}', (settings->'prSync') || ${JSON.stringify(settings)}::text::jsonb) where id = ${projectId}`
}

const graphqlCalls = () => gh.requests.filter((r) => r.path === '/graphql').length
const markdown = async () => (await scalar(w.t.admin`select markdown from spec_documents where id = ${plan.documentId}`)) as string
const boxOf = async (key: string) => readSpecTasks(parseSpecMarkdown(await markdown(), 'tasks').doc).find((t) => t.itemKey === key)?.state ?? null

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 10_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(25)
  }
}

function envOf(over: Partial<PrSyncEnv> = {}): PrSyncEnv {
  return {
    db: w.t.db,
    work: wctx,
    logger: log.logger,
    enabled: () => flag.on,
    github: { client: w.deps.git.client, tokens: w.deps.git.tokens, botLogin: async () => gh.state.botLogin },
    publicUrl: BASE,
    metrics: {
      deliveries: { inc: (labels) => void seen.deliveries.push(String(labels?.result)) },
      latency: { observe: (_labels, value) => void seen.latency.push(value) },
      graphqlCalls: { inc: (labels) => void seen.graphql.push(String(labels?.status)) },
      corrections: { inc: (_labels, value = 1) => void (seen.corrections += value) },
    },
    queue,
    // one window per millisecond: each test's deliveries are read when it asks (the debounce has its own test)
    debounceMs: 1,
    ...over,
  }
}

/** Start the sync with `next` in place of the running env (the jobs use the started one). */
function restart(next: PrSyncEnv): void {
  stopSync()
  env = next
  stopSync = startPrSync(env, w.deps.git.bus)
}

// ---- the world ----

beforeAll(async () => {
  forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      if (hooks.blocked) return new Response('{"message":"blocked"}', { status: 503 })
      const headers: Record<string, string> = {}
      for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
      const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await res.text(), { status: res.status })
    },
  })
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'prs')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.ownerB = c.members.B.owner
  P.viewerB = c.members.B.viewer
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)

  // PLT-05's rows for the fake's installations: 42 (octo-org) is A's, 43 (octo-hidden) is B's
  const now = new Date()
  const install = async (orgId: string, owner: Person, external: number, login: string, repos: Array<[keyof typeof repoId, number]>) => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${id}, ${orgId}, 'github', ${String(external)}, ${login}, 'organization', 'selected', ${PERMISSIONS}::jsonb, ${owner.userId}, ${now}, ${now})`
    for (const [key, ext] of repos) {
      repoId[key] = Bun.randomUUIDv7()
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${repoId[key]}, ${orgId}, ${id}, 'github', ${String(ext)}, ${REPO[key]}, 'main', true, ${`${gh.webUrl}/${REPO[key]}`}, ${`${gh.webUrl}/${REPO[key]}.git`}, ${now})`
    }
    return id
  }
  installationRow.a = await install(A, P.owner, 42, 'octo-org', [['alpha', 50_001], ['beta', 50_002], ['gamma', 50_003]])
  installationRow.b = await install(B, P.ownerB, 43, 'octo-hidden', [['secret', 50_101]])

  // main.ts: the webhook job, the co-editing service, the work items' sync and write-back, the activity jobs, SPC-12
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300, compactAfterUpdates: 100_000, compactAfterBytes: 64 * 1024 * 1024 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  stopWorkItems = startWorkItems(workItemsEnv(w.deps))
  registerSpecsJobs(registry)
  registerWorkItemJobs(registry)
  registerPrSyncJobs(registry)
  env = envOf()
  stopSync = startPrSync(env, w.deps.git.bus)

  // projects: NEX (alpha, with a tasks.md), OPS (beta; Done on merge off, the PR comment on), UNC (no repository),
  // BKF (gamma, connected later), and B's own NEX (secret)
  const owner = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      for (const [k, key] of [['nex', 'NEX'], ['ops', 'OPS'], ['unc', 'UNC'], ['bkf', 'BKF']] as const) {
        const p = await createProject(tx, sctx, owner, { name: `Pull requests ${key}`, key, description: 'SPC-12', visibility: 'organisation' })
        await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
        project[k] = p.id
      }
      await connectRepository(tx, sctx, owner, project.nex, { gitRepositoryId: repoId.alpha })
      await connectRepository(tx, sctx, owner, project.ops, { gitRepositoryId: repoId.beta })
      const made = await createSpec(tx, sctx, owner, project.nex, { name: 'Login flow', type: 'feature', description: 'SPC-12', markdown: { tasks: PLAN } })
      plan = { specId: made.spec.id, documentId: made.documents.find((d) => d.kind === 'tasks')!.id }
    },
    { userId: P.owner.userId },
  )
  await w.t.db.withOrg(
    B,
    async (tx) => {
      const p = await createProject(tx, sctx, { userId: P.ownerB.userId, source: 'person' }, { name: 'B pull requests', key: 'NEX', description: 'SPC-12', visibility: 'organisation' })
      project.nexB = p.id
      await connectRepository(tx, sctx, { userId: P.ownerB.userId, source: 'person' }, p.id, { gitRepositoryId: repoId.secret })
    },
    { userId: P.ownerB.userId },
  )
  await setPrSync(project.ops, { doneOnMerge: false, commentOnPr: true })
  // the connections' backfills find no pull request yet
  expect((await run(specsActivityJobKind('pr-sync.backfill'))).filter(Boolean)).toEqual([])
  expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
  // NEX-1 to NEX-5 from the plan: ready, ready, done, ready, in progress
  const generated = await w.call(P.editor, 'POST', `${org()}/specs/${plan.specId}/work-items/generate`)
  expect([generated.status, generated.body.created]).toEqual([200, ['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5']])
}, 120_000)

afterAll(async () => {
  stopSync()
  stopWorkItems()
  await collab?.close()
  forwarder?.stop(true)
  await gh?.stop()
  if (!w) return
  // no installation token in a log line
  const tokens = [...(gh?.state.installationTokens.keys() ?? [])]
  const lines = [...log.lines, ...w.lines]
  expect(tokens.length).toBeGreaterThan(0)
  expect(lines.filter((l) => tokens.some((t) => l.includes(t)))).toEqual([])
  expect(lines.filter((l) => /\bghs_[A-Za-z0-9]{8}/.test(l))).toEqual([])
  await w.close()
})

// ---- AC1, AC2 ----

describe('a pull request naming a key', () => {
  test('AC1: "NEX-1 …" links NEX-1, moves it Ready → In review with one github event naming the pull request, and its task line shows [-]', async () => {
    expect((await item('NEX-1')).status).toBe('ready')
    const number = await open(REPO.alpha, 'NEX-1 Set up the project structure', { head: 'project-structure' })
    await deliver()
    const nex1 = await item('NEX-1')
    expect(nex1.status).toBe('in_review')
    const [link] = nex1.links
    expect(link).toMatchObject({ kind: 'pull_request', origin: 'mention', createdBy: null })
    expect(link!.ref).toMatchObject({ repo: REPO.alpha, number, url: `${gh.webUrl}/${REPO.alpha}/pull/${number}`, title: 'NEX-1 Set up the project structure', state: 'open', checks: 'none', headRef: 'project-structure', author: 'octo-owner', mergedAt: null, staleSince: null })
    const ref = `${REPO.alpha}#${number}`
    expect(await eventsOf('NEX-1')).toEqual([
      { source: 'github', sourceRef: ref, field: 'links', old: null, new: { kind: 'pull_request', repo: REPO.alpha, number } },
      { source: 'github', sourceRef: ref, field: 'status', old: 'ready', new: 'in_review' },
    ])
    const activity = (await w.t.admin`select verb, source, source_ref as "sourceRef", actor_user_id as "actor" from spec_activity where object_id = ${nex1.id} and verb <> 'specs.work_item.created' order by id`) as Array<Record<string, unknown>>
    expect(activity).toEqual([
      { verb: 'specs.work_item.linked', source: 'github', sourceRef: ref, actor: null },
      { verb: 'specs.work_item.updated', source: 'github', sourceRef: ref, actor: null },
    ])
    // the write-back of the status to tasks.md
    expect((await run(TASKS_JOB)).filter(Boolean)).toEqual([])
    expect(await until(() => boxOf('NEX-1'), (b) => b === '-', 'task 1 to show [-]')).toBe('-')
    expect(seen.deliveries).toContain('applied')
    expect(seen.graphql).toContain('ok')
    // the same read again changes nothing
    await readAndApply(env, A, { repositoryId: repoId.alpha, number, trigger: 'reconcile' })
    expect(await eventsOf('NEX-1')).toHaveLength(2)
  })

  test('AC1 with a real worker and the 5-second window: the item is In review within 10 s of the pull request', async () => {
    const key = await newItem(project.nex, 'Measured by the clock', 'ready')
    env.debounceMs = 5_000
    const lifecycle = new Lifecycle()
    const worker = startWorker({ logger: log.logger, lifecycle, db: w.t.db, jobs: { pollMs: 1000, concurrency: 8, lockSeconds: 30 }, registry })
    try {
      const started = Date.now()
      await open(REPO.alpha, `${key} Measured`)
      await until(() => item(key), (i) => i.status === 'in_review', `${key} In review`, 12_000)
      const took = Date.now() - started
      expect(took).toBeLessThan(10_000)
      expect(seen.latency.at(-1)!).toBeLessThan(10)
    } finally {
      await worker.stop()
      env.debounceMs = 1
    }
  })

  test('AC2: a draft on branch nex-2-data-models moves NEX-2 to In progress; ready for review moves it to In review', async () => {
    const number = await open(REPO.alpha, 'Data models', { head: 'nex-2-data-models', draft: true })
    await deliver()
    expect((await item('NEX-2')).status).toBe('in_progress')
    expect((await prLinks('NEX-2'))[0]!.ref).toMatchObject({ state: 'draft', headRef: 'nex-2-data-models' })
    await dev(REPO.alpha, `/${number}/ready`)
    await deliver()
    expect((await item('NEX-2')).status).toBe('in_review')
    expect((await eventsOf('NEX-2')).filter((e) => e.field === 'status' && e.source === 'github').map((e) => [e.old, e.new])).toEqual([
      ['ready', 'in_progress'],
      ['in_progress', 'in_review'],
    ])
  })
})

// ---- AC3, AC4 ----

describe('merges and closes', () => {
  test('AC3: with two pull requests, the first merge keeps NEX-4 In review; the second sets Done and [x]', async () => {
    const first = await open(REPO.alpha, 'NEX-4 tests, part 1')
    const second = await open(REPO.alpha, 'NEX-4 tests, part 2')
    await deliver()
    expect((await item('NEX-4')).status).toBe('in_review')
    await dev(REPO.alpha, `/${first}/merge`)
    await deliver()
    expect((await item('NEX-4')).status).toBe('in_review')
    await dev(REPO.alpha, `/${second}/merge`)
    await deliver()
    const nex4 = await item('NEX-4')
    expect(nex4.status).toBe('done')
    expect(nex4.links.map((l) => (l.kind === 'pull_request' ? l.ref.state : null))).toEqual(['merged', 'merged'])
    expect((await eventsOf('NEX-4')).filter((e) => e.field === 'status' && e.source === 'github').map((e) => [e.old, e.new, e.sourceRef])).toEqual([
      ['ready', 'in_review', `${REPO.alpha}#${first}`],
      ['in_review', 'done', `${REPO.alpha}#${second}`],
    ])
    expect((await run(TASKS_JOB)).filter(Boolean)).toEqual([])
    expect(await until(() => boxOf('NEX-4'), (b) => b === 'x', 'task 2.2 to show [x]')).toBe('x')
  })

  test('AC3: with Done on merge off (OPS), a merge leaves the item In review', async () => {
    const key = await newItem(project.ops, 'Rotate the keys')
    const number = await open(REPO.beta, `${key} Rotate the keys`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    await dev(REPO.beta, `/${number}/merge`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    expect((await prLinks(key))[0]!.ref).toMatchObject({ state: 'merged' })
    expect(typeof (await prLinks(key))[0]!.ref.mergedAt).toBe('string')
    // merged before its opening was read: a person closes this item too, and looks for it in In review
    const quick = await newItem(project.ops, 'Merged at once')
    await dev(REPO.beta, `/${await open(REPO.beta, `${quick} Merged at once`)}/merge`)
    await deliver()
    expect((await item(quick)).status).toBe('in_review')
    expect((await prLinks(quick))[0]!.ref.state).toBe('merged')
  })

  test('AC4: closing the only open pull request unmerged moves In review back to In progress; Canceled and Blocked never move', async () => {
    const key = await newItem(project.nex, 'Closed without merging', 'ready')
    const canceled = await newItem(project.nex, 'Canceled one', 'canceled')
    const blocked = await newItem(project.nex, 'Blocked one', 'blocked')
    const number = await open(REPO.alpha, `${key} ${canceled} ${blocked} together`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    await dev(REPO.alpha, `/${number}/close`)
    await deliver()
    expect((await item(key)).status).toBe('in_progress')
    for (const k of [canceled, blocked]) {
      const it = await item(k)
      expect(it.status).toBe(k === canceled ? 'canceled' : 'blocked')
      expect(it.links).toHaveLength(1)
      expect((await eventsOf(k)).filter((e) => e.source === 'github').map((e) => e.field)).toEqual(['links'])
    }
  })

  test('an item that the agent marked Blocked, since it could not run the tests, is Done when somebody merges its pull request; one that a person blocked is not', async () => {
    const [byAgent, byPerson] = [await newItem(project.nex, 'Tests nobody could run', 'blocked'), await newItem(project.nex, 'Waits for the design', 'blocked')]
    await w.t.admin`update work_items set blocked_source = 'agent' where id = ${(await item(byAgent)).id}`
    const number = await open(REPO.alpha, `${byAgent} ${byPerson} the work`)
    await deliver()
    expect((await item(byAgent)).status).toBe('blocked')
    await dev(REPO.alpha, `/${number}/merge`)
    await deliver()
    expect(await item(byAgent)).toMatchObject({ status: 'done', blockedReason: null, blockedBy: null })
    expect((await eventsOf(byAgent)).filter((e) => e.source === 'github' && e.field !== 'links').map((e) => [e.field, e.old, e.new])).toEqual([
      ['status', 'blocked', 'done'],
      ['blockedReason', 'Waiting for the design review', null],
    ])
    expect(await item(byPerson)).toMatchObject({ status: 'blocked', blockedReason: 'Waiting for the design review' })
  })

  test('an item that the description names as work done elsewhere keeps its status when the pull request is merged', async () => {
    const [done, later, alone] = [await newItem(project.nex, 'Record the decision', 'ready'), await newItem(project.nex, 'Write the statement', 'ready'), await newItem(project.nex, 'Only named in the text', 'ready')]
    const number = await open(REPO.alpha, `${done}: Record decisions`, { body: `Work item: [${done}](https://app.example.test/items/${done})\n\n## Notes\n- \`${later}\` (statement) remains a separate task.` })
    const other = await open(REPO.alpha, 'A pull request whose title names no item', { body: `UTF-8 everywhere, see ${alone}` })
    await deliver()
    await dev(REPO.alpha, `/${number}/merge`)
    await deliver()
    expect((await item(done)).status).toBe('done')
    expect(await item(later)).toMatchObject({ status: 'ready', links: [] })
    // the one item it names, however it names it
    expect((await prLinks(alone)).map((l) => (l.kind === 'pull_request' ? l.ref.number : 0))).toEqual([other])
    await dev(REPO.alpha, `/${other}/close`)
    await deliver()
  })

  test('the pull request of an export lists the work items of its documents: it links none, and its merge finishes none', async () => {
    const [ready, started, titled, before] = [
      await newItem(project.nex, 'Nobody began this', 'ready'),
      await newItem(project.nex, 'Somebody works on this', 'in_progress'),
      await newItem(project.nex, 'Named in the title of an export', 'ready'),
      await newItem(project.nex, 'Linked by an export of an older version', 'ready'),
    ]
    const exported = async (branch: string) => {
      await w.t.admin`
        insert into spec_exports (id, org_id, project_id, repository_id, base_branch, branch, status, step, finished_at)
        select ${Bun.randomUUIDv7()}, org_id, project_id, id, 'main', ${branch}, 'opened', 'pull_request', now()
        from spec_project_repositories where project_id = ${project.nex} and git_repository_id = ${repoId.alpha}`
    }
    const bodyOf = (...keys: string[]) =>
      pullRequestBody({
        project: { name: 'Nexgile', key: 'NEX', orgSlug: 'org-a' },
        publicUrl: 'https://app.example.test',
        exportId: Bun.randomUUIDv7(),
        repository: REPO.alpha,
        files: [{ path: '.nexgile/specs/lockout/tasks.md', revision: 3 }],
        specs: [{ id: 'lockout', slug: 'lockout', title: 'Account lockout' }],
        summaries: new Map([['lockout', { approvals: [], workItems: { count: keys.length, keys } }]]),
        findings: [],
      } as unknown as Parameters<typeof pullRequestBody>[0])

    await exported('nexgile/specs/nex-20261227-0312')
    const number = await open(REPO.alpha, 'Specs: lockout', { head: 'nexgile/specs/nex-20261227-0312', body: bodyOf(ready, started) })
    await exported('nexgile/specs/nex-20261227-0313')
    const other = await open(REPO.alpha, `Specs for ${titled}`, { head: 'nexgile/specs/nex-20261227-0313', body: bodyOf(ready, titled) })
    // the version before linked every item of the description
    const old = await open(REPO.alpha, 'Specs: lockout', { head: 'nexgile/specs/nex-20261227-0314', body: bodyOf(before) })
    await deliver()
    expect(await item(ready)).toMatchObject({ status: 'ready', links: [] })
    expect(await item(started)).toMatchObject({ status: 'in_progress', links: [] })
    expect((await item(titled)).status).toBe('in_review')
    expect((await item(before)).status).toBe('in_review')

    await exported('nexgile/specs/nex-20261227-0314')
    for (const n of [number, other, old]) await dev(REPO.alpha, `/${n}/merge`)
    await deliver()
    expect(await item(ready)).toMatchObject({ status: 'ready', links: [] })
    expect(await item(started)).toMatchObject({ status: 'in_progress', links: [] })
    expect((await item(titled)).status).toBe('done')
    expect((await item(before)).status).toBe('in_review')
    expect((await prLinks(before)).map((l) => (l.kind === 'pull_request' ? l.ref.state : null))).toEqual(['merged'])
  })

  test("a story's cloud run: a task that its pull request leaves out loses the link and is Ready again; the merge finishes what the description claims (#1835)", async () => {
    const [first, second, elsewhere, unnamed] = [await newItem(project.nex, 'The service', 'ready'), await newItem(project.nex, 'Its tests', 'ready'), await newItem(project.nex, 'The schema, in the other repository', 'ready'), await newItem(project.nex, 'The text on the page, never named', 'ready')]
    const body = `Work item: [${first}](https://app.example.test/items/${first})\n\n${elsewhere} concerns the other repository, so it is not changed here.\n\nCloses ${first}, ${second}`
    const number = await open(REPO.alpha, `${first}: The nightly check`, { body })
    await deliver()
    expect([(await prLinks(first)).length, (await prLinks(second)).length, (await prLinks(elsewhere)).length]).toEqual([1, 1, 0])
    // the run links its pull request to every task of its story and moves each (`applyToItems` of the hand-over)
    const agent = { userId: P.editor.userId, source: 'agent' as const }
    const url = `https://github.com/${REPO.alpha}/pull/${number}`
    const byRun = async (key: string) => {
      const { id } = await item(key)
      await w.t.db.withOrg(A, async (tx) => {
        await addLink(tx, wctx, agent, id, { kind: 'pull_request', url }, 'thread')
        await updateWorkItem(tx, wctx, agent, id, { status: 'in_review' }, { ignoreVersion: true })
      }, { userId: P.editor.userId })
    }
    for (const key of [first, second, elsewhere, unnamed]) await byRun(key)
    expect([(await item(elsewhere)).status, (await prLinks(elsewhere)).length, (await prLinks(unnamed)).length]).toEqual(['in_review', 1, 1])
    // the link made on the item is read: what the description leaves out goes
    await run(specsActivityJobKind('pr-sync.link'))
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    for (const key of [elsewhere, unnamed]) {
      expect(await item(key)).toMatchObject({ status: 'ready', links: [] })
      const byGitHub = (await eventsOf(key)).filter((e) => e.source === 'github').map((e) => [e.sourceRef, e.field, e.new])
      expect(byGitHub).toHaveLength(2)
      expect(byGitHub).toContainEqual([`${REPO.alpha}#${number}`, 'links', null])
      expect(byGitHub).toContainEqual([`${REPO.alpha}#${number}`, 'status', 'ready'])
    }
    expect([(await item(first)).status, (await item(second)).status]).toEqual(['in_review', 'in_review'])
    // a second read finds nothing to do, and a mention does not link what was taken away
    await dev(REPO.alpha, `/${number}/edit`, { body: `${body}\n\nAlso see ${unnamed}.` })
    await deliver()
    expect([(await prLinks(elsewhere)).length, (await prLinks(unnamed)).length]).toEqual([0, 0])
    await dev(REPO.alpha, `/${number}/merge`)
    await deliver()
    expect([(await item(first)).status, (await item(second)).status, (await item(elsewhere)).status, (await item(unnamed)).status]).toEqual(['done', 'done', 'ready', 'ready'])
  })

  test("a story's cloud run whose pull request lists nothing: every task follows it; a person's status, and a task that is Done, stay (#1835)", async () => {
    const [first, second, byPerson] = [await newItem(project.nex, 'One step', 'ready'), await newItem(project.nex, 'The next step', 'ready'), await newItem(project.nex, 'Set by a person', 'ready')]
    const agent = { userId: P.editor.userId, source: 'agent' as const }
    const linkedByRun = async (number: number, keys: string[], person?: string) => {
      for (const key of keys) {
        const { id } = await item(key)
        await w.t.db.withOrg(A, async (tx) => {
          await addLink(tx, wctx, agent, id, { kind: 'pull_request', url: `https://github.com/${REPO.alpha}/pull/${number}` }, 'thread')
          await updateWorkItem(tx, wctx, key === person ? { userId: P.editor.userId, source: 'person' as const } : agent, id, { status: 'in_progress' }, { ignoreVersion: true })
        }, { userId: P.editor.userId })
      }
      await run(specsActivityJobKind('pr-sync.link'))
      expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    }
    // the title names the first task and the description claims no other: no list, so nothing is left out
    const plain = await open(REPO.alpha, `${first}: Both steps`, { body: 'Both steps are in here.' })
    await deliver()
    await linkedByRun(plain, [first, second])
    expect([(await prLinks(first)).length, (await prLinks(second)).length]).toEqual([1, 1])
    await dev(REPO.alpha, `/${plain}/merge`)
    await deliver()
    expect([(await item(first)).status, (await item(second)).status]).toEqual(['done', 'done'])
    // left out, but a person set its status: the link goes, the status stays
    const [third, fourth] = [await newItem(project.nex, 'A third step', 'ready'), await newItem(project.nex, 'A fourth step', 'ready')]
    const listed = await open(REPO.alpha, `${third}: Two more`, { body: `Closes ${third}, ${fourth}` })
    await deliver()
    await linkedByRun(listed, [third, fourth, byPerson], byPerson)
    expect(await item(byPerson)).toMatchObject({ status: 'in_progress', links: [] })
    await dev(REPO.alpha, `/${listed}/close`)
    await deliver()
  })
})

test('RPL-9: a pull request moves nothing in a project whose system was switched off', async () => {
  const key = await newItem(project.nex, 'Left as it was', 'ready')
  const turnOn = await switchOff(w.t.admin, A, project.nex)
  const number = await open(REPO.alpha, `${key} goes on elsewhere`)
  await deliver()
  await turnOn()
  expect(await item(key)).toMatchObject({ status: 'ready', links: [] })
  await dev(REPO.alpha, `/${number}/close`)
  await deliver()
})

// ---- AC5, AC6 ----

describe('links people removed and keys that do not count', () => {
  test('AC5: a person unlinks a pull request a mention linked; an edit naming the key again does not link it again', async () => {
    const key = await newItem(project.nex, 'Unlinked by a person')
    const number = await open(REPO.alpha, `${key} first try`)
    await deliver()
    const [link] = await prLinks(key)
    expect((await w.call(P.editor, 'DELETE', `${org()}/work-items/${key}/links/${link!.id}`)).status).toBe(204)
    await dev(REPO.alpha, `/${number}/edit`, { body: `Still about ${key}` })
    await deliver()
    expect(await prLinks(key)).toEqual([])
    expect(await scalar(w.t.admin`select count(*)::int from work_item_links where item_id = ${(await item(key)).id}`)).toBe(1)
  })

  test('somebody deletes the item at the moment when a person takes its pull request off, or GitHub says that it is merged: they do not wait for each other in a circle', async () => {
    for (const other of ['person', 'GitHub'] as const) {
      const key = await newItem(project.nex, `Deleted beside ${other}`, 'ready')
      const number = await open(REPO.alpha, `${key} first try`)
      await deliver()
      const [link] = await prLinks(key)
      const { id } = await item(key)
      if (other === 'GitHub') await dev(REPO.alpha, `/${number}/merge`)
      let answer: Promise<unknown> = Promise.resolve()
      await w.t.admin.begin(async (tx) => {
        // the item, and then what goes with it, as a deletion takes them
        await tx`set local lock_timeout = '500ms'`
        await tx`select 1 from work_items where id = ${id} for update`
        answer = other === 'person' ? w.call(P.editor, 'DELETE', `${org()}/work-items/${key}/links/${link!.id}`) : readAndApply(env, A, { repositoryId: repoId.alpha, number, trigger: 'webhook' })
        expect([other, await answeredOrWaiting(w, answer)]).toEqual([other, 'waiting'])
        await tx`delete from work_items where id = ${id}`
      })
      if (other === 'person') expect(((await answer) as { status: number }).status).toBe(404)
      else expect(((await answer) as { moved: unknown[] }).moved).toEqual([])
      await run(READ_JOB)
    }
  })

  test("AC6: a key of a project not connected to the repository, a key in fenced code and a lower-case key in the title link nothing", async () => {
    const unc = await newItem(project.unc, 'Not connected')
    const fenced = await newItem(project.nex, 'Only in code')
    const lower = await newItem(project.nex, 'Lower case')
    await open(REPO.alpha, `${unc} and ${lower.toLowerCase()}`, { body: `\`\`\`\n${fenced}\n\`\`\`` })
    await deliver()
    for (const k of [unc, fenced, lower]) expect(await prLinks(k)).toEqual([])
  })
})

// ---- AC7, AC8, status, the debounce ----

describe('deliveries', () => {
  test('AC7: the same delivery twice queues one read and changes nothing the second time', async () => {
    const key = await newItem(project.nex, 'Delivered twice', 'ready')
    hooks.blocked = true
    const { number } = await dev(REPO.alpha, '', { title: `${key} twice`, head: `twice-${Date.now()}` })
    hooks.blocked = false
    const e = { provider: 'github' as const, orgId: A, repositoryId: repoId.alpha, event: 'pull_request', action: 'opened', deliveryId: Bun.randomUUIDv7(), payload: { number, pull_request: { number } } }
    expect(await handleDelivery(env, e)).toBe('applied')
    expect(await handleDelivery(env, e)).toBe('duplicate')
    expect(await scalar(w.t.admin`select count(*)::int from jobs where kind = ${READ_JOB} and payload->>'deliveryId' = ${e.deliveryId}`)).toBe(1)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('in_review')
    expect(await handleDelivery(env, e)).toBe('duplicate')
    expect(await run(READ_JOB)).toEqual([])
    expect((await eventsOf(key)).filter((x) => x.source === 'github')).toHaveLength(2)
    expect(seen.deliveries).toContain('duplicate')
  })

  test('AC7: an opened delivery after the merge, and a late check_run, leave what GitHub shows now', async () => {
    const key = await newItem(project.nex, 'Out of order', 'ready')
    const number = await open(REPO.alpha, `${key} out of order`)
    await dev(REPO.alpha, `/${number}/merge`)
    await deliver()
    expect((await item(key)).status).toBe('done')
    const before = await eventsOf(key)
    for (const [event, action, payload] of [
      ['pull_request', 'opened', { number, pull_request: { number } }],
      ['check_run', 'completed', { check_run: { pull_requests: [{ number }] } }],
    ] as const) {
      expect(await handleDelivery(env, { provider: 'github', orgId: A, repositoryId: repoId.alpha, event, action, deliveryId: Bun.randomUUIDv7(), payload })).toBe('applied')
    }
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('done')
    expect(await eventsOf(key)).toEqual(before)
  })

  test('AC8: checks failing then passing, and an approving review, show on the link without moving the item', async () => {
    const key = await newItem(project.nex, 'Checked and reviewed')
    const number = await open(REPO.alpha, `${key} checks`)
    await deliver()
    const statusEvents = async () => (await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github').length
    const moves = await statusEvents()
    await dev(REPO.alpha, `/${number}/checks`, { conclusion: 'failure' })
    await deliver()
    expect((await prLinks(key))[0]!.ref.checks).toBe('failing')
    await dev(REPO.alpha, `/${number}/checks`, { conclusion: 'success' })
    await deliver()
    expect((await prLinks(key))[0]!.ref.checks).toBe('passing')
    await dev(REPO.alpha, `/${number}/reviews`, { state: 'APPROVED' })
    await deliver()
    expect((await prLinks(key))[0]!.ref.review).toBe('approved')
    expect(await statusEvents()).toBe(moves)
  })

  test("a status delivery reads the open pull requests linked on its branches", async () => {
    const key = await newItem(project.nex, 'Status on a branch')
    const number = await open(REPO.alpha, `${key} status`, { head: 'status-branch' })
    await deliver()
    await dev(REPO.alpha, `/${number}/checks`, { conclusion: 'failure' })
    // the check_suite delivery is lost; a status delivery names the branch
    await w.t.admin`update jobs set status = 'done' where kind = ${WEBHOOK_JOB} and status = 'queued'`
    expect(await handleDelivery(env, { provider: 'github', orgId: A, repositoryId: repoId.alpha, event: 'status', action: null, deliveryId: Bun.randomUUIDv7(), payload: { branches: [{ name: 'status-branch' }, { name: 'main' }] } })).toBe('applied')
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await prLinks(key))[0]!.ref.checks).toBe('failing')
  })

  test('the 5-second window: ten check deliveries in a burst queue one read', async () => {
    const key = await newItem(project.nex, 'Bursty checks')
    const number = await open(REPO.alpha, `${key} burst`)
    await deliver()
    const burst = envOf({ debounceMs: 5_000 })
    // start just after a window opens, so the burst stays in one
    await Bun.sleep(5_000 - (Date.now() % 5_000) + 20)
    for (let i = 0; i < 10; i++) {
      expect(await handleDelivery(burst, { provider: 'github', orgId: A, repositoryId: repoId.alpha, event: 'check_run', action: 'completed', deliveryId: Bun.randomUUIDv7(), payload: { check_run: { pull_requests: [{ number }] } } })).toBe('applied')
    }
    const jobs = (await w.t.admin`select run_at from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'number' = ${String(number)}`) as Array<{ run_at: Date }>
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.run_at.getTime() % 5_000).toBe(0)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
  })
})

// ---- AC9, AC10, AC11 ----

describe('reconciliation, programs and concurrency', () => {
  test("AC9: a merge whose webhook never came is set Done by the reconciliation, once", async () => {
    const key = await newItem(project.nex, 'Missed merge', 'ready')
    const number = await open(REPO.alpha, `${key} missed`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    hooks.blocked = true
    try {
      await dev(REPO.alpha, `/${number}/merge`)
    } finally {
      hooks.blocked = false
    }
    expect(await run(WEBHOOK_JOB)).toEqual([])
    expect((await item(key)).status).toBe('in_review')
    const corrections = seen.corrections
    expect(await reconcile(env)).toBeGreaterThan(0)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('done')
    expect(seen.corrections).toBe(corrections + 1)
    expect((await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github').map((e) => e.new)).toEqual(['in_review', 'done'])
    // a reconciliation again changes nothing
    await reconcile(env)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github')).toHaveLength(2)
  })

  test('the reconciliation does not ask GitHub for the pull requests of a project whose system was switched off, and does once it is open again', async () => {
    const key = await newItem(project.nex, 'Merged while closed', 'ready')
    const number = await open(REPO.alpha, `${key} closed`)
    await deliver()
    const again = await switchOff(w.t.admin, A, project.nex)
    try {
      hooks.blocked = true
      try {
        await dev(REPO.alpha, `/${number}/merge`)
      } finally {
        hooks.blocked = false
      }
      await reconcile(env)
      expect(await w.t.admin`select 1 from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'number' = ${String(number)}`).toHaveLength(0)
      await w.t.admin`
        update work_item_links set ref = ref || jsonb_build_object('staleSince', ${new Date().toISOString()}::text)
        where org_id = ${A} and project_id = ${project.nex} and ref->>'number' = ${String(number)}`
      await repositoryIsBack(A, repoId.alpha)
      expect(await w.t.admin`select 1 from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'number' = ${String(number)}`).toHaveLength(0)
      expect((await item(key)).status).toBe('in_review')
    } finally {
      await again()
    }
    await reconcile(env)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('done')
  })

  test('AC10: an MCP client cannot set Done before the merge (403 needs_person) and can after it', async () => {
    const key = await newItem(project.ops, 'Done by a program')
    const number = await open(REPO.beta, `${key} program`)
    await deliver()
    const mcp = { userId: P.editor.userId, source: 'mcp' as const }
    const setDone = async () => w.t.db.withOrg(A, async (tx) => updateWorkItem(tx, wctx, mcp, (await item(key)).id, { status: 'done' }, { ignoreVersion: true }), { userId: P.editor.userId })
    const refused = await setDone().catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ApiError)
    expect((refused as ApiError).code).toBe('needs_person')
    await dev(REPO.beta, `/${number}/merge`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    expect((await setDone()).status).toBe('done')
  })

  test('AC11: two deliveries and three reads of one pull request at once give one link and one status change', async () => {
    const key = await newItem(project.nex, 'Raced', 'ready')
    hooks.blocked = true
    const { number } = await dev(REPO.alpha, '', { title: `${key} raced`, head: `raced-${Date.now()}` })
    hooks.blocked = false
    const delivery = (action: string) => ({ provider: 'github' as const, orgId: A, repositoryId: repoId.alpha, event: 'pull_request', action, deliveryId: Bun.randomUUIDv7(), payload: { number, pull_request: { number } } })
    expect(await Promise.all([handleDelivery(env, delivery('opened')), handleDelivery(env, delivery('edited'))])).toEqual(['applied', 'applied'])
    await Promise.all([1, 2, 3].map(() => readAndApply(env, A, { repositoryId: repoId.alpha, number, trigger: 'webhook' })))
    await run(READ_JOB)
    expect(await prLinks(key)).toHaveLength(1)
    expect((await eventsOf(key)).filter((e) => e.source === 'github').map((e) => e.field)).toEqual(['links', 'status'])
  })
})

// ---- AC12 (backfill), AC13, AC14 ----

describe('backfill, the PR comment and two organisations', () => {
  test('AC12: connecting a repository links its open pull requests (moving their items) and recent merges (not moving theirs)', async () => {
    const keys = [await newItem(project.bkf, 'One'), await newItem(project.bkf, 'Two'), await newItem(project.bkf, 'Three'), await newItem(project.bkf, 'Merged')]
    for (const k of keys.slice(0, 3)) await open(REPO.gamma, `${k} open`)
    const merged = await open(REPO.gamma, `${keys[3]} merged`)
    await dev(REPO.gamma, `/${merged}/merge`)
    // gamma is no project's yet: the deliveries are recorded and read nothing
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await run(READ_JOB)).toEqual([])
    expect(seen.deliveries).toContain('not_connected')
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, project.bkf, { gitRepositoryId: repoId.gamma }), { userId: P.owner.userId })
    expect((await run(specsActivityJobKind('pr-sync.backfill'))).filter(Boolean)).toEqual([])
    expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
    for (const k of keys.slice(0, 3)) {
      expect((await item(k)).status).toBe('in_review')
      expect(await prLinks(k)).toHaveLength(1)
    }
    expect((await item(keys[3]!)).status).toBe('backlog')
    expect((await prLinks(keys[3]!))[0]!.ref.state).toBe('merged')
    expect(await scalar(w.t.admin`select pr_backfilled_at is not null from spec_project_repositories where project_id = ${project.bkf}`)).toBe(true)
  })

  test('AC13: one comment lists the linked items; unlinking one edits it; the titles are escaped; no second comment', async () => {
    const k1 = await newItem(project.ops, 'Commented [x](https://evil.test) <b>@team</b>')
    const k2 = await newItem(project.ops, 'Second item')
    const number = await open(REPO.beta, `${k1} and ${k2}`)
    await deliver()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    const comments = () => gh.state.pull(REPO.beta, number)!.comments
    expect(comments()).toHaveLength(1)
    const body = comments()[0]!.body
    expect(body.startsWith(MARKER)).toBe(true)
    expect(comments()[0]!.author).toBe(gh.state.botLogin)
    expect(body).toContain(`- [${k1}](${BASE}/o/${c.orgA.slug}/specs/OPS/items/${k1}) Commented \\[x\\]\\(https://evil\\.test\\) &lt;b\\>@​team&lt;/b\\>`)
    expect(body).toContain(`- [${k2}](${BASE}/o/${c.orgA.slug}/specs/OPS/items/${k2}) Second item`)
    // a person unlinks the second: the comment is written again
    const link = (await prLinks(k2))[0]!
    expect((await w.call(P.editor, 'DELETE', `${org()}/work-items/${k2}/links/${link.id}`)).status).toBe(204)
    expect((await run(specsActivityJobKind('pr-sync.unlink'))).filter(Boolean)).toEqual([])
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    expect(comments()).toHaveLength(1)
    expect(comments()[0]!.body).toContain(k1)
    expect(comments()[0]!.body).not.toContain(`[${k2}]`)
    // another read with nothing new leaves it
    await dev(REPO.beta, `/${number}/checks`, { conclusion: 'success' })
    await deliver()
    await run(COMMENT_JOB)
    expect(comments()).toHaveLength(1)
  })

  test('PAS-2: a pull request of work from before the project was planned here gets no comment, and one that also belongs to an item of today names only that', async () => {
    const past = await newItem(project.ops, 'Done long ago')
    const number = await open(REPO.beta, `${past}: the first basket`)
    await w.t.admin`update work_items set status = 'done', from_past = true where project_id = ${project.ops} and number = ${Number(past.split('-')[1])}`
    await deliver()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    const comments = () => gh.state.pull(REPO.beta, number)!.comments
    expect(comments()).toHaveLength(0)
    const today = await newItem(project.ops, 'Goes on with it')
    await dev(REPO.beta, `/${number}/edit`, { title: `${past} and ${today}` })
    await deliver()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
    expect(comments()).toHaveLength(1)
    expect(comments()[0]!.body).toContain(`[${today}]`)
    expect(comments()[0]!.body).not.toContain(`[${past}]`)
  })

  test('AC13: GitHub takes longer than the database waits for a silent transaction: the comment is written, once', async () => {
    const key = await newItem(project.ops, 'A slow host')
    const number = await open(REPO.beta, `${key} slow`)
    await deliver()
    const { db } = env
    const impatient = await createDb({ url: w.t.url, env: 'test', poolMax: 4, letGoMs: 1_000 })
    const usual = gh.fault({ path: /\/comments/, status: 0, delayMs: 1_300 })
    try {
      env.db = impatient
      expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
      expect(gh.state.pull(REPO.beta, number)!.comments).toHaveLength(1)
    } finally {
      env.db = db
      usual()
      await impatient.close()
    }
  })

  test('AC13: without pull requests write the comment is skipped and logged, and the sync goes on', async () => {
    await w.t.admin`update git_installations set permissions = ${{ ...PERMISSIONS, pull_requests: 'read' }}::jsonb where id = ${installationRow.a}`
    try {
      const key = await newItem(project.ops, 'No comment')
      const number = await open(REPO.beta, `${key} quiet`)
      await deliver()
      expect((await item(key)).status).toBe('in_review')
      expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
      expect(gh.state.pull(REPO.beta, number)!.comments).toHaveLength(0)
      expect(log.lines.some((l) => l.includes('specs.pr_sync.comment_skipped'))).toBe(true)
    } finally {
      await w.t.admin`update git_installations set permissions = ${PERMISSIONS}::jsonb where id = ${installationRow.a}`
    }
  })

  test('AC13: a number that GitHub does not know, linked by hand: no comment, and the job is done with it', async () => {
    const key = await newItem(project.ops, 'Mistyped')
    const linked = await w.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: `https://github.com/${REPO.beta}/pull/99999` })
    expect(linked.status).toBe(201)
    await run(specsActivityJobKind('pr-sync.link'))
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    const before = log.lines.length
    await refreshComment(env, A, { repositoryId: repoId.beta, number: 99999 }).then((did) => expect(did).toBe('skipped'))
    expect(log.lines.slice(before).some((l) => l.includes('specs.pr_sync.comment_skipped') && l.includes('not_found'))).toBe(true)
  })

  test("AC14: B's pull request naming NEX-1 moves B's NEX-1 and never A's", async () => {
    const bKey = await newItem(project.nexB, "B's first", 'ready', B)
    expect(bKey).toBe('NEX-1')
    const aBefore = await eventsOf('NEX-1')
    const aStatus = (await item('NEX-1')).status
    const number = await open(REPO.secret, 'NEX-1 in B')
    await deliver()
    expect((await item('NEX-1', B)).status).toBe('in_review')
    expect((await prLinks('NEX-1', B))[0]!.ref).toMatchObject({ repo: REPO.secret, number })
    expect((await item('NEX-1')).status).toBe(aStatus)
    expect(await eventsOf('NEX-1')).toEqual(aBefore)
    expect((await prLinks('NEX-1')).map((l) => (l.kind === 'pull_request' ? l.ref.repo : ''))).not.toContain(REPO.secret)
    expect(await scalar(w.t.admin`select count(*)::int from spec_github_deliveries where repository_id = ${repoId.secret} and org_id <> ${B}`)).toBe(0)
  })
})

// ---- AC16, AC17 ----

describe('failures and the kill switch', () => {
  test('AC16: a read that times out is retried three times, then dead; the reconciliation applies it once', async () => {
    const key = await newItem(project.nex, 'Slow GitHub', 'ready')
    const number = await open(REPO.alpha, `${key} slow`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    const main = env
    restart(envOf({ github: { client: new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl, timeoutMs: 200 }), tokens: w.deps.git.tokens, botLogin: async () => gh.state.botLogin } }))
    const removeFault = gh.fault({ path: '/graphql', status: 0, delayMs: 1_000, times: 4 })
    try {
      await dev(REPO.alpha, `/${number}/merge`)
      expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
      for (let attempt = 1; attempt <= 4; attempt++) {
        const [err] = await run(READ_JOB)
        expect(err).toBeInstanceOf(Error)
      }
      const jobs = (await w.t.admin`select status, attempts from jobs where kind = ${READ_JOB} and payload->>'number' = ${String(number)} and payload->>'trigger' = 'webhook' and payload->>'repositoryId' = ${repoId.alpha} order by created_at desc limit 1`) as Array<{ status: string; attempts: number }>
      expect(jobs[0]).toMatchObject({ status: 'dead', attempts: 4 })
      expect((await item(key)).status).toBe('in_review')
      expect(log.lines.filter((l) => l.includes('specs.pr_sync.read_failed') && l.includes('"retryable":true')).length).toBeGreaterThanOrEqual(4)
      expect(seen.graphql).toContain('error')
    } finally {
      removeFault()
      restart(main)
    }
    await reconcile(env)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('done')
    expect((await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github').map((e) => e.new)).toEqual(['in_review', 'done'])
  })

  test('AC17: with specs.pr_sync off a merge changes nothing; back on, the reconciliation sets Done once', async () => {
    const key = await newItem(project.nex, 'Switched off', 'ready')
    const number = await open(REPO.alpha, `${key} switch`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    flag.on = false
    try {
      await dev(REPO.alpha, `/${number}/merge`)
      await deliver()
      expect(seen.deliveries.at(-1)).toBe('disabled')
      expect(log.lines.some((l) => l.includes('specs.pr_sync.disabled'))).toBe(true)
      expect(await reconcile(env)).toBe(0)
      expect((await item(key)).status).toBe('in_review')
      expect((await prLinks(key))[0]!.ref.state).toBe('open')
    } finally {
      flag.on = true
    }
    await reconcile(env)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(key)).status).toBe('done')
    expect((await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github').map((e) => e.new)).toEqual(['in_review', 'done'])
  })
})

// ---- a repository with another name (QAL-1) ----

describe('a repository gets another name on GitHub', () => {
  const called = async (repo: string, fullName: string) => {
    // the world's clock stands at its start: a message from before the row was written says nothing new
    w.clock.now = Math.max(w.clock.now, Date.now())
    const res = await fetch(`${gh.apiUrl}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ full_name: fullName }) })
    expect(res.status).toBe(200)
  }
  const follow = async () => expect((await run(RENAMED_JOB)).filter(Boolean)).toEqual([])
  /** A person links the pull request on the item: no title or branch names the key, only the link does. */
  const link = async (key: string, repo: string, number: number) => {
    const made = await w.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: `https://github.com/${repo}/pull/${number}` })
    expect(made.status).toBe(201)
    expect((await run(specsActivityJobKind('pr-sync.link'))).filter(Boolean)).toEqual([])
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
  }

  test('the linked pull request has the new name and address at once, and its merge still finishes the item', async () => {
    const key = await newItem(project.nex, 'Renamed while in review', 'in_progress')
    const number = await open(REPO.alpha, 'Totals are right')
    await link(key, REPO.alpha, number)
    expect((await item(key)).status).toBe('in_review')
    await called(REPO.alpha, 'octo-org/alpha-two')
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    await follow()
    expect((await prLinks(key)).map((l) => [l.ref.repo, l.ref.url, l.ref.state])).toEqual([['octo-org/alpha-two', `${gh.webUrl}/octo-org/alpha-two/pull/${number}`, 'open']])
    // the open one is read again, whatever GitHub told meanwhile
    expect((await w.t.admin`select payload->>'trigger' as trigger, (payload->>'number')::int as number from jobs where kind = ${READ_JOB} and status = 'queued' and (payload->>'number')::int = ${number}`) as unknown[]).toContainEqual({ trigger: 'again', number })
    await dev('octo-org/alpha-two', `/${number}/merge`)
    await deliver()
    expect((await item(key)).status).toBe('done')
    expect((await prLinks(key)).map((l) => [l.ref.repo, l.ref.state])).toEqual([['octo-org/alpha-two', 'merged']])
  })

  test('a merge between the rename and its job is not lost, and a pull request that got a second link meanwhile keeps the first', async () => {
    const silent = await newItem(project.nex, 'Merged in between', 'in_progress')
    const named = await newItem(project.nex, 'Named in the title', 'in_progress')
    const taken = await newItem(project.nex, 'Taken off by a person', 'in_progress')
    const first = await open('octo-org/alpha-two', 'Rounding')
    const second = await open('octo-org/alpha-two', `${named} ${taken} sorting`)
    await deliver()
    await link(silent, 'octo-org/alpha-two', first)
    const before = (await prLinks(named))[0]!
    expect((await w.call(P.editor, 'DELETE', `${org()}/work-items/${taken}/links/${(await prLinks(taken))[0]!.id}`)).status).toBe(204)
    await called('octo-org/alpha-two', 'octo-org/alpha-three')
    await dev('octo-org/alpha-three', `/${first}/merge`)
    await dev('octo-org/alpha-three', `/${second}/edit`, { title: `${named} ${taken} sorting again` })
    await deliver()
    // the links have the earlier name still: GitHub's messages reached none of them
    expect((await item(silent)).status).toBe('in_review')
    await follow()
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect((await item(silent)).status).toBe('done')
    const links = await prLinks(named)
    expect(links.map((l) => [l.id, l.ref.repo, l.ref.title])).toEqual([[before.id, 'octo-org/alpha-three', `${named} ${taken} sorting again`]])
  })

  test('two renames in a row come out right when the later job runs first; the same message twice changes nothing', async () => {
    const key = await newItem(project.nex, 'Two names in a row', 'in_progress')
    const number = await open('octo-org/alpha-three', 'Paging')
    await link(key, 'octo-org/alpha-three', number)
    await called('octo-org/alpha-three', 'octo-org/alpha-four')
    await called('octo-org/alpha-four', REPO.alpha)
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    const jobs = (await w.t.admin`select id, payload from jobs where kind = ${RENAMED_JOB} and status = 'queued' order by created_at desc, id desc`) as Array<{ id: string; payload: { repositories: Array<{ full_name: string }> } }>
    // GitHub's two messages can be worked on in any order: one of them can be too old to change anything
    expect(jobs.length).toBeGreaterThanOrEqual(1)
    const handler = registry.get(RENAMED_JOB)!.handler
    for (const job of [...jobs, ...jobs]) {
      await handler(job.payload as never, { jobId: job.id, kind: RENAMED_JOB, orgId: A, attempt: 1, maxAttempts: 8, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() })
    }
    await w.t.admin`update jobs set status = 'done' where kind = ${RENAMED_JOB} and status = 'queued'`
    expect((await prLinks(key)).map((l) => [l.ref.repo, l.ref.url])).toEqual([[REPO.alpha, `${gh.webUrl}/${REPO.alpha}/pull/${number}`]])
    await dev(REPO.alpha, `/${number}/merge`)
    await deliver()
    expect((await item(key)).status).toBe('done')
  })
})

// ---- access that comes back (QAL-1) ----

describe('the App can read the repository again', () => {
  const stale = async (key: string) => (await prLinks(key)).map((l) => [l.ref.state, typeof l.ref.staleSince === 'string'])
  const told = async (event: string) => {
    await gh.sendWebhook(event.split('.')[0]!, gh.webhookPayload(event, { installation: 42 }))
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  }

  test('suspended for a while: what was merged before and what was merged meanwhile is read at once, and nothing says "Not reachable" any more', async () => {
    const [before, meanwhile] = [await newItem(project.nex, 'Merged before', 'in_progress'), await newItem(project.nex, 'Merged meanwhile', 'in_progress')]
    const [first, second] = [await open(REPO.alpha, `${before} first`), await open(REPO.alpha, `${meanwhile} second`)]
    await dev(REPO.alpha, `/${first}/merge`)
    await deliver()
    await told('installation.suspend')
    expect([await stale(before), await stale(meanwhile)]).toEqual([[['merged', true]], [['open', true]]])
    // GitHub tells a suspended App of nothing
    hooks.blocked = true
    await dev(REPO.alpha, `/${second}/merge`)
    hooks.blocked = false
    await told('installation.unsuspend')
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect([await stale(before), await stale(meanwhile)]).toEqual([[['merged', false]], [['merged', false]]])
    expect([(await item(before)).status, (await item(meanwhile)).status]).toEqual(['done', 'done'])
  })

  test('a repository that is given back; and the reconciliation tries what is Not reachable for 90 days, whatever its state is', async () => {
    const keys = [await newItem(project.nex, 'Given back', 'in_progress'), await newItem(project.nex, 'A month ago', 'in_progress'), await newItem(project.nex, 'Long ago', 'in_progress')]
    for (const key of keys) await dev(REPO.alpha, `/${await open(REPO.alpha, `${key} change`)}/merge`)
    await deliver()
    const since = (key: string, days: number) => w.t.admin`
      update work_item_links set ref = ref || jsonb_build_object('staleSince', ${new Date(Date.now() - days * 86_400_000).toISOString()}::text)
      where org_id = ${A} and id in (select l.id from work_item_links l join work_items i on i.id = l.item_id join spec_projects p on p.id = i.project_id where p.key || '-' || i.number = ${key})`
    await since(keys[0]!, 1)
    await w.t.admin`update repositories set removed_at = now() where id = ${repoId.alpha}`
    await repositoryIsBack(A, repoId.alpha)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect(await stale(keys[0]!)).toEqual([['merged', true]])
    await w.t.admin`update repositories set removed_at = null where id = ${repoId.alpha}`
    await repositoryIsBack(B, repoId.alpha)
    expect(await run(READ_JOB)).toEqual([])
    await repositoryIsBack(A, repoId.alpha)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect(await stale(keys[0]!)).toEqual([['merged', false]])
    await since(keys[1]!, 40)
    await since(keys[2]!, 100)
    await reconcile(env)
    expect((await run(READ_JOB)).filter(Boolean)).toEqual([])
    expect([await stale(keys[1]!), await stale(keys[2]!)]).toEqual([[['merged', false]], [['merged', true]]])
  })
})

// ---- the non-functional requirements of #421 ----

const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0

describe('a pull request that takes another one back', () => {
  beforeAll(() => {
    wctx.notifier = createSpecsNotifier(w.deps.notifier)
  })
  afterAll(() => {
    delete wctx.notifier
  })

  const settle = async () => {
    await deliver()
    expect((await run(COMMENT_JOB)).filter(Boolean)).toEqual([])
  }
  /** What GitHub's Revert button makes of a merged pull request; its number. */
  const revert = (repo: string, number: number) => dev(repo, `/${number}/revert`).then((r) => r.number)
  const merge = (repo: string, number: number) => dev(repo, `/${number}/merge`).then(settle)
  const statusOf = async (key: string) => (await item(key)).status
  const statuses = async (key: string) => (await eventsOf(key)).filter((e) => e.field === 'status' && e.source === 'github').map((e) => [e.sourceRef, e.new])
  const refsOf = async (key: string) => (await prLinks(key)).map((l) => (l.kind === 'pull_request' ? [l.ref.number, l.ref.state, l.ref.takesBack ?? false] : []))
  /** Who was told that the change of `key` was taken back, and what. */
  const told = async (key: string) =>
    (await w.t.admin`select user_id as "userId", payload from notifications where type = 'specs.work_item.taken_back' and payload->>'itemKey' = ${key} order by created_at, id`) as unknown as { userId: string; payload: Record<string, unknown> }[]
  const setStatus = async (key: string, status: string) => {
    const now = await item(key)
    const res = await w.call(P.editor, 'PATCH', `${org()}/work-items/${key}`, { version: now.version, status })
    expect(res.status).toBe(200)
  }
  const doneBy = async (title: string, repo = REPO.alpha, projectId = project.nex) => {
    const key = await newItem(projectId, title, 'ready')
    const number = await open(repo, `${key} ${title}`)
    await settle()
    await merge(repo, number)
    return { key, number }
  }

  test("GitHub's Revert button: its opening moves nothing, its merge ends Done, and whoever made the item is told once; the comment says what it does", async () => {
    const { key, number } = await doneBy('Lock the account')
    expect(await statusOf(key)).toBe('done')
    const back = await revert(REPO.alpha, number)
    await settle()
    expect(gh.state.pull(REPO.alpha, back)!.title).toBe(`Revert "${key} Lock the account"`)
    expect(await statusOf(key)).toBe('done')
    expect(await refsOf(key)).toEqual([[number, 'merged', false], [back, 'open', true]])
    expect(await told(key)).toEqual([])
    await merge(REPO.alpha, back)
    expect(await statusOf(key)).toBe('in_progress')
    expect(await statuses(key)).toEqual([[`${REPO.alpha}#${number}`, 'in_review'], [`${REPO.alpha}#${number}`, 'done'], [`${REPO.alpha}#${back}`, 'in_progress']])
    expect(await told(key)).toEqual([{ userId: P.editor.userId, payload: { projectId: project.nex, projectKey: 'NEX', itemKey: key, pullRequest: `${REPO.alpha}#${back}`, isStillDone: false } }])
    // read again, and whatever comes after it: nothing more
    await dev(REPO.alpha, `/${back}/labels`, { labels: ['revert'] })
    await settle()
    await reconcile(env)
    await settle()
    expect([await statusOf(key), (await told(key)).length]).toEqual(['in_progress', 1])

    // the work is merged again: Done, and a person who says Done themselves has the last word
    const again = await open(REPO.alpha, `${key} Lock the account, without the bug`)
    await settle()
    expect(await statusOf(key)).toBe('in_review')
    await merge(REPO.alpha, again)
    expect(await statusOf(key)).toBe('done')
  })

  test('the project that wants a comment reads on the pull request that it takes the change back', async () => {
    await setPrSync(project.ops, { doneOnMerge: true })
    try {
      const { key, number } = await doneBy('Commented', REPO.beta, project.ops)
      const back = await revert(REPO.beta, number)
      await settle()
      const bodies = (n: number) => gh.state.pull(REPO.beta, n)!.comments.map((x) => x.body)
      expect(bodies(back)).toHaveLength(1)
      expect(bodies(back)[0]).toContain(`/items/${key}) Commented _(this pull request takes its change back)_`)
      expect(bodies(number)[0]).not.toContain('takes its change back')
    } finally {
      await setPrSync(project.ops, { doneOnMerge: false })
    }
  })

  test('the pull request was linked by hand and names no item: its number in the description says it; so does the branch', async () => {
    for (const how of ['body', 'branch'] as const) {
      const key = await newItem(project.nex, `Linked by hand, ${how}`, 'ready')
      const number = await open(REPO.alpha, 'Lock the account')
      expect((await w.call(P.editor, 'POST', `${org()}/work-items/${key}/links`, { kind: 'pull_request', url: `https://github.com/${REPO.alpha}/pull/${number}` })).status).toBe(201)
      expect((await run(specsActivityJobKind('pr-sync.link'))).filter(Boolean)).toEqual([])
      await settle()
      await merge(REPO.alpha, number)
      expect(await statusOf(key)).toBe('done')
      const back = how === 'body' ? await revert(REPO.alpha, number) : await open(REPO.alpha, 'Take it out', { head: `revert-${number}-lockout` })
      await settle()
      expect(await refsOf(key)).toEqual([[number, 'merged', false], [back, 'open', true]])
      await merge(REPO.alpha, back)
      expect(await statusOf(key)).toBe('in_progress')
    }
  })

  test('a revert that is taken back itself: the change is in the code again, and the item is Done again', async () => {
    const { key, number } = await doneBy('There and back')
    const back = await revert(REPO.alpha, number)
    await settle()
    await merge(REPO.alpha, back)
    expect(await statusOf(key)).toBe('in_progress')
    const forth = await revert(REPO.alpha, back)
    await settle()
    expect(gh.state.pull(REPO.alpha, forth)!.title).toBe(`Revert "Revert "${key} There and back""`)
    expect(await refsOf(key)).toEqual([[number, 'merged', false], [back, 'merged', true], [forth, 'open', false]])
    expect(await statusOf(key)).toBe('in_review')
    await merge(REPO.alpha, forth)
    expect(await statusOf(key)).toBe('done')
    // and as GitHub names it since 2024
    const once = await revert(REPO.alpha, forth)
    await dev(REPO.alpha, `/${once}/edit`, { title: `Revert "Reapply "${key} There and back""` })
    await settle()
    await merge(REPO.alpha, once)
    expect(await statusOf(key)).toBe('in_progress')
    expect(await told(key)).toHaveLength(2)
  })

  test('a person has the last word: Done after the revert stays, and an item that was opened again is not finished by it', async () => {
    const said = await doneBy('Not needed any more')
    const back = await revert(REPO.alpha, said.number)
    await settle()
    await merge(REPO.alpha, back)
    await setStatus(said.key, 'done')
    await dev(REPO.alpha, `/${back}/labels`, { labels: ['old'] })
    await settle()
    await dev(REPO.alpha, `/${said.number}/labels`, { labels: ['old'] })
    await settle()
    expect(await statusOf(said.key)).toBe('done')

    const opened = await doneBy('Opened again')
    await setStatus(opened.key, 'ready')
    const second = await revert(REPO.alpha, opened.number)
    await settle()
    expect(await statusOf(opened.key)).toBe('ready')
    await merge(REPO.alpha, second)
    expect(await statusOf(opened.key)).toBe('ready')
    expect(await told(opened.key)).toEqual([])
  })

  test('where a person closes the items, Done stays and they are told; In review goes back; with no moving at all they are told too', async () => {
    const closed = await doneBy('Closed by a person', REPO.beta, project.ops)
    expect(await statusOf(closed.key)).toBe('in_review')
    await setStatus(closed.key, 'done')
    await merge(REPO.beta, await revert(REPO.beta, closed.number))
    expect(await statusOf(closed.key)).toBe('done')
    expect((await told(closed.key)).map((n) => n.payload.isStillDone)).toEqual([true])

    const waits = await doneBy('Waits for a person', REPO.beta, project.ops)
    await merge(REPO.beta, await revert(REPO.beta, waits.number))
    expect(await statusOf(waits.key)).toBe('in_progress')
    expect((await told(waits.key)).map((n) => n.payload.isStillDone)).toEqual([false])

    await setPrSync(project.ops, { moveItems: false })
    try {
      const still = await newItem(project.ops, 'Nothing moves', 'in_progress')
      const number = await open(REPO.beta, `${still} still`)
      await settle()
      await merge(REPO.beta, number)
      await setStatus(still, 'done')
      await merge(REPO.beta, await revert(REPO.beta, number))
      expect(await statusOf(still)).toBe('done')
      expect((await told(still)).map((n) => n.payload.isStillDone)).toEqual([true])
    } finally {
      await setPrSync(project.ops, { moveItems: true })
    }
  })

  test('one that is closed without a merge changes nothing; opened again and merged it does', async () => {
    const { key, number } = await doneBy('Second thoughts')
    const back = await revert(REPO.alpha, number)
    await settle()
    await dev(REPO.alpha, `/${back}/close`)
    await settle()
    expect([await statusOf(key), await told(key)]).toEqual(['done', []])
    await dev(REPO.alpha, `/${back}/reopen`)
    await settle()
    expect(await statusOf(key)).toBe('done')
    await merge(REPO.alpha, back)
    expect(await statusOf(key)).toBe('in_progress')
  })

  test('several items in one: each goes back, and whoever has them is told once', async () => {
    const keys = [await newItem(project.nex, 'First of three', 'ready'), await newItem(project.nex, 'Second of three', 'ready'), await newItem(project.nex, 'Third of three', 'ready')]
    const number = await open(REPO.alpha, keys.join(', '))
    await settle()
    await merge(REPO.alpha, number)
    for (const key of keys) expect(await statusOf(key)).toBe('done')
    const before = (await scalar(w.t.admin`select count(*)::int from notifications where type = 'specs.work_item.taken_back'`)) as number
    await merge(REPO.alpha, await revert(REPO.alpha, number))
    for (const key of keys) expect(await statusOf(key)).toBe('in_progress')
    expect(await scalar(w.t.admin`select count(*)::int from notifications where type = 'specs.work_item.taken_back'`)).toBe(before + 1)
    const sent = (await Promise.all(keys.map(told))).flat()
    expect(sent.map((n) => n.payload.more)).toEqual([2])
  })

  test('it does the work of another item: "NEX-20 Revert "NEX-12 ..."" finishes NEX-20 and takes NEX-12 back', async () => {
    const { key, number } = await doneBy('The one with the bug')
    const own = await newItem(project.nex, 'Take the bug out', 'ready')
    const back = await revert(REPO.alpha, number)
    await dev(REPO.alpha, `/${back}/edit`, { title: `${own} Revert "${key} The one with the bug"` })
    await settle()
    expect([await statusOf(own), await statusOf(key)]).toEqual(['in_review', 'done'])
    await merge(REPO.alpha, back)
    expect([await statusOf(own), await statusOf(key)]).toEqual(['done', 'in_progress'])
    expect(await refsOf(own)).toEqual([[back, 'merged', false]])
  })

  test('a program cannot set Done what was merged and taken back: a person must say it', async () => {
    const { key, number } = await doneBy('Asked by a program')
    await merge(REPO.alpha, await revert(REPO.alpha, number))
    const mcp = { userId: P.editor.userId, source: 'mcp' as const }
    const { id } = await item(key)
    const refused = await w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx, mcp, id, { status: 'done' }, { ignoreVersion: true }), { userId: P.editor.userId }).catch((e: unknown) => e)
    expect((refused as ApiError).code).toBe('needs_person')
  })

  test('a pull request that was closed and is opened again puts the item in review again', async () => {
    const key = await newItem(project.nex, 'Closed too soon', 'ready')
    const number = await open(REPO.alpha, `${key} once more`)
    await settle()
    await dev(REPO.alpha, `/${number}/close`)
    await settle()
    expect(await statusOf(key)).toBe('in_progress')
    await dev(REPO.alpha, `/${number}/reopen`)
    await settle()
    expect(await statusOf(key)).toBe('in_review')
  })
})

describe('load', () => {
  test('1,000 deliveries in a minute for one installation: none lost, one read per pull request and window, every pull request applied; a read and apply p95 under 2 s', async () => {
    const PRS = 20
    const prs: Array<{ key: string; number: number }> = []
    // the pull requests exist on the fake before the burst; their own webhooks are not part of it
    hooks.blocked = true
    try {
      for (let i = 0; i < PRS; i++) {
        const key = await newItem(project.nex, `Under load ${i}`, 'ready')
        prs.push({ key, number: await open(REPO.alpha, `${key} under load`) })
      }
    } finally {
      hooks.blocked = false
    }
    const loaded = envOf({ debounceMs: 5_000 })
    const handled: number[] = []
    const ids: string[] = []
    const started = Date.now()
    for (let batch = 0; batch < 100; batch++) {
      // ten at a time, as the worker runs PLT-05's webhook jobs side by side
      const results = await Promise.all(
        Array.from({ length: 10 }, async (_, i) => {
          const n = batch * 10 + i
          const number = prs[n % PRS]!.number
          const deliveryId = Bun.randomUUIDv7()
          ids.push(deliveryId)
          const shape = [
            { event: 'check_run', action: 'completed', payload: { check_run: { pull_requests: [{ number }] } } },
            { event: 'check_suite', action: 'completed', payload: { check_suite: { pull_requests: [{ number }] } } },
            { event: 'pull_request_review', action: 'submitted', payload: { pull_request: { number } } },
          ][n % 3]!
          const t0 = performance.now()
          const result = await handleDelivery(loaded, { provider: 'github', orgId: A, repositoryId: repoId.alpha, deliveryId, ...shape })
          handled.push(performance.now() - t0)
          return result
        }),
      )
      expect(results.filter((r) => r !== 'applied')).toEqual([])
    }
    const ended = Date.now()
    expect(ended - started).toBeLessThan(60_000)
    // every delivery recorded once
    expect(await scalar(w.t.admin`select count(*)::int from spec_github_deliveries where delivery_id = any(${`{${ids.join(',')}}`}::text[])`)).toBe(1_000)
    // debounced: one queued read per pull request and 5-second window the burst touched
    const windows = Math.floor(ended / 5_000) - Math.floor(started / 5_000) + 1
    const reads = (await w.t.admin`select (payload->>'number')::int as number, count(*)::int as n from jobs where kind = ${READ_JOB} and status = 'queued' and org_id = ${A} group by 1`) as Array<{ number: number; n: number }>
    expect(reads.map((r) => r.number).sort((a, b) => a - b)).toEqual(prs.map((p) => p.number).sort((a, b) => a - b))
    for (const r of reads) expect(r.n).toBeLessThanOrEqual(windows)
    // every read applied: each item In review with its pull request
    const took: number[] = []
    for (;;) {
      const out = await run(READ_JOB, took)
      expect(out.filter(Boolean)).toEqual([])
      if (out.length === 0) break
    }
    for (const p of prs) {
      const it = await item(p.key)
      expect({ key: p.key, status: it.status, prs: it.links.filter((l) => l.kind === 'pull_request').length }).toEqual({ key: p.key, status: 'in_review', prs: 1 })
    }
    // a read with its links, status and events (the fake's GraphQL answer included) well under 2 s at p95
    expect(p95(took)).toBeLessThan(2_000)
    console.info(`[spc12-load] 1000 deliveries in ${ended - started} ms (${windows} window(s)); subscriber p95 ${p95(handled).toFixed(1)} ms; ${took.length} reads, read and apply p95 ${p95(took).toFixed(1)} ms, max ${Math.max(...took).toFixed(1)} ms`)
  })
})

// ---- M3: the routes (AC12's re-scan, the settings, AC18) ----

describe('the routes', () => {
  let commenter: Person
  const settingsPath = (projectId = project.nex, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/settings`
  const connectionOf = async (projectId: string, repositoryId: string) => (await scalar(w.t.admin`select id from spec_project_repositories where project_id = ${projectId} and git_repository_id = ${repositoryId}`)) as string
  const rescanPath = (projectId: string, connection: string) => `${org()}/spec-projects/${projectId}/repositories/${connection}/rescan`

  beforeAll(async () => {
    commenter = await w.signIn(`prs-commenter-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, commenter, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, project.nex, commenter.userId, 'commenter'), { userId: P.owner.userId })
  })

  test('AC12: a re-scan links three open pull requests whose deliveries never came; a second within 10 minutes is 429', async () => {
    const keys = [await newItem(project.nex, 'Rescan by title', 'ready'), await newItem(project.nex, 'Rescan by description', 'ready'), await newItem(project.nex, 'Rescan by branch', 'ready')]
    const numbers: number[] = []
    hooks.blocked = true
    try {
      numbers.push(await open(REPO.alpha, `${keys[0]} by its title`))
      numbers.push(await open(REPO.alpha, 'By its description', { body: `Implements ${keys[1]}.` }))
      numbers.push(await open(REPO.alpha, 'By its branch', { head: `feature/${keys[2]!.toLowerCase()}-branch` }))
    } finally {
      hooks.blocked = false
    }
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    for (const k of keys) expect(await prLinks(k)).toEqual([])
    const connection = await connectionOf(project.nex, repoId.alpha)
    const first = await w.call(P.owner, 'POST', rescanPath(project.nex, connection))
    expect(first.status).toBe(202)
    expect(first.body.repositoryId).toBe(connection)
    expect(Date.parse(first.body.rescanAvailableAt) - Date.parse(first.body.rescannedAt)).toBe(600_000)
    expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
    for (const [i, k] of keys.entries()) {
      expect((await prLinks(k)).map((l) => (l.kind === 'pull_request' ? l.ref.number : 0))).toEqual([numbers[i]!])
      expect((await item(k)).status).toBe('in_review')
    }
    // the same repository again, as the owner or another project's admin: 429 with Retry-After
    const again = await w.call(P.owner, 'POST', rescanPath(project.nex, connection))
    expect(again.status).toBe(429)
    expect(again.body.error.code).toBe('rescan_too_soon')
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(again.headers.get('retry-after'))).toBeLessThanOrEqual(600)
    expect(await scalar(w.t.admin`select count(*)::int from spec_activity where project_id = ${project.nex} and verb = 'specs.pr_sync.rescanned'`)).toBe(1)
    const settings = await w.call(P.viewer, 'GET', settingsPath())
    expect(settings.body.pullRequests.repositories[0]).toMatchObject({ id: connection, rescannedAt: first.body.rescannedAt, rescanAvailableAt: first.body.rescanAvailableAt })
    // ten minutes later it is allowed again
    w.clock.now += 600_001
    expect((await w.call(P.owner, 'POST', rescanPath(project.nex, connection))).status).toBe(202)
    expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
    for (const k of keys) expect(await prLinks(k)).toHaveLength(1)
  })

  test('AC12: a re-scan finishes the item of a linked pull request whose merge never came; an old merge that is new here moves nothing', async () => {
    const linked = await newItem(project.nex, 'Merged without a webhook', 'ready')
    const old = await newItem(project.nex, 'Merged before anybody linked it', 'ready')
    const number = await open(REPO.alpha, `${linked} linked while it is open`)
    await deliver()
    expect((await item(linked)).status).toBe('in_review')
    hooks.blocked = true
    try {
      await dev(REPO.alpha, `/${number}/merge`)
      await dev(REPO.alpha, `/${await open(REPO.alpha, `${old} never heard of`)}/merge`)
    } finally {
      hooks.blocked = false
    }
    w.clock.now += 600_001
    expect((await w.call(P.owner, 'POST', rescanPath(project.nex, await connectionOf(project.nex, repoId.alpha)))).status).toBe(202)
    expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
    expect((await prLinks(linked))[0]!.ref.state).toBe('merged')
    expect((await item(linked)).status).toBe('done')
    expect((await prLinks(old))[0]!.ref.state).toBe('merged')
    expect((await item(old)).status).toBe('ready')
  })

  test('a re-scan finishes the item of a pull request linked by a thread whose every read failed, once GitHub answers', async () => {
    const key = await newItem(project.nex, 'Linked and never read', 'in_progress')
    const { id } = await item(key)
    hooks.blocked = true
    let number: number
    try {
      number = await open(REPO.alpha, 'A pull request of a cloud run')
      await dev(REPO.alpha, `/${number}/merge`)
    } finally {
      hooks.blocked = false
    }
    await w.t.db.withOrg(A, (tx) => addLink(tx, wctx, { userId: P.editor.userId, source: 'agent' }, id, { kind: 'pull_request', url: `https://github.com/${REPO.alpha}/pull/${number}` }, 'thread'), { userId: P.editor.userId })
    // the read of the new link dies
    await w.t.admin`delete from jobs where kind in (${READ_JOB}, ${specsActivityJobKind('pr-sync.link')})`
    expect((await prLinks(key))[0]!.ref.state).toBeNull()
    w.clock.now += 600_001
    expect((await w.call(P.owner, 'POST', rescanPath(project.nex, await connectionOf(project.nex, repoId.alpha)))).status).toBe(202)
    expect((await run(BACKFILL_JOB)).filter(Boolean)).toEqual([])
    expect((await prLinks(key))[0]!.ref.state).toBe('merged')
    expect((await item(key)).status).toBe('done')
  })

  test("an item's pull requests: the links with GitHub's fields; the history names the pull request", async () => {
    const key = await newItem(project.nex, 'Listed', 'ready')
    const number = await open(REPO.alpha, `${key} listed`, { head: 'listed-branch' })
    await deliver()
    const res = await w.call(P.viewer, 'GET', `${org()}/work-items/${key}/pull-requests`)
    expect(res.status).toBe(200)
    expect(res.body.items).toHaveLength(1)
    expect(res.body.items[0]).toMatchObject({ origin: 'mention', createdBy: null, ref: { repo: REPO.alpha, number, state: 'open', headRef: 'listed-branch', staleSince: null } })
    expect(typeof res.body.items[0].ref.author).toBe('string')
    const events = await w.call(P.viewer, 'GET', `${org()}/work-items/${key}/events?limit=100`)
    const github = (events.body.items as Array<{ source: string; field: string; sourceRef: string | null }>).filter((e) => e.source === 'github')
    expect(github.map((e) => [e.field, e.sourceRef])).toEqual([['links', `${REPO.alpha}#${number}`], ['status', `${REPO.alpha}#${number}`]])
    // another organisation's caller: 404, as for the item
    expect((await w.call(P.ownerB, 'GET', `${org()}/work-items/${key}/pull-requests`)).status).toBe(404)
  })

  test('the settings: viewers read; a manager switches one setting, recorded once; the comment permission per repository', async () => {
    const read = await w.call(P.viewer, 'GET', settingsPath())
    expect(read.status).toBe(200)
    expect(read.body.prSync).toEqual({ moveItems: true, doneOnMerge: true, commentOnPr: false })
    expect(typeof read.body.pullRequests.lastDeliveryAt).toBe('string')
    expect(read.body.pullRequests.repositories.map((r: { fullName: string; canComment: boolean; removed: boolean }) => [r.fullName, r.canComment, r.removed])).toEqual([[REPO.alpha, true, false]])
    const changed = await w.call(P.owner, 'PATCH', settingsPath(), { prSync: { commentOnPr: true } })
    expect(changed.status).toBe(200)
    expect(changed.body.prSync).toEqual({ moveItems: true, doneOnMerge: true, commentOnPr: true })
    // the same value again changes nothing and records nothing
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { prSync: { commentOnPr: true } })).status).toBe(200)
    const rows = (await w.t.admin`select data from spec_activity where project_id = ${project.nex} and verb = 'specs.pr_sync.settings_changed' order by id`) as Array<{ data: Record<string, unknown> }>
    expect(rows.map((r) => r.data)).toEqual([{ project_id: project.nex, changed: ['commentOnPr'], moveItems: true, doneOnMerge: true, commentOnPr: true }])
    expect(await scalar(w.t.admin`select count(*)::int from audit_events where action = 'specs.pr_sync.settings_changed' and org_id = ${A}`)).toBe(1)
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { prSync: { commentOnPr: false } })).body.prSync.commentOnPr).toBe(false)
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { prSync: {} })).status).toBe(400)
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { prSync: { moveItems: 'yes' } })).status).toBe(400)
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { prSync: { other: true } })).status).toBe(400)
    // B's installation without pull requests write: its repository cannot get the comment
    await w.t.admin`update git_installations set permissions = ${{ ...PERMISSIONS, pull_requests: 'read' }}::jsonb where id = ${installationRow.b}`
    try {
      const b = await w.call(P.ownerB, 'GET', settingsPath(project.nexB, B))
      expect(b.body.pullRequests.repositories.map((r: { fullName: string; canComment: boolean }) => [r.fullName, r.canComment])).toEqual([[REPO.secret, false]])
    } finally {
      await w.t.admin`update git_installations set permissions = ${PERMISSIONS}::jsonb where id = ${installationRow.b}`
    }
  })

  test('AC18: signed out every route answers 401; a Commenter (and a Viewer) gets 403 on the settings and the re-scan; another organisation 404', async () => {
    const connection = await connectionOf(project.nex, repoId.alpha)
    const key = 'NEX-1'
    for (const [method, path, body] of [
      ['GET', `${org()}/work-items/${key}/pull-requests`, undefined],
      ['GET', settingsPath(), undefined],
      ['PATCH', settingsPath(), { prSync: { moveItems: false } }],
      ['POST', rescanPath(project.nex, connection), undefined],
    ] as const) {
      expect({ method, path, status: (await w.call(null, method, path, body)).status }).toEqual({ method, path, status: 401 })
    }
    for (const who of [commenter, P.viewer]) {
      expect((await w.call(who, 'GET', settingsPath())).status).toBe(200)
      expect((await w.call(who, 'PATCH', settingsPath(), { prSync: { moveItems: false } })).status).toBe(403)
      expect((await w.call(who, 'POST', rescanPath(project.nex, connection))).status).toBe(403)
    }
    expect((await w.call(P.ownerB, 'GET', settingsPath())).status).toBe(404)
    expect((await w.call(P.ownerB, 'PATCH', settingsPath(), { prSync: { moveItems: false } })).status).toBe(404)
    // an editor manages neither the project nor its repositories
    expect((await w.call(P.editor, 'PATCH', settingsPath(), { prSync: { moveItems: false } })).status).toBe(403)
    expect((await w.call(P.editor, 'POST', rescanPath(project.nex, connection))).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', settingsPath())).body.prSync.moveItems).toBe(true)
    // a connection of another project is not this project's
    const other = await connectionOf(project.ops, repoId.beta)
    expect((await w.call(P.owner, 'POST', rescanPath(project.nex, other))).status).toBe(404)
  })
})

// ---- retention, then AC15 (it removes A's installation, so it runs last) ----

describe('retention and the installation going', () => {
  test('delivery rows older than 7 days are deleted', async () => {
    const old = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_github_deliveries (delivery_id, org_id, repository_id, event, action, received_at) values (${old}, ${A}, ${repoId.alpha}, 'pull_request', 'opened', now() - interval '8 days')`
    const recent = (await scalar(w.t.admin`select count(*)::int from spec_github_deliveries where received_at > now() - interval '7 days'`)) as number
    expect(await deleteOldDeliveries({ db: w.t.db, work: { ...wctx, now: () => Date.now() } })).toBeGreaterThanOrEqual(1)
    expect(await scalar(w.t.admin`select count(*)::int from spec_github_deliveries where delivery_id = ${old}`)).toBe(0)
    expect(await scalar(w.t.admin`select count(*)::int from spec_github_deliveries where received_at > now() - interval '7 days'`)).toBe(recent)
  })

  test('AC15: the installation deleted marks the links Not reachable, keeps the statuses, and nothing calls GitHub after', async () => {
    const key = await newItem(project.nex, 'Installation goes', 'ready')
    const number = await open(REPO.alpha, `${key} going`)
    await deliver()
    expect((await item(key)).status).toBe('in_review')
    const statuses = (await w.t.admin`select key, status from (select p.key || '-' || w.number as key, w.status from work_items w join spec_projects p on p.id = w.project_id where w.org_id = ${A}) x order by key`) as unknown[]
    await gh.sendWebhook('installation', gh.webhookPayload('installation.deleted', { installation: 42 }))
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    const ref = (await prLinks(key))[0]!.ref
    expect(typeof ref.staleSince).toBe('string')
    expect(ref.state).toBe('open')
    const calls = graphqlCalls()
    // a delivery for the pull request, a read and the reconciliation: none reaches GitHub
    await dev(REPO.alpha, `/${number}/merge`)
    await run(WEBHOOK_JOB)
    await readAndApply(env, A, { repositoryId: repoId.alpha, number, trigger: 'webhook' })
    // the reconciliation reads B's pull request still, and nothing of A's removed repositories
    await reconcile(env)
    expect(await scalar(w.t.admin`select count(*)::int from jobs where kind = ${READ_JOB} and status = 'queued' and payload->>'repositoryId' in (${repoId.alpha}, ${repoId.beta}, ${repoId.gamma})`)).toBe(0)
    expect(graphqlCalls()).toBe(calls)
    expect((await w.t.admin`select key, status from (select p.key || '-' || w.number as key, w.status from work_items w join spec_projects p on p.id = w.project_id where w.org_id = ${A}) x order by key`) as unknown[]).toEqual(statuses)
    expect(log.lines.some((l) => l.includes('specs.pr_sync.stale'))).toBe(true)
  })
})
