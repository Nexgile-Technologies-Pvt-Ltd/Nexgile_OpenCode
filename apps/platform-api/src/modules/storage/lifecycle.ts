/**
 * The lifecycle jobs of object storage (PLT-17 step 9), across organisations (`storage.sweep` and `storage.usage` in
 * SYSTEM_DB_USES.md):
 *
 * - `sweepStorage` (hourly `storage.sweep`): a `verifying` row whose storage.verify has not decided after 2 hours
 *   (its job went dead) becomes `rejected` with `verify_timeout`; `pending` rows older than an hour and `ready` rows
 *   past `expires_at` become `deleting`, their bytes leave the quota in the same transaction; then every `deleting`
 *   and `rejected` row loses its stored object with every version (and the replica's, for the `objects` bucket) and
 *   is removed. A delete that fails leaves its row for the next run, so a crash part-way is repaired by the next
 *   sweep. Expiry is retention, not a person's action: it is logged (`storage_sweep`), not audited per object.
 *   Whoever deletes what an object belongs to at the same moment goes first (`givingWay`).
 * - `recountUsage` (daily `storage.usage`): recomputes each organisation's counted bytes from `objects`, corrects
 *   `storage_usage` under the organisation's lock and logs `storage_usage_drift` for a difference, sets the
 *   `storage_objects` and `storage_bytes` gauges, and calls every registered `StorageUsageSink` (PLT-11's meter). It also takes out the keys of files that
 *   never came (CTL-9).
 */
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import type { ObjectClassRegistry, ObjectState } from './classes.ts'
import type { StorageMetrics } from './metrics.ts'
import type { BucketName, ObjectStore } from './object-store.ts'
import { givingWay, objectFromRow, waitBriefly } from './objects-service.ts'
import { COUNTED_STATES, countingClasses } from './quota.ts'

export const SWEEP_JOB = 'storage.sweep'
export const USAGE_JOB = 'storage.usage'
export const SWEEP_EVERY_SECONDS = 3600
export const USAGE_EVERY_SECONDS = 86_400
/** A `verifying` row older than this is closed as `verify_timeout`. */
export const VERIFY_TIMEOUT_MS = 2 * 3_600_000

export interface LifecycleDeps {
  db: Db
  store: ObjectStore
  /** OPS-06's replica of the `objects` bucket (null when OBJECT_STORAGE_REPLICA_BUCKET is unset). */
  replica: ObjectStore | null
  classes: ObjectClassRegistry
  auditSink?: AuditSink
  metrics?: StorageMetrics
  log?: Logger
}

export interface SweepResult {
  verifyTimedOut: number
  expired: number
  deleted: number
  versionsDeleted: number
  replicaVersionsDeleted: number
  /** Rows whose stored object could not be deleted this run (left for the next). */
  failed: number
}

/** Deletes every version of the key in the store and, for the `objects` bucket, in the replica. */
export async function deleteEverywhere(deps: Pick<LifecycleDeps, 'store' | 'replica'>, bucket: BucketName, key: string): Promise<{ versions: number; replicaVersions: number }> {
  const primary = await deps.store.deleteObject(bucket, key)
  const replica = bucket === 'objects' && deps.replica ? await deps.replica.deleteObject('objects', key) : { deletedVersions: 0 }
  return { versions: primary.deletedVersions, replicaVersions: replica.deletedVersions }
}

/** Runs `fn` over `items` with at most `limit` at a time. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** A Postgres uuid[] literal of ids this service made (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f-]{36}$/.test(id)) throw new TypeError('storage: not an id')
  return `{${ids.join(',')}}`
}

/** Subtracts each organisation's freed bytes in `tx` (the system role: rows of several organisations). */
async function releaseBytes(tx: Tx, freed: Map<string, number>): Promise<void> {
  for (const [orgId, bytes] of freed) {
    if (bytes > 0) await tx.sql`update storage_usage set bytes = greatest(0, bytes - ${bytes}), updated_at = now() where org_id = ${orgId}`
  }
}

