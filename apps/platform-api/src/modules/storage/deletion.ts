/**
 * Deletion hooks for OPS-07 (PLT-17 step 12): everything of an organisation, a workspace or a person, with every
 * version, here and in OPS-06's replica of the `objects` bucket. Each is idempotent and safe to run again after a
 * crash (the prefix deletes page 1,000 keys at a time and pick up where they stopped), and returns what this run
 * removed, for OPS-07's deletion record: the counts of a stopped run and the run that finishes add up to the total.
 * A replica that refuses throws, so the caller's step is retried and never marked done; the rows go only once the
 * stored objects are gone everywhere.
 *
 * - `deleteForOrg(orgId)`: the prefix `orgs/<orgId>/` in both buckets (and the replica), then the organisation's rows
 *   and its `storage_usage` row, with a `storage.org_purged` audit event. A soft-deleted organisation (PLT-04) keeps
 *   its objects until OPS-07 calls this.
 * - `deleteForWorkspace(orgId, workspaceId)`: the objects whose `workspace_id` is the workspace.
 * - `deleteForUser(userId)`: the prefix `users/<userId>/` (personal exports) and the `export` objects the person
 *   requested in any organisation (`storage.purge` in SYSTEM_DB_USES.md). What a person added to an organisation,
 *   such as knowledge files, stays with the organisation (OPS-07).
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import type { ObjectClassRegistry } from './classes.ts'
import { orgPrefix, userPrefix } from './keys.ts'
import { deleteEverywhere, mapLimit, uuidArray } from './lifecycle.ts'
import type { BucketName, ObjectStore } from './object-store.ts'
import { COUNTED_STATES, countingClasses } from './quota.ts'

export interface DeletionCounts {
  /** Keys removed from the store (with every version). */
  objects: number
  versions: number
  replicaVersions: number
  /** `objects` rows removed. */
  rows: number
}

export interface DeletionHooks {
  deleteForOrg(orgId: string): Promise<DeletionCounts>
  deleteForWorkspace(orgId: string, workspaceId: string): Promise<DeletionCounts>
  deleteForUser(userId: string): Promise<DeletionCounts>
}

export interface DeletionDeps {
  db: Db
  store: ObjectStore
  replica: ObjectStore | null
  classes: ObjectClassRegistry
  auditSink?: AuditSink
  log?: Logger
}

const ZERO = (): DeletionCounts => ({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })

