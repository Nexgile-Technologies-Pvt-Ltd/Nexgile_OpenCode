/**
 * The machines of threads against PostgreSQL and the fake provider: one or more instances of the platform with their routes and
 * their workers, each of which a test can end in the middle, on a clock that the test moves. The runner of a workspace is a
 * stand-in that knows the three machine channels, so what stands still and for how long is counted here, too.
 */
import { createJobQueue, type ClaimedJob, type JobQueue } from '@nexgile/db'
import { ThreadMachine as ThreadMachineSchema, ThreadMachineLoad, UsageThreads, type ThreadMachine } from '@nexgile/platform-client'
import { RPC_CHANNELS, type MachineLoad } from '@nexgile/shared/protocol'
import { testConfig, type PlatformConfig } from '../../../../config.ts'
import { createAuditSink } from '../../../../audit/sink.ts'
import { JobRegistry } from '../../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../../observability/logger.ts'
import { createHttpMetrics } from '../../../../observability/metrics.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { RunnerCallError, type CallRunner, type RunnerCallFailure, type RunnerCallOptions } from '../../call-runner.ts'
import type { ChooseDisk } from '../../disk-start.ts'
import { createRunnerServices, type RunnerServices } from '../../index.ts'
import { registerRunnerJobs } from '../../jobs.ts'
import { LINE_ADVANCE_JOB } from '../../line/store.ts'
import { insertCredential, newRunnerToken } from '../../credentials.ts'
import type { RunnerProvider } from '../../provider.ts'
import { FakeRunnerProvider } from '../../providers/fake.ts'
import { settingsRunnerQuota } from '../../quota.ts'
import { RECONCILE_JOB, VOLUME_DELETE_JOB } from '../../reconciler.ts'
import { COPY_JOB, THREADS_JOB } from '../disks.ts'

const KINDS = [RECONCILE_JOB, COPY_JOB, THREADS_JOB, VOLUME_DELETE_JOB, LINE_ADVANCE_JOB]
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** Every answer of a route of this module is one that its schema allows. */
function checked(path: string, answer: Answer): Answer {
  if (answer.status < 300) {
    if (path.includes('/thread-machines')) {
      if (path.endsWith('/load')) ThreadMachineLoad.nullable().parse(answer.body.load)
      else for (const machine of answer.body.items ?? [answer.body.machine]) ThreadMachineSchema.parse(machine)
    }
    if (path.includes('/usage/threads')) UsageThreads.parse(answer.body)
  }
  return answer
}

/** The runner of every machine: what it was asked, and what a test lets it answer. */
export class RunnerStandIn {
  readonly calls: Array<{ workspaceId: string; channel: string; args: unknown[] }> = []
  /** Workspaces that stand still now. */
  readonly held = new Map<string, string>()
  readonly heldMs = 40
  /** The next hold was over before the copy was cut. */
  expiresNext = 0
  /** Done while the workspace stands still. */
  onHold: ((workspaceId: string) => void | Promise<void>) | null = null
  /** What a workspace and the machine of its thread say to each other (MCH-2). */
  onLine: ((workspaceId: string, channel: string, call: any, options: RunnerCallOptions) => unknown) | null = null
  /** What the machine of a build of an environment answers (MCH-3). */
  onBuild: CallRunner | null = null
  load: MachineLoad = { cpus: 1, memoryBytes: 3_000_000_000, diskBytes: 6_000_000_000 }
  private readonly failures = new Map<string, { reason: RunnerCallFailure; times: number }>()

  fail(channel: string, reason: RunnerCallFailure, times = Number.POSITIVE_INFINITY): void {
    this.failures.set(channel, { reason, times })
  }
  heal(): void {
    this.failures.clear()
  }
  count(channel: string): number {
    return this.calls.filter((c) => c.channel === channel).length
  }

