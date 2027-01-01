/**
 * RPO-4 (#973) on PostgreSQL with the made-up Bitbucket Cloud and real Git repositories in it: what a push to a repository of
 * Bitbucket starts, through the real webhook route and job, or found by the look every 15 minutes, with the real subscribers
 * of the Git event bus (the code index, the link rechecks, the automations' trigger). `gitlab-pushes.integration.ts` holds what
 * the hosts share; this one what is Bitbucket's own:
 *
 * - a push of the default branch asks for the index, checks the links again and runs the automation, once, and all of it is
 *   due at once; the same event again starts nothing, nor does the event of a second webhook for the same push;
 * - one push of several branches and a tag is one event, and each branch starts its own; the event does not say which one is
 *   the default branch;
 * - the event names no files: "only when a linked file changed" compares the commits at Bitbucket, also after a rename, a
 *   forced push and for 3,000 files in one push; a limit and an outage are tried again;
 * - without a webhook the look finds the push after 15 minutes, once; not with the kill switch off; Bitbucket's limit, a
 *   refused token and an outage change nothing and forget nothing; both ways see one push once;
 * - `get_push_changes`, the agent's tool, names Bitbucket.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { FakeRefChange } from './fakes/fake-bitbucket-cloud.ts'
import type { FileContent } from './fakes/git-repository.ts'
import { bitbucketWorld, type BitbucketWorld, type ConnectedBitbucketRepository, type ConnectedServerRepository } from './helpers/bitbucket.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'
import { automationsEnvOf } from '../src/automations/routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../src/automations/triggers/index.ts'
import { PUSH_JOB } from '../src/automations/triggers/queue.ts'
import { REFRESH_JOB, registerCodeIndexPushes } from '../src/code-index/push-events.ts'
import type { AppDeps } from '../src/http/deps.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../src/modules/git/bitbucket/webhooks.ts'
import type { GitEvent } from '../src/modules/git/event-bus.ts'
import { PUSH_FOUND_JOB, PUSH_LOOK_JOB, PUSH_SWEEP_JOB, registerPushLook } from '../src/modules/git/push-look.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { materializeInTx, runMaterializedHandlers } from '../src/specs/collab/materialize.ts'
import { startDesignDocs } from '../src/specs/design-docs/index.ts'
import { LINK_RECHECK_JOB, registerLinkRecheckPushes } from '../src/specs/design-docs/push-rechecks.ts'
import { pushLookDeps, wholeCommitOf } from '../src/specs/repo-sync/hosts.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'

setDefaultTimeout(90_000)

const QUARTER = 900_000

let w: OrgsWorld
let app: WorldApp
let deps: AppDeps
let bb: BitbucketWorld
let queue: JobQueue
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const metrics = new MetricsRegistry()
const published: GitEvent[] = []
const stops: Array<() => void> = []
const org = () => `/api/v1/orgs/${A}`

/** Claims and runs every due job of a kind as the worker does; the error of each that failed, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('bitbucket-pushes-test', [kind], 200, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'bitbucket-pushes-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'bitbucket-pushes-test', err)
      out.push(err as Error)
    }
  }
  return out
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'bbpush')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  bb = await bitbucketWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  const gitTokens = bb.gitTokens
  deps = { ...w.deps, gitTokens, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  // as main.ts registers them for the worker role
  const bus = deps.git.bus
  registerBitbucketWebhookJob(registry, () => ({ ...gitTokens, enabled: () => bb.enabled.on, wholeCommit: wholeCommitOf(deps) }), () => bus)
  registerPushLook(registry, () => ({ ...pushLookDeps(deps), enabled: () => bb.enabled.on, registry: metrics }))
  registerAutomationJobs(registry, () => automationsEnvOf(deps))
  stops.push(startAutomationTriggers({ db: w.t.db, logger: log.logger, bus }))
  stops.push(registerCodeIndexPushes({ bus, db: w.t.db, logger: log.logger, enabled: () => true }))
  stops.push(registerLinkRecheckPushes({ bus, db: w.t.db, logger: log.logger, enabled: () => true }))
  stops.push(startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now }))
  stops.push(bus.subscribe('bitbucket-pushes-test', { provider: 'bitbucket' }, async (e) => void published.push(e)))
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await bb?.stop()
  if (w) {
    const lines = [...log.lines, ...app.logs().map((e) => JSON.stringify(e))].join('\n')
    // no secret, branch or path in a log line
    for (const word of [...bb.secrets, 'src/orders', 'feature/secret-plan']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
}, 60_000)

beforeEach(() => {
  bb.enabled.on = true
  // clear of the hourly limits of the routes
  w.clock.now += 7_201_000
})

interface Repo extends Omit<ConnectedBitbucketRepository, 'workspace' | 'repository' | 'account'> {
  repository: ConnectedBitbucketRepository['repository'] | ConnectedServerRepository['repository']
  /** Posts an event of its webhook; null without one. */
  send: ((key: string, event: object, id?: string) => Promise<number>) | null
}
interface Used {
  projectId: string
  automationId: string
  workspaceId: string
}

