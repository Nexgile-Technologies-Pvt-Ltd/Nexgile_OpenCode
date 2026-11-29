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
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { WorkspaceFailureReason } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { KeyServices } from '../keys/index.ts'
import { runnerEnvContext, runnerSpec } from './env.ts'
import { afterCrash, CRASH_WINDOW_MS, nextStep, providerBackoffSeconds, STOP_FORCE_MS } from './lifecycle.ts'
import type { RunnerProvider, RunnerStatus } from './provider.ts'
import type { ReadinessChecks } from './readiness.ts'
import {
  activeInstance,
  countEvents,
  dueWorkspaces,
  getWorkspace,
  insertInstance,
  recordProviderError,
  runningByClass,
  setInstanceReady,
  setInstanceStarted,
  setRefs,
  stopInstance,
  transition,
  tryLockWorkspace,
  type Actor,
  type InstanceRow,
  type WorkspaceRow,
} from './store.ts'

export const RECONCILE_JOB = 'runner.reconcile'
export const RECONCILE_ALL_JOB = 'runner.reconcile_all'
export const VOLUME_DELETE_JOB = 'runner.volume_delete'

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

export type RunnerMetrics = Pick<HttpMetrics, 'runnersRunning' | 'runnerStartSeconds' | 'runnerWakeSeconds' | 'runnerFailures' | 'runnerRestarts' | 'runnerProviderErrors'>

export interface ReconcilerOptions {
  db: Db
  provider: RunnerProvider
  config: PlatformConfig
  logger: Logger
  metrics: RunnerMetrics
  auditSink: AuditSink
  keys: Pick<KeyServices, 'createWorkspaceKey'>
  readiness: ReadinessChecks
  queue: JobQueue
  now: () => number
  /** The image of a new runner instance; RUNNER_IMAGE by default. */
  imageFor?: (ws: WorkspaceRow) => Promise<string>
  /** Workspaces one pass reconciles at once (default 8). */
  concurrency?: number
}

/** Steps one `reconcileOne` takes at most (pending → provisioning → starting → create → start → running is 5). */
const MAX_STEPS = 12

export class Reconciler {
  private readonly stopsInFlight = new Map<string, Promise<void>>()
  private readonly imageFor: (ws: WorkspaceRow) => Promise<string>

  constructor(private readonly o: ReconcilerOptions) {
    this.imageFor = o.imageFor ?? (async () => o.config.runners.image)
  }

  private get startTimeoutMs(): number {
    return this.o.config.runners.startTimeoutSeconds * 1000
  }

  /** Take steps on one workspace until it settles, waits or another reconciler holds it. */
  async reconcileOne(orgId: string, workspaceId: string): Promise<StepResult> {
    let result: StepResult = 'again'
    for (let i = 0; i < MAX_STEPS && result === 'again'; i++) result = await this.step(orgId, workspaceId)
    return result === 'again' ? 'poll' : result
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

  /** One pass over every workspace that needs the reconciler. */
  async pass(): Promise<{ workspaces: number; ms: number; results: Record<StepResult, number> }> {
    const started = performance.now()
    const due = await dueWorkspaces(this.o.db, new Date(this.o.now()))
    const results: Record<StepResult, number> = { again: 0, settled: 0, poll: 0, backoff: 0, busy: 0, gone: 0 }
    let next = 0
    const worker = async () => {
      for (;;) {
        const i = next++
        if (i >= due.length) return
        const w = due[i]!
        try {
          results[await this.reconcileOne(w.orgId, w.id)] += 1
        } catch (err) {
          this.o.logger.error('Reconciling a workspace failed', { event: 'runner_reconcile_failed', org_id: w.orgId, workspace_id: w.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500) })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(this.o.concurrency ?? 8, Math.max(1, due.length)) }, worker))
    for (const [resourceClass, n] of Object.entries(await runningByClass(this.o.db))) this.o.metrics.runnersRunning.set(n, { resource_class: resourceClass })
    return { workspaces: due.length, ms: performance.now() - started, results }
  }

