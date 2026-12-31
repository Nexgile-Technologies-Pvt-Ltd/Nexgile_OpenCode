/**
 * The workspace volume snapshot scheduler (OPS-06 step 6, docs/cloud/backups.md): the PLT-02 recurring job
 * `backups.volume_snapshots` (every 15 minutes, once per period across instances) over OPS-11's `VolumeSnapshots`.
 *
 * | When                                                    | Keep                              |
 * |---------------------------------------------------------|-----------------------------------|
 * | each stop (idle or manual): once per stop               | last 3 (`stop`)                   |
 * | every 6 h while running                                 | last 4 (`scheduled`)              |
 * | daily, for volumes with a snapshot newer than their copy | last 7, in BACKUP_REGION          |
 *
 * - A stopped workspace whose newest `stop` snapshot is older than its stop (beyond `CLOCK_SKEW_MS`) gets one. A
 *   running workspace gets a `scheduled` one when its newest snapshot (any reason) is 6 h old, or, with none, 6 h
 *   after it started.
 * - The copy: when BACKUP_REGION is set and the newest snapshot in the home region is newer than the newest copy, and
 *   that copy is 24 h old (or there is none), the newest snapshot is copied. A copy keeps its source's `takenAt`, so a
 *   volume that did not change gets no copy.
 * - Pruning counts per volume and reason, after this cycle's snapshot and copy; `manual` and `environment` snapshots are never pruned.
 * - Deleted and deleting workspaces get nothing (OPS-07's deletion removes their snapshots), nor do the machines of
 *   builds (MCH-3, whose one copy the build itself makes) and workspaces without a volume or in a passing state (starting, stopping, provisioning, pending, failed).
 * - Every provider call is tried up to 4 times (1 s, 2 s and 4 s apart) unless the error is final (`invalid`,
 *   `not_found`, `exists`); then `backup_failures_total{kind}` counts it and `backup.snapshot.failed` is logged with the
 *   workspace, the operation, the provider's error code and the attempt. The rest of the cycle goes on.
 * - `backup_volumes_overdue` is set after each cycle: running workspaces without a snapshot in 7 h (OPS-06's alert).
 * - `backup_copies_overdue` too, when BACKUP_REGION is set: workspaces with a home snapshot more than 26 h old that no
 *   copy covers (newer than their newest copy), so the backup region misses more than a day of the volume.
 *
 * The workspaces are read with `Db.system('backups.snapshots')` (ids, organisation ids, state, volume ref and the time
 * of the last state change only).
 */