export async function sweepStorage(deps: LifecycleDeps, opts: { now: Date; batchSize?: number; concurrency?: number; deadlineMs?: number }): Promise<SweepResult> {
  const batch = opts.batchSize ?? 1000
  const concurrency = opts.concurrency ?? 16
  const deadline = Date.now() + (opts.deadlineMs ?? 50 * 60_000)
  const counting = new Set(countingClasses(deps.classes))
  const result: SweepResult = { verifyTimedOut: 0, expired: 0, deleted: 0, versionsDeleted: 0, replicaVersionsDeleted: 0, failed: 0 }
  const before = new Date(opts.now.getTime() - VERIFY_TIMEOUT_MS)

  // 1. Verifications that never finished.
  for (;;) {
    const timedOut = await givingWay(() => deps.db.system(
      'storage.sweep',
      async (tx) => {
        await waitBriefly(tx)
        const rows = await tx.sql`
          with due as (
            select id from objects where state = 'verifying' and coalesce(verifying_since, created_at) < ${before}
            order by id limit ${batch} for update skip locked)
          update objects o set state = 'rejected', reject_reason = 'verify_timeout' from due where o.id = due.id
          returning o.*, encode(o.sha256, 'hex') as sha256_hex`
        for (const row of rows) {
          await deps.classes[row.class as string]?.onRejected?.(tx, objectFromRow({ ...row, sha256: row.sha256_hex }))
        }
        const freed = new Map<string, number>()
        for (const r of rows) if (r.org_id && counting.has(r.class as string)) freed.set(r.org_id as string, (freed.get(r.org_id as string) ?? 0) + Number(r.size_bytes))
        await releaseBytes(tx, freed)
        for (const r of rows) {
          await deps.auditSink?.record(
            {
              action: 'object.rejected',
              orgId: (r.org_id as string | null) ?? null,
              actor: { type: 'system', id: SWEEP_JOB },
              target: { type: 'object', id: r.id as string },
              outcome: 'success',
              details: { class: r.class as string, reason: 'verify_timeout' },
            },
            tx,
          )
        }
        return rows.length
      },
      { name: 'storage.sweep.verify_timeout' },
    ))
    result.verifyTimedOut += timedOut
    if (timedOut < batch || Date.now() > deadline) break
  }

  // 2. Uploads never completed, and objects past their expiry: deleting, their bytes freed.
  for (;;) {
    const expired = await givingWay(() => deps.db.system(
      'storage.sweep',
      async (tx) => {
        await waitBriefly(tx)
        const rows = await tx.sql`
          with due as (
            select id, state from objects where state in ('pending', 'ready') and expires_at <= ${opts.now}
            order by expires_at, id limit ${batch} for update skip locked)
          update objects o set state = 'deleting' from due where o.id = due.id
          returning o.*, due.state as previous_state, encode(o.sha256, 'hex') as sha256_hex`
        // Expiry of a ready object is normal retention. Only abandoned uploads failed.
        for (const row of rows) {
          if (row.previous_state === 'pending') await deps.classes[row.class as string]?.onRejected?.(tx, objectFromRow({ ...row, sha256: row.sha256_hex }))
        }
        const freed = new Map<string, number>()
        for (const r of rows) if (r.org_id && counting.has(r.class as string)) freed.set(r.org_id as string, (freed.get(r.org_id as string) ?? 0) + Number(r.size_bytes))
        await releaseBytes(tx, freed)
        return rows.length
      },
      { name: 'storage.sweep.expire' },
    ))
    result.expired += expired
    if (expired < batch || Date.now() > deadline) break
  }

  // 3. Stored objects of deleting and rejected rows, then the rows. Rows that failed stay for the next run.
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const rows = (await deps.db.system(
      'storage.sweep',
      (tx) => tx.sql`
        select id, bucket, key, upload_id from objects where state in ('deleting', 'rejected') and id > ${after}::uuid
        order by id limit ${batch}`,
      { name: 'storage.sweep.list' },
    )) as Array<{ id: string; bucket: BucketName; key: string; upload_id: string | null }>
    if (rows.length === 0) break
    after = rows[rows.length - 1]!.id
    const done: string[] = []
    // One batched delete per bucket (deleteKeys lists each folder's versions once); the replica repeats the objects
    // bucket's. A refused batch leaves its rows for the next sweep (instrumentStore logged storage_operation_failed).
    const byBucket = new Map<BucketName, typeof rows>()
    for (const r of rows) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r])
    await mapLimit([...byBucket], concurrency, async ([bucket, rs]) => {
      const keys = rs.map((r) => r.key)
      try {
        for (const r of rs) if (r.upload_id) await deps.store.abortMultipart(bucket, r.key, r.upload_id)
        result.versionsDeleted += (await deps.store.deleteKeys(bucket, keys)).deletedVersions
        if (bucket === 'objects' && deps.replica) result.replicaVersionsDeleted += (await deps.replica.deleteKeys('objects', keys)).deletedVersions
        done.push(...rs.map((r) => r.id))
      } catch {
        result.failed += rs.length
      }
    })
    if (done.length > 0) {
      const removed = await deps.db.system(
        'storage.sweep',
        (tx) => tx.sql`
          with gone as (delete from objects where id = any(${uuidArray(done)}::uuid[]) and state in ('deleting', 'rejected') returning id, org_id),
            seals as (delete from object_seals s using gone where s.org_id = gone.org_id and s.object_id = gone.id)
          select id from gone`,
        { name: 'storage.sweep.remove' },
      )
      result.deleted += (removed as unknown[]).length
    }
    if (rows.length < batch || Date.now() > deadline) break
  }

  deps.log?.info('Storage sweep done', {
    event: 'storage_sweep',
    verify_timed_out: result.verifyTimedOut,
    expired: result.expired,
    deleted: result.deleted,
    versions_deleted: result.versionsDeleted,
    replica_versions_deleted: result.replicaVersionsDeleted,
    failed: result.failed,
  })
  return result
}

