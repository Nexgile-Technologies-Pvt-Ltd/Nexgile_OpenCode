/**
 * #2546: a project that can be changed again, because its system was opened again (RPL-9, parity/closing/service.ts), it was restored from the archive, or the project that
 * replaced it was deleted for good (jobs.ts), catches up by itself.
 * While it was closed, no push to its repositories was followed (`ofClosedProject`), and the next one may be weeks away.
 *
 * - Its repositories are read again (`git.repositories.read_again` with `always`): evidence, marks, links, new code, reports and differences hear of the branch as it is now. No
 *   automation starts, because nobody pushed.
 * - Their pull requests are looked through as when a repository is connected, for those that named a work item meanwhile.
 * - Each release branch that it watches is looked at from where its last look ended: these are not the default branch, and an old system's are seldom pushed.
 * - The pull requests of its open urgent fixes are read: one that was merged meanwhile owes its spec from now on.
 * - Its places of shared requirements (SGN-6) are asked about the newest version.
 *
 * What a look finds every day (publications and retirements that are due) goes on without this. It follows the activity, so a job does it and whoever opens the
 * project does not wait for it. Any number of times: everything that is queued here finds what is there.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { readAgainForProject } from '../modules/git/read-again-queue.ts'
import { onSpecsActivity } from './activity.ts'
import { findOpenProject } from './authz.ts'
import { enqueueBackfill } from './github/pr-sync.ts'
import { lookAgainAtBranches } from './release-fixes/pushes.ts'
import { enqueueIfBehind } from './shared-requirements/queue.ts'
import { readAgainForProject as readUrgentFixesAgain } from './urgent-fixes/queue.ts'

export const OPEN_AGAIN_SUBSCRIBER = 'open-again'

/** Queues what the project missed; nothing while it is still archived, or its system still switched off. */
export async function catchUp(db: Db, tx: OrgTx, projectId: string, at: Date): Promise<void> {
  if (!(await findOpenProject(tx, projectId))) return
  const repositories = await tx.named('specs.open_again.repositories')<{ id: string }>`
    select distinct r.id from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by r.id`
  await readAgainForProject(tx, repositories.map((r) => r.id), at)
  for (const { id } of repositories) await enqueueBackfill({ db }, tx, id)
  await lookAgainAtBranches(db, tx, projectId, at)
  await readUrgentFixesAgain(tx, projectId, at)
  const shared = await tx.named('specs.open_again.shared')<{ id: string }>`
    select s.source_id as id from requirement_source_shared s join requirement_sources r on r.org_id = s.org_id and r.id = s.source_id and r.removed_at is null
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    where s.org_id = ${tx.orgId} and d.project_id = ${projectId} order by s.source_id`
  if (shared.length > 0) await enqueueIfBehind(tx, shared.map((s) => s.id), at.getTime())
}

/** Follows the activity (API and worker roles); returns what stops it. */
export function startOpenAgain({ db, now }: { db: Db; now(): number }): () => void {
  return onSpecsActivity(OPEN_AGAIN_SUBSCRIBER, ['specs.closing.reopened', 'specs.project.restored'], async (entry) => {
    // the project of the new system says it too, and was never closed
    if (entry.verb === 'specs.closing.reopened' && entry.data.side !== 'old') return
    await db.withOrg(entry.orgId, (tx) => catchUp(db, tx, entry.projectId, new Date(now())), { name: 'specs.open_again' })
  })
}
