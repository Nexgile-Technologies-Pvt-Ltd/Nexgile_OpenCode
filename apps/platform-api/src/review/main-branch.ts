/** LST (#2305): an automatic review "only into these branches" goes on when the main branch gets another name at the host (modules/git/main-branch.ts). */
import type { FollowsMainBranch } from '../modules/git/main-branch.ts'

/** Who changed the settings last stays as it was: nobody did. The version is another one, so that a page that is open does not bring the earlier name back. */
export const followInReviews: FollowsMainBranch = async (tx, { repositoryId, from, to }) =>
  (
    await tx.named('review.main_branch')<{ id: string }>`
      update review_repositories set version = version + 1,
        branches = case when ${to}::text = any(branches) then array_remove(branches, ${from}::text) else array_replace(branches, ${from}::text, ${to}::text) end
      where org_id = ${tx.orgId} and repository_id = ${repositoryId} and ${from}::text = any(branches) returning repository_id as id`
  ).length
