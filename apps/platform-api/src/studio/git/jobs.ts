/**
 * The jobs that keep projects and their folders in step (STU-11).
 *
 * - `studio.git.sync` (payload `{ projectId, crowded? }`): one project (`sync.ts`). Queued with each change here or there.
 * - `studio.git.branches` (`outside.ts`): the branches that somebody made in the repository of a project.
 * - `studio.git.sweep`, every five minutes: projects whose job was lost, folders on a host that did not tell of a push for a day (every
 *   `lookMinutes`), and every folder once a day, because a host's message can be lost too.
 */
import { STUDIO_GIT_LIMITS as L } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { uuidList } from '../lists.ts'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import type { StudioGitEnv } from './env.ts'
import { askGit, queueSync, SYNC_JOB } from './links.ts'
import { BRANCHES_JOB, lookForBranches, type PushedBranch } from './outside.ts'
import { syncProject } from './sync.ts'

export const SWEEP_JOB = 'studio.git.sweep'
const SWEEP_SECONDS = 300
/** Projects of one sweep: the ones looked at longest ago go first, and the next sweep has the rest. */
const BATCH = 500
const DAY_MS = 86_400_000

export async function sweepProjects(env: Pick<StudioGitEnv, 'enabled' | 'queue'>, db: Db, now: Date): Promise<number> {
  const due = await dueWhereOn(BATCH, env.enabled, (without, limit) => db.system(
    'studio.git',
    (tx) => tx.named('studio.git.due')<{ orgId: string; projectId: string; left: boolean }>`
      select l.org_id as "orgId", l.project_id as "projectId", l.asked <> l.done as left
      from studio_git_links l
        join studio_projects p on p.org_id = l.org_id and p.id = l.project_id and (p.deleted_at is null or l.start = 'delete')
        join repositories r on r.org_id = l.org_id and r.id = l.repository_id
      where (l.lease_until is null or l.lease_until < ${now}) and coalesce((l.problem->>'retryAt')::timestamptz, ${now}) <= ${now}
        and case when l.asked <> l.done then true
          when r.provider <> 'github' and (r.push_reported_at is null or r.push_reported_at < ${new Date(now.getTime() - DAY_MS)}) then l.looked_at < ${new Date(now.getTime() - L.lookMinutes * 60_000)}
          else l.looked_at < ${new Date(now.getTime() - DAY_MS)} end
        and l.org_id <> all(${uuidList(tx, without)})
      order by l.looked_at nulls first, l.project_id limit ${limit}`,
    { name: 'studio.git.due' },
  ))
  const slot = Math.floor(now.getTime() / 1000 / SWEEP_SECONDS)
  for (const { orgId, projectId, left } of due) {
    await db.withOrg(orgId, async (tx) => void (await (left ? queueSync(env.queue, tx, projectId, `sweep:${slot}`) : askGit(env.queue, tx, projectId))), { name: 'studio.git.sweep' })
  }
  return due.length
}

export function registerStudioGitJobs(registry: JobRegistry, env: () => StudioGitEnv): void {
  if (registry.has(SYNC_JOB)) return
  registry.register(SYNC_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${SYNC_JOB} needs the job's organisation`)
      await syncProject(env(), ctx.orgId, String(payload.projectId), Number(payload.crowded ?? 0))
    },
  })
  registry.register(BRANCHES_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${BRANCHES_JOB} needs the job's organisation`)
      await lookForBranches(env(), ctx.orgId, String(payload.projectId), (payload.pushed as PushedBranch | undefined) ?? null)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const asked = await sweepProjects(env(), ctx.db, ctx.now())
      if (asked > 0) ctx.log.info('Folders of Studio projects are looked at', { event: SWEEP_JOB, projects: asked })
    },
  })
}
