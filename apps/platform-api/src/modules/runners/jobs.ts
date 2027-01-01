/**
 * The runner jobs of the worker role (PLT-07 step 6):
 * - `runner.reconcile_all`, every RUNNER_RECONCILE_INTERVAL_SECONDS: one reconciler pass over every workspace that
 *   needs it (logs `runner_reconcile_pass` with the count and duration);
 * - `runner.reconcile` (payload `{ workspace_id }`), queued by the API and `ensureRunning`: one workspace, driven
 *   until it settles or 30 s passed;
 * - `runner.volume_delete` (payload `{ workspace_id, deleted_at }`), WORKSPACE_VOLUME_RETENTION_DAYS after a delete: the
 *   volume, then PLT-09's `deleteWorkspaceSecrets` (the workspace's own secrets and protector keys), with an audit row.
 *   A workspace that was restored, or restored and deleted again, is left alone: the later deletion has its own job;
 * - `runner.idle_check`, every minute: stops running workspaces nobody uses (idle.ts; logs `runner_idle_check`);
 * - `runner.orphans`, every 10 minutes: removes runners without an active runner instance, and RUN-09's egress
 *   gateways of workspaces with none, after RUNNER_ORPHAN_GRACE_SECONDS (logs `runner_orphan_sweep`).
 * - `runners.capacity`, every minute (OPS-13): counts the workspaces of every organisation that hold a runner again,
 *   under the counter row's lock, and sets `capacity_running_runners` (logs `runner_capacity_recount`);
 * - `runners.line`, every 5 seconds, and `runners.line_advance`, queued by the transaction that makes a place free (TIM-4): who waits for a workspace
 *   gets the next one that is free (line/line.ts; logs `runner_line_pass` while somebody waits);
 * - `runner.thread_copy` (payload `{ copy_id }`), queued when a thread's machine needs a disk (MCH-1): one try to copy the disk of a workspace
 *   (threads/copies.ts);
 * - `runner.threads`, every minute, and with `{ workspace_id }` when a workspace is deleted (MCH-1): the machines of threads that are over go, and copies
 *   that no machine needs any more (threads/machines.ts `sweep`; logs `thread_machine_sweep` when something went); `runner.threads_forget`, daily:
 *   rows of machines that are gone for longer than the page of the usage counts;
 * - `runner.control_cleanup`, daily (PLT-15): deletes runner events received more than 30 days ago, runner
 *   credentials expired or revoked more than a day ago and delivery records older than 30 days (control-cleanup.ts;
 *   logs `runner_control_cleanup`; the credential count is `bootstrap_and_session_rows_deleted`, since the logger redacts
 *   fields named like a credential).
 * Without a provider (staging or production with RUNNER_PROVIDER unset) they lead only the workspaces on machines that organisations connected themselves
 * (MCH-9); without those either, only `runners.capacity` and `runner.control_cleanup` are registered: rows written while a provider was set still age out.
 */
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { KeyServices } from '../keys/index.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import { CAPACITY_JOB, CAPACITY_RECOUNT_SECONDS, recountCapacity } from './capacity.ts'
import { cleanupRunnerControl, CONTROL_CLEANUP_JOB } from './control-cleanup.ts'
import type { RunnerServices } from './index.ts'
import type { InOrg } from './machines.ts'
import { IDLE_CHECK_SECONDS } from './idle.ts'
import { forgetOldRows, LINE_ADVANCE_JOB } from './line/store.ts'
import { keepCopies } from './copies-sweep.ts'
import { copiesOfThreads, type ThreadCopies } from './threads/copies.ts'
import { COPY_JOB, THREADS_JOB } from './threads/disks.ts'
import type { ThreadMachines } from './threads/machines.ts'
import { setThreadMachine, threadMachine } from './threads/store.ts'
import { IDLE_CHECK_JOB, ORPHAN_SWEEP_SECONDS, ORPHANS_JOB, RECONCILE_ALL_JOB, RECONCILE_JOB, RECONCILER_ACTOR, VOLUME_DELETE_JOB } from './reconciler.ts'

/** TIM-4: how often the line is looked at when no transaction said that a place is free. */
export const LINE_JOB = 'runners.line'
export const LINE_SECONDS = 5

/** MCH-1: how often the machines of threads are looked after. */
export const THREADS_SECONDS = 60
export const THREADS_FORGET_JOB = 'runner.threads_forget'

const SAMPLE_ID = '01934f5e-7a1b-7c3d-8e9f-00000000000b'

export interface RunnerJobDeps {
  runners: RunnerServices
  keys: Pick<KeyServices, 'deleteWorkspaceSecrets'>
  auditSink: AuditSink
  /** `capacity_running_runners` and `capacity_max_running_runners` (OPS-13), set by `runners.capacity`. */
  metrics?: Pick<HttpMetrics, 'capacityRunningRunners' | 'capacityMaxRunningRunners'>
  /** MCH-1: the machines of threads. */
  threads?: { machines: ThreadMachines; copies: ThreadCopies }
}