// --- storage.usage ------------------------------------------------------------------------------------------------

export interface StorageUsageReport {
  orgId: string
  /** Bytes that count toward the quota (the value of `storage_usage.bytes` after the recount). */
  bytes: number
  /** Every class with pending, verifying or ready objects. */
  byClass: Array<{ class: string; bytes: number; objects: number }>
}

/** PLT-11 records its `storage.bytes` meter from this (one call per organisation per day). */
export type StorageUsageSink = (report: StorageUsageReport) => Promise<void>

const usageSinks = new Map<string, StorageUsageSink>()

/** Registers a sink under a name (once); returns its removal. */
export function registerStorageUsageSink(name: string, sink: StorageUsageSink): () => void {
  if (usageSinks.has(name)) throw new Error(`storage usage sink registered twice: ${name}`)
  usageSinks.set(name, sink)
  return () => void usageSinks.delete(name)
}

export interface UsageResult {
  organisations: number
  drifted: number
}

export async function recountUsage(deps: LifecycleDeps): Promise<UsageResult> {
  const counting = new Set(countingClasses(deps.classes))
  const counted = new Set<string>(COUNTED_STATES)
  // The key of a file (CTL-9) goes with its row; what is left is of uploads whose row never came
  await deps.db.system(
    'storage.usage',
    (tx) => tx.sql`delete from object_seals s where s.created_at < now() - interval '7 days' and not exists (select 1 from objects o where o.id = s.object_id)`,
    { name: 'storage.usage.seals' },
  )
  const groups = (await deps.db.system(
    'storage.usage',
    (tx) => tx.sql`
      select org_id, class, state, count(*)::int as objects, coalesce(sum(size_bytes), 0)::text as bytes
      from objects where org_id is not null group by org_id, class, state`,
    { name: 'storage.usage.count' },
  )) as Array<{ org_id: string; class: string; state: ObjectState; objects: number; bytes: string }>
  const stored = (await deps.db.system('storage.usage', (tx) => tx.sql`select org_id, bytes::text as bytes from storage_usage`, { name: 'storage.usage.stored' })) as Array<{
    org_id: string
    bytes: string
  }>

  // Gauges over every organisation.
  const objects = new Map<string, number>()
  const bytesByClass = new Map<string, number>()
  const perOrg = new Map<string, { bytes: number; byClass: Map<string, { bytes: number; objects: number }> }>()
  for (const g of groups) {
    objects.set(`${g.class}\u0000${g.state}`, (objects.get(`${g.class}\u0000${g.state}`) ?? 0) + g.objects)
    if (!counted.has(g.state)) continue
    const b = Number(g.bytes)
    bytesByClass.set(g.class, (bytesByClass.get(g.class) ?? 0) + b)
    const o = perOrg.get(g.org_id) ?? { bytes: 0, byClass: new Map() }
    if (counting.has(g.class)) o.bytes += b
    const c = o.byClass.get(g.class) ?? { bytes: 0, objects: 0 }
    c.bytes += b
    c.objects += g.objects
    o.byClass.set(g.class, c)
    perOrg.set(g.org_id, o)
  }
  if (deps.metrics) {
    for (const [k, n] of objects) {
      const [cls, state] = k.split('\u0000') as [string, string]
      deps.metrics.objects.set(n, { class: cls, state })
    }
    for (const [cls, b] of bytesByClass) deps.metrics.bytes.set(b, { class: cls })
  }

  // Drift: a stored counter that differs is recounted under the organisation's lock and corrected.
  const storedBytes = new Map(stored.map((s) => [s.org_id, Number(s.bytes)]))
  const orgIds = new Set([...perOrg.keys(), ...storedBytes.keys()])
  let drifted = 0
  for (const orgId of orgIds) {
    const recomputed = perOrg.get(orgId)?.bytes ?? 0
    if ((storedBytes.get(orgId) ?? 0) === recomputed) continue
    const fixed = await deps.db.withOrg(
      orgId,
      async (tx) => {
        await tx.sql`insert into storage_usage (org_id) values (${orgId}) on conflict (org_id) do nothing`
        const [row] = await tx.sql`select bytes::text as bytes from storage_usage where org_id = ${orgId} for update`
        const names = [...counting]
        const [now] =
          names.length === 0
            ? [{ used: '0' }]
            : await tx.sql`
                select coalesce(sum(size_bytes), 0)::text as used from objects
                where org_id = ${orgId} and state in ('pending', 'verifying', 'ready') and class = any(${`{${names.join(',')}}`}::text[])`
        const was = Number(row?.bytes ?? 0)
        const is = Number(now?.used ?? 0)
        if (was !== is) await tx.sql`update storage_usage set bytes = ${is}, updated_at = now() where org_id = ${orgId}`
        return { was, is }
      },
      { name: 'storage.usage.fix' },
    )
    if (fixed.was !== fixed.is) {
      drifted++
      deps.log?.warn('Storage usage drifted', { event: 'storage_usage_drift', org_id: orgId, stored_bytes: fixed.was, recomputed_bytes: fixed.is })
    }
    const o = perOrg.get(orgId)
    if (o) o.bytes = fixed.is
  }

  for (const [orgId, o] of perOrg) {
    const report: StorageUsageReport = {
      orgId,
      bytes: o.bytes,
      byClass: [...o.byClass].map(([cls, c]) => ({ class: cls, bytes: c.bytes, objects: c.objects })).sort((a, b) => a.class.localeCompare(b.class)),
    }
    for (const [name, sink] of usageSinks) {
      try {
        await sink(report)
      } catch (err) {
        deps.log?.warn('A storage usage sink failed', { event: 'storage_usage_sink_failed', sink: name, org_id: orgId, err })
      }
    }
  }
  return { organisations: perOrg.size, drifted }
}