  readonly call = (async (target, channel, args, options) => {
    this.calls.push({ workspaceId: target.workspaceId, channel, args: [...args] })
    const failure = this.failures.get(channel)
    if (failure && failure.times > 0) {
      failure.times--
      throw new RunnerCallError(failure.reason, `the stand-in says ${failure.reason}`)
    }
    if (this.onBuild && channel.startsWith('environmentBuild:')) return this.onBuild(target, channel, args, options)
    const { HOLD, RELEASE, LOAD } = RPC_CHANNELS.machine
    if (channel === LOAD) return this.load
    if (this.onLine && (channel === RPC_CHANNELS.machine.THREAD || channel === RPC_CHANNELS.machine.HOME)) return this.onLine(target.workspaceId, channel, args[0], options)
    const { id } = args[0] as { id: string }
    if (channel === HOLD) {
      this.held.set(target.workspaceId, id)
      await this.onHold?.(target.workspaceId)
      return { stopped: 3 }
    }
    if (channel === RELEASE) {
      this.held.delete(target.workspaceId)
      return { heldMs: this.heldMs, isExpired: this.expiresNext-- > 0 }
    }
    throw new Error(`the stand-in does not know ${channel}`)
  }) as CallRunner
}

export interface Instance {
  app: WorldApp
  runners: RunnerServices
  /** Takes the jobs that are due, until none is left. */
  drain(o?: { crashes?: () => boolean; maxMs?: number }): Promise<void>
}

export interface ThreadsWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  provider: FakeRunnerProvider
  runner: RunnerStandIn
  metrics: ReturnType<typeof createHttpMetrics>
  log: ReturnType<typeof createCapturingLogger>
  /** The switch, and how many machines an organisation may have at once. */
  flag: { on: boolean }
  limits: { maxRunning: number }
  /** The instance that `call` uses. */
  main: Instance
  instance(): Instance
  /** A workspace of A's owner, running unless said otherwise, with a file on its disk. */
  workspace(o?: { running?: boolean; started?: boolean; resourceClass?: 'small' | 'medium' | 'large' }): Promise<string>
  call(who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  path(workspaceId: string, tail?: string, orgId?: string): string
  /** The runner that runs now for a workspace or for the machine of a thread asks the platform something, with a token of its own. */
  asRunner(workspaceId: string, method: 'GET' | 'POST', route: string, body?: unknown): Promise<Answer>
  start(workspaceId: string, threadId: string, body?: Record<string, unknown>): Promise<ThreadMachine>
  machine(workspaceId: string, id: string): Promise<ThreadMachine | null>
  /** Jobs and the clock, until `done`, or an error that says where everything stands. */
  until(done: () => boolean | Promise<boolean>, o?: { stepMs?: number; steps?: number; instances?: Instance[]; crashes?: () => boolean }): Promise<void>
  running(workspaceId: string, id: string): Promise<void>
  /** What the threads of the workspace, or of all, have at the provider that costs money: machines, disks and copies. */
  left(workspaceId?: string): Promise<{ machines: number; disks: number; copies: number }>
  sweep(workspaceId?: string): Promise<void>
  /** Time goes by, and everybody is still signed in. */
  later(ms: number): Promise<void>
  close(): Promise<void>
}