let n = 0
const SEED: Record<string, FileContent> = { 'src/orders.ts': 'export const orders = 1\n', 'src/tax.ts': 'export const tax = 1\n' }

async function repository(hook: 'hook' | 'none', files = SEED, product: 'cloud' | 'data_center' = 'cloud'): Promise<Repo> {
  n += 1
  const connected = await (product === 'cloud' ? bb.connect : bb.connectServer)(app, P.owner, A, { files })
  return { ...connected, send: hook === 'none' ? null : await bb.hook(app, P.owner, A, connected.installationId) }
}

/** A project connected to the repository with a design that links `src/orders.ts`, an automation, and a workspace that has it checked out. */
async function used(repo: Repo, trigger: Record<string, unknown> = {}): Promise<Used> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, actor, { name: `Bitbucket pushes ${n}`, key: `BBP${n}`, description: 'RPO-4', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      return p.id
    },
    { userId: P.owner.userId },
  )
  const connected = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: repo.gitRepositoryId })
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
  const workspaceId = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, last_active_at)
    values (${workspaceId}, ${A}, ${`bbp-${workspaceId.slice(-8)}`}, ${P.owner.userId}, 'interactive', 'stopped', 'stopped', ${at}, 'fake', ${at}, ${at})`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${workspaceId}, ${A}, ${repo.gitRepositoryId}, 0)`
  return { projectId, automationId: await automation(repo, projectId, trigger), workspaceId }
}

