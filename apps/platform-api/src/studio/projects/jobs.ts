/**
 * `studio.projects.purge` (daily, STU-2): a project that was deleted 30 days ago goes for good, with all its versions. The system task
 * `retention.sweep` finds them across organisations (ids only); each organisation's projects are then deleted in a transaction of its
 * own, where the date is read again, because somebody may have brought one back.
 */
import type { Db } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS as L } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { purgeProjects } from './store.ts'

export const STUDIO_PURGE_JOB = 'studio.projects.purge'
/** Few at a time: one project can have 500 MB of versions. */
const BATCH = 20

export async function purgeDeletedProjects(db: Db, nowMs: number): Promise<number> {
  const before = new Date(nowMs - L.deletedDays * 86_400_000)
  let gone = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('studio.projects.purge_due')<{ orgId: string; id: string }>`
        select org_id as "orgId", id from studio_projects where deleted_at < ${before} order by deleted_at limit ${BATCH}`,
      { name: 'studio.projects.purge_due' },
    )
    let round = 0
    for (const [orgId, projects] of Map.groupBy(due, (project) => project.orgId)) {
      round += await db.withOrg(orgId, (tx) => purgeProjects(tx, projects.map((project) => project.id), before), { name: 'studio.projects.purge' })
    }
    gone += round
    if (due.length < BATCH || round === 0) return gone
  }
}

export function registerStudioJobs(registry: JobRegistry): void {
  if (registry.has(STUDIO_PURGE_JOB)) return
  registry.register(STUDIO_PURGE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await purgeDeletedProjects(ctx.db, ctx.now().getTime())
      ctx.log.info('Deleted projects of Studio are gone', { event: STUDIO_PURGE_JOB, deleted })
    },
  })
}