  private async step(orgId: string, workspaceId: string): Promise<StepResult> {
    const at = new Date(this.o.now())
    return this.o.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await tryLockWorkspace(tx, workspaceId))) return 'busy'
        const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
        if (!ws || ws.state === 'deleted') return 'gone'
        const starting = ws.state === 'starting' || ws.state === 'provisioning'
        const timedOut = at.getTime() - ws.stateChangedAt.getTime() >= this.startTimeoutMs
        if (starting && ws.desiredState === 'running' && ws.providerErrors > 0 && timedOut) return this.fail(tx, ws, 'provider_error', at)
        if (ws.retryAt && ws.retryAt.getTime() > at.getTime()) return 'backoff'
        try {
          return await this.drive(tx, ws, at)
        } catch (err) {
          if (!(err instanceof ProviderCallError)) throw err
          const errors = ws.providerErrors + 1
          this.o.metrics.runnerProviderErrors.inc({ method: err.method })
          this.o.logger.warn('A runner provider call failed', {
            event: 'runner_provider_error',
            method: err.method,
            org_id: orgId,
            workspace_id: ws.id,
            state: ws.state,
            errors,
            error_message: redactSecretsInText(err.cause instanceof Error ? err.cause.message : String(err.cause)).slice(0, 500),
          })
          if (starting && ws.desiredState === 'running' && timedOut) return this.fail(tx, ws, 'provider_error', at)
          await recordProviderError(tx, ws.id, errors, new Date(at.getTime() + providerBackoffSeconds(errors) * 1000))
          return 'backoff'
        }
      },
      { name: 'runners.reconcile' },
    )
  }

  private log(ws: WorkspaceRow, to: string, reason: string | null): void {
    this.o.logger.info('Workspace state changed', { event: 'workspace_state_changed', org_id: ws.orgId, workspace_id: ws.id, from: ws.state, to, reason })
  }

  private async move(tx: OrgTx, ws: WorkspaceRow, to: Parameters<typeof transition>[2], reason: string | null, at: Date, extra: Parameters<typeof transition>[6] = {}): Promise<WorkspaceRow> {
    const next = await transition(tx, ws, to, reason, RECONCILER_ACTOR, at, extra)
    this.log(ws, to, reason)
    return next
  }

  private async drive(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const next = nextStep(ws.state, ws.desiredState)
    if (next.kind === 'none') return 'settled'
    if (next.kind === 'transition') {
      switch (next.to) {
        case 'deleting':
          await this.move(tx, ws, 'deleting', ws.desiredReason ?? 'api_delete', at)
          return 'again'
        case 'provisioning':
          await this.move(tx, ws, 'provisioning', ws.desiredReason ?? 'created', at)
          return 'again'
        case 'stopped':
          await this.move(tx, ws, 'stopped', ws.desiredReason ?? 'api_stop', at)
          return 'settled'
        case 'stopping':
          await this.move(tx, ws, 'stopping', ws.desiredReason ?? 'api_stop', at)
          return 'again'
        case 'starting': {
          const image = await this.imageFor(ws)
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

  /** provisioning: the volume and the workspace's protector key (PLT-09), then the first runner instance. */
  private async provision(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const id = Bun.randomUUIDv7()
    const image = await this.imageFor(ws)
    const spec = runnerSpec(this.o.config, this.o.provider, ws, { id, image }, await runnerEnvContext(tx, ws, id, this.o.logger))
    const { volumeRef } = await call('ensureVolume', () => this.o.provider.ensureVolume(spec))
    await this.o.keys.createWorkspaceKey(ws.orgId, ws.id)
    await insertInstance(tx, { id, workspaceId: ws.id, resourceClass: ws.resourceClass, image, at })
    await this.move(tx, ws, 'starting', 'provisioned', at, { volumeRef, image })
    return 'again'
  }

  private async ready(ws: WorkspaceRow, inst: InstanceRow, providerRef: string, status: RunnerStatus): Promise<boolean> {
    for (const [name, check] of this.o.readiness.entries()) {
      try {
        if (!(await check({ orgId: ws.orgId, workspaceId: ws.id, runnerInstanceId: inst.id, providerRef, status }))) return false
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
      await insertInstance(tx, { id: Bun.randomUUIDv7(), workspaceId: ws.id, resourceClass: ws.resourceClass, image: await this.imageFor(ws), at })
      return 'again'
    }
    if (!inst.providerRef) {
      const managed = await call('listManaged', () => this.o.provider.listManaged())
      const adopted = managed.find((m) => m.runnerInstanceId === inst.id && m.workspaceId === ws.id)
      let providerRef: string
      let started = false
      if (adopted) {
        providerRef = adopted.providerRef
        this.o.logger.info('Runner adopted after a restart', { event: 'runner_adopted', workspace_id: ws.id, runner_instance_id: inst.id })
      } else {
        const spec = runnerSpec(this.o.config, this.o.provider, ws, inst, await runnerEnvContext(tx, ws, inst.id, this.o.logger))
        if (ws.providerRef) {
          providerRef = (await call('wake', () => this.o.provider.wake(ws.providerRef as string, spec))).providerRef
          started = true
        } else {
          const { volumeRef } = await call('ensureVolume', () => this.o.provider.ensureVolume(spec))
          if (volumeRef !== ws.volumeRef) await setRefs(tx, ws.id, { volumeRef })
          providerRef = (await call('create', () => this.o.provider.create(spec))).providerRef
        }
      }
      // Saved before `start`, so a failed start (or a crash now) never leads to a second create for this instance.
      await setInstanceStarted(tx, inst.id, providerRef, at)
      await setRefs(tx, ws.id, { providerRef })
      if (!started) await call('start', () => this.o.provider.start(providerRef))
      return 'again'
    }
    const providerRef = inst.providerRef
    const status = await call('status', () => this.o.provider.status(providerRef))
    if (status.phase === 'running' && (await this.ready(ws, inst, providerRef, status))) {
      await setInstanceReady(tx, inst.id, at)
      const seconds = (at.getTime() - inst.createdAt.getTime()) / 1000
      if (ws.stateReason === 'provisioned') this.o.metrics.runnerStartSeconds.observe(undefined, seconds)
      else this.o.metrics.runnerWakeSeconds.observe(undefined, seconds)
      await this.move(tx, ws, 'running', 'ready', at, { nextWakeAt: null })
      if (this.o.provider.onRunning) {
        try {
          await this.o.provider.onRunning(providerRef)
        } catch (err) {
          this.o.logger.warn('The provider failed after the runner became running', { event: 'runner_provider_error', method: 'onRunning', workspace_id: ws.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500) })
        }
      }
      return 'settled'
    }
    if (at.getTime() - ws.stateChangedAt.getTime() >= this.startTimeoutMs) return this.fail(tx, ws, 'start_timeout', at)
    if (status.phase === 'created' || status.phase === 'stopped') await call('start', () => this.o.provider.start(providerRef))
    return 'poll'
  }

  /** running: a runner whose provider status is not running crashed; restart it as a new instance, or give up. */
  private async checkRunning(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? null
    const status: RunnerStatus = ref ? await call('status', () => this.o.provider.status(ref)) : { phase: 'absent' }
    if (status.phase === 'running') return 'settled'
    const restarts = await countEvents(tx, ws.id, 'crash_restart', new Date(at.getTime() - CRASH_WINDOW_MS))
    if (inst) await stopInstance(tx, inst.id, 'crash', at, status.exitCode ?? null)
    this.o.logger.warn('A runner stopped while its workspace should run', { event: 'runner_crashed', org_id: ws.orgId, workspace_id: ws.id, runner_instance_id: inst?.id ?? null, phase: status.phase, exit_code: status.exitCode ?? null, restarts_in_window: restarts })
    if (afterCrash(restarts, this.o.config.runners.maxRestarts) === 'crash_loop') return this.fail(tx, ws, 'crash_loop', at, restarts)
    const image = await this.imageFor(ws)
    await insertInstance(tx, { id: Bun.randomUUIDv7(), workspaceId: ws.id, resourceClass: ws.resourceClass, image, at })
    await this.move(tx, ws, 'starting', 'crash_restart', at, { restartCount: ws.restartCount + 1, image })
    this.o.metrics.runnerRestarts.inc()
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
    if (!this.stopsInFlight.has(ref)) {
      const graceSeconds = this.o.config.runners.stopGraceSeconds
      const running = this.o.provider
        .stop(ref, { graceSeconds })
        .catch((err: unknown) => {
          this.o.metrics.runnerProviderErrors.inc({ method: 'stop' })
          this.o.logger.warn('A runner provider call failed', { event: 'runner_provider_error', method: 'stop', workspace_id: ws.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500) })
        })
        .finally(() => this.stopsInFlight.delete(ref))
      this.stopsInFlight.set(ref, running)
    }
    const status = await call('status', () => this.o.provider.status(ref))
    if (status.phase === 'stopped' || status.phase === 'absent' || status.phase === 'failed') {
      if (inst) await stopInstance(tx, inst.id, reason, at, status.exitCode ?? null)
      await this.move(tx, ws, 'stopped', reason, at)
      return 'settled'
    }
    if (at.getTime() - ws.stateChangedAt.getTime() >= STOP_FORCE_MS) {
      await call('delete', () => this.o.provider.delete(ref))
      this.o.logger.warn('A runner did not stop in 5 minutes and was removed (the volume stays)', { event: 'runner_stop_forced', org_id: ws.orgId, workspace_id: ws.id, runner_instance_id: inst?.id ?? null })
      if (inst) await stopInstance(tx, inst.id, 'stop_forced', at)
      await this.move(tx, ws, 'stopped', reason, at, { providerRef: null })
      return 'settled'
    }
    return 'poll'
  }

  /** deleting: the runner goes at once; the volume after WORKSPACE_VOLUME_RETENTION_DAYS (`runner.volume_delete`). */
  private async driveDeleting(tx: OrgTx, ws: WorkspaceRow, at: Date): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? ws.providerRef
    if (ref) await call('delete', () => this.o.provider.delete(ref))
    if (inst) await stopInstance(tx, inst.id, 'deleted', at)
    await this.move(tx, ws, 'deleted', ws.stateReason ?? 'api_delete', at, { deletedAt: at, providerRef: null })
    await this.o.queue.enqueue(
      {
        kind: VOLUME_DELETE_JOB,
        payload: { workspace_id: ws.id },
        runAt: new Date(at.getTime() + this.o.config.runners.volumeRetentionDays * 86_400_000),
        dedupeKey: `${VOLUME_DELETE_JOB}:${ws.id}`,
      },
      tx,
    )
    return 'settled'
  }

  /** End `failed`: the runner is removed (the volume stays), `desired_state` becomes stopped until Start is pressed. */
  private async fail(tx: OrgTx, ws: WorkspaceRow, reason: WorkspaceFailureReason, at: Date, restarts = ws.restartCount): Promise<StepResult> {
    const inst = await activeInstance(tx, ws.id)
    const ref = inst?.providerRef ?? ws.providerRef
    let removed = ref === null
    if (ref) {
      try {
        await this.o.provider.delete(ref)
        removed = true
      } catch (err) {
        this.o.metrics.runnerProviderErrors.inc({ method: 'delete' })
        this.o.logger.warn('A runner provider call failed', { event: 'runner_provider_error', method: 'delete', workspace_id: ws.id, error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 500) })
      }
    }
    if (inst) await stopInstance(tx, inst.id, reason, at)
    await this.move(tx, ws, 'failed', reason, at, { desiredState: 'stopped', ...(removed ? { providerRef: null } : {}) })
    this.o.metrics.runnerFailures.inc({ reason })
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
    return 'settled'
  }
}
