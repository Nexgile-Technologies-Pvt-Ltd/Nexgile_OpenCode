/**
 * HND-02's sync budget on the local database: the `work_item_thread.changed` hook keeps up with 100 events a second.
 *
 *   cd apps/platform-api && TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun bench/handoff-sync.ts --events 6000
 *
 * It makes a throwaway migrated database (as the integration tests do) with one organisation, a project, `--runs` work
 * items (300) each with a running cloud run, spread over `--runners` workspaces (10). Then it replays the events a
 * thread sends, as the local stack's runs recorded them (Working with what it spent so far, Blocked, Working again,
 * Needs you, Working, Finished, and Finished with its pull request a moment later), `--events` of them (6,000) at
 * `--rate` a second (100): each runner posts its own events in order, one call of PLT-15's event intake each (stored in
 * `runner_events`, then the hook in the same transaction), and the runners post at the same time.
 *
 * It prints how many events each result had, the delay of each event behind its time (p50, p95, max) and the lag at the
 * end (from the last event's time to the moment every event was applied), and exits 1 when that lag is 2 seconds or more
 * or an event was not accepted.
 */
import { parseArgs } from 'node:util'
import type { RunnerPrincipal } from '../src/http/context.ts'
import { configureHandoff, createCloudRun } from '../src/handoff/service.ts'
import { handoffEnvOf } from '../src/handoff/env.ts'
import { registerHandoffEventSink, type ThreadChangeInput } from '../src/handoff/sync.ts'
import { RunnerEventSinks } from '../src/modules/runners/event-sinks.ts'
import { createRunnerEventIntake } from '../src/modules/runners/events.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../src/specs/store.ts'
import { createWorkItem, type WorkItemsContext } from '../src/specs/work-items/service.ts'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'

const END_LAG_BUDGET_MS = 2000

const { values } = parseArgs({
  options: { events: { type: 'string', default: '6000' }, rate: { type: 'string', default: '100' }, runs: { type: 'string', default: '300' }, runners: { type: 'string', default: '10' } },
})
const total = Number(values.events)
const rate = Number(values.rate)
const runCount = Number(values.runs)
const runnerCount = Number(values.runners)
if (![total, rate, runCount, runnerCount].every((n) => Number.isInteger(n) && n > 0)) throw new Error('--events, --rate, --runs and --runners take whole numbers above 0')

/** One thread's events in order, as the local stack's runs sent them (what it spent rises with each). */
function recorded(repo: string, n: number): Array<Omit<ThreadChangeInput, 'runId' | 'threadId' | 'at'>> {
  const working = Array.from({ length: 13 }, (_, i) => ({ state: 'working' as const, spentUsd: 0.02 * (i + 2) }))
  return [
    { state: 'working', spentUsd: 0.01 },
    ...working,
    { state: 'blocked', summary: 'Which colour should the toggle be?', spentUsd: 0.3 },
    { state: 'working', spentUsd: 0.31 },
    { state: 'needs_you', spentUsd: 0.4 },
    { state: 'working', spentUsd: 0.41 },
    { state: 'finished', summary: 'Added the toggle.', spentUsd: 0.5 },
    { state: 'finished', summary: 'Added the toggle.', pr: { url: `https://github.com/${repo}/pull/${n}`, number: n, state: 'open' }, spentUsd: 0.5 },
  ]
}

function percentiles(samples: number[]): { p50: number; p95: number; max: number } {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!
  return { p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1]! }
}

