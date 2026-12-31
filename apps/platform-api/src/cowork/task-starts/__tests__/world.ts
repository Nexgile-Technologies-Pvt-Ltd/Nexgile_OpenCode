/**
 * What the tests of task starts share: an organisation with people of every role, workspaces with tasks, a runner that remembers the starts it
 * took by their id, as the real one does (`packages/server-core`, task-starts.test.ts), and the jobs, run one after the other at the world's clock.
 */
import { createJobQueue } from '@nexgile/db'
import type { RunnerTask } from '@nexgile/platform-client/internal'
import type { FullTask } from '@nexgile/shared/automations/task-limits'
import type { HeldTask, TaskCheckRun, TaskCheckSaid, TaskStart, TaskStartResult } from '@nexgile/shared/threads/task-starts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer, ResourceGrantRegistry } from '../../../authz/authorize.ts'
import type { FlagKey } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import type { RunnerPrincipal } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { JobRegistry, RetryJobAt } from '../../../jobs/registry.ts'
import { workspaceGrantResolver } from '../../../modules/runners/access.ts'
import type { RunnerControl } from '../../../modules/runners/control.ts'
import { forgetRunnerWorkspace } from '../../../specs/agent-jobs/runner-workspace.ts'
import { TASK_STARTS_FLAG, taskStartsEnvOf, type TaskStartsEnv } from '../env.ts'
import { registerSeenEventSink } from '../../task-checks/own-events.ts'
import { registerTaskStartSink } from '../heard.ts'
import { registerTaskStartJobs } from '../jobs.ts'
import { registerTaskLimitSinks } from '../limit-notices.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

export const task = (id: string, more: Partial<RunnerTask> = {}): RunnerTask => ({ id, name: `Task ${id}`, project: { id: 'p1', slug: 'shop', name: 'Shop' }, enabled: true, runs: 'thread', uses: [], ...more })

/** The workspaces' own side: which starts each one took. */
export class FakeWorkspaces {
  readonly runner: FakeRunnerCalls = createFakeRunnerCalls()
  /** The starts that made a run, in their order, by workspace. */
  readonly runs = new Map<string, TaskStart[]>()
  private readonly known = new Map<string, TaskStartResult>()
  /** Before the workspace looks at a call: throw what the platform is to see. */
  before: (workspaceId: string, starts: TaskStart[]) => void | Promise<void> = () => {}
  /** After it did its work and before the answer goes: the answer is lost when this throws. */
  after: (workspaceId: string, starts: TaskStart[]) => void | Promise<void> = () => {}
  /** What it answers instead of a run. */
  answer: (start: TaskStart) => TaskStartResult | null = () => null
  /** The tasks that take their starts later (AUT-5): their starts get no result. */
  held: (workspaceId: string, starts: TaskStart[]) => HeldTask[] = () => []

  /** The tasks that a limit holds back after the call (AUT-5). */
  full: (workspaceId: string) => FullTask[] = () => []

  /** What a script of the workspace says of a message (AUT-4); all that were looked at, in their order. */
  look: (run: TaskCheckRun, workspaceId: string) => Omit<TaskCheckSaid, 'id'> | null = () => ({ answer: 'yes' })
  readonly looked: TaskCheckRun[] = []

  /** Before the first call reaches a workspace: a test with real machines starts it here. */
  reach: (target: { orgId: string; workspaceId: string }) => Promise<unknown> = async () => {}

  constructor() {
    this.runner.onCall('workspaces:get', async (_args, call) => {
      await this.reach(call.target)
      return [{ id: 'engine-1', rootPath: '/config/w' }]
    })
    this.runner.onCall('automations:checkStarts', async ([engine, runs], call) => {
      if (engine !== 'engine-1') throw new Error('Workspace not found')
      await this.reach(call.target)
      await this.before(call.target.workspaceId, [])
      this.looked.push(...(runs as TaskCheckRun[]))
      const results = (runs as TaskCheckRun[]).flatMap((run) => {
        const said = this.look(run, call.target.workspaceId)
        return said ? [{ id: run.id, ...said }] : []
      })
      await this.after(call.target.workspaceId, [])
      return { results }
    })
    this.runner.onCall('automations:startTasks', async ([engine, starts], call) => {
      if (engine !== 'engine-1') throw new Error('Workspace not found')
      const { workspaceId } = call.target
      await this.reach(call.target)
      await this.before(workspaceId, starts as TaskStart[])
      const held = this.held(workspaceId, starts as TaskStart[])
      const results = (starts as TaskStart[]).filter((start) => !held.some((h) => h.taskId === start.taskId)).map((start) => {
        const there = this.known.get(start.id)
        if (there) return there
        const result = this.answer(start) ?? { id: start.id, state: 'started' as const, projectId: 'p1', threadId: `th-${start.id}` }
        this.known.set(start.id, result)
        if (result.state === 'started') this.runs.set(workspaceId, [...(this.runs.get(workspaceId) ?? []), start])
        return result
      })
      await this.after(workspaceId, starts as TaskStart[])
      return { results, held, full: this.full(workspaceId) }
    })
  }
  numbers = (workspaceId: string, taskId?: string): number[] => (this.runs.get(workspaceId) ?? []).filter((s) => !taskId || s.taskId === taskId).map((s) => s.number)
}