/**
 * Deletes a deleted workspace's volume, then its own secrets and keys (idempotent: every step may run again).
 * `deletedAt` is the deletion this is for; without it, any deletion.
 */
export async function deleteWorkspaceVolume(
  deps: RunnerJobDeps,
  orgId: string,
  workspaceId: string,
  ctx: Pick<JobContext, 'db' | 'log'> & Partial<Pick<JobContext, 'now'>>,
  deletedAt?: string,
): Promise<'deleted' | 'not_deleted' | 'deleted_later'> {
  const { runners } = deps
  const inOrg: InOrg = (fn) => ctx.db.withOrg(orgId, fn, { name: 'runners.volume_machine' })
  const ws = await ctx.db.withOrg(orgId, (tx) => tx.named('runners.volume_workspace')<{ state: string; volume_ref: string | null; deleted_at: Date | null; own_machine_id: string | null; thread_of: string | null }>`select state, volume_ref, deleted_at, own_machine_id, thread_of from workspaces where id = ${workspaceId}`, { name: 'runners.volume_workspace' })
  const row = ws[0]
  // A workspace restored within the retention time (by an operator, or with its organisation) keeps its volume.
  if (!row || row.state !== 'deleted') return 'not_deleted'
  // Restored and deleted again: its files are kept for the whole time after the last deletion.
  if (deletedAt && row.deleted_at && row.deleted_at.getTime() !== Date.parse(deletedAt)) return 'deleted_later'
  // MCH-9: on a machine that is away as soon as it is back, so that its keys go now
  if (row.own_machine_id) {
    if (row.volume_ref) await runners.machines?.removeThere(inOrg, { orgId, machineId: row.own_machine_id }, 'volume', row.volume_ref)
  } else if (row.volume_ref || row.thread_of) {
    const { provider } = runners.require()
    // A disk that was made in a step that did not end has no ref here; nobody would ever find the one of a thread again (MCH-1).
    const volumeRef = row.volume_ref ?? provider.volumeRefOf?.(workspaceId)
    if (volumeRef) await provider.deleteVolume(volumeRef)
  }
  const removed = await deps.keys.deleteWorkspaceSecrets(orgId, workspaceId)
  await ctx.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('runners.volume_forget')`update workspaces set volume_ref = null where id = ${workspaceId}`
      if (row.thread_of) await setThreadMachine(tx, workspaceId, { goneAt: ctx.now?.() ?? new Date() })
      await deps.auditSink.record(
        {
          action: 'workspace.volume_deleted',
          orgId,
          actor: { type: 'system', id: VOLUME_DELETE_JOB },
          target: { type: 'workspace', id: workspaceId },
          outcome: 'success',
          details: { stored_values_deleted: removed.secrets, protector_versions_deleted: removed.keys },
        },
        tx,
      )
    },
    { name: 'runners.volume_deleted' },
  )
  if (row.thread_of && deps.threads) {
    // The copy that the disk lay on, when it was the last one.
    const copyId = (await ctx.db.withOrg(orgId, (tx) => threadMachine(tx, workspaceId), { name: 'runners.volume_workspace' }))?.copyId
    if (copyId) await deps.threads.copies.removeWhenDone(orgId, copyId)
  }
  ctx.log.info("A deleted workspace's volume, secrets and keys were deleted", { event: 'workspace_volume_deleted', org_id: orgId, workspace_id: workspaceId, secrets_deleted: removed.secrets, keys_deleted: removed.keys })
  return 'deleted'
}

