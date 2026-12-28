/**
 * DFT-2: the comment and the check of a pull request are written again when somebody decides a difference that its checks found,
 * and when one ends, opens again or counts from the merge on (shown.ts has what they say).
 */
import { onSpecsActivity, type SpecsActivityEntry } from '../../specs/activity.ts'
import { wantsHostComment } from '../comment.ts'
import type { DriftEnv } from '../env.ts'
import { enqueueGitHubWrite } from '../github-writes.ts'
import { readDriftSettings } from '../settings.ts'
import { newestVerdictOf, readCheck } from '../store.ts'

export const DIFFERENCES_COMMENT_SUBSCRIBER = 'drift.differences.comment'

/** Queues that the pull requests whose checks found this difference say how it stands now. Answers how many. */
export async function writeCommentsAgain(env: Pick<DriftEnv, 'db'>, entry: Pick<SpecsActivityEntry, 'id' | 'orgId' | 'objectId'>): Promise<number> {
  const { objectId } = entry
  if (!objectId) return 0
  return env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const pullRequests = await tx.named('drift.differences.pull_requests_of')<{ projectId: string; repositoryId: string; prNumber: number }>`
        select distinct f.project_id as "projectId", f.repository_id as "repositoryId", f.pr_number as "prNumber" from drift_difference_findings f
        where f.org_id = ${tx.orgId} and f.found_by = 'pull_request' and f.repository_id is not null and f.pr_number is not null
          and (f.difference_id = ${objectId} or f.difference_id in (select id from drift_differences where org_id = ${tx.orgId} and same_as = ${objectId}))
        order by f.repository_id, f.pr_number`
      let written = 0
      for (const { projectId, repositoryId, prNumber } of pullRequests) {
        const id = await newestVerdictOf(tx, repositoryId, prNumber)
        const row = id ? await readCheck(tx, id) : null
        if (!row || row.projectId !== projectId || row.status === 'stale') continue
        const settings = await readDriftSettings(tx, projectId)
        // GitHub's page of the check has the same words; a connected host's status has one line, which stays
        if (row.provider === 'github') await enqueueGitHubWrite(tx, row.id, 'sync', `difference:${entry.id}`)
        if (settings && wantsHostComment(row, settings.comment)) await enqueueGitHubWrite(tx, row.id, 'comment', `difference:${entry.id}`)
        written++
      }
      return written
    },
    { name: DIFFERENCES_COMMENT_SUBSCRIBER },
  )
}

/** Follows the differences (API and worker roles: a person decides in one, a push ends one in the other). Returns what removes it. */
export function keepCommentsCurrent(envOf: () => DriftEnv): () => void {
  return onSpecsActivity(DIFFERENCES_COMMENT_SUBSCRIBER, ['specs.difference.decided', 'specs.difference.asked', 'specs.difference.gone', 'specs.difference.reopened', 'specs.difference.merged'], async (entry) => {
    await writeCommentsAgain(envOf(), entry)
  })
}
