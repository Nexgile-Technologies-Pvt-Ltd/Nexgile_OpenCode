/**
 * A world for the tests of cloud runs that go through their steps (CWK-2 and what builds on it): an organisation with a project,
 * a repository, people and workspaces; the jobs of a run, run as the worker runs them; a fake runner that answers the start and
 * takes changes; and the runner's two kinds of events, handed to the sinks as PLT-15 does.
 *
 * `handoff.integration.ts` has a setup of its own, of the same shape, for the runs as they are without steps.
 */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { StartWorkItemThreadRequest } from '@nexgile/shared/threads/work-items'
import type { HandoffConfig } from '../../src/config.ts'
import { FlagService, staticFlagSource } from '../../src/flags/flags.ts'
import { registerHandoffJobs } from '../../src/handoff/dispatcher.ts'
import { handoffEnvOf } from '../../src/handoff/env.ts'
import { configureHandoff, DISPATCH_JOB, registerHandoffClaimCheck, type HandoffEnv } from '../../src/handoff/service.ts'
import { runRepository, type RunPullRequests } from '../../src/handoff/pull-requests.ts'
import type { RunStepsInput } from '../../src/handoff/steps.ts'
import { watchWaitingRuns } from '../../src/handoff/stories.ts'
import { readRun, type RunRow } from '../../src/handoff/store.ts'
import { registerHandoffEventSink, type ThreadChangeInput } from '../../src/handoff/sync.ts'
import type { RunTryInput } from '../../src/handoff/tries.ts'
import { JobRegistry, type JobContext } from '../../src/jobs/registry.ts'
import { RunnerEventSinks } from '../../src/modules/runners/event-sinks.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../src/specs/store.ts'
import { createWorkItem, updateWorkItem, type WorkItemsContext } from '../../src/specs/work-items/service.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './two-orgs.ts'

export const RUNNER_PROJECT = 'runner-project-1'
export const ENGINE_WS = 'engine-ws-steps'

export type HandoffPeople = Record<'owner' | 'admin' | 'dana' | 'ravi' | 'viewer' | 'outsider', Person>
export type TryEvent = Partial<Omit<RunTryInput, 'runId' | 'threadId'>> & Pick<RunTryInput, 'lines'>
/** A pull request at the made-up Git host. */
export interface HostPullRequest {
  state: 'open' | 'closed' | 'merged'
  branch: string
  body: string
}
export type StepsEvent = Omit<RunStepsInput, 'runId' | 'threadId' | 'at' | 'round'> & { round?: number; at?: string }

export interface HandoffWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  P: HandoffPeople
  projectId: string
  projectKey: string
  specId: string
  repoId: string
  repoName: string
  /** Dana's workspace, Ravi's, and Dana's in which Ravi only reads. */
  WS: Record<'dana' | 'ravi' | 'shared', string>
  env: HandoffEnv
  runner: FakeRunnerCalls
  /** What the runner got to start and to go on with. */
  starts: StartWorkItemThreadRequest[]
  config: HandoffConfig
  flags: Record<'specs.run_in_cloud' | 'specs.contracts' | 'specs.run_steps' | 'specs.run_check' | 'specs.knowledge' | 'specs.tests' | 'specs.model_words' | 'specs.terms' | 'cloud.company_map' | 'specs.two_ways', boolean>
  /** What the fake runner answers the start with instead of a thread. */
  answer: { start: ((req: StartWorkItemThreadRequest) => unknown) | null }
  app(): WorldApp
  newItem(o?: { title?: string; spec?: boolean; acceptance?: string[] }): Promise<{ key: string; id: string }>
  /** Another project of the organisation, which only its owner is in. */
  otherProject(): Promise<string>
  setStatus(id: string, status: 'ready' | 'in_progress' | 'in_review' | 'done' | 'canceled', who?: Person): Promise<void>
  create(who: Person | null, key: string, body?: Record<string, unknown>): Promise<Answer>
  /** Creates a run and has its thread working. */
  running(who: Person, key: string, body?: Record<string, unknown>): Promise<RunRow>
  row(id: string): Promise<RunRow>
  get(who: Person | null, id: string, org?: string): Promise<Answer>
  change(who: Person | null, id: string, text: unknown, headers?: Record<string, string>): Promise<Answer>
  tryNow(who: Person | null, id: string): Promise<Answer>
  /** Runs the jobs of a kind that are due; with a run, those of the run now. */
  jobs(kind: string, runId?: string): Promise<Array<Error | null>>
  event(run: Pick<RunRow, 'id' | 'workspaceId' | 'threadId'>, change: Partial<ThreadChangeInput> & Pick<ThreadChangeInput, 'state'>): Promise<void>
  steps(run: Pick<RunRow, 'id' | 'workspaceId' | 'threadId'>, data: StepsEvent, workspaceId?: string): Promise<void>
  /** How it was tried out in the running application, as the runner tells it. */
  tried(run: Pick<RunRow, 'id' | 'workspaceId' | 'threadId'>, data: TryEvent, workspaceId?: string): Promise<void>
  /** The pull requests at the Git host by number; `fails`: what the host answers the next calls with instead, one after the other. */
  pulls: Map<number, HostPullRequest> & { fails: Error[]; writes: number }
  item(key: string, who?: Person): Promise<{ id: string; status: string; links: Array<{ kind: string; ref: Record<string, unknown> }> }>
  comments(key: string): Promise<Array<{ body: string; source: string }>>
  audit(runId: string): Promise<Array<{ action: string; actorType: string; details: Record<string, unknown> }>>
  pr(n: number, state?: 'open' | 'draft' | 'merged' | 'closed'): { url: string; number: number; state: 'open' | 'draft' | 'merged' | 'closed' }
  close(): Promise<void>
}

