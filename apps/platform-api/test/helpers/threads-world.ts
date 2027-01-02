/**
 * A world for the tests of the threads from outside (DOR-1, and the doors that build on it): two organisations, people, repositories
 * and workspaces; a made-up runner that keeps its threads and answers as `packages/server-core/src/threads/outside.ts` does; the
 * jobs, run as the worker runs them; and the runner's events, handed to the sinks as PLT-15 does.
 *
 * A thread of the made-up runner does nothing by itself: `say` changes it and sends the event, `change` only changes it, as when an
 * event was lost.
 */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { CoworkThread } from '@nexgile/platform-client'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { Measurement } from '@nexgile/shared/security-scan/measure'
import type { IncidentReport } from '@nexgile/shared/threads/incident-report'
import { outsideThreadChange, type OutsidePlanStep, type SendToOutsideThreadRequest, type StartOutsideThreadRequest } from '@nexgile/shared/threads/outside'
import type { ReadOutsideThreadRequest, ReadOutsideThreadResult } from '@nexgile/shared/threads/outside-read'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { HandoffConfig } from '../../src/config.ts'
import { configureCallbacks, registerCallbackJob, type CallbacksEnv } from '../../src/cowork/threads/api/callbacks.ts'
import { registerCoworkThreadJobs } from '../../src/cowork/threads/dispatcher.ts'
import { callbacksEnvOf, coworkThreadsEnvOf, registerCoworkThreadHooks } from '../../src/cowork/threads/env.ts'
import { configureCoworkThreads, startThread, WORK_JOB, type CoworkThreadsEnv, type DoorCaller, type StartedThread, type StartThreadInput, type ThreadsFlag } from '../../src/cowork/threads/service.ts'
import { readThreadRow, type ThreadRow } from '../../src/cowork/threads/store.ts'
import { JobRegistry, type JobContext } from '../../src/jobs/registry.ts'
import { RunnerEventSinks } from '../../src/modules/runners/event-sinks.ts'
import { registerRunnerHooks } from '../../src/modules/runners/hooks.ts'
import { assignPlan } from '../../src/modules/usage/plans.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from './two-orgs.ts'

export type ThreadsPeople = Record<'owner' | 'admin' | 'dana' | 'ravi' | 'viewer' | 'outsider', Person>
/** What a test says of a thread at the runner. */
export type ThreadSays = Partial<Pick<ThreadRecord, 'running' | 'landsOn' | 'stopped' | 'needsYou' | 'asks' | 'lastReport' | 'pr' | 'branch' | 'budget' | 'resolvedAt' | 'retry' | 'folderRequest' | 'personSaid'>> & { incident?: IncidentReport; plan?: OutsidePlanStep[] }

/** A thread at the made-up runner. */
export interface RunnerThread extends ThreadSays {
  id: string
  workspaceId: string
  sessionId: string
  outside: { id: string; tellsPlan?: true; plan?: OutsidePlanStep[]; tellsIncident?: true; incident?: IncidentReport; tellsMeasured?: true; measured?: Measurement[] }
  /** What it was told, the task first. */
  told: string[]
  taken: string[]
  /** What it answers when its chat or its files are read. */
  inside?: Partial<Record<ReadOutsideThreadRequest['what'], ReadOutsideThreadResult>>
}