const w = await orgsWorld()
let failed = false
const removeSink = registerHandoffEventSink()
try {
  const c = await twoOrgs(w, 'hndbench')
  const A = c.orgA.id
  const owner = c.members.A.owner
  const tag = Date.now().toString(36)
  const at = new Date()

  // the repository, the project and the runners' workspaces
  const inst = Bun.randomUUIDv7()
  const repoId = Bun.randomUUIDv7()
  const repo = `bench-${tag}/app`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${`bench-${tag}`}, ${`bench-${tag}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${owner.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repoId}, ${A}, ${inst}, 'github', ${`bench-repo-${repoId}`}, ${repo}, 'main', true, ${`https://github.com/${repo}`}, ${`https://github.com/${repo}.git`}, ${at}, ${at})`
  const workspaces: string[] = []
  const instances: string[] = []
  for (let i = 0; i < runnerCount; i++) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${id}, ${A}, ${`bench-ws-${i + 1}`}, ${owner.userId}, 'interactive', 'running', 'running', ${at}, 'fake', ${at})`
    await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${repoId}, 0)`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${owner.userId}, 'owner', ${owner.userId}, ${at})`
    const instance = Bun.randomUUIDv7()
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at, ready_at, last_heartbeat_at) values (${instance}, ${A}, ${id}, 'small', 'nexgile/cloud-runner:bench', ${at}, ${at}, ${at})`
    workspaces.push(id)
    instances.push(instance)
  }
  const env = {
    ...handoffEnvOf(w.deps),
    config: { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 100_000, activePerOrg: 100_000, orgDailyBudgetUsd: 100_000_000 },
    now: Date.now,
    flagEnabled: () => true,
    runnerCalls: { callRunner: async () => undefined } as never,
  }
  configureHandoff(env)
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: Date.now }
  const wctx: WorkItemsContext = { audit: w.deps.auditSink, now: Date.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  const projectKey = `B${tag.slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'Q')}`
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, actor, { name: 'Sync bench', key: projectKey, description: 'HND-02 bench', visibility: 'private' })
      await connectRepository(tx, sctx, actor, made.id, { gitRepositoryId: repoId })
      return made.id
    },
    { userId: owner.userId },
  )

  // the items and their running runs (as the dispatcher leaves them)
  const setupStarted = performance.now()
  const runs: Array<{ id: string; workspaceId: string; threadId: string }> = []
  for (let i = 0; i < runCount; i++) {
    const workspaceId = workspaces[i % runnerCount]!
    const run = await w.t.db.withOrg(
      A,
      async (tx) => {
        const item = await createWorkItem(tx, wctx, actor, projectId, { title: `Bench item ${i + 1}`, description: { purpose: 'Make the settings page darker.' } })
        return createCloudRun(env, tx, { key: `${projectKey}-${item.number}`, workspaceId, repositoryId: repoId, requestedBy: owner.userId, source: 'person' })
      },
      { userId: owner.userId },
    )
    runs.push({ id: run.id, workspaceId, threadId: `thread-${run.id}` })
  }
  await w.t.admin`update work_item_runs set status = 'running', thread_id = 'thread-' || id::text, runner_project_id = 'bench-project', started_at = now() where org_id = ${A}`
  console.log(`setup: ${runCount} items with a running run on ${runnerCount} runners in ${((performance.now() - setupStarted) / 1000).toFixed(1)} s`)

  // the schedule: event i at i / rate seconds; the runs take turns, so each run's events spread over the whole replay
  const sequences = runs.map((_, i) => recorded(repo, i + 1))
  const perRun = sequences[0]!.length
  const lanes: Array<Array<{ i: number; run: (typeof runs)[number]; change: Omit<ThreadChangeInput, 'runId' | 'threadId' | 'at'> }>> = workspaces.map(() => [])
  for (let i = 0; i < total; i++) {
    const r = i % runCount
    const step = Math.floor(i / runCount) % perRun
    lanes[r % runnerCount]!.push({ i, run: runs[r]!, change: sequences[r]![step]! })
  }
  const intake = createRunnerEventIntake({ db: w.t.db, sinks: new RunnerEventSinks(), metrics: createHttpMetrics(), now: Date.now })
  const stepMs = 1000 / rate
  const delays: number[] = []
  let rejected = 0
  let lastDone = 0
  const t0 = performance.now() + 500
  const wall0 = Date.now() + 500
  await Promise.all(
    lanes.map(async (lane, li) => {
      const principal: RunnerPrincipal = { kind: 'runner', runnerInstanceId: instances[li]!, orgId: A, workspaceId: workspaces[li]!, homeWorkspaceId: workspaces[li]!, credentialId: 'bench', credential: 'session' }
      for (const e of lane) {
        const due = t0 + e.i * stepMs
        const wait = due - performance.now()
        if (wait > 0) await Bun.sleep(wait)
        const atIso = new Date(wall0 + e.i * stepMs).toISOString()
        const data: ThreadChangeInput = { runId: e.run.id, threadId: e.run.threadId, at: atIso, ...e.change }
        const answer = await intake(principal, [{ id: Bun.randomUUIDv7(), type: 'work_item_thread.changed', at: atIso, threadId: e.run.threadId, data }], w.deps.logger)
        rejected += answer.rejected.length
        const done = performance.now()
        delays.push(done - due)
        lastDone = Math.max(lastDone, done)
      }
    }),
  )
  const lastDue = t0 + (total - 1) * stepMs
  const endLag = Math.max(0, lastDone - lastDue)
  const d = percentiles(delays)
  const results = (w.deps.metrics.registry.render().match(/^handoff_sync_events_total\{[^}]*\} \d+/gm) ?? []).join(', ')
  const statuses = (await w.t.admin`select w.status, count(*)::int as n from work_item_runs r join work_items w on w.id = r.work_item_id where r.org_id = ${A} group by w.status order by w.status`) as Array<{ status: string; n: number }>
  console.log(`replayed ${total} events at ${rate} a second from ${runnerCount} runners over ${runCount} runs (${perRun} events a run)`)
  console.log(`results: ${results || 'none'}; rejected: ${rejected}`)
  console.log(`items now: ${statuses.map((s) => `${s.status} ${s.n}`).join(', ')}`)
  console.log(`delay behind schedule: p50 ${d.p50.toFixed(1)} ms, p95 ${d.p95.toFixed(1)} ms, max ${d.max.toFixed(1)} ms`)
  console.log(`lag at the end: ${endLag.toFixed(0)} ms (budget < ${END_LAG_BUDGET_MS} ms)`)
  if (endLag >= END_LAG_BUDGET_MS || rejected > 0) failed = true
} finally {
  configureHandoff(null)
  removeSink()
  await w.close()
}
if (failed) {
  console.error('over budget')
  process.exit(1)
}