async function automation(repo: Repo, projectId: string, trigger: Record<string, unknown>): Promise<string> {
  const a = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/automations`, {
    name: 'On a push',
    trigger: { type: 'code_push', repositoryId: repo.gitRepositoryId, ...trigger },
    action: { type: 'agent_job', kind: 'refine', target: 'steering-tech' },
  })
  if (a.status !== 201) throw new Error(`the automation answered ${a.status} ${a.text}`)
  return a.body.automation.id
}

const main = (before: string | null, after: string | null, forced = false): FakeRefChange[] => [{ name: 'refs/heads/main', before, after, forced }]

/** The event of a push, and the job that publishes it. */
async function pushed(repo: Repo, changes: FakeRefChange[], id?: string): Promise<void> {
  expect(await repo.send!('statuses' in repo.repository ? 'repo:push' : 'repo:refs_changed', repo.repository.event({ changes }), id)).toBeLessThan(300)
  expect((await run(BITBUCKET_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
}
/** One turn of the schedule: the sweep, the looks it queues, and what they found. */
async function look(): Promise<void> {
  await queue.enqueue({ kind: PUSH_SWEEP_JOB, payload: {}, dedupeKey: `test-sweep:${crypto.randomUUID()}` })
  for (const kind of [PUSH_SWEEP_JOB, PUSH_LOOK_JOB, PUSH_FOUND_JOB]) expect((await run(kind)).filter(Boolean)).toEqual([])
}

const headOf = (repo: Repo, branch = 'main') => repo.repository.git.head(branch)!
const refreshes = async (u: Used) => ((await w.t.admin`select payload->>'commit' as commit from jobs where kind = ${REFRESH_JOB} and payload->>'workspaceId' = ${u.workspaceId} order by created_at, id`) as Array<{ commit: string }>).map((r) => r.commit)
const rechecks = async (u: Used) => ((await w.t.admin`select payload->>'commit' as commit from jobs where kind = ${LINK_RECHECK_JOB} and payload->>'projectId' = ${u.projectId} order by created_at, id`) as Array<{ commit: string }>).map((r) => r.commit)
async function runs(automationId: string): Promise<Array<{ skipped: string | null; commit: string; before: string | null }>> {
  expect((await run(PUSH_JOB)).filter(Boolean)).toEqual([])
  return (await w.t.admin`
    select skipped_reason as skipped, trigger_summary->>'commit' as commit, trigger_summary->>'before' as before from automation_runs where automation_id = ${automationId} order by created_at, id`) as Array<{ skipped: string | null; commit: string; before: string | null }>
}
const row = async (repo: Repo) =>
  ((await w.t.admin`
    select head_branch as branch, head_commit as commit, head_source as source, push_reported_at as "reportedAt" from repositories where id = ${repo.gitRepositoryId}`) as Array<{ branch: string | null; commit: string | null; source: string | null; reportedAt: Date | null }>)[0]!
/** The questions to the repository's Git address since the last call. */
const asked = (repo: Repo) => bb.asked().filter((r) => r.includes(`/${repo.fullName}.git/git-upload-pack`)).length
const eventsOf = (repo: Repo) => published.filter((e) => e.repositoryId === repo.gitRepositoryId)

describe('a webhook', () => {
  test('a push of the default branch refreshes the index, checks the links again and runs the automation, once and at once', async () => {
    const repo = await repository('hook')
    const u = await used(repo)
    const before = headOf(repo)
    const after = repo.repository.write('main', { 'src/orders.ts': 'export const orders = 2\n' }, { message: 'Orders' })
    const id = crypto.randomUUID()
    await pushed(repo, main(before, after), id)
    // within a minute: nothing waits for a time to come
    const late = (await w.t.admin`select kind from jobs where kind in (${REFRESH_JOB}, ${LINK_RECHECK_JOB}, ${PUSH_JOB}) and org_id = ${A} and status = 'queued' and run_at > created_at + interval '30 seconds'`) as unknown[]
    expect(late).toHaveLength(0)
    // Bitbucket sends a request again when no answer came, and a second webhook sends the push under an id of its own
    await pushed(repo, main(before, after), id)
    await pushed(repo, main(before, after))
    expect(await refreshes(u)).toEqual([after])
    expect(await rechecks(u)).toEqual([after])
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: after, before }])
    expect(eventsOf(repo)).toHaveLength(1)
    expect(await row(repo)).toEqual({ branch: 'main', commit: after, source: `${repo.installationId}:${id}`, reportedAt: new Date(w.clock.now) })
  })

  test('one push of the default branch, two others and a tag: each branch starts its own, and a deleted one starts nothing', async () => {
    const repo = await repository('hook')
    const u = await used(repo)
    const feature = await automation(repo, u.projectId, { branches: ['feature/**'] })
    const before = headOf(repo)
    const plan = repo.repository.write('feature/secret-plan', { 'src/orders.ts': 'export const orders = 3\n' }, { from: 'main' })
    const other = repo.repository.write('feature/other', { 'src/tax.ts': 'export const tax = 3\n' }, { from: 'main' })
    const after = repo.repository.write('main', { 'docs/a.md': 'a\n' })
    await pushed(repo, [
      { name: 'refs/heads/feature/secret-plan', before: null, after: plan },
      ...main(before, after),
      { name: 'refs/heads/feature/other', before: null, after: other },
      { name: 'refs/heads/feature/gone', before, after: null },
      { name: 'refs/tags/v1', before: null, after },
    ])
    expect(await runs(feature)).toEqual([
      { skipped: null, commit: plan, before: null },
      { skipped: null, commit: other, before: null },
    ])
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: after, before }])
    expect([await refreshes(u), await rechecks(u)]).toEqual([[after], [after]])
    // the default branch first, though the event does not say which it is: a push of very many refs keeps it
    expect(eventsOf(repo).map((e) => [e.push?.branch, e.push?.tag, e.push?.change])).toEqual([
      ['main', null, 'updated'],
      ['feature/secret-plan', null, 'created'],
      ['feature/other', null, 'created'],
      ['feature/gone', null, 'deleted'],
      [null, 'v1', 'created'],
    ])
    expect(new Set(eventsOf(repo).map((e) => e.deliveryId)).size).toBe(5)
  })

  test('only when a linked file changed: the event names no files, so the commits are compared at Bitbucket, after a rename and a forced push too', async () => {
    const repo = await repository('hook')
    const u = await used(repo, { linkedFilesOnly: true })
    const start = headOf(repo)
    let last = start
    for (let i = 0; i < 12; i++) last = repo.repository.write('main', i === 0 ? { 'src/orders.ts': 'export const orders = 12\n' } : { [`docs/n-${i}.md`]: `${i}\n` })
    await pushed(repo, main(start, last))
    const quiet = repo.repository.write('main', { 'docs/other.md': 'x\n' })
    await pushed(repo, main(last, quiet))
    const renamed = repo.repository.write('main', { 'src/orders.ts': null, 'src/sales.ts': 'export const orders = 12\n' })
    await pushed(repo, main(quiet, renamed))
    // forced back to where the file still had its name
    expect(repo.repository.git.setRef('refs/heads/main', quiet, renamed)).toBe(true)
    await pushed(repo, main(renamed, quiet, true))
    expect(await runs(u.automationId)).toEqual([
      { skipped: null, commit: last, before: start },
      { skipped: 'no_linked_documents', commit: quiet, before: last },
      { skipped: null, commit: renamed, before: quiet },
      { skipped: null, commit: quiet, before: renamed },
    ])
  })

  test('3,000 files in one push: every one is looked at; more than Bitbucket is asked for counts as "may have changed"', async () => {
    const repo = await repository('hook')
    const u = await used(repo, { linkedFilesOnly: true })
    const many = (count: number, what: string) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`gen/${what}/f-${String(i).padStart(4, '0')}.txt`, `${what} ${i}\n`]))
    const start = headOf(repo)
    const quiet = repo.repository.write('main', many(3_000, 'a'))
    await pushed(repo, main(start, quiet))
    // the linked file is among them, after all the others
    const linked = repo.repository.write('main', { ...many(2_999, 'b'), 'src/orders.ts': 'export const orders = 3000\n' })
    await pushed(repo, main(quiet, linked))
    const beyond = repo.repository.write('main', many(3_001, 'c'))
    await pushed(repo, main(linked, beyond))
    expect(await runs(u.automationId)).toEqual([
      { skipped: 'no_linked_documents', commit: quiet, before: start },
      { skipped: null, commit: linked, before: quiet },
      { skipped: null, commit: beyond, before: linked },
    ])
    expect(await refreshes(u)).toEqual([quiet, linked, beyond])
  })

  test('Bitbucket does not answer the comparison: tried again, and never "nothing changed"', async () => {
    const repo = await repository('hook')
    const u = await used(repo, { linkedFilesOnly: true })
    const before = headOf(repo)
    const after = repo.repository.write('main', { 'docs/a.md': 'a\n' })
    const stop = bb.server.fail({ path: '/git-upload-pack', times: Infinity }, { kind: 'status', status: 500 })
    await pushed(repo, main(before, after))
    const [failed] = await run(PUSH_JOB)
    expect(failed).toBeInstanceOf(Error)
    stop()
    expect(await runs(u.automationId)).toEqual([{ skipped: 'no_linked_documents', commit: after, before }])
  })

  test('the switch off: a push ends ignored and starts nothing; on again, the look finds it as one push', async () => {
    const repo = await repository('hook')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    expect((await row(repo)).commit).toBe(before)
    bb.enabled.on = false
    const after = repo.repository.write('main', { 'src/a.ts': '1\n' })
    await pushed(repo, main(before, after))
    w.clock.now += QUARTER
    asked(repo)
    await look()
    expect(asked(repo)).toBe(0)
    expect(await runs(u.automationId)).toEqual([])
    const [d] = (await w.t.admin`select status from webhook_deliveries where installation_external_id = ${repo.installationId}`) as Array<{ status: string }>
    expect(d!.status).toBe('ignored')
    bb.enabled.on = true
    w.clock.now += QUARTER
    await look()
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: after, before }])
  })
})

describe('without a webhook: the look every 15 minutes', () => {
  test('the first look starts nothing; a push is found by the next one, once, and asks Bitbucket one question a time', async () => {
    const repo = await repository('none')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    expect(await row(repo)).toEqual({ branch: 'main', commit: before, source: null, reportedAt: null })
    expect([await refreshes(u), await rechecks(u), await runs(u.automationId)]).toEqual([[], [], []])
    // two pushes in one period are one: from the commit known before to the newest one
    repo.repository.write('main', { 'src/orders.ts': 'export const orders = 5\n' })
    const after = repo.repository.write('main', { 'docs/a.md': 'a\n' })
    w.clock.now += QUARTER
    await look()
    expect([await refreshes(u), await rechecks(u), await runs(u.automationId)]).toEqual([[after], [after], [{ skipped: null, commit: after, before }]])
    expect(eventsOf(repo)).toMatchObject([{ provider: 'bitbucket', event: 'repo:push', payload: null, push: { branch: 'main', change: 'updated', before, after, files: [], complete: false } }])
    // nothing new: asked again, nothing started; and not twice within a period
    w.clock.now += QUARTER
    asked(repo)
    await look()
    await look()
    expect(asked(repo)).toBe(1)
    expect(await runs(u.automationId)).toHaveLength(1)
  })

  test('the look and a webhook see the same push: one thing starts; a day after a webhook was heard the look leaves the repository out', async () => {
    const repo = await repository('hook')
    const u = await used(repo)
    const a = headOf(repo)
    await look()
    const b = repo.repository.write('main', { 'src/a.ts': '1\n' })
    w.clock.now += QUARTER
    await look()
    // the event was slow
    await pushed(repo, main(a, b))
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: b, before: a }])
    const c = repo.repository.write('main', { 'src/a.ts': '2\n' })
    await pushed(repo, main(b, c))
    asked(repo)
    for (const hours of [1, 22]) {
      w.clock.now += hours * 3_600_000
      await look()
    }
    expect(asked(repo)).toBe(0)
    // the webhook was taken away at Bitbucket: a day later the look finds what nobody reported
    const d = repo.repository.write('main', { 'src/a.ts': '3\n' })
    w.clock.now += 2 * 3_600_000
    await look()
    expect((await runs(u.automationId)).map((r) => r.commit)).toEqual([b, c, d])
    expect(await refreshes(u)).toEqual([b, c, d])
  })

  test("Bitbucket's limit, an outage and a refused token: nothing is started or forgotten, and the next look goes on", async () => {
    const repo = await repository('none')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    const after = repo.repository.write('main', { 'src/a.ts': '1\n' })
    for (const status of [429, 500, 404, 403, 401] as const) {
      const stop = bb.server.fail({ path: `/${repo.fullName}`, times: Infinity }, { kind: 'status', status })
      w.clock.now += QUARTER
      await look()
      stop()
      expect({ status, commit: (await row(repo)).commit }).toEqual({ status, commit: before })
    }
    expect(await runs(u.automationId)).toEqual([])
    expect(log.lines.some((l) => l.includes('"stopped":"limited"') && l.includes('"provider":"bitbucket"'))).toBe(true)
    // a credential the daily check found invalid is not tried
    await w.t.admin`update git_token_credentials set state = 'invalid' where installation_id = ${repo.installationId}`
    asked(repo)
    w.clock.now += QUARTER
    await look()
    expect(asked(repo)).toBe(0)
    await w.t.admin`update git_token_credentials set state = 'valid' where installation_id = ${repo.installationId}`
    w.clock.now += QUARTER
    await look()
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: after, before }])
  })

  test('a repository taken out of the connection between the look and its publishing: no push is made up', async () => {
    const repo = await repository('none')
    const u = await used(repo)
    await look()
    repo.repository.write('main', { 'src/a.ts': '1\n' })
    w.clock.now += QUARTER
    await queue.enqueue({ kind: PUSH_SWEEP_JOB, payload: {}, dedupeKey: `test-sweep:${crypto.randomUUID()}` })
    await run(PUSH_SWEEP_JOB)
    await run(PUSH_LOOK_JOB)
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id = ${repo.gitRepositoryId}`
    expect(await run(PUSH_FOUND_JOB)).toEqual([null])
    expect(await runs(u.automationId)).toEqual([])
    expect(eventsOf(repo)).toEqual([])
  })
})