import type { Db, Tx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Gauge, MetricsRegistry } from '../observability/metrics.ts'
import { newestFirst, SnapshotError, snapshotTags, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../modules/runners/volume-snapshots.ts'

export const VOLUME_SNAPSHOTS_JOB = 'backups.volume_snapshots'
export const SNAPSHOT_CYCLE_SECONDS = 900

const HOUR = 3_600_000
export const SCHEDULED_EVERY_MS = 6 * HOUR
export const COPY_EVERY_MS = 24 * HOUR
export const OVERDUE_AFTER_MS = 7 * HOUR
/** A home snapshot that no copy covers this long after it was taken makes the volume's copy overdue (daily copies, 2 h slack). */
export const COPY_OVERDUE_AFTER_MS = 26 * HOUR
/**
 * How far the provider's clock (a snapshot's `takenAt`) may be behind the database's (`state_changed_at`): a stop snapshot
 * taken up to this long "before" the stop still counts for it. Without it, a provider whose clock runs late gave a
 * stopped workspace a new stop snapshot every cycle (found in the local E2E).
 */
export const CLOCK_SKEW_MS = 60_000
export const KEEP = Object.freeze({ stop: 3, scheduled: 4, copies: 7 })
/** Waits before the 2nd, 3rd and 4th try of a provider call. */
export const RETRY_DELAYS_MS: readonly number[] = Object.freeze([1000, 2000, 4000])
export const SNAPSHOT_CONCURRENCY = 8

export interface SnapshotWorkspace {
  orgId: string
  id: string
  state: string
  volumeRef: string | null
  stateChangedAt: Date
}

/** Prometheus metrics of the backups (docs/cloud/observability.md). */
export interface BackupMetrics {
  failures: Counter
  lastSuccess: Gauge
  volumesOverdue: Gauge
  copiesOverdue: Gauge
}

export function createBackupMetrics(registry: MetricsRegistry): BackupMetrics {
  return {
    failures: registry.counter('backup_failures_total', 'Backup operations that failed after their retries, by kind (volume, volume_copy, volume_prune).', ['kind']),
    lastSuccess: registry.gauge('backup_last_success_timestamp', 'When a backup of this kind last succeeded (volume, volume_copy), in seconds since the epoch.', ['kind']),
    volumesOverdue: registry.gauge('backup_volumes_overdue', 'Running workspaces without a volume snapshot in the last 7 hours (set after each snapshot cycle).'),
    copiesOverdue: registry.gauge('backup_copies_overdue', 'Workspaces with a volume snapshot older than 26 hours that no copy in the backup region covers (set after each snapshot cycle).'),
  }
}

const isHome = (s: SnapshotRef, backupRegion: string | null) => s.region !== backupRegion

/** The snapshot a workspace is due for now, or null. */
export function snapshotDue(ws: SnapshotWorkspace, snapshots: readonly SnapshotRef[], at: Date, backupRegion: string | null): SnapshotReason | null {
  if (!ws.volumeRef) return null
  const home = snapshots.filter((s) => isHome(s, backupRegion)).sort(newestFirst)
  if (ws.state === 'stopped') {
    const lastStop = home.find((s) => s.reason === 'stop')
    return !lastStop || Date.parse(lastStop.takenAt) < ws.stateChangedAt.getTime() - CLOCK_SKEW_MS ? 'stop' : null
  }
  if (ws.state === 'running') {
    const since = home[0] ? Date.parse(home[0].takenAt) : ws.stateChangedAt.getTime()
    return at.getTime() - since >= SCHEDULED_EVERY_MS ? 'scheduled' : null
  }
  return null
}

/** The snapshot to copy to the backup region now, or null. */
export function copyDue(snapshots: readonly SnapshotRef[], at: Date, backupRegion: string | null): SnapshotRef | null {
  if (!backupRegion) return null
  const newest = snapshots.filter((s) => isHome(s, backupRegion)).sort(newestFirst)[0]
  if (!newest) return null
  const lastCopy = snapshots.filter((s) => s.region === backupRegion).sort(newestFirst)[0]
  if (!lastCopy) return newest
  const copiedAt = Date.parse(lastCopy.takenAt)
  return Date.parse(newest.takenAt) > copiedAt && at.getTime() - copiedAt >= COPY_EVERY_MS ? newest : null
}

/** Snapshots past what is kept: stop beyond 3, scheduled beyond 4 (home region), copies beyond 7; never manual ones, nor those that new workspaces start from. */
export function prunable(snapshots: readonly SnapshotRef[], backupRegion: string | null): SnapshotRef[] {
  const sorted = [...snapshots].sort(newestFirst)
  const home = sorted.filter((s) => isHome(s, backupRegion))
  return [
    ...home.filter((s) => s.reason === 'stop').slice(KEEP.stop),
    ...home.filter((s) => s.reason === 'scheduled').slice(KEEP.scheduled),
    ...sorted.filter((s) => !isHome(s, backupRegion) && s.reason !== 'manual' && s.reason !== 'environment').slice(KEEP.copies),
  ]
}

/** True for a running workspace whose newest snapshot (or start, without one) is 7 h old. */
export function overdue(ws: SnapshotWorkspace, snapshots: readonly SnapshotRef[], at: Date, backupRegion: string | null): boolean {
  if (ws.state !== 'running' || !ws.volumeRef) return false
  const newest = snapshots.filter((s) => isHome(s, backupRegion)).sort(newestFirst)[0]
  return at.getTime() - (newest ? Date.parse(newest.takenAt) : ws.stateChangedAt.getTime()) > OVERDUE_AFTER_MS
}

/** True when the backup region misses a home snapshot taken more than 26 h ago (one newer than the newest copy). */
export function copyOverdue(snapshots: readonly SnapshotRef[], at: Date, backupRegion: string | null): boolean {
  if (!backupRegion) return false
  const lastCopy = snapshots.filter((s) => s.region === backupRegion).sort(newestFirst)[0]
  const copiedAt = lastCopy ? Date.parse(lastCopy.takenAt) : Number.NEGATIVE_INFINITY
  return snapshots.some((s) => isHome(s, backupRegion) && Date.parse(s.takenAt) > copiedAt && at.getTime() - Date.parse(s.takenAt) > COPY_OVERDUE_AFTER_MS)
}

/**
 * Every workspace that may hold a volume worth a snapshot (ids, state, volume ref, last change). The disk of one on a customer's machine (MCH-9) is in the
 * customer's own backups, never in ours: its code does not leave the machine. The disk of a thread's machine (MCH-1) is a copy that goes some hours after
 * its thread is over: what it is for is on the thread's branch.
 */
export async function snapshotWorkspaces(db: Db): Promise<SnapshotWorkspace[]> {
  return db.system(
    'backups.snapshots',
    async (tx: Tx) => {
      const rows = await tx.named('backups.snapshot_workspaces')<{ org_id: string; id: string; state: string; volume_ref: string | null; state_changed_at: Date }>`
        select org_id, id, state, volume_ref, state_changed_at from workspaces
        where state in ('running', 'stopped') and volume_ref is not null and deleted_at is null and own_machine_id is null and kind not in ('environment_build', 'thread')
        order by id`
      return rows.map((r) => ({ orgId: r.org_id, id: r.id, state: r.state, volumeRef: r.volume_ref, stateChangedAt: new Date(r.state_changed_at) }))
    },
    { name: 'backups.snapshot_workspaces' },
  )
}

export interface SnapshotCycleDeps {
  snapshots: VolumeSnapshots
  listWorkspaces(): Promise<SnapshotWorkspace[]>
  backupRegion: string | null
  metrics: BackupMetrics
  log: Logger
  now(): Date
  sleep?(ms: number): Promise<void>
  concurrency?: number
  signal?: AbortSignal
}

export interface SnapshotCycleResult {
  workspaces: number
  taken: { stop: number; scheduled: number }
  copied: number
  deleted: number
  failures: number
  overdue: number
  copiesOverdue: number
  ms: number
}

type Op = 'list' | 'snapshot' | 'copy' | 'delete'
const KIND: Record<Op, string> = { list: 'volume', snapshot: 'volume', copy: 'volume_copy', delete: 'volume_prune' }

class GaveUp extends Error {}

/** One pass over every workspace; never throws for a provider failure (those are counted and logged). */
export async function runSnapshotCycle(deps: SnapshotCycleDeps): Promise<SnapshotCycleResult> {
  const started = performance.now()
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms))
  const result: SnapshotCycleResult = { workspaces: 0, taken: { stop: 0, scheduled: 0 }, copied: 0, deleted: 0, failures: 0, overdue: 0, copiesOverdue: 0, ms: 0 }
  const workspaces = await deps.listWorkspaces()
  result.workspaces = workspaces.length

  const call = async <T>(op: Op, ws: SnapshotWorkspace, fn: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn()
      } catch (err) {
        const code = err instanceof SnapshotError ? err.code : 'failed'
        const final = code === 'invalid' || code === 'not_found' || code === 'exists'
        if (!final && attempt <= RETRY_DELAYS_MS.length && !deps.signal?.aborted) {
          await sleep(RETRY_DELAYS_MS[attempt - 1]!)
          continue
        }
        result.failures++
        deps.metrics.failures.inc({ kind: KIND[op] })
        deps.log.error('A volume snapshot operation failed', { event: 'backup.snapshot.failed', org_id: ws.orgId, workspace_id: ws.id, op, error_code: code, attempt })
        throw new GaveUp()
      }
    }
  }

  const one = async (ws: SnapshotWorkspace): Promise<void> => {
    const volumeRef = ws.volumeRef!
    let snaps: SnapshotRef[]
    try {
      snaps = await call('list', ws, () => deps.snapshots.listSnapshots(volumeRef))
    } catch {
      if (ws.state === 'running' && deps.now().getTime() - ws.stateChangedAt.getTime() > OVERDUE_AFTER_MS) result.overdue++
      return
    }
    try {
      const reason = snapshotDue(ws, snaps, deps.now(), deps.backupRegion)
      if (reason) {
        const ref = await call('snapshot', ws, () => deps.snapshots.snapshotVolume(volumeRef, reason, snapshotTags({ orgId: ws.orgId, workspaceId: ws.id }, reason)))
        snaps = [...snaps, ref]
        result.taken[reason === 'stop' ? 'stop' : 'scheduled']++
        deps.metrics.lastSuccess.set(deps.now().getTime() / 1000, { kind: 'volume' })
      }
      const source = copyDue(snaps, deps.now(), deps.backupRegion)
      if (source) {
        const copy = await call('copy', ws, () => deps.snapshots.copySnapshotToRegion(source.id, deps.backupRegion!))
        snaps = [...snaps, copy]
        result.copied++
        deps.metrics.lastSuccess.set(deps.now().getTime() / 1000, { kind: 'volume_copy' })
      }
    } catch (err) {
      if (!(err instanceof GaveUp)) throw err
    }
    for (const old of prunable(snaps, deps.backupRegion)) {
      try {
        await call('delete', ws, () => deps.snapshots.deleteSnapshot(old.id))
        snaps = snaps.filter((s) => s.id !== old.id)
        result.deleted++
      } catch (err) {
        if (!(err instanceof GaveUp)) throw err
      }
    }
    if (overdue(ws, snaps, deps.now(), deps.backupRegion)) result.overdue++
    if (copyOverdue(snaps, deps.now(), deps.backupRegion)) result.copiesOverdue++
  }

  // A fixed number of workers over the list, so 500 volumes take seconds, not minutes.
  let next = 0
  const worker = async () => {
    while (next < workspaces.length && !deps.signal?.aborted) await one(workspaces[next++]!)
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(deps.concurrency ?? SNAPSHOT_CONCURRENCY, workspaces.length)) }, worker))
  deps.metrics.volumesOverdue.set(result.overdue)
  deps.metrics.copiesOverdue.set(result.copiesOverdue)
  result.ms = Math.round(performance.now() - started)
  return result
}

export interface BackupJobDeps {
  snapshots: VolumeSnapshots
  backupRegion: string | null
  metrics: BackupMetrics
}

/** Registers `backups.volume_snapshots` (every 15 minutes; the cycle retries its own calls, so one attempt). */
export function registerBackupJobs(registry: JobRegistry, deps: BackupJobDeps): void {
  if (registry.has(VOLUME_SNAPSHOTS_JOB)) return
  registry.register(VOLUME_SNAPSHOTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SNAPSHOT_CYCLE_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const r = await runSnapshotCycle({ ...deps, listWorkspaces: () => snapshotWorkspaces(ctx.db), log: ctx.log, now: () => ctx.now(), signal: ctx.signal })
      ctx.log.info('Volume snapshot cycle done', {
        event: 'backup.snapshot.cycle',
        workspaces: r.workspaces,
        stop_snapshots: r.taken.stop,
        scheduled_snapshots: r.taken.scheduled,
        copies: r.copied,
        deleted: r.deleted,
        failures: r.failures,
        overdue: r.overdue,
        copies_overdue: r.copiesOverdue,
        copies_enabled: deps.backupRegion !== null,
        duration_ms: r.ms,
      })
    },
  })
}