/** `on`: another provider than the fake one, as `hosted-doubles.ts` has them. Then `workspace`, `left` and `provider` are of no use. */
export async function threadsWorld(options: { provider?: FakeRunnerProvider; on?: RunnerProvider; chooseDisk?: ChooseDisk; switchesOn?: readonly string[]; config?: Partial<PlatformConfig['runners']> } = {}): Promise<ThreadsWorld> {
  const w = await orgsWorld()
  const ctx = await twoOrgs(w, 'threads')
  const provider = options.provider ?? new FakeRunnerProvider()
  const runner = new RunnerStandIn()
  const metrics = createHttpMetrics()
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const base = testConfig()
  const runnersConfig = { ...base.runners, startTimeoutSeconds: 20, maxRunning: 1_000, maxRunningRunners: 1_000, maxWorkspaces: 1_000, volumeRetentionDays: 7, hourPrices: { small: 0.02, medium: 0.04, large: 0.08 }, ...options.config }
  const flag = { on: true }
  const limits = { maxRunning: 1_000 }
  const queue: JobQueue = createJobQueue(w.t.db)
  const now = () => w.clock.now
  const made: RunnerServices[] = []
  let n = 0

  const instance = (): Instance => {
    const quota = () => settingsRunnerQuota({ maxWorkspaces: 10_000, maxRunning: limits.maxRunning })
    const runners = createRunnerServices({
      config: { ...base, runners: runnersConfig },
      db: w.t.db, logger: log.logger, metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now, provider: options.on ?? provider, inProcess: false, ...(options.chooseDisk ? { chooseDisk: options.chooseDisk } : {}),
      quota: {
        beforeCreate: (tx, c, start) => quota().beforeCreate(tx, c, start),
        beforeRun: (tx, ws) => quota().beforeRun(tx, ws),
        mayRun: (tx, except) => quota().mayRun(tx, except),
        runningMax: (tx, o) => quota().runningMax(tx, o),
        beforeLine: (tx, ws) => quota().beforeLine(tx, ws),
        beforeResize: (tx, c) => quota().beforeResize(tx, c),
        classes: (tx) => quota().classes(tx),
      },
      ensurePollMs: 20,
    })
    made.push(runners)
    const flags = Object.create(w.deps.flags, { isEnabled: { value: ((key, c) => (key === 'cloud.thread_machines' ? flag.on : options.switchesOn?.includes(key) ? true : w.deps.flags.isEnabled(key, c))) as typeof w.deps.flags.isEnabled } }) as typeof w.deps.flags
    const app = w.app({ config: { runners: runnersConfig }, deps: { runners, flags, logger: log.logger, metrics, runnerCalls: { callRunner: runner.call, subscribeRunner: () => { throw new Error('nobody subscribes here') }, openConnections: () => 0, close: () => undefined } } })
    const registry = new JobRegistry()
    registerRunnerJobs(registry, { runners, keys: w.deps.keys, auditSink: app.deps.auditSink, threads: { machines: app.deps.threadMachines, copies: app.deps.threadCopies } })
    const id = `instance-${Bun.randomUUIDv7()}`
    const handle = async (job: ClaimedJob) => {
      const { handler } = registry.get(job.kind)!
      await handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(now()) })
    }
    return {
      app, runners,
      async drain(o = {}) {
        const until = performance.now() + (o.maxMs ?? 10_000)
        const active = new Set<Promise<void>>()
        for (;;) {
          // What is due on the test's clock is due.
          await w.t.admin`update jobs set run_at = now() where status in ('queued', 'failed') and run_at > now() and run_at <= ${new Date(now())}`
          const jobs = active.size >= 8 ? [] : await queue.claim(id, KINDS, 8 - active.size, 30)
          for (const job of jobs) {
            const one: Promise<void> = (o.crashes?.() ? Promise.reject(new Error('the instance ended')) : handle(job))
              .then(() => queue.complete(job.id, id), (error) => queue.fail(job.id, id, error, { retryAt: new Date(), isNotCounted: true }))
              .then(() => void active.delete(one))
            active.add(one)
          }
          if (jobs.length === 0 && active.size === 0) return
          if (performance.now() > until) throw new Error('the jobs do not come to an end')
          if (jobs.length === 0) await Promise.race([...active])
        }
      },
    }
  }

  const main = instance()
  const world: ThreadsWorld = {
    w, ctx, provider, runner, metrics, log, flag, limits, main, instance,
    path: (workspaceId, tail = '', orgId = ctx.orgA.id) => `/api/v1/orgs/${orgId}/workspaces/${workspaceId}/thread-machines${tail}`,
    call: async (who, method, path, body, headers) => checked(path, await main.app.call(who, method, path, body, headers)),
    async asRunner(workspaceId, method, route, body) {
      const [instance] = (await w.t.admin`select id, org_id as "orgId" from runner_instances where workspace_id = ${workspaceId} order by created_at desc limit 1`) as Array<{ id: string; orgId: string }>
      if (!instance) throw new Error(`no runner ran for ${workspaceId}`)
      const token = newRunnerToken('session')
      await w.t.db.withOrg(instance.orgId, (tx) => insertCredential(tx, { workspaceId, runnerInstanceId: instance.id, kind: 'session', token, at: new Date(now()) }), { name: 'test' })
      const res = await main.app.request(`/internal/v1/runner/${route}`, {
        listener: 'internal', method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const text = await res.text()
      return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : {} } as Answer
    },
    async workspace({ running = true, started = true, resourceClass = 'small' } = {}) {
      const id = Bun.randomUUIDv7()
      const owner = ctx.members.A.owner
      const at = new Date(now())
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, resource_class, desired_state, state, state_changed_at, provider, created_at)
        values (${id}, ${ctx.orgA.id}, ${`workspace ${++n}`}, ${owner.userId}, 'interactive', ${resourceClass}, 'stopped', 'stopped', ${at}, 'fake', ${at})`
      await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${ctx.orgA.id}, ${owner.userId}, 'owner', ${owner.userId}, ${at})`
      if (!started) return id
      await main.runners.wake(ctx.orgA.id, id, 'api_start', { actor: { type: 'user', id: owner.userId } })
      await main.drain()
      provider.writeFile(id, 'README.md', `the files of ${id}`)
      if (!running) {
        await w.t.db.withOrg(ctx.orgA.id, async (tx) => main.runners.requestStop(tx, (await import('../../store.ts').then((s) => s.getWorkspace(tx, id)))!, 'api_stop'), { name: 'test' })
        await main.runners.reconciler!.reconcileUntilSettled(ctx.orgA.id, id, { intervalMs: 5, maxMs: 2_000 })
      }
      return id
    },
    async start(workspaceId, threadId, body = {}) {
      const res = await world.call(ctx.members.A.owner, 'POST', world.path(workspaceId), { threadId, ...body })
      if (res.status !== 202) throw new Error(`the start of ${threadId} answered ${res.status} ${res.text}`)
      return res.body.machine as ThreadMachine
    },
    async machine(workspaceId, id) {
      const res = await world.call(ctx.members.A.owner, 'GET', world.path(workspaceId, `/${id}`))
      return res.status === 200 ? (res.body.machine as ThreadMachine) : null
    },
    async until(done, { stepMs = 1_000, steps = 200, instances = [main], crashes } = {}) {
      for (let i = 0; i < steps; i++) {
        await Promise.all(instances.map((one) => one.drain(crashes ? { crashes } : {})))
        // What waits for its next try, as every instance looks after it all the time.
        await instances[i % instances.length]!.runners.reconciler!.pass()
        if (await done()) return
        w.clock.now += stepMs
      }
      const machines = await w.t.admin`select w.state, w.desired_state, w.retry_at, w.provider_errors, t.* from workspaces w join thread_machines t on t.workspace_id = w.id where t.gone_at is null`
      const copies = await w.t.admin`select * from workspace_copies`
      const jobs = await w.t.admin`select kind, status, run_at, attempts, last_error from jobs where status <> 'done' and kind = any(${`{${KINDS.join(',')}}`}::text[]) limit 10`
      throw new Error(`it did not come to that: ${JSON.stringify({ now: new Date(now()), machines, copies, jobs }, null, 1)}`)
    },
    async running(workspaceId, id) {
      await world.until(async () => (await world.machine(workspaceId, id))?.state === 'running')
    },
    async left(workspaceId) {
      const threads = new Set(((await w.t.admin`select workspace_id as id from thread_machines where ${workspaceId ?? null}::uuid is null or parent_id = ${workspaceId ?? null}::uuid`) as Array<{ id: string }>).map((r) => r.id))
      const others = new Set(((await w.t.admin`select copy_ref as ref from workspace_copies where workspace_id <> ${workspaceId ?? null}::uuid`) as Array<{ ref: string | null }>).map((r) => r.ref))
      return {
        machines: [...provider.runners.values()].filter((r) => threads.has(r.spec.workspaceId)).length,
        disks: [...threads].filter((id) => provider.volumes.has(provider.volumeRefOf(id))).length,
        copies: [...provider.copied.keys()].filter((ref) => !others.has(ref)).length,
      }
    },
    async sweep(workspaceId) {
      await main.app.deps.threadMachines.sweep(workspaceId ? { orgId: ctx.orgA.id, workspaceId } : undefined)
      await main.drain()
    },
    async later(ms) {
      w.clock.now += ms
      const until = new Date(w.clock.now + 12 * HOUR)
      await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}, idle_expires_at = ${until}, absolute_expires_at = ${until}, authenticated_at = ${new Date(w.clock.now)} where revoked_at is null`
    },
    async close() {
      for (const r of made) await r.close()
      provider.close()
      await w.close()
    },
  }
  return world
}
