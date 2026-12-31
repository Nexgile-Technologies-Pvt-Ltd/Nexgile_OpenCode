/**
 * `studio.projects.purge` (daily, STU-2): a project that was deleted 30 days ago goes for good, with all its versions (`purge.ts`). The system
 * task `retention.sweep` finds them across organisations (ids only). Each goes by itself: one that cannot be deleted keeps no other from it.
 */
import { isDbUnavailable, type Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { purgeProject } from './purge.ts'
import { goneBefore } from './store.ts'

export const STUDIO_PURGE_JOB = 'studio.projects.purge'
const PAGE = 100
const HOUR = 3_600_000

export interface Purged {
  gone: number
  /** The projects that could not be deleted. The next run tries again. */
  failed: Array<{ orgId: string; id: string; error: unknown }>
}

export async function purgeDeletedProjects(db: Db, nowMs: number, stop?: AbortSignal): Promise<Purged> {
  const before = goneBefore(nowMs)
  const purged: Purged = { gone: 0, failed: [] }
  let last: { at: string; isMain: boolean; id: string } | null = null
  for (;;) {
    const due: Array<{ orgId: string; id: string; at: string; isMain: boolean }> = await db.system(
      'retention.sweep',
      (tx) => tx.named('studio.projects.purge_due')<{ orgId: string; id: string; at: string; isMain: boolean }>`
        select org_id as "orgId", id, deleted_at::text as at, branch_of is null as "isMain" from studio_projects
        where deleted_at < ${before} and (${last === null} or (deleted_at, branch_of is null, id) > (${last?.at ?? null}::timestamptz, ${last?.isMain ?? null}::boolean, ${last?.id ?? null}::uuid))
        order by deleted_at, branch_of is null, id limit ${PAGE}`,
      { name: 'studio.projects.purge_due' },
    )
    for (const { orgId, id } of due) {
      if (stop?.aborted) return purged
      try {
        const gone = await purgeProject((fn) => db.withOrg(orgId, fn, { name: 'studio.projects.purge' }), id, (_tx, deletedAt) => deletedAt !== null && deletedAt < before)
        if (gone) purged.gone++
      } catch (error) {
        // Without a database the others fail as well, each after a long wait
        if (isDbUnavailable(error) && error.reason !== 'statement_timeout') throw error
        purged.failed.push({ orgId, id, error })
      }
    }
    if (due.length < PAGE) return purged
    last = due.at(-1)!
  }
}

export function registerStudioJobs(registry: JobRegistry): void {
  if (registry.has(STUDIO_PURGE_JOB)) return
  registry.register(STUDIO_PURGE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      // An hour later than anybody can bring one back, because the clocks of two servers are never quite the same
      const { gone, failed } = await purgeDeletedProjects(ctx.db, ctx.now().getTime() - HOUR, ctx.signal)
      ctx.log.info('Deleted projects of Studio are gone', { event: STUDIO_PURGE_JOB, deleted: gone, failed: failed.length })
      for (const { orgId, id, error } of failed) ctx.log.warn('A deleted project of Studio could not be deleted for good', { event: `${STUDIO_PURGE_JOB}.failed`, org_id: orgId, project_id: id, err: error })
      if (failed.length > 0) throw new Error(`${failed.length} deleted projects of Studio could not be deleted for good`, { cause: failed[0]!.error })
    },
  })
}
