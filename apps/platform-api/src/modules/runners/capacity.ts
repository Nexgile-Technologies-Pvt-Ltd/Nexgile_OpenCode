/**
 * The environment-wide cap on running runners (OPS-13 step 3): `PLATFORM_MAX_RUNNING_RUNNERS`, on top of each
 * organisation's `PLATFORM_DEFAULT_MAX_RUNNING`.
 *
 * `runner_capacity` (migration 0022) holds one row: the workspaces of every organisation that hold a runner, by the
 * rule of `countRunning`, kept by a deferred trigger on `workspaces`. Every create, start and wake calls
 * `checkCapacity` in the transaction that asks the workspace to run, after the organisation's own limits: it locks
 * the row with `SELECT … FOR UPDATE`, so concurrent wakes across organisations are checked one after the other, and a
 * transaction that passes holds the row until its commit adds its workspace to the count. Over the cap it answers
 * 503 `capacity_full` with `Retry-After: 60` and counts `capacity_rejected_total`.
 *
 * TIM-4: `runner_capacity.draining` counts the workspaces that were asked to stop or to go and still have a machine. The line (line/line.ts) adds both
 * numbers before it starts one, and a request that finds the environment full waits there instead of being refused.
 *
 * MCH-9: a workspace on a machine of its organisation (`own_machine_id`) runs in no environment of ours: it is not counted, and `checkCapacity` is not
 * asked for it. The limits of the organisation's plan hold for it as for any other.
 *
 * `recountCapacity` (the `runners.capacity` job, every minute on the worker role) counts again under the same lock
 * and sets `capacity_running_runners`; the count is exact by construction, so the recount only repairs a row someone
 * changed by hand.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { WorkspaceDesiredState, WorkspaceState } from '@nexgile/platform-client'
import type { Counter, Gauge } from '../../observability/metrics.ts'
import { ApiError } from '../../http/errors.ts'

/** What a refused caller waits before trying again. */
export const CAPACITY_RETRY_AFTER_SECONDS = 60

/** The recount job (worker role) and its system task. */
export const CAPACITY_JOB = 'runners.capacity'
export const CAPACITY_RECOUNT_SECONDS = 60

/**
 * Whether a workspace in these states holds a runner: the rule of `countRunning` and of the SQL function
 * `runner_capacity_holds` the trigger counts with (capacity.integration.ts checks they agree on every pair).
 */
export function holdsRunner(desired: WorkspaceDesiredState, state: WorkspaceState): boolean {
  return desired !== 'deleted' && (state === 'stopping' || (desired === 'running' && state !== 'failed' && state !== 'deleting' && state !== 'deleted'))
}

/** 503 `capacity_full`: every runner the environment may run is running. */
export function capacityFull(max: number): ApiError {
  return new ApiError('capacity_full', `Nexgile Cloud is at capacity (${max} runners are running). Try again in a minute.`, {
    headers: { 'Retry-After': String(CAPACITY_RETRY_AFTER_SECONDS) },
    details: { max, retryAfterSeconds: CAPACITY_RETRY_AFTER_SECONDS },
  })
}

/**
 * Lock the count and refuse with `capacity_full` when `max` workspaces already hold a runner. Call it in the
 * transaction that then asks the workspace to run (or creates it), after the organisation's own limits.
 */
export async function checkCapacity(tx: OrgTx, max: number, rejected?: Pick<Counter, 'inc'>): Promise<void> {
  const rows = await tx.named('runners.capacity_lock')<{ running: number }>`select running from runner_capacity where id = 1 for update`
  const row = rows[0]
  if (!row) throw new Error('runner_capacity has no row: migration 0022_runner_capacity.sql has not run')
  if (row.running >= max) {
    rejected?.inc()
    throw capacityFull(max)
  }
}

/** Whether a workspace that `holdsRunner` leaves out still has a machine: it was asked to stop or to go. The SQL function `runner_capacity_draining` (TIM-4). */
export function drainsRunner(desired: WorkspaceDesiredState, state: WorkspaceState): boolean {
  return !holdsRunner(desired, state) && (state === 'provisioning' || state === 'starting' || state === 'running' || state === 'deleting')
}

/** Count the workspaces that hold a runner again, under the same lock; returns the count. */
export async function recountCapacity(db: Db, gauges?: { running?: Pick<Gauge, 'set'>; max?: Pick<Gauge, 'set'> }, max?: number): Promise<number> {
  const running = await db.system('runners.capacity', async (tx): Promise<number> => {
    await tx.named('runners.capacity_recount_lock')`select 1 from runner_capacity where id = 1 for update`
    const rows = await tx.named('runners.capacity_recount')<{ running: number }>`
      update runner_capacity set
        running = (select count(*)::int from workspaces where own_machine_id is null and runner_capacity_holds(desired_state, state) = 1),
        draining = (select count(*)::int from workspaces where own_machine_id is null and runner_capacity_draining(desired_state, state) = 1),
        recounted_at = now()
      where id = 1
      returning running`
    return rows[0]?.running ?? 0
  })
  gauges?.running?.set(running)
  if (max !== undefined) gauges?.max?.set(max)
  return running
}