export interface StartsWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  B: string
  P: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'none' | 'outsider', Person>
  app: WorldApp
  spaces: FakeWorkspaces
  env: TaskStartsEnv
  registry: JobRegistry
  /** A workspace of the owner with the editor and the viewer in it. */
  workspace(o?: { orgId?: string; owner?: Person }): Promise<string>
  /** What the runner of the workspace says of its tasks. */
  tell(workspaceId: string, tasks: RunnerTask[], orgId?: string): Promise<Answer>
  /** A runner event of the workspace. */
  event(workspaceId: string, data: Record<string, unknown>, orgId?: string): Promise<Answer>
  /** Several of them in one call, as a runner tells them. */
  events(workspaceId: string, all: ReadonlyArray<Record<string, unknown>>, orgId?: string): Promise<Answer>
  call(who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  path(workspaceId: string, taskId: string, rest?: string, orgId?: string): string
  /** The address of a task, made by its owner. */
  address(workspaceId: string, taskId: string, who?: Person): Promise<string>
  /** Posts to an address, as a tool does. */
  send(url: string, body: string | object, headers?: Record<string, string>): Promise<Answer>
  /** One of another kind, with what stands beside its data. */
  tellEvent(workspaceId: string, type: string, data: Record<string, unknown>, more?: Record<string, unknown>, orgId?: string): Promise<Answer>
  /** Runs the jobs of this feature whose time has come, until none is left; how many. `kind`: those of another kind. */
  jobs(kind?: string): Promise<number>
  /** After the clock went on by hours: sessions ended meanwhile. */
  signInAgain(): Promise<void>
  /** The switch, or another one, for organisation A only. */
  flag(on: boolean, key?: FlagKey): Promise<void>
  messages(workspaceId: string, taskId: string): Promise<Array<{ id: string; number: number | null; state: string; reason: string | null; detail: string | null; thread_id: string | null; content: string | null; in_name_of: string | null; spent_usd: number | null; nothing_new: boolean; again_of: number | null }>>
  queue(workspaceId: string): Promise<{ reason: string; tries: number; next_at: Date | null; held_by: string | null } | null>
  close(): Promise<void>
}