type ToolResult = { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, any> }
const ask = async (args: Record<string, unknown>): Promise<ToolResult> => {
  const grant = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'Bitbucket pushes test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  try {
    return (await client.callTool({ name: 'get_push_changes', arguments: args })) as ToolResult
  } finally {
    await client.close()
  }
}
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')

describe('get_push_changes', () => {
  test('the files and diffs of a push, by id and by name; failures name Bitbucket', async () => {
    const repo = await repository('none')
    await used(repo)
    const before = headOf(repo)
    const after = repo.repository.write('main', { 'src/orders.ts': 'export const orders = 2\n', 'src/tax.ts': null })
    for (const name of [repo.gitRepositoryId, repo.fullName, repo.fullName.toUpperCase()]) {
      const r = await ask({ repository: name, before, after })
      expect([name, r.isError ?? false, textOf(r).includes('+export const orders = 2')]).toEqual([name, false, true])
      expect(r.structuredContent).toMatchObject({ repository: { id: repo.gitRepositoryId, fullName: repo.fullName }, complete: true })
      expect((r.structuredContent!.files as Array<{ path: string; status: string }>).map((f) => [f.path, f.status])).toEqual([['src/orders.ts', 'modified'], ['src/tax.ts', 'removed']])
      expect(textOf(r)).not.toMatch(/GitHub|GitLab|Azure/)
    }
    const unknown = await ask({ repository: repo.gitRepositoryId, before, after: 'e'.repeat(40) })
    expect([unknown.structuredContent!.code, textOf(unknown).includes('Bitbucket has no commit')]).toEqual(['not_found', true])
    const stop = bb.server.fail({ path: '/diffstat/', times: Infinity }, { kind: 'status', status: 429 })
    const limited = await ask({ repository: repo.gitRepositoryId, before, after })
    stop()
    expect([limited.structuredContent!.code, textOf(limited)]).toEqual(['rate_limited', expect.stringContaining('Bitbucket')])
  })
})

