/**
 * SAG-06 on PostgreSQL: drift checks on pull requests, from GitHub's delivery to the check run on the fake GitHub.
 * OPS-01's fake changes its pull requests through `_dev/pulls` and sends their signed webhooks to the real webhook
 * route (through a small forwarder into this process's app); PLT-05's `github.webhook` job publishes them on the Git
 * event bus, where the drift subscriber queues `drift.pull_request`; that job reads the pull request from the fake with
 * a real `drift_check` installation token, writes the `drift_checks` row, and `drift.github_write` creates and updates
 * the check run "Nexgile drift check".
 *
 * M1 covers: a key in the title queues a check run on the head within 15 s (A1); a link without a mention (SPC-10);
 * a draft, no linked item, an item of a project not connected to the repository, the project's setting off and the
 * kill switch create no check run (A7, A15, C7); the same delivery twice makes one row (A14); a newer head cancels the
 * older check and its check run completes `cancelled` (A5, C6); a re-run on GitHub starts the head's check over with a
 * new check run (A6); a responsible person who may no longer suggest completes the check `neutral` (C1); a 404 on a
 * write makes the row stale (`github_access_lost`) after one attempt, a 5xx after four (`github_unavailable`), and
 * Retry writes it again (A14, C4); a rate limit waits for its reset (C4); a public repository is recorded as such (A11's
 * first half); the routes, their roles and the settings' audit (A16); no installation token in a log line (C9).
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { driftEnv, type DriftEnv } from '../env.ts'
import { CHECK_NAME, GITHUB_WRITE_JOB } from '../github-writes.ts'
import { registerDriftJobs, startDrift } from '../index.ts'
import { handleDriftDelivery } from '../webhooks.ts'
import { PULL_REQUEST_JOB } from '../pull-request-job.ts'

setDefaultTimeout(60_000)

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let forwarder: ReturnType<typeof Bun.serve>
let queue: JobQueue
let env: DriftEnv
let stopDrift: () => void = () => {}
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'ownerB', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const flag = { on: true }
const seen = { requests: [] as string[], checks: [] as string[] }

const REPO = { alpha: 'octo-org/alpha', beta: 'octo-org/beta' }
const repoId = { alpha: '', beta: '' }
const project = { nex: '', ops: '', unc: '' }
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('drift-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'drift-test')
      out.push(null)
    } catch (err) {
      // as the worker does: a rate limit's job waits for its reset
      await queue.fail(job.id, 'drift-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}

/** The webhook jobs, the pull request jobs they queued, then the GitHub writes; every job must work. */
async function deliver(): Promise<void> {
  expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
  expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
}

async function dev(repo: string, path: string, body: Record<string, unknown> = {}): Promise<{ number: number; delivery: string; status: number }> {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${repo}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const out = (await res.json()) as { number: number; delivery: string; status: number }
  expect(res.status).toBeLessThan(300)
  return out
}

const open = (repo: string, title: string, opts: { head?: string; body?: string; draft?: boolean } = {}) =>
  dev(repo, '', { title, head: opts.head ?? `b-${Bun.randomUUIDv7().slice(-12)}`, ...(opts.body !== undefined ? { body: opts.body } : {}), ...(opts.draft ? { draft: true } : {}) }).then((r) => r.number)

const headOf = (repo: string, n: number) => gh.state.headSha(gh.state.pull(repo, n)!)!
const runsOf = (repo: string, sha: string) => gh.state.checkRuns.filter((r) => r.repo === repo && r.headSha === sha && r.name === CHECK_NAME)

interface Row {
  id: string
  projectId: string
  status: string
  staleFrom: string | null
  githubError: string | null
  conclusion: string | null
  reason: string | null
  checkRunId: number | null
  repositoryPrivate: boolean
  requestedBy: string | null
}
const rowsOf = (repo: string, n: number) =>
  w.t.admin`
    select d.id, d.project_id as "projectId", d.status, d.stale_from as "staleFrom", d.github_error as "githubError", d.conclusion, d.reason,
      d.check_run_id::float8 as "checkRunId", d.repository_private as "repositoryPrivate", d.requested_by as "requestedBy"
    from drift_checks d join repositories r on r.id = d.repository_id where r.full_name = ${repo} and d.pr_number = ${n} order by d.created_at, d.id` as unknown as Promise<Row[]>