export async function handoffWorld(tag: string): Promise<HandoffWorld> {
  const w = await orgsWorld()
  const c = await twoOrgs(w, tag)
  const A = c.orgA.id
  const stamp = Date.now().toString(36)
  const P: HandoffPeople = {
    owner: c.members.A.owner,
    admin: c.members.A.admin,
    viewer: c.members.A.viewer,
    outsider: c.members.B.owner,
    dana: await w.signIn(`${tag}-dana-${stamp}@a.test`),
    ravi: await w.signIn(`${tag}-ravi-${stamp}@a.test`),
  }
  for (const p of [P.dana, P.ravi]) await addMember(w, A, p, 'editor')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: () => w.clock.now }
  const wctx: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now }
  const inst = Bun.randomUUIDv7()
  const repoId = Bun.randomUUIDv7()
  const repoName = `${tag}-${stamp}/app`
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${`${tag}-${stamp}`}, ${`${tag}-${stamp}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${P.owner.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repoId}, ${A}, ${inst}, 'github', ${`${tag}-repo-${repoId}`}, ${repoName}, 'main', true, ${`https://github.com/${repoName}`}, ${`https://github.com/${repoName}.git`}, ${at}, ${at})`
  const projectKey = `S${stamp.slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'Q')}`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const { projectId, specId } = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, actor, { name: 'Shop', key: projectKey, description: 'CWK-2', visibility: 'private' })
      for (const p of [P.dana, P.ravi]) await putMember(tx, sctx, actor, made.id, p.userId, 'editor')
      await putMember(tx, sctx, actor, made.id, P.viewer.userId, 'viewer')
      await connectRepository(tx, sctx, actor, made.id, { gitRepositoryId: repoId })
      const spec = await createSpec(tx, sctx, actor, made.id, { name: 'Returns', type: 'feature', markdown: { requirements: '# Requirements Document: Returns\n' } })
      return { projectId: made.id, specId: spec.spec.id }
    },
    { userId: P.owner.userId },
  )

  let workspaces = 0
  async function workspace(owner: Person, readers: Person[] = []): Promise<string> {
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${id}, ${A}, ${`${tag}-ws-${++workspaces}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
    await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${repoId}, 0)`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${owner.userId}, 'owner', ${owner.userId}, ${now})`
    for (const p of readers) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${p.userId}, 'viewer', ${owner.userId}, ${now})`
    return id
  }
  const WS = { dana: await workspace(P.dana), ravi: await workspace(P.ravi), shared: await workspace(P.dana, [P.ravi]) }

  // the switch is off by itself while the screens are built: the routes it gates need it on
  const on = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.run_steps', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await on.start()
  const app = () => w.app({ deps: { flags: on } })
  const runner = createFakeRunnerCalls()
  const starts: StartWorkItemThreadRequest[] = []
  const threads = new Map<string, string>()
  const answer: HandoffWorld['answer'] = { start: null }
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('threads:startWorkItemThread', (args) => {
    const req = args[1] as StartWorkItemThreadRequest
    starts.push(req)
    const scripted = answer.start?.(req)
    if (scripted) return scripted
    const runId = req.input?.item.runId ?? req.task!.runId
    const threadId = threads.get(runId) ?? `${tag}-thread-${threads.size + 1}`
    threads.set(runId, threadId)
    return { ok: true, projectId: RUNNER_PROJECT, threadId, branch: `nexgile/thread-runner/${threadId}`, ...(req.steps ? { round: req.change?.round ?? 1 } : {}) }
  })
  runner.onCall('threads:stopThread', () => undefined)

  const config: HandoffConfig = { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1000, activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 }
  const flags: HandoffWorld['flags'] = { 'specs.run_in_cloud': true, 'specs.contracts': true, 'specs.run_steps': true, 'specs.run_check': true, 'specs.knowledge': true, 'specs.tests': true, 'specs.model_words': true, 'specs.terms': true, 'cloud.company_map': false, 'specs.two_ways': false }
  const pulls: HandoffWorld['pulls'] = Object.assign(new Map<number, HostPullRequest>(), { fails: [], writes: 0 })
  const answered = () => {
    const err = pulls.fails.shift()
    if (err) throw err
  }
  const pullRequests: RunPullRequests = {
    repository: runRepository,
    async read(_orgId, _repository, number) {
      answered()
      const pr = pulls.get(number)
      return pr ? { ...pr, headSha: null, mergeCommitSha: null } : null
    },
    async write(_orgId, _repository, number, body) {
      answered()
      pulls.get(number)!.body = body
      pulls.writes++
    },
  }
  const env: HandoffEnv = { ...handoffEnvOf(w.deps), config, now: () => w.clock.now, startTimeoutSeconds: 120, flagEnabled: (key) => flags[key], runnerCalls: runner.deps, pullRequests }
  configureHandoff(env)
  const removers = [registerHandoffEventSink(), registerHandoffClaimCheck(), watchWaitingRuns()]
  const registry = new JobRegistry()
  registerHandoffJobs(registry)
  const queue: JobQueue = createJobQueue(w.t.db)

  const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
  let items = 0
  let told = 0
  let api = app()

  async function deliver(type: 'work_item_thread.changed' | 'work_item_thread.steps' | 'work_item_thread.tried', data: { threadId: string; at: string }, workspaceId: string): Promise<void> {
    // as the runner's token sends it: what the event's schema refuses never gets to a sink
    RUNNER_EVENT_TYPES[type].parse(data)
    const sinks = new RunnerEventSinks().for(type)
    if (sinks.length === 0) throw new Error(`no sink takes ${type}`)
    await w.t.db.withOrg(A, async (tx) => {
      for (const sink of sinks) await sink({ id: Bun.randomUUIDv7(), type, at: data.at, threadId: data.threadId, data: data as unknown as Record<string, unknown> }, { orgId: A, workspaceId, runnerInstanceId: 'runner-instance-1', tx })
    })
  }
  // one after the other, and not ahead of the clock: what is read again later counts then
  const nextAt = () => new Date((told = Math.max(told + 1, w.clock.now))).toISOString()

  const world: HandoffWorld = {
    w, c, A, P, projectId, projectKey, specId, repoId, repoName, WS, env, runner, starts, config, flags, answer, app, pulls,
    async newItem(o = {}) {
      const made = await inA((tx) => createWorkItem(tx, wctx, actor, projectId, { title: o.title ?? `Item ${++items}`, ...(o.spec ? { specId } : {}), description: { purpose: 'A customer sends something back.', ...(o.acceptance ? { acceptance: o.acceptance } : {}) } }))
      return { key: `${projectKey}-${made.number}`, id: made.id }
    },
    otherProject: () => inA(async (tx) => (await createProject(tx, sctx, actor, { name: 'Other', key: `X${projectKey}`, description: '', visibility: 'private' })).id),
    async setStatus(id, status, who = P.owner) {
      await inA((tx) => updateWorkItem(tx, wctx, { userId: who.userId, source: 'person' }, id, { status }, { ignoreVersion: true }), who)
    },
    async create(who, key, body = {}) {
      return api.call(who, 'POST', `/api/v1/orgs/${A}/work-items/${key}/cloud-runs`, { workspaceId: WS.dana, repositoryId: repoId, ...body })
    },
    async running(who, key, body = {}) {
      // each run its own app: a person's 20 runs an hour (a limit of the route) would run out
      api = app()
      const res = await world.create(who, key, body)
      if (res.status !== 202) throw new Error(`create answered ${res.status} ${res.text}`)
      const id = res.body.run.id as string
      const failed = (await world.jobs(DISPATCH_JOB, id)).find(Boolean)
      if (failed) throw failed
      return world.row(id)
    },
    async row(id) {
      const row = await w.t.db.withOrg(A, (tx) => readRun(tx, id))
      if (!row) throw new Error(`no run ${id}`)
      return row
    },
    get: (who, id, org = A) => api.call(who, 'GET', `/api/v1/orgs/${org}/cloud-runs/${id}`),
    change: (who, id, text, headers) => api.call(who, 'POST', `/api/v1/orgs/${A}/cloud-runs/${id}/changes`, { text }, headers),
    tryNow: (who, id) => api.call(who, 'POST', `/api/v1/orgs/${A}/cloud-runs/${id}/try-now`),
    async jobs(kind, runId) {
      if (runId) await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${kind} and payload->>'runId' = ${runId} and status in ('queued', 'failed')`
      const def = registry.get(kind)
      if (!def) throw new Error(`${kind} is not registered`)
      const out: Array<Error | null> = []
      for (const job of await queue.claim('test-worker', [kind], 100, 60)) {
        const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await def.handler(job.payload, ctx)
          await queue.complete(job.id, 'test-worker')
          out.push(null)
        } catch (err) {
          await queue.fail(job.id, 'test-worker', err)
          out.push(err as Error)
        }
      }
      return out
    },
    async event(run, change) {
      const row = await world.row(run.id)
      await deliver('work_item_thread.changed', { runId: run.id, threadId: run.threadId ?? 'thread-x', spentUsd: 0.1, at: nextAt(), ...(row.round > 1 ? { round: row.round } : {}), ...change }, run.workspaceId)
    },
    async steps(run, data, workspaceId = run.workspaceId) {
      await deliver('work_item_thread.steps', { runId: run.id, threadId: run.threadId ?? 'thread-x', round: 1, at: nextAt(), ...data } as RunStepsInput, workspaceId)
    },
    async tried(run, data, workspaceId = run.workspaceId) {
      await deliver('work_item_thread.tried', { runId: run.id, threadId: run.threadId ?? 'thread-x', round: 1, time: 1, state: 'tried', kind: 'web', extras: [], phone: true, refused: [], at: nextAt(), ...data } as RunTryInput, workspaceId)
    },
    async item(key, who = P.owner) {
      const res = await api.call(who, 'GET', `/api/v1/orgs/${A}/work-items/${key}`)
      if (res.status !== 200) throw new Error(`the item answered ${res.status} ${res.text}`)
      return res.body as Awaited<ReturnType<HandoffWorld['item']>>
    },
    async comments(key) {
      const res = await api.call(P.owner, 'GET', `/api/v1/orgs/${A}/work-items/${key}/comments?limit=50`)
      if (res.status !== 200) throw new Error(`the comments answered ${res.status} ${res.text}`)
      return res.body.items as Array<{ body: string; source: string }>
    },
    audit: async (runId) => (await w.t.admin`select action, actor_type as "actorType", details from audit_events where details->>'runId' = ${runId} order by occurred_at, id`) as Array<{ action: string; actorType: string; details: Record<string, unknown> }>,
    pr: (n, state = 'open') => ({ url: `https://github.com/${repoName}/pull/${n}`, number: n, state }),
    async close() {
      configureHandoff(null)
      for (const remove of removers) remove()
      on.stop()
      await w.close()
    },
  }
  return world
}