export function registerRunnerJobs(registry: JobRegistry, deps: RunnerJobDeps): void {
  const { runners } = deps
  if (!registry.has(CONTROL_CLEANUP_JOB)) {
    registry.register(CONTROL_CLEANUP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const r = await cleanupRunnerControl(ctx.db, ctx.now())
        ctx.log.info('Runner control channel cleaned up', { event: 'runner_control_cleanup', events_deleted: r.events, bootstrap_and_session_rows_deleted: r.credentials, deliveries_deleted: r.deliveries, watches_deleted: r.watches, machine_rows_deleted: r.machines, line_rows_deleted: await forgetOldRows(ctx.db, ctx.now()) })
      },
    })
  }
  if (!registry.has(CAPACITY_JOB)) {
    registry.register(CAPACITY_JOB, {
      samplePayload: {},
      schedule: { everySeconds: CAPACITY_RECOUNT_SECONDS },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const max = runners.config.maxRunningRunners
        const running = await recountCapacity(ctx.db, { running: deps.metrics?.capacityRunningRunners, max: deps.metrics?.capacityMaxRunningRunners }, max)
        ctx.log.info('Running runners recounted', { event: 'runner_capacity_recount', running, max })
      },
    })
  }
  if (!runners.reconciler) return
  if (!registry.has(LINE_JOB)) {
    registry.register(LINE_JOB, {
      samplePayload: {},
      schedule: { everySeconds: LINE_SECONDS },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const r = await runners.line.pass()
        if (r.lines > 0) ctx.log.info('The lines for a workspace were looked at', { event: 'runner_line_pass', lines: r.lines, waiting: r.waiting })
      },
    })
  }
  if (!registry.has(LINE_ADVANCE_JOB)) {
    registry.register(LINE_ADVANCE_JOB, {
      samplePayload: {},
      maxAttempts: 2,
      async handler(_payload, ctx) {
        if (ctx.orgId) await runners.line.advance(ctx.orgId)
      },
    })
  }
  if (!registry.has(RECONCILE_ALL_JOB)) {
    registry.register(RECONCILE_ALL_JOB, {
      samplePayload: {},
      schedule: { everySeconds: runners.config.reconcileIntervalSeconds },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const result = await runners.reconciler!.pass()
        ctx.log.info('Reconciler pass done', { event: 'runner_reconcile_pass', workspaces: result.workspaces, woken: result.woken, duration_ms: Math.round(result.ms), ...result.results, actor: RECONCILER_ACTOR.id })
      },
    })
  }
  if (!registry.has(RECONCILE_JOB)) {
    registry.register(RECONCILE_JOB, {
      evenLocked: true,
      samplePayload: { workspace_id: SAMPLE_ID },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const workspaceId = typeof payload.workspace_id === 'string' ? payload.workspace_id : null
        if (!workspaceId || !ctx.orgId) throw new Error(`${RECONCILE_JOB} needs an organisation and payload.workspace_id`)
        await runners.reconciler!.reconcileUntilSettled(ctx.orgId, workspaceId, { signal: ctx.signal })
      },
    })
  }
  if (!registry.has(IDLE_CHECK_JOB)) {
    registry.register(IDLE_CHECK_JOB, {
      samplePayload: {},
      schedule: { everySeconds: IDLE_CHECK_SECONDS },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const r = await runners.reconciler!.idleCheck()
        ctx.log.info('Idle check done', { event: 'runner_idle_check', checked: r.checked, ...r.verdicts, stopped: r.stopped.length })
      },
    })
  }
  if (!registry.has(ORPHANS_JOB)) {
    registry.register(ORPHANS_JOB, {
      samplePayload: {},
      schedule: { everySeconds: ORPHAN_SWEEP_SECONDS },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const r = await runners.reconciler!.sweepOrphans()
        ctx.log.info('Orphan clean-up done', {
          event: 'runner_orphan_sweep',
          runners_seen: r.runners.seen,
          runner_orphans: r.runners.orphans,
          runners_removed: r.runners.removed,
          resources_seen: r.resources.seen,
          resource_orphans: r.resources.orphans,
          resources_removed: r.resources.removed,
        })
      },
    })
  }
  const { threads } = deps
  if (threads && !registry.has(COPY_JOB)) {
    registry.register(COPY_JOB, {
      samplePayload: { copy_id: SAMPLE_ID },
      maxAttempts: 3,
      async handler(payload, ctx) {
        if (typeof payload.copy_id !== 'string' || !ctx.orgId) throw new Error(`${COPY_JOB} needs an organisation and payload.copy_id`)
        await threads.copies.take(ctx.orgId, payload.copy_id, ctx.signal)
      },
    })
    registry.register(THREADS_JOB, {
      samplePayload: { workspace_id: SAMPLE_ID },
      schedule: { everySeconds: THREADS_SECONDS },
      maxAttempts: 2,
      async handler(payload, ctx) {
        const r = await threads.machines.sweep(ctx.orgId && typeof payload.workspace_id === 'string' ? { orgId: ctx.orgId, workspaceId: payload.workspace_id } : undefined)
        if (r.removed + r.ended + r.copies > 0) ctx.log.info('The machines of threads were looked after', { event: 'thread_machine_sweep', machines_removed: r.removed, threads_ended: r.ended, copies_removed: r.copies })
      },
    })
    registry.register(THREADS_FORGET_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const rows = await threads.machines.forget()
        if (rows > 0) ctx.log.info('Old rows of the machines of threads were deleted', { event: 'thread_machines_forgotten', rows_deleted: rows })
      },
    })
    // `runners.copies` deletes a copy at the host that nobody names (copies-sweep.ts)
    keepCopies('threads', copiesOfThreads)
  }
  if (!registry.has(VOLUME_DELETE_JOB)) {
    registry.register(VOLUME_DELETE_JOB, {
      evenLocked: true,
      samplePayload: { workspace_id: SAMPLE_ID, deleted_at: '2026-01-01T00:00:00.000Z' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const workspaceId = typeof payload.workspace_id === 'string' ? payload.workspace_id : null
        if (!workspaceId || !ctx.orgId) throw new Error(`${VOLUME_DELETE_JOB} needs an organisation and payload.workspace_id`)
        const deletedAt = typeof payload.deleted_at === 'string' ? payload.deleted_at : undefined
        await deleteWorkspaceVolume(deps, ctx.orgId, workspaceId, ctx, deletedAt)
      },
    })
  }
}
