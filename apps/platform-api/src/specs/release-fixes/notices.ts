/**
 * RPO-14: the notice that the default branch does not have a fix of a release branch (`specs.release_fixes.tell`), to the
 * project's Owners and Admins.
 *
 * Most fixes are picked onto the default branch the same day, so a fix is told about when it was open for `WAIT_MS`: the
 * look that found it queues one job for the project, at the first `TOLD_AT_HOUR` (UTC) after that. All fixes that are due
 * by then share the job, so a project gets one such notice a day at most, and each fix is told about once (`told_at`). Not
 * told: what is on the default branch by then, was closed or has a work item, and what cannot be told.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { readOnlyRow } from '../authz.ts'
import { adminsOf } from '../urgent-fixes/pull-request.ts'

export const TELL_JOB = 'specs.release_fixes.tell'
/** How long a fix waits for the default branch before somebody is told. */
export const WAIT_MS = 86_400_000
/** The hour (UTC) of the notices. */
export const TOLD_AT_HOUR = 6

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** When a fix found at `found` is told about: the first notice that is a day later or more. Pure. */
export function toldAt(found: Date): Date {
  const due = new Date(found.getTime() + WAIT_MS)
  const at = new Date(due)
  at.setUTCHours(TOLD_AT_HOUR, 0, 0, 0)
  return at.getTime() >= due.getTime() ? at : new Date(at.getTime() + 86_400_000)
}

/** Queues the project's notice for the fixes found now. */
export async function askToTell(queue: JobQueue, tx: OrgTx, projectId: string, found: Date): Promise<void> {
  const runAt = toldAt(found)
  await queue.enqueue({ kind: TELL_JOB, orgId: tx.orgId, payload: { projectId }, runAt, dedupeKey: `specs-release-fixes-tell:${projectId}:${runAt.toISOString().slice(0, 10)}` }, tx)
}

export interface NoticeEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'info'>
  /** `specs.release_fixes` for the organisation. */
  enabled: (orgId: string) => boolean
}

/** Tells the project's admins about the fixes that waited long enough; returns how many fixes. */
export async function tellOfFixes(env: NoticeEnv, orgId: string, projectId: string): Promise<number> {
  if (!env.enabled(orgId)) return 0
  const now = new Date(env.now())
  const told = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [project] = await tx.named('specs.release_fixes.project')<{ key: string }>`
        select p.key from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null and not ${readOnlyRow(tx)} for no key update of p`
      if (!project) return 0
      const due = await tx.named('specs.release_fixes.told')<{ id: string }>`
        update release_fixes set told_at = ${now}
        where org_id = ${tx.orgId} and project_id = ${projectId} and closed_at is null and answer = 'missing' and told_at is null and work_item_id is null
          and found_at <= ${new Date(now.getTime() - WAIT_MS)}
        returning id`
      if (due.length === 0) return 0
      await env.notifier.notify(tx, {
        type: 'specs.release_fixes.missing',
        orgId: tx.orgId,
        recipients: await adminsOf(tx, projectId),
        payload: { projectId, projectKey: project.key, fixes: due.length },
        dedupeKey: `release_fixes:${projectId}:${now.toISOString().slice(0, 10)}`,
      })
      return due.length
    },
    { name: 'specs.release_fixes.tell' },
  )
  if (told > 0) env.logger.info('A project was told about fixes that the default branch does not have', { event: 'specs.release_fixes.told', org_id: orgId, project_id: projectId, fixes: told })
  return told
}

export function registerReleaseFixNotices(registry: JobRegistry, envOf: () => NoticeEnv): void {
  if (registry.has(TELL_JOB)) return
  registry.register(TELL_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { projectId } = payload
      if (!ctx.orgId || typeof projectId !== 'string' || !UUID.test(projectId)) return
      await tellOfFixes({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() }, ctx.orgId, projectId)
    },
  })
}