async function newItem(projectId: string, title: string): Promise<string> {
  const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title })
  expect(made.status).toBe(201)
  return made.body.key as string
}

async function setDrift(projectId: string, set: Record<string, unknown>): Promise<void> {
  const res = await w.call(P.owner, 'PATCH', `${org()}/spec-projects/${projectId}/drift/settings`, set)
  expect(res.status).toBe(200)
}

// ---- the world ----

beforeAll(async () => {
  forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {}
      for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
      const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await res.text(), { status: res.status })
    },
  })
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'drift')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.ownerB = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)

  // PLT-05's rows for the fake's installation 42 (octo-org): alpha is private on the fake, beta public
  const now = new Date()
  const installationId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, ext] of [['alpha', 50_001], ['beta', 50_002]] as const) {
    repoId[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repoId[key]}, ${A}, ${installationId}, 'github', ${String(ext)}, ${REPO[key]}, 'main', ${key === 'alpha'}, ${`${gh.webUrl}/${REPO[key]}`}, ${`${gh.webUrl}/${REPO[key]}.git`}, ${now})`
  }

  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  env = {
    ...driftEnv(w.deps),
    logger: log.logger,
    enabled: () => flag.on,
    queue,
    metrics: {
      checks: { inc: (labels) => void seen.checks.push(String(labels?.conclusion)) },
      seconds: { observe: () => {} },
      githubRequests: { inc: (labels) => void seen.requests.push(`${labels?.op}:${labels?.status}`) },
    },
  }
  registerDriftJobs(registry, () => env)
  stopDrift = startDrift(() => env, w.deps.git.bus)

  // NEX (alpha), OPS (beta, public), UNC (no repository); A's editor edits all three
  const owner = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      for (const [k, key] of [['nex', 'NEX'], ['ops', 'OPS'], ['unc', 'UNC']] as const) {
        const p = await createProject(tx, sctx, owner, { name: `Drift ${key}`, key, description: 'SAG-06', visibility: 'organisation' })
        await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
        project[k] = p.id
      }
      await connectRepository(tx, sctx, owner, project.nex, { gitRepositoryId: repoId.alpha })
      await connectRepository(tx, sctx, owner, project.ops, { gitRepositoryId: repoId.beta })
    },
    { userId: P.owner.userId },
  )
  for (const t of ['Lock the account after five failed sign-ins', 'Send the unlock email', 'Show the lockout message']) await newItem(project.nex, t)
  await newItem(project.ops, 'Rotate the logs')
  await newItem(project.unc, 'Not connected anywhere')
}, 120_000)

afterAll(async () => {
  stopDrift()
  forwarder?.stop(true)
  await gh?.stop()
  if (!w) return
  // C9: no installation token in a log line
  const tokens = [...(gh?.state.installationTokens.keys() ?? [])]
  const lines = [...log.lines, ...w.lines]
  expect(tokens.length).toBeGreaterThan(0)
  expect(lines.filter((l) => tokens.some((t) => l.includes(t)))).toEqual([])
  expect(lines.filter((l) => /\bghs_[A-Za-z0-9]{8}/.test(l))).toEqual([])
  await w.close()
})

// ---- A1, the link without a mention ----

describe('a pull request naming a linked item', () => {
  test('A1: "NEX-1 …" queues "Nexgile drift check" on the head commit within 15 s, linked to the project in Nexgile', async () => {
    const started = Date.now()
    const n = await open(REPO.alpha, 'NEX-1 Lock the account', { head: 'nex-1-lock' })
    await deliver()
    const head = headOf(REPO.alpha, n)
    const runs = runsOf(REPO.alpha, head)
    expect(runs.length).toBe(1)
    expect(Date.now() - started).toBeLessThan(15_000)
    const [row] = await rowsOf(REPO.alpha, n)
    expect(row).toMatchObject({ projectId: project.nex, status: 'queued', conclusion: null, checkRunId: runs[0]!.id, repositoryPrivate: true, requestedBy: P.owner.userId })
    expect(runs[0]).toMatchObject({ status: 'queued', conclusion: null, externalId: row!.id })
    expect(runs[0]!.detailsUrl).toBe(`${BASE}/o/${c.orgA.slug}/specs/NEX/settings/drift?check=${row!.id}`)
    expect(seen.requests).toContain('read_pull:200')
    expect(seen.requests).toContain('create:201')
    expect(log.lines.some((l) => l.includes('"event":"drift.check_queued"') && l.includes(row!.id))).toBe(true)
  })

  test('a link made on the item (SPC-10) is enough, with no key in the pull request', async () => {
    const n = await open(REPO.alpha, 'Tidy the sign-in page', { head: 'tidy-sign-in' })
    await deliver()
    expect(await rowsOf(REPO.alpha, n)).toEqual([])
    const item = (await w.t.admin`select id from work_items where project_id = ${project.nex} and number = 2`) as Array<{ id: string }>
    await w.t.admin`
      insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by)
      values (${Bun.randomUUIDv7()}, ${A}, ${project.nex}, ${item[0]!.id}, 'pull_request', ${{ repo: REPO.alpha, number: n, url: `${gh.webUrl}/${REPO.alpha}/pull/${n}` }}::jsonb, 'manual', ${P.editor.userId})`
    await dev(REPO.alpha, `/${n}/edit`, { body: 'no key here' })
    // `edited` is not an action drift checks follow: a push is
    await deliver()
    expect(await rowsOf(REPO.alpha, n)).toEqual([])
    await dev(REPO.alpha, `/${n}/push`, { files: { 'src/sign-in.ts': 'export const tidy = true\n' } })
    await deliver()
    expect((await rowsOf(REPO.alpha, n)).map((r) => r.status)).toEqual(['queued'])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, n)).length).toBe(1)
  })

  test('A11 (recorded): a public repository is stored as public', async () => {
    const n = await open(REPO.beta, 'OPS-1 Rotate the logs', { head: 'ops-1-rotate' })
    await deliver()
    expect((await rowsOf(REPO.beta, n)).map((r) => [r.status, r.repositoryPrivate])).toEqual([['queued', false]])
  })
})

// ---- A7, A15, C7 ----

describe('no check run', () => {
  test('A7: a draft gets none until it is ready for review', async () => {
    const n = await open(REPO.alpha, 'NEX-2 Draft the unlock email', { head: 'nex-2-draft', draft: true })
    await deliver()
    expect(await rowsOf(REPO.alpha, n)).toEqual([])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, n))).toEqual([])
    await dev(REPO.alpha, `/${n}/ready`)
    await deliver()
    expect((await rowsOf(REPO.alpha, n)).map((r) => r.status)).toEqual(['queued'])
  })

  test('A7, C7: no linked item, or a key of a project not connected to the repository', async () => {
    const plain = await open(REPO.alpha, 'Refactor without a key', { head: 'refactor-plain' })
    const other = await open(REPO.alpha, 'UNC-1 Not connected here', { head: 'unc-1-elsewhere' })
    await deliver()
    expect(await rowsOf(REPO.alpha, plain)).toEqual([])
    expect(await rowsOf(REPO.alpha, other)).toEqual([])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, other))).toEqual([])
    expect(log.lines.some((l) => l.includes('"event":"drift.pull_request_skipped"') && l.includes('"outcome":"no_linked_items"'))).toBe(true)
  })

  test("A7: the project's setting off", async () => {
    await setDrift(project.nex, { checks: 'off' })
    try {
      const n = await open(REPO.alpha, 'NEX-3 Show the lockout message', { head: 'nex-3-off' })
      await deliver()
      expect(await rowsOf(REPO.alpha, n)).toEqual([])
    } finally {
      await setDrift(project.nex, { checks: 'linked_prs' })
    }
  })

  test('A15: specs.drift_checks off creates no check run', async () => {
    flag.on = false
    try {
      const n = await open(REPO.alpha, 'NEX-3 With the switch off', { head: 'nex-3-switch' })
      await deliver()
      expect(await rowsOf(REPO.alpha, n)).toEqual([])
      expect(runsOf(REPO.alpha, headOf(REPO.alpha, n))).toEqual([])
    } finally {
      flag.on = true
    }
  })
})

// ---- A14 (duplicates), A5, A6, C1 ----

describe('one check per head commit', () => {
  test('A14: the same delivery twice queues one job and makes one row', async () => {
    const n = await open(REPO.alpha, 'NEX-1 Twice', { head: 'nex-1-twice' })
    const delivery = gh.deliveries.at(-1)!
    expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    // the subscriber sees the same delivery again (a retried webhook job)
    const payload = { action: 'opened', number: n, pull_request: { number: n, head: { sha: headOf(REPO.alpha, n) } }, repository: { id: 50_001, private: true } }
    await handleDriftDelivery(env, { provider: 'github', orgId: A, repositoryId: repoId.alpha, event: 'pull_request', action: 'opened', deliveryId: delivery.id, payload })
    expect(await scalar(w.t.admin`select count(*)::int from jobs where kind = ${PULL_REQUEST_JOB} and status = 'queued'`)).toBe(1)
    expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
    // a second delivery for the same head (reopened, ready_for_review) adds nothing
    await handleDriftDelivery(env, { provider: 'github', orgId: A, repositoryId: repoId.alpha, event: 'pull_request', action: 'reopened', deliveryId: `${delivery.id}-again`, payload: { ...payload, action: 'reopened' } })
    await deliver()
    expect((await rowsOf(REPO.alpha, n)).length).toBe(1)
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, n)).length).toBe(1)
  })

  test('A5, C6: two pushes in a row: only the newest head is checked; older checks are cancelled on GitHub', async () => {
    const n = await open(REPO.alpha, 'NEX-2 Send the unlock email', { head: 'nex-2-pushes' })
    await deliver()
    const first = headOf(REPO.alpha, n)
    await dev(REPO.alpha, `/${n}/push`, { files: { 'src/unlock.ts': 'export const v = 1\n' } })
    const second = headOf(REPO.alpha, n)
    await dev(REPO.alpha, `/${n}/push`, { files: { 'src/unlock.ts': 'export const v = 2\n' } })
    const third = headOf(REPO.alpha, n)
    await deliver()
    const rows = await rowsOf(REPO.alpha, n)
    // the second head's job found the pull request already at the third head: no row for it
    expect(rows.map((r) => r.status)).toEqual(['canceled', 'queued'])
    expect(runsOf(REPO.alpha, first)).toMatchObject([{ status: 'completed', conclusion: 'cancelled', output: { title: 'A newer commit is checked instead' } }])
    expect(runsOf(REPO.alpha, second)).toEqual([])
    expect(runsOf(REPO.alpha, third)).toMatchObject([{ status: 'queued', conclusion: null }])
    expect(log.lines.some((l) => l.includes('"outcome":"outdated"'))).toBe(true)
  })

  test('A6: Re-run on GitHub starts a finished check of the head over, with a new check run', async () => {
    const n = await open(REPO.alpha, 'NEX-3 Re-run me', { head: 'nex-3-rerun' })
    await deliver()
    const head = headOf(REPO.alpha, n)
    const [row] = await rowsOf(REPO.alpha, n)
    // the check finished (the agent part is M2's): neutral, could not run
    await w.t.admin`update drift_checks set status = 'completed', conclusion = 'neutral', reason = 'could_not_run:runner_lost', completed_at = now() where id = ${row!.id}`
    await w.t.db.withOrg(A, async (tx) => {
      const { enqueueGitHubWrite } = await import('../github-writes.ts')
      await enqueueGitHubWrite(tx, row!.id, 'sync', 'test-finished')
    })
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    expect(runsOf(REPO.alpha, head)).toMatchObject([{ status: 'completed', conclusion: 'neutral', output: { title: 'The drift check could not run' } }])
    expect(runsOf(REPO.alpha, head)[0]!.output?.summary).toContain('`runner_lost`')
    expect(await scalar(w.t.admin`select count(*)::int from audit_events where action = 'specs.drift.check_completed' and target_id = ${row!.id}`)).toBe(1)
    await dev(REPO.alpha, `/${n}/rerequest`)
    await deliver()
    const rows = await rowsOf(REPO.alpha, n)
    expect(rows.map((r) => [r.id, r.status, r.conclusion, r.reason])).toEqual([[row!.id, 'queued', null, null]])
    const runs = runsOf(REPO.alpha, head)
    expect(runs.map((r) => [r.status, r.conclusion])).toEqual([
      ['completed', 'neutral'],
      ['queued', null],
    ])
    expect(rows[0]!.checkRunId).toBe(runs[1]!.id)
  })

  test('C1: a responsible person who may no longer suggest completes the check neutral, naming the setting', async () => {
    await w.t.admin`update spec_projects set drift_settings_updated_by = ${P.viewer.userId} where id = ${project.nex}`
    try {
      const n = await open(REPO.alpha, 'NEX-1 Nobody to attribute', { head: 'nex-1-nobody' })
      await deliver()
      expect((await rowsOf(REPO.alpha, n)).map((r) => [r.status, r.conclusion, r.reason])).toEqual([['completed', 'neutral', 'responsible_missing']])
      expect(runsOf(REPO.alpha, headOf(REPO.alpha, n))).toMatchObject([{ status: 'completed', conclusion: 'neutral', output: { title: 'Set who drift checks are attributed to in the project settings' } }])
      const settings = await w.call(P.owner, 'GET', `${org()}/spec-projects/${project.nex}/drift/settings`)
      expect(settings.body.responsible).toMatchObject({ userId: P.viewer.userId, canSuggest: false })
    } finally {
      await w.t.admin`update spec_projects set drift_settings_updated_by = null where id = ${project.nex}`
    }
  })
})

// ---- A9, C10: the hourly limit ----

describe('the hourly limit of a repository', () => {
  test('A9, C10: the 20th check of the hour runs, the 21st is skipped with the limit named; an hour later they run again', async () => {
    // the hour so far: alpha's checks of the tests above, topped up to 19 with old rows moved into the hour
    const started = async () => (await scalar(w.t.admin`select count(*)::int from drift_checks where repository_id = ${repoId.alpha} and created_at > now() - interval '1 hour' and (reason is null or reason not in ('hourly_limit', 'responsible_missing'))`)) as number
    const filler: string[] = []
    while ((await started()) < 19) {
      const id = Bun.randomUUIDv7()
      filler.push(id)
      await w.t.admin`
        insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, conclusion, repository_private, delivery_id, completed_at, created_at)
        values (${id}, ${A}, ${project.nex}, ${repoId.alpha}, ${9000 + filler.length}, ${Bun.randomUUIDv7().replaceAll('-', '').padEnd(40, '0')}, 'main', 'completed', 'success', true, 'filler', now(), now() - interval '30 minutes')`
    }
    const twentieth = await open(REPO.alpha, 'NEX-1 Twentieth', { head: 'nex-1-twentieth' })
    await deliver()
    expect((await rowsOf(REPO.alpha, twentieth)).map((r) => r.status)).toEqual(['queued'])
    const over = await open(REPO.alpha, 'NEX-2 Twenty-first', { head: 'nex-2-over' })
    await deliver()
    expect((await rowsOf(REPO.alpha, over)).map((r) => [r.status, r.conclusion, r.reason])).toEqual([['skipped', 'skipped', 'hourly_limit']])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, over))).toMatchObject([{ status: 'completed', conclusion: 'skipped', output: { title: 'Hourly limit for drift checks reached' } }])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, over))[0]!.output?.summary).toContain('started 20 drift checks in the last hour')
    // the other repository has its own hour
    const beta = await open(REPO.beta, 'OPS-1 Beta has its own hour', { head: 'ops-1-own-hour' })
    await deliver()
    expect((await rowsOf(REPO.beta, beta)).map((r) => r.status)).toEqual(['queued'])
    // an hour later: every row of the hour moved back past it, and the next check runs
    await w.t.admin`update drift_checks set created_at = created_at - interval '61 minutes' where repository_id = ${repoId.alpha}`
    const later = await open(REPO.alpha, 'NEX-3 An hour later', { head: 'nex-3-later' })
    await deliver()
    expect((await rowsOf(REPO.alpha, later)).map((r) => r.status)).toEqual(['queued'])
    await w.t.admin`delete from drift_checks where repository_id = ${repoId.alpha} and delivery_id = 'filler'`
  })
})

// ---- A14 (access lost), C4 ----

describe('GitHub writes that fail', () => {
  test('A14: a 404 on a check run update makes the row stale (github_access_lost) after one attempt', async () => {
    const n = await open(REPO.alpha, 'NEX-2 Access lost', { head: 'nex-2-lost' })
    await deliver()
    const [row] = await rowsOf(REPO.alpha, n)
    const off = gh.fault({ method: 'PATCH', path: `/repos/${REPO.alpha}/check-runs/${row!.checkRunId}`, status: 404, body: { message: 'Not Found' } })
    try {
      await w.t.admin`update drift_checks set status = 'running' where id = ${row!.id}`
      await w.t.db.withOrg(A, async (tx) => (await import('../github-writes.ts')).enqueueGitHubWrite(tx, row!.id, 'sync', 'test-running'))
      expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    } finally {
      off()
    }
    expect((await rowsOf(REPO.alpha, n)).map((r) => [r.status, r.staleFrom, r.githubError])).toEqual([['stale', 'running', 'github_access_lost']])
    expect(seen.requests).toContain('update:404')
    expect(log.lines.some((l) => l.includes('"event":"drift.github_write_failed"') && l.includes('"status":"404"'))).toBe(true)
  })

  test('C4: a 5xx is tried four times, then the row is stale (github_unavailable); Retry writes it again', async () => {
    const off = gh.fault({ method: 'POST', path: `/repos/${REPO.alpha}/check-runs`, status: 502, body: { message: 'Bad gateway' } })
    let n = 0
    try {
      n = await open(REPO.alpha, 'NEX-3 GitHub down', { head: 'nex-3-down' })
      expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
      expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
      for (let attempt = 1; attempt <= 3; attempt++) expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name ?? null)).toEqual(['GitHubRequestError'])
      expect((await rowsOf(REPO.alpha, n)).map((r) => r.status)).toEqual(['queued'])
      expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    } finally {
      off()
    }
    const [row] = await rowsOf(REPO.alpha, n)
    expect([row!.status, row!.staleFrom, row!.githubError, row!.checkRunId]).toEqual(['stale', 'queued', 'github_unavailable', null])
    const listed = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.nex}/drift/checks?limit=50`)
    expect(listed.status).toBe(200)
    expect(listed.body.items.find((i: { id: string }) => i.id === row!.id)).toMatchObject({ status: 'stale', reason: 'github_unavailable', retryable: true, checkRunUrl: null })
    // a viewer may not retry; the owner may
    expect((await w.call(P.viewer, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(403)
    const retried = await w.call(P.owner, 'POST', `${org()}/drift-checks/${row!.id}/retry`)
    expect(retried.status).toBe(202)
    expect(retried.body.check).toMatchObject({ id: row!.id, status: 'queued', retryable: false })
    expect(await scalar(w.t.admin`select count(*)::int from audit_events where action = 'specs.drift.retry_requested' and target_id = ${row!.id}`)).toBe(1)
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    expect(runsOf(REPO.alpha, headOf(REPO.alpha, n))).toMatchObject([{ status: 'queued' }])
    // a check that is not stale cannot be retried
    expect((await w.call(P.owner, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(409)
  })

  test('C4: a rate limit waits for its reset', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600
    const off = gh.fault({ method: 'POST', path: `/repos/${REPO.alpha}/check-runs`, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    try {
      await open(REPO.alpha, 'NEX-1 Rate limited', { head: 'nex-1-rate' })
      expect((await run(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
      expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
      expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name ?? null)).toEqual(['RetryJobAt'])
    } finally {
      off()
    }
    const runAt = (await scalar(w.t.admin`select extract(epoch from run_at)::float8 from jobs where kind = ${GITHUB_WRITE_JOB} and status = 'failed' order by created_at desc limit 1`)) as number
    expect(Math.abs(runAt - reset)).toBeLessThan(5)
    // let it run now, so later tests see no leftover write
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
  })
})

// ---- A16: the routes ----

describe('the routes', () => {
  const settingsPath = () => `${org()}/spec-projects/${project.ops}/drift/settings`

  test('settings: the defaults and the responsible person (the creator while nobody saved them)', async () => {
    const res = await w.call(P.viewer, 'GET', settingsPath())
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ checks: 'linked_prs', conclusionOnDifference: 'neutral', comment: false, forkPullRequests: false, responsible: { userId: P.owner.userId, canSuggest: true } })
  })

  test('A16: an Editor gets 403 on the settings, signed out 401, another organisation 404; each change is audited once', async () => {
    expect((await w.call(P.editor, 'PATCH', settingsPath(), { comment: true })).status).toBe(403)
    expect((await w.call(null, 'PATCH', settingsPath(), { comment: true })).status).toBe(401)
    expect((await w.call(null, 'GET', settingsPath())).status).toBe(401)
    expect((await w.call(P.ownerB, 'GET', settingsPath())).status).toBe(404)
    expect((await w.call(P.ownerB, 'PATCH', settingsPath(), { comment: true })).status).toBe(404)
    expect((await w.call(P.owner, 'PATCH', settingsPath(), {})).status).toBe(400)
    const before = (await scalar(w.t.admin`select count(*)::int from audit_events where action = 'specs.drift.settings_changed' and org_id = ${A} and target_id = ${project.ops}`)) as number
    const res = await w.call(P.owner, 'PATCH', settingsPath(), { conclusionOnDifference: 'failure', comment: true })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ conclusionOnDifference: 'failure', comment: true, responsible: { userId: P.owner.userId } })
    // the same values again change nothing and write nothing
    expect((await w.call(P.owner, 'PATCH', settingsPath(), { conclusionOnDifference: 'failure' })).status).toBe(200)
    const rows = (await w.t.admin`select details from audit_events where action = 'specs.drift.settings_changed' and org_id = ${A} and target_id = ${project.ops} order by occurred_at, id`) as Array<{ details: Record<string, any> }>
    expect(rows.length).toBe(before + 1)
    expect(rows.at(-1)!.details).toEqual({ project_id: project.ops, changes: { conclusionOnDifference: { from: 'neutral', to: 'failure' }, comment: { from: false, to: true } } })
  })

  test('the list: newest first, in pages, to people who may view the project only', async () => {
    const first = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.nex}/drift/checks?limit=2`)
    expect(first.status).toBe(200)
    expect(first.body.items.length).toBe(2)
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.nex}/drift/checks?limit=2&cursor=${first.body.nextCursor}`)
    expect(second.status).toBe(200)
    const ids = [...first.body.items, ...second.body.items].map((i: { id: string }) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    const all = (await w.t.admin`select id from drift_checks where project_id = ${project.nex} order by created_at desc, id desc limit 4`) as Array<{ id: string }>
    expect(ids).toEqual(all.map((r) => r.id))
    expect(first.body.items[0]).toMatchObject({ repository: { id: repoId.alpha, fullName: REPO.alpha }, pullRequest: { url: expect.stringContaining(`/${REPO.alpha}/pull/`) } })
    expect((await w.call(P.ownerB, 'GET', `${org()}/spec-projects/${project.nex}/drift/checks?limit=2`)).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.nex}/drift/checks?limit=2&cursor=bm90IGEgY3Vyc29y`)).status).toBe(400)
  })
})