export interface ThreadsWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  P: ThreadsPeople
  /** `app` is in Dana's and Ravi's workspaces, `api` in none. */
  repos: Record<'app' | 'api', { id: string; name: string }>
  /** Dana's workspace, Ravi's, and one of Dana's in which Ravi only reads, with both repositories. */
  WS: Record<'dana' | 'ravi' | 'shared', string>
  env: CoworkThreadsEnv
  /** The calls to the addresses of callers: `fetch` and `resolve` are the test's. */
  callbacks: CallbacksEnv
  config: HandoffConfig
  flags: Record<ThreadsFlag, boolean>
  runner: FakeRunnerCalls
  /** The threads at the runner, by the platform's id. */
  at: Map<string, RunnerThread>
  starts: StartOutsideThreadRequest[]
  sends: SendToOutsideThreadRequest[]
  /** What the runner does instead of answering: an answer, or an error to throw. */
  instead: { start: ((req: StartOutsideThreadRequest) => unknown) | null; send: ((req: SendToOutsideThreadRequest) => unknown) | null; read: (() => unknown) | null; inside: ((req: ReadOutsideThreadRequest) => unknown) | null }
  caller(who: Person, o?: Partial<DoorCaller>): DoorCaller
  start(who: Person, input?: Partial<StartThreadInput>, caller?: Partial<DoorCaller>): Promise<StartedThread>
  /** Starts one and has it working. */
  working(who: Person, input?: Partial<StartThreadInput>, caller?: Partial<DoorCaller>): Promise<CoworkThread>
  row(id: string): Promise<ThreadRow>
  /** Runs the jobs of a kind that are due; with a thread, those of the thread now. */
  jobs(kind: string, threadId?: string): Promise<Array<Error | null>>
  /** The jobs of a thread that wait, by kind. */
  waitingJobs(threadId: string): Promise<string[]>
  change(id: string, says: ThreadSays): RunnerThread
  /** Changes the thread at the runner and tells the platform. */
  say(id: string, says: ThreadSays, o?: { at?: string; workspaceId?: string }): Promise<void>
  /** The owner of a workspace trusts a repository: the runner's event, kept and handed on. */
  trust(workspaceId: string, repository: string): Promise<void>
  report(outcome: 'finished' | 'blocked' | 'failed' | 'stopped', summary: string, question?: { text: string; suggestions: string[] }): ThreadSays
  workspace(owner: Person, repoIds: string[], o?: { name?: string; editors?: Person[]; viewers?: Person[]; state?: string; lastActiveAt?: Date }): Promise<string>
  /** How many workspaces of the organisation may run at once by its plan. */
  /** `atAll`: how many it may have, running or not. */
  mayRun(workspaces: number, atAll?: number): Promise<void>
  repository(name: string, o?: { org?: string; provider?: string; archived?: boolean }): Promise<{ id: string; name: string }>
  /** Who was refused at a door, oldest first and each once: `<door> <asked> <reason>`, and by whom. */
  refusals(): Promise<Array<{ said: string; by: string | null; threadId: string | null }>>
  audit(threadId: string): Promise<Array<{ action: string; actorType: string; actorId: string | null; details: Record<string, unknown> }>>
  close(): Promise<void>
}

