/**
 * The reconciler (PLT-07 step 6): drives every workspace's `state` towards its `desired_state` through the
 * RunnerProvider. It runs in the worker role: a pass over every workspace that needs it every
 * RUNNER_RECONCILE_INTERVAL_SECONDS (`runner.reconcile_all`), and one workspace on demand (`runner.reconcile`, queued
 * by the API and `ensureRunning`).
 *
 * One step is one transaction that holds the workspace's advisory lock (`pg_try_advisory_xact_lock`) and its row, so
 * two platform-api instances never act on one workspace at once; a step that cannot take the lock does nothing.
 * Every transition writes a `workspace_events` row and logs `workspace_state_changed`.
 *
 * Losing nothing on a crash: the runner instance row is committed before the provider's `create`, a runner the
 * provider already has for that instance (its `nexgile.instance` label in `listManaged()`) is adopted instead of
 * created again, and the provider ref is saved in the step that learned it. A provider call that throws leaves the
 * state as it is, logs `runner_provider_error` and waits 15 s, 30 s, 60 s, then 5 minutes (stored on the row, so
 * every instance honours it); `provisioning` and `starting` end `failed` with `provider_error` once
 * RUNNER_START_TIMEOUT_SECONDS passed.
 *
 * Also here (M4): each pass first wakes the stopped workspaces whose scheduled wake (`next_wake_at`) has come (reason
 * `scheduled`); `idleCheck` (every minute, `runner.idle_check`) stops running workspaces nobody uses (idle.ts); and
 * `sweepOrphans` (every 10 minutes, `runner.orphans`) removes runners the provider still has without an active runner
 * instance, and RUN-09's egress gateways of workspaces with none, once it has seen them for
 * RUNNER_ORPHAN_GRACE_SECONDS. The image of each new runner instance comes from the `runner_image` setting (image.ts).
 *
 * A workspace on a machine of its organisation (MCH-9, machines.ts) is led through the same states by the provider of that machine. While the machine is
 * away nothing is asked of it and nothing counts as an error: one that runs goes on running, one that starts ends `failed` with `machine_away` after the
 * start timeout, one that stops waits, and one that is deleted is deleted, with what is left there written down. Once the machine was removed, what should
 * run ends `failed` with `machine_removed`, and what should stop or go does so at once. The metrics and alerts of our own runners leave these out.
 *
 * The machine of a thread (MCH-1, threads/) is a workspace to this file, with four differences: its disk is made from a copy of
 * its workspace's, which `provisioning` waits for; it has the image that its workspace would get; a provider that has no room is
 * asked again for half an hour instead of two minutes, and says so meanwhile; and its disk goes with it, not days later.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { ThreadMachineProblem, WorkspaceFailureReason } from '@nexgile/platform-client'
import { RUNNER_VOLUME_LEASE_EXPIRY_MS } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { KeyServices } from '../keys/index.ts'
import { issueBootstrapCredential } from './credentials.ts'
import { type ChooseDisk, DISK_START_TRIES, setDiskStart } from './disk-start.ts'
import { runnerEnvContext, runnerSpec } from './env.ts'
import { idleMinutes, idleVerdict, workspaceActivitySource, type IdleVerdict, type WorkspaceActivitySource } from './idle.ts'
import { imageChoice, readRunnerImageSetting } from './image.ts'
import { afterCrash, CRASH_WINDOW_MS, nextStep, providerBackoffSeconds, STOP_FORCE_MS } from './lifecycle.ts'
import { MachinePlaces, PLACES_OF_ONE } from './machine-places.ts'
import type { InOrg, MachineOf, MachineRunners } from './machines.ts'
import { type ManagedRunner, RunnersAwayError, type RunnerProvider, type RunnerSpec, type RunnerStatus } from './provider.ts'
import { copyIsLost, diskFor, hasNoRoom, NOT_A_COPY_EXIT, THREAD_START_LIMIT_MS, threadBegins, THREADS_JOB } from './threads/disks.ts'
import { setThreadMachine, threadMachine } from './threads/store.ts'
import { plainRequest, type Line } from './line/line.ts'
import type { ReadinessChecks } from './readiness.ts'
import {
  activeInstance,
  countCrashRestarts,
  dueWakes,
  dueWorkspaces,
  type DueWorkspace,
  getWorkspace,
  insertInstance,
  lockWorkspace,
  markWorkspaceActive,
  orphanFacts,
  recordProviderError,
  runningByClass,
  workspacesByState,
  runningWorkspaces,
  setDesiredState,
  setInstanceReady,
  setInstanceStarted,
  setRefs,
  stopInstance,
  transition,
  tryLockWorkspace,
  updateWorkspace,
  type Actor,
  type InstanceRow,
  type WorkspaceRow,
} from './store.ts'
import { VolumeCopyError } from './volume-copies.ts'
import { smallerAtStart } from '../rule-sets/hold.ts'

/** What a runner ends with when it found the platform away: nothing is wrong with its machine (EX_TEMPFAIL). */
const TRY_LATER_EXIT = 75
/** Above it an exit code says which signal ended the runner: somebody or the system killed it. */
const KILLED_FROM = 128

export const RECONCILE_JOB = 'runner.reconcile'
export const RECONCILE_ALL_JOB = 'runner.reconcile_all'
export const VOLUME_DELETE_JOB = 'runner.volume_delete'
export const IDLE_CHECK_JOB = 'runner.idle_check'
export const ORPHANS_JOB = 'runner.orphans'
/** How often the orphan clean-up runs (`runner.orphans`). */
export const ORPHAN_SWEEP_SECONDS = 600
/** After a scheduled wake was refused for the organisation's running limit, it is tried again this much later. */
export const WAKE_DEFER_MS = 5 * 60_000

/**
 * A step holds its workspace's lock while the provider works, and the database hears nothing in the meantime: up to three calls in a row,
 * each of 3 minutes at the most (Fly.io makes a Machine together with its image).
 */
const PROVIDER_SILENCE_MS = 10 * 60_000

export const RECONCILER_ACTOR: Actor = Object.freeze({ type: 'system', id: 'runner.reconcile' })

/**
 * What one call left the workspace at: `settled` (nothing to do until something changes), `poll` (waiting for the
 * runner: ask again in about a second), `backoff` (a provider call failed: the pass tries again later), `busy`
 * (another reconciler holds it), `gone` (deleted or unknown), `again` (internal: take the next step now).
 */
export type StepResult = 'again' | 'settled' | 'poll' | 'backoff' | 'busy' | 'gone'