describe('on a Bitbucket Data Center server', () => {
  test('its webhook: a push is taken at once; only when a linked file changed, also after a push that rewrote the branch', async () => {
    const repo = await repository('hook', SEED, 'data_center')
    const u = await used(repo)
    const onlyLinked = await automation(repo, u.projectId, { linkedFilesOnly: true })
    const a = headOf(repo)
    const b = repo.repository.write('main', { 'docs/a.md': 'a\n' })
    await pushed(repo, main(a, b))
    const c = repo.repository.write('main', { 'src/orders.ts': 'export const orders = 2\n' })
    await pushed(repo, main(b, c))
    expect([await refreshes(u), await rechecks(u)]).toEqual([[b, c], [b, c]])
    expect((await runs(u.automationId)).map((r) => [r.skipped, r.commit])).toEqual([[null, b], [null, c]])
    expect((await runs(onlyLinked)).filter((r) => r.skipped === null).map((r) => r.commit)).toEqual([c])
    // the event does not say that the branch was rewritten: the files are those between the two commits all the same
    expect(repo.repository.git.setRef('refs/heads/main', b, c)).toBe(true)
    const d = repo.repository.write('main', { 'src/tax.ts': 'export const tax = 2\n' })
    await pushed(repo, main(c, d))
    expect((await runs(onlyLinked)).filter((r) => r.skipped === null).map((r) => r.commit)).toEqual([c, d])
    expect(eventsOf(repo)).toMatchObject([{ event: 'repo:refs_changed', push: { before: a, after: b } }, { push: { before: b, after: c } }, { push: { before: c, after: d, forced: null } }])
  })

  test('without one the look finds the push with one question over Git; get_push_changes has its files and diffs', async () => {
    const repo = await repository('none', SEED, 'data_center')
    const u = await used(repo)
    const before = headOf(repo)
    await look()
    const after = repo.repository.write('main', { 'src/orders.ts': 'export const orders = 5\n', 'src/tax.ts': null })
    w.clock.now += QUARTER
    bb.asked()
    await look()
    expect(bb.asked().filter((r) => r.includes(new URL(repo.url).host))).toEqual([expect.stringMatching(/^POST bitbucket\.contoso\.test\/git\/scm\/p\d+\/web-shop\.git\/git-upload-pack/)])
    expect(await runs(u.automationId)).toEqual([{ skipped: null, commit: after, before }])
    const r = await ask({ repository: repo.fullName, before, after })
    expect([r.isError ?? false, textOf(r).includes('+export const orders = 5')]).toEqual([false, true])
    expect((r.structuredContent!.files as Array<{ path: string; status: string }>).map((f) => [f.path, f.status])).toEqual([['src/orders.ts', 'modified'], ['src/tax.ts', 'removed']])
    const unknown = await ask({ repository: repo.gitRepositoryId, before, after: 'e'.repeat(40) })
    expect([unknown.structuredContent!.code, textOf(unknown).includes('Bitbucket has no commit')]).toEqual(['not_found', true])
  })
})