/** `on`: two organisations that a test has already; they stay when this world closes. */
export async function threadsWorld(tag: string, on?: { w: OrgsWorld; c: TwoOrgContext }): Promise<ThreadsWorld> {
  const w = on?.w ?? (await orgsWorld())
  const c = on?.c ?? (await twoOrgs(w, tag))
  const A = c.orgA.id
  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
  const P: ThreadsPeople = {
    owner: c.members.A.owner,
    admin: c.members.A.admin,
    viewer: c.members.A.viewer,
    outsider: c.members.B.owner,
    dana: await w.signIn(`${tag}-dana-${stamp}@a.test`),
    ravi: await w.signIn(`${tag}-ravi-${stamp}@a.test`),
  }
  for (const p of [P.dana, P.ravi]) await addMember(w, A, p, 'editor')
  const mayRun = async (workspaces: number, atAll?: number) => void (await assignPlan({ db: w.t.db, auditSink: w.deps.auditSink }, { org: A, planId: 'default', overrides: { 'runners.running.max': workspaces, ...(atAll ? { 'workspaces.max': atAll } : {}) } as never, operator: 'threads-world' }))
  await mayRun(1000)

  const installations = new Map<string, string>()
  async function installation(org: string, provider: string): Promise<string> {
    const known = installations.get(`${org} ${provider}`)
    if (known) return known
    const id = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${id}, ${org}, ${provider}, ${`${tag}-${stamp}-${installations.size}`}, ${`${tag}-${stamp}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${P.owner.userId}, ${at}, ${at})`
    installations.set(`${org} ${provider}`, id)
    return id
  }
  const repository: ThreadsWorld['repository'] = async (name, o = {}) => {
    const { org = A, provider = 'github', archived = false } = o
    const id = Bun.randomUUIDv7()
    const fullName = `${tag}-${stamp}/${name}`
    const at = new Date(w.clock.now)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${org}, ${await installation(org, provider)}, ${provider}, ${`${tag}-repo-${id}`}, ${fullName}, 'main', true, ${archived}, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${at}, ${at})`
    return { id, name: fullName }
  }
  let workspaces = 0
  const workspace: ThreadsWorld['workspace'] = async (owner, repoIds, o = {}) => {
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    const state = o.state ?? 'running'
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, last_active_at)
      values (${id}, ${A}, ${o.name ?? `${tag}-ws-${++workspaces}`}, ${owner.userId}, 'interactive', ${state === 'running' ? 'running' : 'stopped'}, ${state}, ${now}, 'fake', ${now}, ${o.lastActiveAt ?? null})`
    for (const [i, repoId] of repoIds.entries()) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${repoId}, ${i})`
    const people = [[owner, 'owner'], ...(o.editors ?? []).map((p) => [p, 'editor']), ...(o.viewers ?? []).map((p) => [p, 'viewer'])] as Array<[Person, string]>
    for (const [p, role] of people) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${p.userId}, ${role}, ${owner.userId}, ${now})`
    return id
  }
  const repos = { app: await repository('app'), api: await repository('api') }
  const WS = { dana: await workspace(P.dana, [repos.app.id]), ravi: await workspace(P.ravi, [repos.app.id]), shared: '' }
  WS.shared = await workspace(P.dana, [repos.app.id, repos.api.id], { viewers: [P.ravi], state: 'failed' })

  // ── the runner ────────────────────────────────────────────────────────────
  const runner = createFakeRunnerCalls()
  const at = new Map<string, RunnerThread>()
  const [starts, sends]: [StartOutsideThreadRequest[], SendToOutsideThreadRequest[]] = [[], []]
  const instead: ThreadsWorld['instead'] = { start: null, send: null, read: null, inside: null }
  let told = 0
  // one after the other, and not ahead of the clock
  const nextAt = () => new Date((told = Math.max(told + 1, w.clock.now))).toISOString()
  const projectOf = (thread: Pick<RunnerThread, 'workspaceId'>) => ({ id: `project-${thread.workspaceId}`, slug: 'app' })
  const now = (thread: RunnerThread, when = nextAt()) => outsideThreadChange(projectOf(thread), thread as unknown as ThreadRecord, new Date(when))!
  runner.onCall('workspaces:get', (_args, call) => [{ id: `engine-${call.target.workspaceId}`, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('threads:startOutsideThread', (args, call) => {
    const req = args[1] as StartOutsideThreadRequest
    starts.push(req)
    const scripted = instead.start?.(req)
    if (scripted) return scripted
    let thread = at.get(req.id)
    if (!thread) {
      const id = `${tag}-thread-${at.size + 1}`
      thread = {
        id, workspaceId: call.target.workspaceId, sessionId: `session-${id}`, outside: { id: req.id, ...(req.tellPlan ? { tellsPlan: true as const } : {}), ...(req.tellIncident ? { tellsIncident: true as const } : {}), ...(req.tellMeasured ? { tellsMeasured: true as const, measured: [] } : {}) }, told: [req.task], taken: [], running: true, branch: `nexgile/thread-runner/${id}`,
        budget: { usd: req.budgetUsd, base: req.budgetUsd, spentUsd: 0 } as RunnerThread['budget'],
      }
      at.set(req.id, thread)
    }
    return { ok: true, now: now(thread), ...(req.secrets ? { keepsLimits: true } : {}), ...(req.changes ? { hasChanges: true } : {}) }
  })
  runner.onCall('threads:sendToOutsideThread', async (args) => {
    const req = args[1] as SendToOutsideThreadRequest
    sends.push(req)
    const scripted = await instead.send?.(req)
    if (scripted) return scripted
    const thread = at.get(req.id)
    if (!thread) return { ok: false, code: 'thread_gone', message: 'The thread was deleted.' }
    if (thread.taken.includes(req.messageId)) return { ok: true, how: 'again', now: now(thread) }
    const how = thread.running ? 'steered' : 'resumed'
    thread.taken.push(req.messageId)
    thread.told.push(req.text)
    Object.assign(thread, { running: true, stopped: undefined, lastReport: undefined })
    return { ok: true, how, now: now(thread) }
  })
  const byThreadId = (id: unknown) => [...at.values()].find((t) => t.id === id)
  runner.onCall('threads:stopThread', (args) => {
    const thread = byThreadId(args[2])
    if (thread) Object.assign(thread, { running: false, stopped: { reason: 'person', at: nextAt() } })
  })
  runner.onCall('threads:readOutsideThread', (args) => {
    const req = args[1] as ReadOutsideThreadRequest
    const scripted = instead.inside?.(req)
    if (scripted) return scripted
    const thread = at.get(req.id)
    if (!thread) return { ok: false, code: 'thread_gone', message: 'The thread was deleted.' }
    const said = thread.inside?.[req.what]
    if (said) return said
    if (req.what === 'patch') return { ok: true, what: 'patch' }
    if (req.what === 'now') return { ok: true, what: 'now', report: null, asks: [] }
    if (req.what === 'changes') return { ok: true, what: 'changes', files: [], more: false, base: 'main' }
    return { ok: true, what: 'messages', messages: thread.told.map((text, i) => ({ id: `${thread.id}-m${i + 1}`, from: 'person', door: 'api', text, at: new Date(w.clock.now).toISOString() })), more: false }
  })
  runner.onCall('threads:getProject', (_args, call) => {
    const scripted = instead.read?.()
    if (scripted) return scripted
    const project = projectOf({ workspaceId: call.target.workspaceId })
    return { ...project, threads: [...at.values()].filter((t) => t.workspaceId === call.target.workspaceId) }
  })

  // ── the platform ──────────────────────────────────────────────────────────
  const config: HandoffConfig = { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1000, activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 }
  const flags: ThreadsWorld['flags'] = { 'cloud.start_outside': true, 'cloud.tasks.start': true, 'cloud.workspace.create': true }
  const env: CoworkThreadsEnv = { ...coworkThreadsEnvOf(w.deps), config, now: () => w.clock.now, startTimeoutSeconds: 120, flagEnabled: (key) => flags[key], runnerCalls: runner.deps }
  configureCoworkThreads(env)
  const callbacks: CallbacksEnv = { ...callbacksEnvOf(w.deps), now: () => w.clock.now }
  configureCallbacks(callbacks)
  const toldRefusals = new Set<string>()
  const removers = [registerCoworkThreadHooks(), registerRunnerHooks({ runners: w.deps.runners, auditSink: w.deps.auditSink, logger: w.deps.logger })]
  const registry = new JobRegistry()
  registerCoworkThreadJobs(registry)
  registerCallbackJob(registry)
  const queue: JobQueue = createJobQueue(w.t.db)
  let keys = 0

  const world: ThreadsWorld = {
    w, c, A, P, repos, WS, env, callbacks, config, flags, runner, at, starts, sends, instead, workspace, repository, mayRun,
    caller: (who, o = {}) => ({ orgId: A, userId: who.userId, door: 'api', fromName: 'build', ...o }),
    start: (who, input = {}, caller = {}) => startThread(world.caller(who, caller), { key: `${tag}-${++keys}`, task: 'Fix the red test in cart.test.ts.', ...(input.workspaceId || input.repository ? {} : { workspaceId: WS.dana }), ...input }),
    async working(who, input = {}, caller = {}) {
      const { thread } = await world.start(who, input, caller)
      const failed = (await world.jobs(WORK_JOB, thread.id)).find(Boolean)
      if (failed) throw failed
      const row = await world.row(thread.id)
      if (row.state !== 'working') throw new Error(`the thread is ${row.state} (${row.errorCode ?? row.waitsFor ?? 'no reason'})`)
      return thread
    },
    async row(id) {
      const row = await w.t.db.withOrg(A, (tx) => readThreadRow(tx, id))
      if (!row) throw new Error(`no thread ${id}`)
      return row
    },
    async jobs(kind, threadId) {
      // those of other threads wait for a test that asks for them
      if (threadId) await w.t.admin`update jobs set run_at = case when payload->>'threadId' = ${threadId} then now() - interval '1 second' else now() + interval '1 day' end where kind = ${kind} and status in ('queued', 'failed')`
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
    waitingJobs: async (threadId) => ((await w.t.admin`select kind from jobs where payload->>'threadId' = ${threadId} and status in ('queued', 'failed') order by kind`) as Array<{ kind: string }>).map((j) => j.kind),
    change(id, says) {
      const thread = at.get(id)
      if (!thread) throw new Error(`the runner has no thread ${id}`)
      const { plan, incident, ...rest } = says
      if (plan) thread.outside.plan = plan
      if (incident) thread.outside.incident = incident
      return Object.assign(thread, rest)
    },
    async say(id, says, o = {}) {
      const thread = world.change(id, says)
      const data = now(thread, o.at)
      // as the runner's token sends it: what the event's schema refuses never gets to a sink
      RUNNER_EVENT_TYPES['outside_thread.changed'].parse(data)
      const sinks = new RunnerEventSinks().for('outside_thread.changed')
      if (sinks.length !== 1) throw new Error(`${sinks.length} sinks take the event`)
      await w.t.db.withOrg(A, (tx) => sinks[0]!({ id: Bun.randomUUIDv7(), type: 'outside_thread.changed', at: data.at, threadId: data.threadId, data: data as unknown as Record<string, unknown> }, { orgId: A, workspaceId: o.workspaceId ?? thread.workspaceId, runnerInstanceId: 'runner-instance-1', tx }))
    },
    async trust(workspaceId, repository) {
      const id = Bun.randomUUIDv7()
      const data = RUNNER_EVENT_TYPES['repository.trusted'].parse({ repository }) as Record<string, unknown>
      const when = new Date(w.clock.now)
      const [there] = (await w.t.admin`select id from runner_instances where workspace_id = ${workspaceId} and stopped_at is null`) as Array<{ id: string }>
      const instance = there?.id ?? Bun.randomUUIDv7()
      if (!there) await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at) values (${instance}, ${A}, ${workspaceId}, 'small', 'test', ${when})`
      await w.t.db.withOrg(A, async (tx) => {
        await tx.named('test.runner_event')`insert into runner_events (id, org_id, workspace_id, runner_instance_id, type, at, payload) values (${id}, ${A}, ${workspaceId}, ${instance}, 'repository.trusted', ${when}, ${data}::jsonb)`
        for (const sink of new RunnerEventSinks().for('repository.trusted')) await sink({ id, type: 'repository.trusted', at: when.toISOString(), data }, { orgId: A, workspaceId, runnerInstanceId: instance, tx })
      })
    },
    report: (outcome, summary, question) => ({ running: false, lastReport: { at: nextAt(), report: { outcome, summary, ...(question ? { question } : {}) } } as unknown as ThreadRecord['lastReport'] }),
    refusals: async () => {
      const rows = (await w.t.admin`
        select concat_ws(' ', details ->> 'door', details ->> 'asked', details ->> 'reason') as said, actor_id as by, target_id as "threadId", id from audit_events
        where org_id = ${A} and action = 'cowork_thread.refused' and outcome = 'denied' order by occurred_at, id`) as Array<{ said: string; by: string | null; threadId: string | null; id: string }>
      return rows.filter(({ id }) => !toldRefusals.has(id) && toldRefusals.add(id)).map(({ id: _, ...row }) => row)
    },
    audit: async (threadId) => (await w.t.admin`select action, actor_type as "actorType", actor_id as "actorId", details from audit_events where target_id = ${threadId} order by occurred_at, id`) as Awaited<ReturnType<ThreadsWorld['audit']>>,
    async close() {
      configureCoworkThreads(null)
      configureCallbacks(null)
      for (const remove of removers) remove()
      if (!on) await w.close()
    },
  }
  return world
}