/** `on`: a world that a test has already, with what its app has besides; it stays when this one closes. */
export async function startsWorld(tag: string, o: { line?: TaskStartsEnv['line']; config?: NonNullable<Parameters<OrgsWorld['app']>[0]>['config']; on?: { w: OrgsWorld; c: TwoOrgContext; deps: Partial<AppDeps> } } = {}): Promise<StartsWorld> {
  const w = o.on?.w ?? (await orgsWorld())
  const c = o.on?.c ?? (await twoOrgs(w, tag))
  const A = c.orgA.id
  const B = c.orgB.id
  const none = await w.signIn(uniqueEmail(`${tag}-none`, 'a.test'))
  await addMember(w, A, none, 'editor')
  const P = { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, none, outsider: c.members.B.owner }
  const spaces = new FakeWorkspaces()
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  const instances = new Map<string, string>()
  const runnerControl = new Proxy(w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          const [, orgId, workspaceId] = m as unknown as [string, string, string]
          return { kind: 'runner', runnerInstanceId: instances.get(workspaceId)!, orgId, workspaceId, homeWorkspaceId: workspaceId, credentialId: `c-${workspaceId}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  const app = w.app({ ...(o.config ? { config: o.config } : {}), deps: { ...o.on?.deps, runnerControl, runnerCalls: { ...w.deps.runnerCalls, ...spaces.runner.deps }, authorizer: dbAuthorizer(w.t.db, { grants }) } })
  const env: TaskStartsEnv = { ...taskStartsEnvOf(app.deps), line: o.line, runnerCalls: spaces.runner.deps }
  const registry = new JobRegistry()
  registerTaskStartJobs(registry, () => env)
  const removeSink = registerTaskStartSink(() => env)
  const removeLimitSinks = registerTaskLimitSinks(() => env)
  const removeSeenSink = registerSeenEventSink(() => env)
  forgetRunnerWorkspace()

  const runnerPost = async (orgId: string, workspaceId: string, route: string, body: unknown): Promise<Answer> => {
    const res = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${orgId}:${workspaceId}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
  }
  const world: StartsWorld = {
    w, c, A, B, P, app, spaces, env, registry,
    async workspace({ orgId = A, owner = P.owner } = {}) {
      const id = Bun.randomUUIDv7()
      const now = new Date(w.clock.now)
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
        values (${id}, ${orgId}, 'Cowork', ${owner.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
      const access: Array<[Person, string]> = orgId === A ? [[owner, 'owner'], [P.editor, 'editor'], [P.viewer, 'viewer']] : [[owner, 'owner']]
      for (const [person, role] of access) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${orgId}, ${person.userId}, ${role}, ${owner.userId}, ${now})`
      const instance = Bun.randomUUIDv7()
      instances.set(id, instance)
      await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at) values (${instance}, ${orgId}, ${id}, 'small', 'test', ${now})`
      return id
    },
    tell: (workspaceId, tasks, orgId = A) => runnerPost(orgId, workspaceId, 'tasks', { tasks }),
    event: (workspaceId, data, orgId = A) => world.events(workspaceId, [data], orgId),
    events: (workspaceId, all, orgId = A) => {
      const at = new Date(w.clock.now).toISOString()
      return runnerPost(orgId, workspaceId, 'events', { events: all.map((data) => ({ id: Bun.randomUUIDv7(), type: 'task_start.changed', at, data: { spentUsd: 0, at, ...data } })) })
    },
    call: (who, method, path, body, headers) => app.call(who, method, path, body, headers),
    path: (workspaceId, taskId, rest = '', orgId = A) => `/api/v1/orgs/${orgId}/workspaces/${workspaceId}/tasks/${taskId}${rest}`,
    async address(workspaceId, taskId, who = P.owner) {
      const seen = await app.call(who, 'GET', world.path(workspaceId, taskId))
      const made = await app.call(who, 'POST', world.path(workspaceId, taskId, '/address'), { madeAt: seen.body.address?.madeAt ?? null })
      if (made.status !== 201) throw new Error(`the address was not made: ${made.status} ${made.text}`)
      return new URL(made.body.url).pathname
    },
    async send(url, body, headers = {}) {
      const isPlain = typeof body === 'object' && !(body instanceof Uint8Array) && !(body instanceof FormData) && !(body instanceof URLSearchParams)
      const res = await app.fetch(`${BASE}${url}`, { method: 'POST', body: isPlain ? JSON.stringify(body) : (body as string), headers: { ...(isPlain ? { 'content-type': 'application/json' } : {}), ...headers } })
      const text = await res.text()
      return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
    },
    tellEvent: (workspaceId, type, data, more = {}, orgId = A) => runnerPost(orgId, workspaceId, 'events', { events: [{ id: Bun.randomUUIDv7(), type, at: new Date(w.clock.now).toISOString(), data, ...more }] }),
    async jobs(kind = 'cowork.start_tasks') {
      let done = 0
      for (;;) {
        const due = (await w.t.admin`
          update jobs set status = 'done', finished_at = now() where id in (select id from jobs where kind = ${kind} and status = 'queued' and run_at <= ${new Date(w.clock.now)} order by run_at, id limit 20)
          returning id, org_id, payload, attempts`) as Array<{ id: string; org_id: string; payload: Record<string, unknown>; attempts: number }>
        if (due.length === 0) return done
        for (const job of due) {
          const attempt = job.attempts + 1
          try {
            await registry.get(kind)!.handler(job.payload, { jobId: job.id, kind, orgId: job.org_id, attempt, maxAttempts: 5, log: app.deps.logger, signal: new AbortController().signal, db: w.t.db, queue: createJobQueue(w.t.db), now: () => new Date(w.clock.now) })
          } catch (error) {
            if (!(error instanceof RetryJobAt)) throw error
            await w.t.admin`update jobs set status = 'queued', finished_at = null, attempts = ${attempt}, run_at = ${error.retryAt} where id = ${job.id}`
          }
          done++
        }
      }
    },
    async signInAgain() {
      for (const who of Object.keys(P) as Array<keyof typeof P>) P[who] = await w.signIn(P[who].email)
    },
    async flag(on, key = TASK_STARTS_FLAG) {
      await changeFlag(w.t.db, key, () => ({ enabled: on, ...(on ? { allowOrgs: [A] } : {}) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'AUT-1 test' })
      await app.deps.flags.refresh()
    },
    messages: async (workspaceId, taskId) => (await w.t.admin`select id, number, state, reason, detail, thread_id, content, in_name_of, spent_usd::float8 as spent_usd, nothing_new, again_of from cowork_task_messages where workspace_id = ${workspaceId} and task_id = ${taskId} order by received_at, number nulls last, id`) as never,
    queue: async (workspaceId) => ((await w.t.admin`select reason, tries, next_at, held_by from cowork_task_queues where workspace_id = ${workspaceId}`) as never as Array<never>)[0] ?? null,
    async close() {
      removeSink()
      removeLimitSinks()
      removeSeenSink()
      if (!o.on) await w.close()
    },
  }
  await world.flag(true)
  return world
}
