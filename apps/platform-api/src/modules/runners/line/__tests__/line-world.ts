/**
 * The line against PostgreSQL and the fake provider: servers that take jobs and do the work of the requests in it, and that a test can end in the middle.
 * A machine that runs is counted at the provider, so what the tests say about the limit is what a customer would pay for.
 */
import { createJobQueue, type ClaimedJob, type JobQueue } from '@nexgile/db'
import { createAuditSink } from '../../../../audit/sink.ts'
import { testConfig } from '../../../../config.ts'
import type { JobRegistry } from '../../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../../observability/logger.ts'
import { createHttpMetrics } from '../../../../observability/metrics.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../../../specs/store.ts'
import { createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { storeHeartbeat } from '../../heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../../index.ts'
import { FakeRunnerProvider } from '../../providers/fake.ts'
import type { RunnerQuota } from '../../quota.ts'
import { settingsRunnerQuota } from '../../quota.ts'
import { RECONCILE_JOB } from '../../reconciler.ts'
import type { LineRequest } from '../line.ts'
import { LINE_ADVANCE_JOB, leaveLine, lookAtLine } from '../store.ts'

export const WORK_JOB = 'test.line_work'

/** Counts the machines that run at the same moment. */
export class CountingProvider extends FakeRunnerProvider {
  most = 0
  mostOf = new Map<string, number>()
  /** When a machine stopped and when one started, in real time. */
  stops: number[] = []
  starts: number[] = []
  /** Whose machines count together; null: every one of them. */
  orgOf: (workspaceId: string) => string = () => 'all'
  running(): number {
    return [...this.runners.values()].filter((r) => r.phase === 'running').length
  }
  private count(): void {
    this.most = Math.max(this.most, this.running())
    const by = new Map<string, number>()
    for (const r of this.runners.values()) if (r.phase === 'running') by.set(this.orgOf(r.spec.workspaceId), (by.get(this.orgOf(r.spec.workspaceId)) ?? 0) + 1)
    for (const [org, n] of by) this.mostOf.set(org, Math.max(this.mostOf.get(org) ?? 0, n))
  }
  override async stop(...args: Parameters<FakeRunnerProvider['stop']>): Promise<void> {
    await super.stop(...args)
    this.stops.push(performance.now())
  }
  override async start(ref: string): Promise<void> {
    this.starts.push(performance.now())
    await super.start(ref)
    this.count()
  }
  override async wake(...args: Parameters<FakeRunnerProvider['wake']>): ReturnType<FakeRunnerProvider['wake']> {
    this.starts.push(performance.now())
    const out = await super.wake(...args)
    this.count()
    return out
  }
}

export interface Work {
  subject: string
  workspaceId: string
  orgId: string
}

export interface LineWorld {
  w: OrgsWorld
  provider: CountingProvider
  metrics: ReturnType<typeof createHttpMetrics>
  limits: { maxRunning: number; maxRunners: number; quota: RunnerQuota }
  flag: { on: boolean }
  /** What the runner of a workspace says of itself, besides the work of the line. */
  said: { busy: Map<string, boolean | null>; open: Map<string, number> }
  /** Every piece of work that began and that ended, in order. */
  began: Array<Work & { at: number }>
  ended: string[]
  services(): RunnerServices
  org(name: string): Promise<{ orgId: string; owner: Person }>
  project(org: { orgId: string; owner: Person }, name: string): Promise<string>
  /** A stopped workspace of the project's agent, as its first question makes one. */
  agentWorkspace(org: { orgId: string; owner: Person }, projectId: string): Promise<string>
  server(o?: ServerOptions): Server
  /** The runner's word that nothing goes on in it, as it sends one a moment after its work has ended (control.ts). */
  saysIdle(orgId: string, workspaceId: string, busy?: boolean): Promise<void>
  request(o: Partial<LineRequest> & { subject: string; workspaceId: string; orgId: string }): LineRequest
  close(): Promise<void>
}

export interface ServerOptions {
  workMs?: () => number
  crashes?: () => boolean
  passMs?: number
  /** The jobs of the services that wait in line, beside those of the line itself. */
  registry?: JobRegistry
  runners?: RunnerServices
}

export interface Server {
  runners: RunnerServices
  /** Asks as a page or a job does: starts the work here when there is a place, and lets go of it when it waits. */
  ask(orgId: string, workspaceId: string, request: LineRequest): Promise<'started' | 'waiting'>
  /** Takes jobs until `done` says that there is nothing to do any more. */
  run(done: () => boolean | Promise<boolean>, maxMs?: number): Promise<void>
}

export async function lineWorld(): Promise<LineWorld> {
  const w = await orgsWorld()
  const provider = new CountingProvider()
  const metrics = createHttpMetrics()
  const logger = createCapturingLogger({ env: 'test', version: 'test' }).logger
  const queue: JobQueue = createJobQueue(w.t.db)
  const limits: LineWorld['limits'] = { maxRunning: 1, maxRunners: 1_000, quota: null as never }
  const settings = (): RunnerQuota => settingsRunnerQuota({ maxWorkspaces: 10_000, maxRunning: limits.maxRunning })
  limits.quota = {
    beforeCreate: (tx, c, start) => settings().beforeCreate(tx, c, start),
    beforeRun: (tx, ws) => settings().beforeRun(tx, ws),
    mayRun: (tx, except) => settings().mayRun(tx, except),
    runningMax: (tx, o) => settings().runningMax(tx, o),
    beforeLine: (tx, ws) => settings().beforeLine(tx, ws),
    beforeResize: (tx, c) => settings().beforeResize(tx, c),
    classes: (tx) => settings().classes(tx),
  }
  const flag = { on: true }
  const said: LineWorld['said'] = { busy: new Map(), open: new Map() }
  const began: LineWorld['began'] = []
  const ended: string[] = []
  const now = () => w.clock.now
  const base = testConfig()
  const close: Array<() => Promise<void>> = []
  let made = 0

  const services = (): RunnerServices => {
    const made = createRunnerServices({
      config: { ...base, runners: { ...base.runners, startTimeoutSeconds: 20, maxRunning: 1_000, maxWorkspaces: 10_000, maxRunningRunners: limits.maxRunners } },
      db: w.t.db, logger, metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now, provider, inProcess: false, quota: limits.quota,
      flags: { isEnabled: (key) => (key === 'specs.full_depth' ? flag.on : true) },
      activity: { openConnections: async (id) => said.open.get(id) ?? 0, runnerBusy: async (id) => (said.busy.has(id) ? said.busy.get(id)! : false) },
      ensurePollMs: 20,
    })
    close.push(() => made.close())
    return made
  }

  /** The runner's word that nothing goes on in it, as it sends one a moment after its work has ended (control.ts). */
  const saysIdle = async (orgId: string, workspaceId: string, busy = false) => {
    const at = new Date(now() + 1)
    await w.t.db.withOrg(
      orgId,
      async (tx) => {
        const [i] = await tx.named('test.instance')<{ id: string }>`select id from runner_instances where org_id = ${orgId} and workspace_id = ${workspaceId} and stopped_at is null`
        if (!i) return
        const heartbeat = { state: busy ? 'busy' : 'ready', busy, busyReasons: busy ? ['session'] : [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 1, nextWakeAt: null, diskFull: false, credentialKeyId: null, version: 'test' }
        await storeHeartbeat(tx, { workspaceId, runnerInstanceId: i.id, heartbeat: heartbeat as never, workspace: { desiredState: 'running', nextWakeAt: null }, at })
        await lookAtLine(tx, at)
      },
      { name: 'test' },
    )
  }

  /** What a line that does not go on looks like, for the message of the test. */
  const stuck = async () => ({
    now: new Date(now()),
    line: await w.t.admin`select subject, state, blocked_by, asked_at, started_at, begun_at, ended_at, workspace_id from workspace_line where state <> 'ended' order by asked_at limit 5`,
    last: await w.t.admin`select subject, workspace_id, ended_at from workspace_line where state = 'ended' order by ended_at desc limit 2`,
    workspaces: await w.t.admin`select w.id, desired_state, w.state, state_changed_at, last_active_at, h.at, h.busy from workspaces w left join runner_heartbeats h on h.workspace_id = w.id where w.state <> 'stopped' and w.state <> 'deleted'`,
    jobs: await w.t.admin`select kind, status, attempts, run_at, last_error from jobs where kind like 'runner%' and status <> 'done' limit 5`,
  })

  const server: LineWorld['server'] = (o = {}) => {
    const runners = o.runners ?? services()
    const work = async (job: Work, crashes: boolean) => {
      await runners.ensureRunning(job.orgId, job.workspaceId, 'platform_call')
      if (crashes) return
      const first = await w.t.db.withOrg(job.orgId, async (tx) => (await tx.named('test.begin')<{ begun: boolean }>`select begun_at is not null as begun from workspace_line where org_id = ${job.orgId} and subject = ${job.subject} and state = 'started'`)[0], { name: 'test' })
      // Another server did it, or does it now: the work itself knows (an answer has begun).
      if (!first || first.begun) return
      await runners.line.holds(job.orgId, job.subject, true)
      began.push({ ...job, at: performance.now() })
      await Bun.sleep(o.workMs?.() ?? 1)
      w.clock.now = Math.max(w.clock.now, Date.now())
      await w.t.db.withOrg(job.orgId, (tx) => leaveLine(tx, job.subject, new Date(now())), { name: 'test' })
      ended.push(job.subject)
      await saysIdle(job.orgId, job.workspaceId)
    }
    const handle = async (job: ClaimedJob) => {
      if (job.kind === LINE_ADVANCE_JOB) return runners.line.advance(job.orgId!)
      if (job.kind === RECONCILE_JOB) return void (await runners.reconciler!.reconcileUntilSettled(job.orgId!, String(job.payload.workspace_id), { intervalMs: 5, maxMs: 2_000 }))
      const service = o.registry?.get(job.kind)
      if (service) return void (await service.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(now()) }))
      return work(job.payload as unknown as Work, o.crashes?.() ?? false)
    }
    return {
      runners,
      async ask(orgId, workspaceId, request) {
        const answer = await runners.line.take(orgId, workspaceId, request)
        if (answer.state === 'waiting') return 'waiting'
        void work({ orgId, workspaceId, subject: request.subject }, o.crashes?.() ?? false).catch(() => undefined)
        return 'started'
      },
      async run(done, maxMs = 25_000) {
        const id = `server-${Bun.randomUUIDv7()}`
        const until = performance.now() + maxMs
        const active = new Set<Promise<void>>()
        let lastPass = 0
        while (!(await done())) {
          if (performance.now() > until) throw new Error(`the line did not come to its end: ${ended.length} of ${began.length} ended ${JSON.stringify(await stuck())}`)
          if (performance.now() - lastPass > (o.passMs ?? 100)) {
            lastPass = performance.now()
            await runners.line.pass()
          }
          for (const job of await queue.claim(id, [LINE_ADVANCE_JOB, RECONCILE_JOB, WORK_JOB, ...(o.registry?.names ?? [])], Math.max(0, 16 - active.size), 30)) {
            const one: Promise<void> = handle(job)
              .then(() => queue.complete(job.id, id), () => queue.fail(job.id, id, new Error('again'), { retryAt: new Date() }))
              .then(() => void active.delete(one))
            active.add(one)
          }
          await Bun.sleep(5)
        }
        await Promise.allSettled([...active])
      },
    }
  }

  return {
    w, provider, metrics, limits, flag, said, began, ended, services, server, saysIdle,
    async org(name) {
      const owner = await w.signIn(uniqueEmail(name))
      return { owner, orgId: (await createOrg(w, owner, name, `${name.toLowerCase()}-${Bun.randomUUIDv7().slice(-8)}`)).id }
    },
    async project(org, name) {
      const key = `P${(++made).toString(36).toUpperCase().padStart(3, '0')}`
      const ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000 }, now }
      const actor = { userId: org.owner.userId, source: 'person' as const }
      return w.t.db.withOrg(org.orgId, async (tx) => (await createProject(tx, ctx, actor, { name, key, description: null as never, visibility: 'private' })).id, { userId: org.owner.userId, name: 'test' })
    },
    async agentWorkspace(org, projectId) {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
        values (${id}, ${org.orgId}, 'Project agent', ${org.owner.userId}, 'specs_agent', ${projectId}, 'stopped', 'stopped', 'fake')`
      return id
    },
    request: ({ workspaceId, orgId, subject, ...r }) => ({
      subject, kind: 'chat', rank: 1, userId: null, reason: 'platform_call', actor: { type: 'system', id: 'test' },
      resume: { kind: WORK_JOB, payload: { subject, workspaceId, orgId } }, ...r,
    }),
    async close() {
      for (const c of close) await c()
      provider.close()
      await w.close()
    },
  }
}
