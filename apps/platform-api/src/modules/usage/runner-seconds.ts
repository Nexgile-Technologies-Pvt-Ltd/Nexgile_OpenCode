/**
 * Runner time (PLT-11 step 4). Every hour (at minute 5) `usage.runner_seconds` records, for each closed UTC hour of
 * the last 6, the seconds each runner instance ran in it: from `max(started_at, hour start)` to `min(end, hour end)`,
 * where `end` is `stopped_at`, or the last heartbeat (or the start, before the first) plus 60 s once that is more
 * than 3 minutes old (a runner that died is not counted forever), or now. Idempotency key
 * `runner:<instance id>:<hour start>`, so a run repeated, or catching up hours a stopped worker missed, counts each
 * hour once. Dimension `resourceClass` (and the workspace). The time of a thread's machine (MCH-1) is its workspace's, with the
 * dimension `threadMachineId` besides.
 */
import type { Db, Tx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import type { UsageMetrics } from './metrics.ts'
import type { UsageRecorder } from './record.ts'

export const HOUR_MS = 3_600_000
/** A heartbeat older than this means the runner is gone. */
export const HEARTBEAT_STALE_MS = 180_000
/** A gone runner is counted until its last sign of life plus this. */
export const AFTER_LAST_HEARTBEAT_MS = 60_000
/** Closed hours each run looks at (a worker that was down that long still gets every hour counted once). */
export const CATCH_UP_HOURS = 6

export interface InstanceTimes {
  startedAt: Date | null
  stoppedAt: Date | null
  lastHeartbeatAt: Date | null
}

/** Where an instance's counted time ends, seen at `now`. */
export function countedEnd(i: InstanceTimes, now: Date): Date | null {
  if (!i.startedAt) return null
  if (i.stoppedAt) return i.stoppedAt
  const lastSign = i.lastHeartbeatAt && i.lastHeartbeatAt > i.startedAt ? i.lastHeartbeatAt : i.startedAt
  if (now.getTime() - lastSign.getTime() > HEARTBEAT_STALE_MS) return new Date(lastSign.getTime() + AFTER_LAST_HEARTBEAT_MS)
  return now
}

/** Whole seconds of `[from, to)` an instance ran, seen at `now` (0 when it did not run then; never negative). */
export function secondsBetween(i: InstanceTimes, from: Date, to: Date, now: Date): number {
  const end = countedEnd(i, now)
  if (!i.startedAt || !end) return 0
  const s = Math.max(i.startedAt.getTime(), from.getTime())
  const e = Math.min(end.getTime(), to.getTime(), now.getTime())
  return e > s ? Math.floor((e - s) / 1000) : 0
}

/** The same in SQL, for the row `i` of `runner_instances`: the seconds of `[from, to)` it ran, seen at `now`. */
export const secondsBetweenSql = (tx: Tx, from: Date | null, to: Date | null, now: Date) => {
  const last = tx.fragment`greatest(i.started_at, coalesce(i.last_heartbeat_at, i.started_at))`
  const end = tx.fragment`coalesce(i.stopped_at, case when ${now}::timestamptz - ${last} > ${HEARTBEAT_STALE_MS} * interval '1 millisecond' then ${last} + ${AFTER_LAST_HEARTBEAT_MS} * interval '1 millisecond' else ${now}::timestamptz end)`
  return tx.fragment`greatest(0, coalesce(extract(epoch from least(${end}, ${now}::timestamptz, ${to}::timestamptz) - greatest(i.started_at, ${from}::timestamptz)), 0))::float8`
}

/** The seconds an instance ran in the hour starting at `hourStart`. */
export function secondsInHour(i: InstanceTimes, hourStart: Date, now: Date): number {
  return secondsBetween(i, hourStart, new Date(hourStart.getTime() + HOUR_MS), now)
}

export const hourStartOf = (d: Date): Date => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS)

/** The closed hours to count at `now`: the last `count` whole UTC hours, oldest first. */
export function closedHours(now: Date, count = CATCH_UP_HOURS): Date[] {
  const current = hourStartOf(now).getTime()
  return Array.from({ length: count }, (_, k) => new Date(current - (count - k) * HOUR_MS))
}

export const runnerSecondsKey = (instanceId: string, hourStart: Date) => `runner:${instanceId}:${hourStart.toISOString()}`

interface InstanceRow {
  id: string
  org_id: string
  workspace_id: string
  thread_of: string | null
  resource_class: string
  started_at: Date | null
  stopped_at: Date | null
  last_heartbeat_at: Date | null
}

export interface RunnerSecondsResult {
  hours: number
  instances: number
  recorded: number
}

/** Records the closed hours of `hours` (default: the last 6 at `now`). */
export async function recordRunnerSeconds(
  deps: { db: Db; recorder: UsageRecorder; log: Logger; metrics?: UsageMetrics },
  now: Date,
  hours: Date[] = closedHours(now),
): Promise<RunnerSecondsResult> {
  const result: RunnerSecondsResult = { hours: hours.length, instances: 0, recorded: 0 }
  if (hours.length === 0) return result
  const first = hours[0]!
  const last = new Date(hours[hours.length - 1]!.getTime() + HOUR_MS)
  // Every instance that may have run in the window, across organisations (ids, times and class only).
  const rows = await deps.db.system('usage.meter', (tx) =>
    tx.named('usage.runner_instances')<InstanceRow>`
      select i.id, i.org_id, i.workspace_id, w.thread_of, i.resource_class, i.started_at, i.stopped_at, i.last_heartbeat_at
      from runner_instances i left join workspaces w on w.id = i.workspace_id
      where i.started_at is not null and i.started_at < ${last} and (i.stopped_at is null or i.stopped_at > ${first})`,
  )
  result.instances = rows.length
  const byOrg = new Map<string, InstanceRow[]>()
  for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r])
  for (const [orgId, instances] of byOrg) {
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        for (const i of instances) {
          const times = { startedAt: i.started_at, stoppedAt: i.stopped_at, lastHeartbeatAt: i.last_heartbeat_at }
          for (const hour of hours) {
            const seconds = secondsInHour(times, hour, now)
            if (seconds === 0) continue
            const r = await deps.recorder.record(tx, {
              meter: 'runner.seconds',
              quantity: seconds,
              occurredAt: hour,
              workspaceId: i.thread_of ?? i.workspace_id,
              dimensions: { resourceClass: i.resource_class, ...(i.thread_of ? { threadMachineId: i.workspace_id } : {}) },
              source: 'runner_seconds',
              idempotencyKey: runnerSecondsKey(i.id, hour),
            })
            if (r.recorded) result.recorded += 1
          }
        }
      },
      { name: 'usage.runner_seconds' },
    )
  }
  deps.metrics?.runnerSecondsLastHour.set(Math.floor(hours[hours.length - 1]!.getTime() / 1000))
  return result
}