/** A provider call that threw (the method and the provider's error). */
export class ProviderCallError extends Error {
  constructor(
    readonly method: string,
    cause: unknown,
  ) {
    super(`${method}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'ProviderCallError'
  }
}

async function call<T>(method: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    throw new ProviderCallError(method, err)
  }
}

const errorText = (err: unknown): string => redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500)

export type RunnerMetrics = Pick<
  HttpMetrics,
  'runnersRunning' | 'runnersByState' | 'runnerStartSeconds' | 'runnerWakeSeconds' | 'runnerFailures' | 'runnerRestarts' | 'runnerProviderErrors' | 'runnerOrphansRemoved' | 'runnerHeartbeatAge' | 'capacityRejected'
>

export interface ReconcilerOptions {
  db: Db
  /** The deployment's. Null: no workspace runs in our cloud here, and those that should are left alone. */
  provider: RunnerProvider | null
  /** MCH-9: the runners on machines of organisations. */
  machines?: MachineRunners
  config: PlatformConfig
  logger: Logger
  metrics: RunnerMetrics
  auditSink: AuditSink
  keys: Pick<KeyServices, 'createWorkspaceKey'>
  readiness: ReadinessChecks
  queue: JobQueue
  now: () => number
  /** The image of a new runner instance in our cloud; by default the `runner_image` setting's choice, else RUNNER_IMAGE (image.ts). A machine has its own. */
  imageFor?: (ws: WorkspaceRow) => Promise<string>
  /** Workspaces one pass reconciles at once (default 8). */
  concurrency?: number
  /** Who is using a workspace (tests); by default what PLT-08 and PLT-15 registered (idle.ts). */
  activity?: WorkspaceActivitySource
  /**
   * Ask a workspace to run in the caller's transaction, with the limits (`RunnerServices.requestRunning`); the
   * scheduled wakes use it. Without it no scheduled wake happens.
   */
  requestRunning?: (tx: OrgTx, ws: WorkspaceRow, reason: 'scheduled') => Promise<boolean>
  /** TIM-4: whoever waits for a workspace hears of each one that has no machine any more. */
  line?: () => Pick<Line, 'isOn' | 'ask' | 'freed'>
  /** Called in the transaction that makes a workspace `failed` (PLT-12 tells its owner and the organisation's admins). */
  onFailed?: (tx: OrgTx, ws: WorkspaceRow, reason: WorkspaceFailureReason, at: Date) => Promise<void>
  /** MCH-3: the build whose disk a new workspace begins with (disk-start.ts). Without it every disk begins empty. */
  chooseDisk?: ChooseDisk
}

/** What `idleCheck` did. */
export interface IdleCheckResult {
  checked: number
  verdicts: Record<IdleVerdict, number>
  stopped: string[]
}

/** What `sweepOrphans` did. */
export interface OrphanSweepResult {
  runners: { seen: number; orphans: number; removed: number }
  resources: { seen: number; orphans: number; removed: number }
}

/** MCH-10: `no_machine`: the machines of its pool take nothing now; `only_on_machines`: a rule keeps it out of the place where it lies. */
const isMachineProblem = (err: unknown): boolean => /^(machine_|(no_machine|only_on_machines|pools_conflict|pool_removed)$)/.test(String((err as { details?: { reason?: unknown } }).details?.reason ?? ''))

/** So long a job waits for a place at a machine of an organisation. Without one it ends, and the next pass goes on. */
const PLACE_MS = 5_000
/** And so long one of a lane does, for which nobody waits. */
const LANE_PLACE_MS = 60_000
/** A pass waits so long for the lanes of organisations after everything else is done. They go on without it. */
const LANES_MS = 5_000

/** `work` for each of `items`, `most` at a time. It does not throw. */
async function inTurn<T>(items: readonly T[], most: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await work(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, worker))
}

/** Until `work` is done, or `ms` are over. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer))
}

/** Steps one `reconcileOne` takes at most (pending → provisioning → starting → create → start → running is 5). */
const MAX_STEPS = 12

export class Reconciler {
  private readonly stopsInFlight = new Map<string, Promise<void>>()
  private readonly cloudImageFor: (ws: WorkspaceRow) => Promise<string>
  /** Orphans by `runner:<provider ref>` or `resources:<workspace id>`: when this process first saw them. */
  private readonly orphanSeen = new Map<string, number>()
  /** Scheduled wakes refused for the running limit: not tried again before this time. */
  private readonly wakeDeferred = new Map<string, number>()
  /** For steps that wait for a machine of an organisation. */
  private readonly places = new MachinePlaces()
  /** The organisations whose workspaces on their own machines are being looked at, by this pass or by one before. */
  private readonly lanes = new Map<string, Promise<void>>()

  constructor(private readonly o: ReconcilerOptions) {
    this.cloudImageFor = o.imageFor ?? (async (ws) => imageChoice(await readRunnerImageSetting(o.db, o.logger, o.config.env), ws.threadOf ?? ws.id, o.config.runners.image).image)
  }

  /** What runs this workspace. `drive` is only called for one that has it. */
  private of(ws: Pick<WorkspaceRow, 'orgId' | 'ownMachineId'>): RunnerProvider {
    const provider = ws.ownMachineId ? this.o.machines?.providerFor({ orgId: ws.orgId, machineId: ws.ownMachineId }) : this.o.provider
    if (!provider) throw new Error('reconciler: nothing runs this workspace here')
    return provider
  }

  private async imageFor(tx: OrgTx, ws: WorkspaceRow): Promise<string> {
    if (!ws.ownMachineId) return this.cloudImageFor(ws)
    const { image } = await this.o.machines!.presenceOf(tx, ws.ownMachineId)
    // it is pulled first; the machine says so when it is there
    if (!image) throw new ProviderCallError('image', new RunnersAwayError('the machine has no runner image yet'))
    return image
  }

  /** Removes a runner; one on a machine that is away as soon as it is back. */
  private async remove(tx: OrgTx, ws: WorkspaceRow, ref: string): Promise<void> {
    if (!ws.ownMachineId) return this.of(ws).delete(ref)
    const machine = { orgId: ws.orgId, machineId: ws.ownMachineId }
    const here: InOrg = (fn) => fn(tx)
    if ((await this.o.machines!.removeThere(here, machine, 'runner', ref)) === 'later') await this.o.machines!.removeThere(here, machine, 'resources', ws.id)
  }

  private async removeResources(tx: OrgTx, ws: WorkspaceRow): Promise<void> {
    if (ws.ownMachineId) await this.o.machines!.removeThere((fn) => fn(tx), { orgId: ws.orgId, machineId: ws.ownMachineId }, 'resources', ws.id)
    else await this.of(ws).deleteWorkspaceResources?.(ws.id)
  }

  /** Counts and logs a provider call that failed. Those of a customer's machine are in its own numbers (`own_machine_calls_total`). */
  private providerError(ws: Pick<WorkspaceRow, 'id' | 'ownMachineId'>, method: string, err: unknown, message = 'A runner provider call failed'): void {
    if (ws.ownMachineId && err instanceof RunnersAwayError) return
    if (!ws.ownMachineId) this.o.metrics.runnerProviderErrors.inc({ method })
    this.o.logger.warn(message, { event: 'runner_provider_error', method, workspace_id: ws.id, ...(ws.ownMachineId && { machine_id: ws.ownMachineId }), error_message: errorText(err) })
  }

  private get startTimeoutMs(): number {
    return this.o.config.runners.startTimeoutSeconds * 1000
  }

  /**
   * How long this start may take. A crash restart also waits for the crashed runner's volume lease (RUN-04): a runner
   * killed without releasing it holds up the next one until the lease is RUNNER_VOLUME_LEASE_EXPIRY_MS old, which
   * alone took most of the default 120 s, so the restart ended `start_timeout` after one crash instead of restarting.
   */
  private startTimeoutFor(ws: WorkspaceRow): number {
    return this.startTimeoutMs + (ws.stateReason === 'crash_restart' ? RUNNER_VOLUME_LEASE_EXPIRY_MS : 0)
  }

  /** Take steps on one workspace until it settles, waits or another reconciler holds it. */
  async reconcileOne(orgId: string, workspaceId: string): Promise<StepResult> {
    return this.steps({ orgId, id: workspaceId, machineId: await this.machineOf(orgId, workspaceId) }, PLACE_MS)
  }

  private async steps(ws: DueWorkspace, waitMs: number): Promise<StepResult> {
    let result: StepResult = 'again'
    for (let i = 0; i < MAX_STEPS && result === 'again'; i++) result = await (ws.machineId === null ? this.step(ws.orgId, ws.id) : this.stepThere(ws.orgId, ws.id, ws.machineId, waitMs))
    return result === 'again' ? 'poll' : result
  }

  private async machineOf(orgId: string, workspaceId: string): Promise<string | null> {
    if (!this.o.machines) return null
    const rows = await this.o.db.withOrg(orgId, (tx) => tx.named('runners.machine_of')<{ id: string | null }>`select own_machine_id as id from workspaces where id = ${workspaceId}`, { name: 'runners.machine_of' })
    return rows[0]?.id ?? null
  }

  /** LST-7: what waits for a machine of an organisation: for one that answers, and in one of the places that there are for that. */
  private async stepThere(orgId: string, workspaceId: string, machineId: string, waitMs: number): Promise<StepResult> {
    const machine = { orgId, machineId }
    if (!(await this.o.machines!.answers(machine))) return this.step(orgId, workspaceId, true)
    const leave = await this.places.take(machine, this.o.machines!.isDoubtful(machineId), waitMs)
    if (!leave) return 'backoff'
    try {
      return await this.step(orgId, workspaceId)
    } finally {
      leave()
    }
  }

  /**
   * `reconcileOne` again every `intervalMs` while the workspace waits for its runner (or another reconciler holds it),
   * for at most `maxMs`: the on-demand job, so a start reaches `running` without waiting for the next pass.
   */
  async reconcileUntilSettled(orgId: string, workspaceId: string, opts: { maxMs?: number; intervalMs?: number; signal?: AbortSignal } = {}): Promise<StepResult> {
    const deadline = Date.now() + (opts.maxMs ?? 30_000)
    for (;;) {
      const result = await this.reconcileOne(orgId, workspaceId)
      if (result !== 'poll' && result !== 'busy') return result
      if (Date.now() >= deadline || opts.signal?.aborted) return result
      await Bun.sleep(opts.intervalMs ?? 1000)
    }
  }

  /** One pass over every workspace that needs the reconciler, after the scheduled wakes that are due. */
  async pass(): Promise<{ workspaces: number; ms: number; woken: number; results: Record<StepResult, number> }> {
    const started = performance.now()
    const woken = await this.wakeScheduled()
    const due = await dueWorkspaces(this.o.db, new Date(this.o.now()))
    const results: Record<StepResult, number> = { again: 0, settled: 0, poll: 0, backoff: 0, busy: 0, gone: 0 }
    const one = async (w: DueWorkspace) => {
      try {
        results[await this.steps(w, LANE_PLACE_MS)] += 1
      } catch (err) {
        this.o.logger.error('Reconciling a workspace failed', { event: 'runner_reconcile_failed', org_id: w.orgId, workspace_id: w.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500) })
      }
    }
    const lanes = this.onMachines(due.filter((w) => w.machineId !== null), one)
    await inTurn(due.filter((w) => w.machineId === null), this.o.concurrency ?? 8, one)
    await within(lanes, LANES_MS)
    for (const [resourceClass, n] of Object.entries(await runningByClass(this.o.db))) this.o.metrics.runnersRunning.set(n, { resource_class: resourceClass })
    for (const [state, n] of Object.entries(await workspacesByState(this.o.db))) this.o.metrics.runnersByState.set(n, { state })
    return { workspaces: due.length, ms: performance.now() - started, woken, results }
  }

  /**
   * LST-7: the workspaces on machines of organisations, each organisation in a lane of its own: a machine that says nothing holds up those of nobody else, nor those in
   * our cloud. An organisation whose lane of a pass before still goes on is left out.
   */
  private onMachines(due: readonly DueWorkspace[], one: (w: DueWorkspace) => Promise<void>): Promise<unknown> {
    for (const [orgId, theirs] of Map.groupBy(due, (w) => w.orgId)) {
      if (this.lanes.has(orgId)) continue
      this.lanes.set(orgId, inTurn(theirs, PLACES_OF_ONE, one).finally(() => this.lanes.delete(orgId)))
    }
    return Promise.all(this.lanes.values())
  }

  /**
   * Scheduled wakes (step 6): every stopped workspace whose `next_wake_at` has come is asked to run with reason
   * `scheduled` (`workspace.started`); the pass then starts it. `next_wake_at` is cleared when the runner is running
   * and set again by the runner's heartbeat (PLT-15). A wake refused for the running limit is tried again 5 minutes
   * later; workspaces whose owner left are not woken (an admin transfers them first), nor are those that are closed for
   * their owner by the rights at the Git host (CTL-5): their schedules start nothing.
   */
  async wakeScheduled(): Promise<number> {
    const requestRunning = this.o.requestRunning
    if (!requestRunning) return 0
    const at = new Date(this.o.now())
    for (const [id, until] of this.wakeDeferred) if (until <= at.getTime()) this.wakeDeferred.delete(id)
    let woken = 0
    for (const w of await dueWakes(this.o.db, at)) {
      if (this.wakeDeferred.has(w.id)) continue
      try {
        const outcome = await this.o.db.withOrg(
          w.orgId,
          async (tx) => {
            await lockWorkspace(tx, w.id)
            const ws = await getWorkspace(tx, w.id, { forUpdate: true })
            if (!ws || ws.state !== 'stopped' || ws.desiredState !== 'stopped' || !ws.nextWakeAt || ws.nextWakeAt.getTime() > at.getTime()) return 'skipped' as const
            const line = this.o.line?.()
            if (line && (line.isOn(w.orgId) || (await this.o.machines?.mayWait(tx, ws)))) {
              // While all are busy it waits in line, and its time stays: it is woken once.
              const answer = await line.ask(tx, ws, plainRequest(ws, 'scheduled', RECONCILER_ACTOR))
              return answer.state === 'started' && answer.isNew ? ('woken' as const) : ('skipped' as const)
            }
            if (!(await requestRunning(tx, ws, 'scheduled'))) return 'skipped' as const
            await this.o.auditSink.record(
              { action: 'workspace.started', orgId: w.orgId, actor: { type: 'system', id: RECONCILER_ACTOR.id }, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'scheduled', from_state: ws.state } },
              tx,
            )
            return 'woken' as const
          },
          { name: 'runners.scheduled_wake' },
        )
        if (outcome === 'woken') {
          woken++
          this.o.logger.info('A stopped workspace was woken for its scheduled wake', { event: 'workspace_scheduled_wake', org_id: w.orgId, workspace_id: w.id })
        }
      } catch (err) {
        const code = err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'error'
        // The organisation's running limit, the environment's (OPS-13), OPS-16's `cloud.runner.wake` switched off, or
        // the workspace or its organisation suspended (OPS-13) or without its key (CTL-9): tried again 5 minutes later.
        // MCH-9: or its machine is away, or has no room (409).
        const deferred = code === 'quota_exceeded' || (code === 'conflict' && isMachineProblem(err)) || code === 'capacity_full' || code === 'feature_disabled' || code === 'workspace_suspended' || code === 'org_suspended' || code === 'own_key_refused'
        if (deferred) this.wakeDeferred.set(w.id, at.getTime() + WAKE_DEFER_MS)
        this.o.logger.warn('A scheduled wake was not done', {
          event: 'workspace_scheduled_wake_refused',
          org_id: w.orgId,
          workspace_id: w.id,
          reason: code === 'quota_exceeded' ? 'running_limit' : code,
          retry_in_seconds: deferred ? WAKE_DEFER_MS / 1000 : this.o.config.runners.reconcileIntervalSeconds,
        })
      }
    }
    return woken
  }

  /**
   * Idle stop (step 8, idle.ts): every running workspace with no open connection, `busy: false`, no activity for
   * `idle_stop_minutes` and no scheduled wake that is due is asked to stop with reason `idle` (`workspace.stopped`). An
   * agent's workspace that has an old list of allowed hosts goes sooner (resting-agents.ts), and so does one that woke up
   * by itself and that nobody has used since (`idleMinutes`).
   * A workspace seen in use gets `last_active_at = now`. An activity source that fails counts as unknown (the
   * workspace keeps running).
   */
  async idleCheck(): Promise<IdleCheckResult> {
    const at = new Date(this.o.now())
    const source = this.o.activity ?? workspaceActivitySource()
    const result: IdleCheckResult = { checked: 0, verdicts: { active: 0, unknown: 0, wait: 0, idle: 0 }, stopped: [] }
    const active = new Map<string, string[]>()
    const idle: Array<{ orgId: string; id: string; lastActiveAt: Date | null }> = []
    const candidates = await runningWorkspaces(this.o.db)
    if (this.o.provider?.registers ?? true) {
      // PLT-15: the oldest heartbeat among running workspaces (from readiness when none came yet).
      let oldest = 0
      for (const w of candidates) if (!w.isElsewhere) oldest = Math.max(oldest, at.getTime() - (w.lastHeartbeatAt ?? w.readyAt ?? w.stateChangedAt).getTime())
      this.o.metrics.runnerHeartbeatAge.set(Math.round(oldest / 1000))
    }
    let next = 0
    const worker = async () => {
      for (;;) {
        const w = candidates[next++]
        if (!w) return
        let verdict: IdleVerdict
        try {
          const [openConnections, busy] = await Promise.all([source.openConnections(w.id, w.orgId), source.runnerBusy(w.id, w.orgId)])
          verdict = idleVerdict({ openConnections, busy, lastActiveAt: w.lastActiveAt, runningSince: w.stateChangedAt, idleStopMinutes: idleMinutes(w), nextWakeAt: w.nextWakeAt, now: at })
        } catch (err) {
          verdict = 'unknown'
          this.o.logger.warn('The workspace activity source failed; the workspace keeps running', { event: 'runner_activity_source_failed', workspace_id: w.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300) })
        }
        result.checked++
        result.verdicts[verdict]++
        if (verdict === 'active') active.set(w.orgId, [...(active.get(w.orgId) ?? []), w.id])
        else if (verdict === 'idle') idle.push({ orgId: w.orgId, id: w.id, lastActiveAt: w.lastActiveAt })
      }
    }
    await Promise.all(Array.from({ length: Math.min(this.o.concurrency ?? 8, Math.max(1, candidates.length)) }, worker))
    for (const [orgId, ids] of active) await this.o.db.withOrg(orgId, (tx) => markWorkspaceActive(tx, ids, at), { name: 'runners.mark_active' })
    for (const w of idle) {
      const stopped = await this.o.db.withOrg(
        w.orgId,
        async (tx) => {
          await lockWorkspace(tx, w.id)
          const ws = await getWorkspace(tx, w.id, { forUpdate: true })
          // Something changed since the check (a stop, or activity PLT-08 or PLT-15 recorded): leave it to the next one.
          if (!ws || ws.state !== 'running' || ws.desiredState !== 'running' || (ws.lastActiveAt?.getTime() ?? 0) !== (w.lastActiveAt?.getTime() ?? 0)) return false
          await setDesiredState(tx, ws.id, 'stopped', 'idle')
          await this.o.auditSink.record(
            { action: 'workspace.stopped', orgId: w.orgId, actor: { type: 'system', id: RECONCILER_ACTOR.id }, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'idle', from_state: ws.state } },
            tx,
          )
          await this.o.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: ws.id }, dedupeKey: `${RECONCILE_JOB}:${ws.id}:idle:${at.getTime()}` }, tx)
          return true
        },
        { name: 'runners.idle_stop' },
      )
      if (stopped) {
        result.stopped.push(w.id)
        this.o.logger.info('A workspace nobody used was asked to stop', { event: 'workspace_idle_stop', org_id: w.orgId, workspace_id: w.id })
      }
    }
    return result
  }

  /**
   * Orphan clean-up (step 6): runners the provider lists (`listManaged`) without an active runner instance, and the
   * extra resources (`listWorkspaceResources`: RUN-09's egress gateways) of workspaces with no active instance, are
   * removed once they have been orphans for RUNNER_ORPHAN_GRACE_SECONDS: since the instance stopped (of a stopped,
   * failed or deleted workspace: its last one), or since this process first saw them. A stopped workspace's stopped runner (its `provider_ref`, which the next wake replaces) is
   * not an orphan. Each removed runner writes `runner.orphan_removed`; volumes are never touched.
   */
  async sweepOrphans(): Promise<OrphanSweepResult> {
    const result: OrphanSweepResult = { runners: { seen: 0, orphans: 0, removed: 0 }, resources: { seen: 0, orphans: 0, removed: 0 } }
    const current = new Set<string>()
    // MCH-9: each machine that has a connection, with what was left there; one that fails keeps nobody else from it
    const { machines } = this.o
    const connected = machines ? await machines.connected() : []
    const there = async (machine: MachineOf) => {
      try {
        if (!(await machines!.answers(machine))) return
        await machines!.tidy(machine)
        await this.sweepOf(machines!.providerFor(machine), machine, result, current)
      } catch (err) {
        if (err instanceof RunnersAwayError) return
        this.o.logger.warn('The runners of a machine could not be looked through', { event: 'runner_orphan_sweep_failed', machine_id: machine.machineId, error_message: errorText(err) })
      }
    }
    // Ours do not wait for theirs (LST-7)
    const theirs = inTurn(connected, this.o.concurrency ?? 8, there)
    try {
      if (this.o.provider) await this.sweepOf(this.o.provider, null, result, current)
    } finally {
      await theirs
    }
    // Orphans that went away on their own (adopted, removed elsewhere) start their grace again if they come back.
    for (const key of [...this.orphanSeen.keys()]) if (!current.has(key)) this.orphanSeen.delete(key)
    return result
  }

  /** `machine`: the machine of an organisation that this provider is for. What it says of its runners counts only for workspaces that lie on it. */
  private async sweepOf(provider: RunnerProvider, machine: MachineOf | null, result: OrphanSweepResult, current: Set<string>): Promise<void> {
    const at = this.o.now()
    const graceMs = this.o.config.runners.orphanGraceSeconds * 1000
    const place = machine ? `${machine.machineId}/` : ''
    const managed = await provider.listManaged()
    const resources = provider.listWorkspaceResources && provider.deleteWorkspaceResources ? await provider.listWorkspaceResources() : []
    const facts = await orphanFacts(
      this.o.db,
      managed.map((m) => m.runnerInstanceId),
      [...managed.map((m) => m.workspaceId), ...resources],
    )
    if (machine) {
      for (const [id, w] of facts.workspaces) if (w.orgId !== machine.orgId || w.ownMachineId !== machine.machineId) facts.workspaces.delete(id)
      for (const [id, i] of facts.instances) if (!facts.workspaces.has(i.workspaceId)) facts.instances.delete(id)
    }
    result.runners.seen += managed.length
    result.resources.seen += resources.length
    const overdue = (what: string, since: number | null): boolean => {
      const key = `${place}${what}`
      current.add(key)
      const first = this.orphanSeen.get(key) ?? at
      this.orphanSeen.set(key, first)
      return at - Math.min(first, since ?? first) >= graceMs
    }
    for (const m of managed) {
      const inst = facts.instances.get(m.runnerInstanceId)
      const ws = facts.workspaces.get(m.workspaceId)
      if (inst && inst.stoppedAt === null && inst.workspaceId === m.workspaceId) continue
      if (ws && ws.state === 'stopped' && ws.providerRef === m.providerRef) continue
      result.runners.orphans++
      if (!overdue(`runner:${m.providerRef}`, inst?.stoppedAt?.getTime() ?? null)) continue
      try {
        await provider.delete(m.providerRef)
      } catch (err) {
        if (machine && err instanceof RunnersAwayError) throw err
        this.providerError({ id: m.workspaceId, ownMachineId: machine?.machineId ?? null }, 'delete', err)
        continue
      }
      this.orphanSeen.delete(`${place}runner:${m.providerRef}`)
      result.runners.removed++
      if (!machine) this.o.metrics.runnerOrphansRemoved.inc()
      const orgId = machine?.orgId ?? ws?.orgId ?? inst?.orgId ?? null
      this.o.logger.warn('A runner without an active runner instance was removed', { event: 'runner_orphan_removed', org_id: orgId, workspace_id: m.workspaceId, runner_instance_id: m.runnerInstanceId, provider: provider.name })
      await this.o.auditSink.record({
        action: 'runner.orphan_removed',
        orgId,
        actor: { type: 'system', id: RECONCILER_ACTOR.id },
        target: { type: 'workspace', id: m.workspaceId },
        outcome: 'success',
        details: { runner_instance_id: m.runnerInstanceId, provider: provider.name },
      })
    }
    for (const workspaceId of resources) {
      const ws = facts.workspaces.get(workspaceId)
      if (ws?.activeInstance) continue
      result.resources.orphans++
      // The stop is in the database, so a restart of this process does not start the grace again. Only of a workspace at
      // rest: one that is waking has its old stop too, and its new gateway must stay.
      const atRest = ws?.state === 'stopped' || ws?.state === 'failed' || ws?.state === 'deleted'
      if (!overdue(`resources:${workspaceId}`, atRest ? (ws.lastStoppedAt?.getTime() ?? null) : null)) continue
      try {
        await provider.deleteWorkspaceResources!(workspaceId)
      } catch (err) {
        if (machine && err instanceof RunnersAwayError) throw err
        this.providerError({ id: workspaceId, ownMachineId: machine?.machineId ?? null }, 'deleteWorkspaceResources', err)
        continue
      }
      this.orphanSeen.delete(`${place}resources:${workspaceId}`)
      result.resources.removed++
      this.o.logger.info("A workspace's egress resources were removed: it has no active runner", { event: 'runner_workspace_resources_removed', org_id: machine?.orgId ?? ws?.orgId ?? null, workspace_id: workspaceId, provider: provider.name })
    }
  }

  /** `isSilent`: its machine says nothing now, so nobody asks it. */
  private async step(orgId: string, workspaceId: string, isSilent = false): Promise<StepResult> {
    const at = new Date(this.o.now())
    return this.o.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await tryLockWorkspace(tx, workspaceId))) return 'busy'
        const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
        if (!ws || ws.state === 'deleted') return 'gone'
        // MCH-10: one that waited for a machine and never had one goes without a provider
        const isNowhere = ws.desiredState === 'deleted' && ws.providerRef === null && ws.volumeRef === null
        if (ws.ownMachineId ? !this.o.machines : !this.o.provider && !isNowhere) return 'settled'
        if (await this.keptOut(tx, ws)) return 'again'
        const starting = ws.state === 'starting' || ws.state === 'provisioning'
        const timedOut = at.getTime() - ws.stateChangedAt.getTime() >= (ws.threadOf ? THREAD_START_LIMIT_MS : this.startTimeoutFor(ws))
        if (starting && ws.desiredState === 'running' && ws.providerErrors > 0 && timedOut) return this.fail(tx, ws, 'provider_error', at)
        const seen = ws.ownMachineId ? (await this.o.machines!.presenceOf(tx, ws.ownMachineId)).presence : null
        const machine = seen === 'works' && isSilent ? 'away' : seen
        if (machine === 'removed') {
          const ended = await this.withoutMachine(tx, ws, at)
          if (ended) return ended
        }
        if (ws.retryAt && ws.retryAt.getTime() > at.getTime()) return 'backoff'
        try {
          if (machine === 'away' && nextStep(ws.state, ws.desiredState).kind === 'drive' && ws.state !== 'deleting') throw new ProviderCallError('status', new RunnersAwayError())
          return await this.drive(tx, ws, at)
        } catch (err) {
          if (!(err instanceof ProviderCallError)) throw err
          // MCH-9: nobody can say how it is there. What runs goes on, and what stops or starts is asked again with each pass.
          if (err.cause instanceof RunnersAwayError) return starting && ws.desiredState === 'running' && timedOut ? this.fail(tx, ws, 'machine_away', at) : 'backoff'
          const errors = ws.providerErrors + 1
          if (!ws.ownMachineId) this.o.metrics.runnerProviderErrors.inc({ method: err.method })
          this.o.logger.warn('A runner provider call failed', {
            event: 'runner_provider_error',
            method: err.method,
            org_id: orgId,
            workspace_id: ws.id,
            state: ws.state,
            errors,
            error_message: redactSecretsInText(err.cause instanceof Error ? err.cause.message : String(err.cause)).slice(0, 500),
          })
          if (starting && ws.threadOf) await setThreadMachine(tx, ws.id, { problem: hasNoRoom(err) ? 'no_room' : 'provider_error' })
          if (starting && ws.desiredState === 'running' && timedOut) return this.fail(tx, ws, 'provider_error', at)
          await recordProviderError(tx, ws.id, errors, new Date(at.getTime() + providerBackoffSeconds(errors) * 1000))
          return 'backoff'
        }
      },
      { name: 'runners.reconcile', silentMs: PROVIDER_SILENCE_MS },
    )
  }

  /**
   * MCH-10: a rule of a pool keeps the workspace out of our cloud, and it is about to start there. Every start is asked before (`requestRunning`, the line); this is
   * the last look, for a rule that came in between and for a way to start that nobody thought of. What runs already goes on until it stops.
   */
  private async keptOut(tx: OrgTx, ws: WorkspaceRow): Promise<boolean> {
    if (!this.o.machines || ws.ownMachineId || ws.desiredState !== 'running' || ws.state === 'running' || ws.state === 'stopping') return false
    try {
      await this.o.machines.mayLieInCloud(tx, ws)
      return false
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      await setDesiredState(tx, ws.id, 'stopped', 'only_on_machines')
      await this.o.auditSink.record(
        { action: 'workspace.stopped', orgId: ws.orgId, actor: { type: 'system', id: RECONCILER_ACTOR.id }, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'only_on_machines', from_state: ws.state } },
        tx,
      )
      this.o.logger.warn('A workspace that a rule keeps on machines of its organisation did not start in our cloud', { event: 'workspace_kept_out_of_cloud', org_id: ws.orgId, workspace_id: ws.id, from: ws.state })
      return true
    }
  }

  /** Its machine was removed: what should run cannot, and what is there is its owner's. Null: the state has nothing to do with the machine. */
  private async withoutMachine(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult | null> {
    if (ws.desiredState === 'deleted' || nextStep(ws.state, ws.desiredState).kind === 'none') return null
    if (ws.state === 'stopped' || ws.state === 'failed') {
      await setDesiredState(tx, ws.id, 'stopped', 'machine_removed')
      return 'settled'
    }
    if (ws.desiredState === 'running' || ws.state === 'provisioning') return this.fail(tx, ws, 'machine_removed', at)
    if (ws.state !== 'stopping') return null
    const inst = await activeInstance(tx, ws.id)
    const reason = ws.stateReason ?? 'api_stop'
    if (inst) await stopInstance(tx, inst.id, reason, at)
    await this.move(tx, ws, 'stopped', reason, at, { providerRef: null })
    return 'settled'
  }

  private log(ws: WorkspaceRow, to: string, reason: string | null): void {
    this.o.logger.info('Workspace state changed', { event: 'workspace_state_changed', org_id: ws.orgId, workspace_id: ws.id, from: ws.state, to, reason })
  }

  private async move(tx: OrgTx, ws: WorkspaceRow, to: Parameters<typeof transition>[2], reason: string | null, at: Date, extra: Parameters<typeof transition>[6] = {}): Promise<WorkspaceRow> {
    const next = await transition(tx, ws, to, reason, RECONCILER_ACTOR, at, extra)
    // Work that asked for it again after it was told to stop goes on once it runs.
    if (to === 'stopped' || to === 'failed' || to === 'deleted') await this.o.line?.().freed(tx, ws, to === 'failed' ? at : ws.stateChangedAt)
    this.log(ws, to, reason)
    return next
  }

  private async drive(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const next = nextStep(ws.state, ws.desiredState, ws.threadOf !== null && !ws.volumeRef)
    if (next.kind === 'none') return 'settled'
    if (next.kind === 'transition') {
      switch (next.to) {
        case 'deleting':
          await this.move(tx, ws, 'deleting', ws.desiredReason ?? 'api_delete', at)
          return 'again'
        case 'pending':
          await threadBegins(tx, ws.id, at)
          await this.move(tx, ws, 'pending', ws.desiredReason ?? 'api_start', at)
          return 'again'
        case 'provisioning':
          ws = await this.sized(tx, ws)
          await this.chooseDisk(tx, ws)
          await this.move(tx, ws, 'provisioning', ws.desiredReason ?? 'created', at)
          return 'again'
        case 'stopped':
          await this.move(tx, ws, 'stopped', ws.desiredReason ?? 'api_stop', at)
          return 'settled'
        case 'stopping':
          await this.move(tx, ws, 'stopping', ws.desiredReason ?? 'api_stop', at)
          return 'again'
        case 'starting': {
          ws = await this.sized(tx, ws)
          // A reserved Cowork workspace starts from stopped with no volume. Its first
          // driveStarting ensures the volume, and needs the same key as provision().
          if (!ws.volumeRef && !ws.providerRef) {
            await this.o.keys.createWorkspaceKey(ws.orgId, ws.id)
            await this.chooseDisk(tx, ws)
          }
          const image = await this.imageFor(tx, ws)
          await insertInstance(tx, { id: Bun.randomUUIDv7(), workspaceId: ws.id, resourceClass: ws.resourceClass, image, at })
          await this.move(tx, ws, 'starting', ws.desiredReason ?? 'api_start', at, { image })
          return 'again'
        }
        default:
          throw new Error(`reconciler: no rule to enter ${next.to}`)
      }
    }
    switch (ws.state) {
      case 'provisioning':
        return this.provision(tx, ws, at)
      case 'starting':
        return this.driveStarting(tx, ws, at)
      case 'running':
        return this.checkRunning(tx, ws, at)
      case 'stopping':
        return this.driveStopping(tx, ws, at)
      case 'deleting':
        return this.driveDeleting(tx, ws, at)
      default:
        return 'settled'
    }
  }

  /** CTL-6: a set of rules that came after somebody chose the size may allow a smaller one only. From then on the workspace has that one. */
  private async sized(tx: OrgTx, ws: WorkspaceRow): Promise<WorkspaceRow> {
    const smaller = await smallerAtStart(tx, ws)
    if (!smaller) return ws
    await updateWorkspace(tx, ws.id, { resourceClass: smaller.size })
    await this.o.auditSink.record(
      {
        action: 'workspace.updated', orgId: ws.orgId, actor: RECONCILER_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success',
        details: { fields: ['resource_class'], resource_class: smaller.size, was: ws.resourceClass, rule_set_ids: smaller.setIds.slice(0, 20) },
      },
      tx,
    )
    return { ...ws, resourceClass: smaller.size }
  }

  /** The step before a workspace gets its volume: with what its disk begins. A choice that fails costs time later, never the start. */
  private async chooseDisk(tx: OrgTx, ws: WorkspaceRow): Promise<void> {
    if (!this.o.chooseDisk || ws.volumeRef) return
    await tx.named('runners.disk_choice_begin')`savepoint disk_choice`
    try {
      const buildId = await this.o.chooseDisk(tx, ws)
      await setDiskStart(tx, ws.id, buildId)
      if (buildId) this.o.logger.info('The disk of a new workspace begins as the one of a build', { event: 'workspace_disk_chosen', org_id: ws.orgId, workspace_id: ws.id, build_id: buildId })
      await tx.named('runners.disk_choice_end')`release savepoint disk_choice`
    } catch (err) {
      await tx.named('runners.disk_choice_undo')`rollback to savepoint disk_choice`
      this.o.logger.warn('The build that a workspace begins with could not be chosen: its disk begins empty', { event: 'workspace_disk_choice_failed', org_id: ws.orgId, workspace_id: ws.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300) })
    }
  }

  /** The workspace's volume. Null: none could be made of the copy, so the next step makes an empty one. */
  private async volume(tx: OrgTx, ws: WorkspaceRow, spec: RunnerSpec): Promise<string | null> {
    const provider = this.of(ws)
    try {
      return (await call('ensureVolume', () => provider.ensureVolume(spec))).volumeRef
    } catch (err) {
      if (!spec.volume.from || !(err instanceof ProviderCallError)) throw err
      const isGone = err.cause instanceof VolumeCopyError && err.cause.code === 'copy_missing'
      if (!isGone && ws.providerErrors + 1 < DISK_START_TRIES) throw err
      // What the host may have made of the copy meanwhile belongs to the machine of the build: a runner that begins empty would refuse it.
      if (!isGone && provider.volumeRefOf) await call('deleteVolume', () => provider.deleteVolume(provider.volumeRefOf!(ws.id)))
      await setDiskStart(tx, ws.id, null)
      this.o.logger.warn('No volume could be made of the copy of a build: the disk begins empty', {
        event: 'workspace_disk_start_lost', org_id: ws.orgId, workspace_id: ws.id, copy: spec.volume.from.copyRef, reason: isGone ? 'copy_missing' : 'provider_error',
        error_message: redactSecretsInText(err.cause instanceof Error ? err.cause.message : String(err.cause)).slice(0, 300),
      })
      return null
    }
  }

  /** provisioning: the volume and the workspace's protector key (PLT-09), then the first runner instance. */
  private async provision(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const id = Bun.randomUUIDv7()
    const disk = ws.threadOf ? await diskFor(tx, this.o.queue, ws, at) : null
    if (disk?.state === 'waiting') return 'settled'
    if (disk?.state === 'again') return 'again'
    if (disk?.state === 'failed') return this.fail(tx, ws, 'provider_error', at, { problem: disk.problem })
    const image = await this.imageFor(tx, ws)
    const spec = runnerSpec(this.o.config, this.of(ws), ws, { id, image }, await runnerEnvContext(tx, ws, id, this.o.logger), disk?.copyRef)
    let volumeRef: string | null
    if (disk) {
      try {
        volumeRef = (await call('ensureVolume', () => this.of(ws).ensureVolume(spec))).volumeRef
      } catch (err) {
        if (!copyIsLost(err)) throw err
        // Somebody removed it at the host. The next step takes another one.
        await setThreadMachine(tx, ws.id, { copyId: null })
        await recordProviderError(tx, ws.id, ws.providerErrors + 1, new Date(at.getTime() + providerBackoffSeconds(ws.providerErrors + 1) * 1000))
        return 'backoff'
      }
      await setThreadMachine(tx, ws.id, { diskAt: at, problem: null })
    } else volumeRef = await this.volume(tx, ws, spec)
    if (volumeRef === null) return 'again'
    await this.o.keys.createWorkspaceKey(ws.orgId, ws.id)
    await insertInstance(tx, { id, workspaceId: ws.id, resourceClass: ws.resourceClass, image, at })
    await this.move(tx, ws, 'starting', 'provisioned', at, { volumeRef, image })
    return 'again'
  }

  private async ready(tx: OrgTx, ws: WorkspaceRow, inst: InstanceRow, providerRef: string, status: RunnerStatus): Promise<boolean> {
    const registers = this.of(ws).registers ?? true
    for (const [name, check] of this.o.readiness.entries()) {
      try {
        if (!(await check({ orgId: ws.orgId, workspaceId: ws.id, runnerInstanceId: inst.id, providerRef, status, tx, registers }))) return false
      } catch (err) {
        this.o.logger.warn('A runner readiness check threw', { event: 'runner_readiness_check_failed', check: name, workspace_id: ws.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300) })
        return false
      }
    }
    return true
  }

  /** starting: create (or adopt, or wake) the instance's runner, start it, then wait for every readiness check. */
  private async driveStarting(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    if (!inst) {
      await insertInstance(tx, { id: Bun.randomUUIDv7(), workspaceId: ws.id, resourceClass: ws.resourceClass, image: await this.imageFor(tx, ws), at })
      return 'again'
    }
    if (!inst.providerRef) {
      const managed = await call('listManaged', () => this.of(ws).listManaged())
      const adopted = managed.find((m) => m.runnerInstanceId === inst.id && m.workspaceId === ws.id)
      const strangers = adopted ? [] : managed.filter((m) => m.workspaceId === ws.id && m.runnerInstanceId !== inst.id && m.providerRef !== ws.providerRef)
      if (strangers.length > 0 && !(await this.withoutStrangers(ws, strangers, at))) return 'poll'
      let providerRef: string
      let started = false
      if (adopted) {
        providerRef = adopted.providerRef
        this.o.logger.info('Runner adopted after a restart', { event: 'runner_adopted', workspace_id: ws.id, runner_instance_id: inst.id })
      } else {
        const spec = runnerSpec(this.o.config, this.of(ws), ws, inst, await runnerEnvContext(tx, ws, inst.id, this.o.logger))
        // PLT-15: the spec's bootstrap token works once it is stored, in a transaction of its own (this step still
        // holds the workspace row), so the runner can register as soon as it starts.
        await issueBootstrapCredential(this.o.db, ws.orgId, { workspaceId: ws.id, runnerInstanceId: inst.id, token: spec.bootstrapToken, at })
        if (ws.providerRef) {
          providerRef = (await call('wake', () => this.of(ws).wake(ws.providerRef as string, spec))).providerRef
          started = true
        } else {
          if (!ws.threadOf) {
            const volumeRef = await this.volume(tx, ws, spec)
            if (volumeRef === null) return 'again'
            if (volumeRef !== ws.volumeRef) await setRefs(tx, ws.id, { volumeRef })
          }
          providerRef = (await call('create', () => this.of(ws).create(spec))).providerRef
        }
      }
      // Saved before `start`, so a failed start (or a crash now) never leads to a second create for this instance.
      await setInstanceStarted(tx, inst.id, providerRef, at)
      await setRefs(tx, ws.id, { providerRef })
      if (!started) await call('start', () => this.of(ws).start(providerRef))
      return 'again'
    }
    const providerRef = inst.providerRef
    const status = await call('status', () => this.of(ws).status(providerRef))
    if (status.phase === 'running' && (await this.ready(tx, ws, inst, providerRef, status))) {
      await setInstanceReady(tx, inst.id, at)
      const seconds = (at.getTime() - inst.createdAt.getTime()) / 1000
      if (ws.ownMachineId) this.o.logger.info('A runner started on a machine of its organisation', { event: 'own_machine_runner_started', workspace_id: ws.id, machine_id: ws.ownMachineId, seconds })
      else if (ws.stateReason === 'provisioned') this.o.metrics.runnerStartSeconds.observe(undefined, seconds)
      else this.o.metrics.runnerWakeSeconds.observe(undefined, seconds)
      if (ws.threadOf) await setThreadMachine(tx, ws.id, { problem: null, readyAt: (await threadMachine(tx, ws.id))?.readyAt ?? at })
      await this.move(tx, ws, 'running', 'ready', at, { nextWakeAt: null })
      try {
        await this.of(ws).onRunning?.(providerRef)
      } catch (err) {
        this.providerError(ws, 'onRunning', err, 'The provider failed after the runner became running')
      }
      return 'settled'
    }
    if (ws.threadOf && status.exitCode === NOT_A_COPY_EXIT) return this.fail(tx, ws, 'start_timeout', at, { problem: 'runner_outdated' })
    // The machine of a build that ended before it was ready: the build takes a fresh one at once, instead of after the limit. One that
    // ended with 75 only found the platform away for a moment, which the limit is for.
    if (ws.kind === 'environment_build' && status.phase === 'failed' && status.exitCode !== TRY_LATER_EXIT) return this.fail(tx, ws, 'crash_loop', at)
    // One that was killed on its way or found the platform away has ended, and with it the token that it registers with once: only a new one goes on. It
    // starts at once, as for a running one: whoever wrote from outside waits for it, and nobody stands by to press Start. What ended by itself for
    // another reason (wrong settings) would do so again, except at the machine of a thread, which nobody can start
    const isWorthAnother = status.exitCode === TRY_LATER_EXIT || (status.exitCode ?? 0) > KILLED_FROM
    if (status.phase === 'failed' && (ws.threadOf || (isWorthAnother && ws.kind !== 'environment_build'))) return this.crashed(tx, ws, inst, status, at)
    // A provider that had no room for a thread's machine took none of its time.
    const since = ws.threadOf && inst.startedAt ? inst.startedAt : ws.stateChangedAt
    if (at.getTime() - since.getTime() >= this.startTimeoutFor(ws)) return this.fail(tx, ws, 'start_timeout', at)
    if (status.phase === 'created' || status.phase === 'stopped') await call('start', () => this.of(ws).start(providerRef))
    return 'poll'
  }

  /**
   * Another runner of this workspace that the provider has and the database does not name, as after a restore of the database to an earlier moment
   * (docs/runbooks/restore-database.md): the workspace was started again in the time that is lost. It can no longer speak with us, and as long as it
   * runs it holds the disk, so that the new one could only give up. It ends as at every stop, with the time to write down what it has, and goes.
   * False while one still ends.
   */
  private async withoutStrangers(ws: WorkspaceRow, strangers: readonly ManagedRunner[], at: Date): Promise<boolean> {
    const provider = this.of(ws)
    const isOverdue = at.getTime() - ws.stateChangedAt.getTime() >= STOP_FORCE_MS
    let isFree = true
    for (const { providerRef, runnerInstanceId } of strangers) {
      if (!isOverdue && (await call('status', () => provider.status(providerRef))).phase === 'running') {
        this.stopBehind(ws, providerRef)
        isFree = false
        continue
      }
      await call('delete', () => provider.delete(providerRef))
      if (!ws.ownMachineId) this.o.metrics.runnerOrphansRemoved.inc()
      this.o.logger.warn('A runner that the database does not know had the disk of a workspace that starts, and was removed', { event: 'runner_orphan_removed', org_id: ws.orgId, workspace_id: ws.id, runner_instance_id: runnerInstanceId, provider: provider.name })
      await this.o.auditSink.record({
        action: 'runner.orphan_removed',
        orgId: ws.orgId,
        actor: { type: 'system', id: RECONCILER_ACTOR.id },
        target: { type: 'workspace', id: ws.id },
        outcome: 'success',
        details: { runner_instance_id: runnerInstanceId, provider: provider.name },
      })
    }
    return isFree
  }

  /** Stops a runner with the time to end its work, once, and waits for it nowhere. */
  private stopBehind(ws: WorkspaceRow, ref: string): void {
    if (this.stopsInFlight.has(ref)) return
    const graceSeconds = this.o.config.runners.stopGraceSeconds
    const running = this.of(ws)
      .stop(ref, { graceSeconds })
      .catch((err: unknown) => this.providerError(ws, 'stop', err))
      .finally(() => this.stopsInFlight.delete(ref))
    this.stopsInFlight.set(ref, running)
  }

  /** running: a runner whose provider status is not running crashed; restart it as a new instance, or give up. */
  private async checkRunning(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? null
    const status: RunnerStatus = ref ? await call('status', () => this.of(ws).status(ref)) : { phase: 'absent' }
    if (status.phase === 'running') return 'settled'
    return this.crashed(tx, ws, inst, status, at)
  }

  /** The runner stopped by itself: a new instance on the same disk, or `failed` after too many of them. */
  private async crashed(tx: OrgTx, ws: WorkspaceRow, inst: InstanceRow | null, status: RunnerStatus, at: Date): Promise<StepResult> {
    const restarts = await countCrashRestarts(tx, ws.id, new Date(at.getTime() - CRASH_WINDOW_MS))
    if (inst) await stopInstance(tx, inst.id, 'crash', at, status.exitCode ?? null)
    this.o.logger.warn('A runner stopped while its workspace should run', { event: 'runner_crashed', org_id: ws.orgId, workspace_id: ws.id, runner_instance_id: inst?.id ?? null, phase: status.phase, exit_code: status.exitCode ?? null, restarts_in_window: restarts })
    if (afterCrash(restarts, this.o.config.runners.maxRestarts) === 'crash_loop') return this.fail(tx, ws, 'crash_loop', at, { restarts })
    ws = await this.sized(tx, ws)
    const image = await this.imageFor(tx, ws)
    await insertInstance(tx, { id: Bun.randomUUIDv7(), workspaceId: ws.id, resourceClass: ws.resourceClass, image, at })
    await this.move(tx, ws, 'starting', 'crash_restart', at, { restartCount: ws.restartCount + 1, image })
    if (!ws.ownMachineId) this.o.metrics.runnerRestarts.inc()
    return 'again'
  }

  /** stopping: the stop runs in the background (with the grace time); a stop not done after 5 minutes is forced. */
  private async driveStopping(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? ws.providerRef
    const reason = ws.stateReason ?? 'api_stop'
    if (!ref) {
      if (inst) await stopInstance(tx, inst.id, reason, at)
      await this.move(tx, ws, 'stopped', reason, at)
      return 'settled'
    }
    this.stopBehind(ws, ref)
    const status = await call('status', () => this.of(ws).status(ref))
    if (status.phase === 'stopped' || status.phase === 'absent' || status.phase === 'failed') {
      if (inst) await stopInstance(tx, inst.id, reason, at, status.exitCode ?? null)
      await this.move(tx, ws, 'stopped', reason, at)
      return 'settled'
    }
    if (at.getTime() - ws.stateChangedAt.getTime() >= STOP_FORCE_MS) {
      await call('delete', () => this.remove(tx, ws, ref))
      this.o.logger.warn('A runner did not stop in 5 minutes and was removed (the volume stays)', { event: 'runner_stop_forced', org_id: ws.orgId, workspace_id: ws.id, runner_instance_id: inst?.id ?? null })
      if (inst) await stopInstance(tx, inst.id, 'stop_forced', at)
      await this.move(tx, ws, 'stopped', reason, at, { providerRef: null })
      return 'settled'
    }
    return 'poll'
  }

  /** deleting: the runner goes at once; the volume after WORKSPACE_VOLUME_RETENTION_DAYS (`runner.volume_delete`), a thread's with its machine. */
  private async driveDeleting(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? ws.providerRef
    if (ref) await call('delete', () => this.remove(tx, ws, ref))
    // One whose runner was never made may have its gateway already: no runner goes that takes it along
    else if (ws.volumeRef) await call('deleteWorkspaceResources', () => this.removeResources(tx, ws))
    if (inst) await stopInstance(tx, inst.id, 'deleted', at)
    await this.move(tx, ws, 'deleted', ws.stateReason ?? 'api_delete', at, { deletedAt: at, providerRef: null })
    await this.o.queue.enqueue(
      {
        kind: VOLUME_DELETE_JOB,
        // Each deletion has a job of its own: a workspace may be restored and deleted again before the first one runs
        payload: { workspace_id: ws.id, deleted_at: at.toISOString() },
        // The disk of a build's machine is copied by then, or worth nothing, that of the code index held clones, and what a thread's was for is on its branch: nobody asks for them back
        runAt: new Date(at.getTime() + (ws.kind === 'environment_build' || ws.kind === 'code_index' || ws.threadOf ? 0 : this.o.config.runners.volumeRetentionDays * 86_400_000)),
        dedupeKey: `${VOLUME_DELETE_JOB}:${ws.id}:${at.getTime()}`,
      },
      tx,
    )
    // Its threads have no workspace any more: their machines go now, not at the next look.
    if (ws.kind === 'interactive') await this.o.queue.enqueue({ kind: THREADS_JOB, payload: { workspace_id: ws.id }, dedupeKey: `${THREADS_JOB}:${ws.id}:${at.getTime()}` }, tx)
    return 'settled'
  }

  /** End `failed`: the runner is removed (the volume stays), `desired_state` becomes stopped until Start is pressed. */
  private async fail(tx: OrgTx, ws: WorkspaceRow, reason: WorkspaceFailureReason, at: Date, more: { restarts?: number; problem?: ThreadMachineProblem } = {}): Promise<StepResult> {
    const restarts = more.restarts ?? ws.restartCount
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? ws.providerRef
    let removed = ref === null
    if (ref) {
      try {
        await this.remove(tx, ws, ref)
        removed = true
      } catch (err) {
        this.providerError(ws, 'delete', err)
      }
    }
    if (inst) await stopInstance(tx, inst.id, reason, at)
    if (ws.threadOf) {
      const was = (await threadMachine(tx, ws.id))?.problem
      const why = reason === 'crash_loop' || reason === 'start_timeout' ? reason : was === 'no_room' ? was : 'provider_error'
      await setThreadMachine(tx, ws.id, { problem: more.problem ?? why })
    }
    await this.move(tx, ws, 'failed', reason, at, { desiredState: 'stopped', ...(removed ? { providerRef: null } : {}) })
    if (!ws.ownMachineId) this.o.metrics.runnerFailures.inc({ reason })
    this.o.logger.warn('A workspace ended failed', { event: 'runner_failed', org_id: ws.orgId, workspace_id: ws.id, reason, restarts })
    await this.o.auditSink.record(
      {
        action: 'runner.failed',
        orgId: ws.orgId,
        actor: { type: 'system', id: RECONCILER_ACTOR.id },
        target: { type: 'workspace', id: ws.id },
        outcome: 'failure',
        details: { reason, restarts, ...(inst ? { runner_instance_id: inst.id } : {}) },
      },
      tx,
    )
    // Whoever looks after environments hears of the build, not of its machine, and a thread says itself that its machine did not start
    if (this.o.onFailed && ws.kind !== 'environment_build' && ws.kind !== 'code_index' && !ws.threadOf) await this.o.onFailed(tx, ws, reason, at)
    return 'settled'
  }
}