export function createDeletionHooks(deps: DeletionDeps): DeletionHooks {
  const counting = new Set(countingClasses(deps.classes))
  const counted = new Set<string>(COUNTED_STATES)

  /** One by one (with every version, and the replica's), then their rows; a failure throws after the rest are done. */
  const deleteRows = async (
    rows: Array<{ id: string; bucket: BucketName; key: string }>,
    removeRows: (ids: string[]) => Promise<number>,
  ): Promise<DeletionCounts> => {
    const c = ZERO()
    const done: string[] = []
    let failure: unknown = null
    await mapLimit(rows, 16, async (r) => {
      try {
        const d = await deleteEverywhere(deps, r.bucket, r.key)
        c.objects++
        c.versions += d.versions
        c.replicaVersions += d.replicaVersions
        done.push(r.id)
      } catch (err) {
        failure ??= err
      }
    })
    for (let i = 0; i < done.length; i += 1000) c.rows += await removeRows(done.slice(i, i + 1000))
    if (failure) throw failure
    return c
  }

  return {
    async deleteForOrg(orgId) {
      const prefix = orgPrefix(orgId)
      const c = ZERO()
      for (const bucket of ['objects', 'exports'] as const) {
        const r = await deps.store.deletePrefix(bucket, prefix)
        c.objects += r.deletedObjects
        c.versions += r.deletedVersions
      }
      if (deps.replica) c.replicaVersions += (await deps.replica.deletePrefix('objects', prefix)).deletedVersions
      c.rows = await deps.db.withOrg(
        orgId,
        async (tx) => {
          const removed = await tx.sql`delete from objects where org_id = ${orgId} returning id`
          await tx.sql`delete from storage_usage where org_id = ${orgId}`
          await deps.auditSink?.record(
            {
              action: 'storage.org_purged',
              orgId,
              actor: { type: 'system', id: 'storage.delete_for_org' },
              target: { type: 'organization', id: orgId },
              outcome: 'success',
              details: { objects: c.objects, versions: c.versions, replica_versions: c.replicaVersions, rows: removed.length },
            },
            tx,
          )
          return removed.length
        },
        { name: 'storage.delete_for_org' },
      )
      deps.log?.info('Organisation objects deleted', { event: 'storage_purge', scope: 'org', org_id: orgId, ...countsLog(c) })
      return c
    },

    async deleteForWorkspace(orgId, workspaceId) {
      const c = ZERO()
      for (;;) {
        const rows = (await deps.db.withOrg(
          orgId,
          (tx) => tx.sql`select id, bucket, key from objects where org_id = ${orgId} and workspace_id = ${workspaceId} order by id limit 1000`,
          { name: 'storage.delete_for_workspace.list' },
        )) as Array<{ id: string; bucket: BucketName; key: string }>
        if (rows.length === 0) break
        const r = await deleteRows(rows, (ids) =>
          deps.db.withOrg(
            orgId,
            async (tx) => {
              const removed = (await tx.sql`
                with gone as (delete from objects where org_id = ${orgId} and id = any(${uuidArray(ids)}::uuid[]) returning id, class, state, size_bytes),
                  seals as (delete from object_seals s using gone where s.org_id = ${orgId} and s.object_id = gone.id)
                select class, state, size_bytes::text as size_bytes from gone`) as Array<{ class: string; state: string; size_bytes: string }>
              const freed = removed.filter((x) => counting.has(x.class) && counted.has(x.state)).reduce((n, x) => n + Number(x.size_bytes), 0)
              if (freed > 0) await tx.sql`update storage_usage set bytes = greatest(0, bytes - ${freed}), updated_at = now() where org_id = ${orgId}`
              return removed.length
            },
            { name: 'storage.delete_for_workspace.rows' },
          ),
        )
        c.objects += r.objects
        c.versions += r.versions
        c.replicaVersions += r.replicaVersions
        c.rows += r.rows
        if (rows.length < 1000) break
      }
      deps.log?.info('Workspace objects deleted', { event: 'storage_purge', scope: 'workspace', org_id: orgId, workspace_id: workspaceId, ...countsLog(c) })
      return c
    },

    async deleteForUser(userId) {
      const prefix = userPrefix(userId)
      const c = ZERO()
      // Personal exports: the person's own prefix (in the exports bucket, which has no replica).
      for (const bucket of ['objects', 'exports'] as const) {
        const r = await deps.store.deletePrefix(bucket, prefix)
        c.objects += r.deletedObjects
        c.versions += r.deletedVersions
      }
      c.rows += await deps.db.withUser(
        userId,
        async (tx) => (await tx.sql`delete from objects where org_id is null and owner_user_id = ${userId} returning id`).length,
        { name: 'storage.delete_for_user.personal' },
      )
      // Exports the person requested in any organisation.
      for (;;) {
        const rows = (await deps.db.system(
          'storage.purge',
          (tx) => tx.sql`select id, org_id, bucket, key from objects where class = 'export' and created_by = ${userId} order by id limit 1000`,
          { name: 'storage.delete_for_user.list' },
        )) as Array<{ id: string; org_id: string; bucket: BucketName; key: string }>
        if (rows.length === 0) break
        const r = await deleteRows(rows, async (ids) => {
          const byOrg = new Map<string, string[]>()
          for (const row of rows) if (ids.includes(row.id)) byOrg.set(row.org_id, [...(byOrg.get(row.org_id) ?? []), row.id])
          let n = 0
          for (const [orgId, orgIds] of byOrg) {
            n += await deps.db.withOrg(
              orgId,
              async (tx) => (await tx.sql`
                with gone as (delete from objects where org_id = ${orgId} and id = any(${uuidArray(orgIds)}::uuid[]) returning id),
                  seals as (delete from object_seals s using gone where s.org_id = ${orgId} and s.object_id = gone.id)
                select id from gone`).length,
              { name: 'storage.delete_for_user.exports' },
            )
          }
          return n
        })
        c.objects += r.objects
        c.versions += r.versions
        c.replicaVersions += r.replicaVersions
        c.rows += r.rows
        if (rows.length < 1000) break
      }
      deps.log?.info('Person objects deleted', { event: 'storage_purge', scope: 'user', user_id: userId, ...countsLog(c) })
      return c
    },
  }
}

const countsLog = (c: DeletionCounts) => ({ objects: c.objects, versions: c.versions, replica_versions: c.replicaVersions, rows: c.rows })
