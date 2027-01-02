/**
 * RPO-2.2: what the platform last heard of the default branch of a repository (`repositories.head_*`), so that a push the webhook reports and
 * one the look finds (push-look.ts for GitLab, Azure DevOps and Bitbucket, read-again.ts for all) are the same push, and start one thing.
 */
import type { OrgTx } from '@nexgile/db'
import { tellMainBranch } from './main-branch-queue.ts'

export interface HeadReport {
  branch: string
  commit: string
  /** What reports it: the webhook's delivery, or the look. A delivery that is tried again reports the same. */
  source: string
  /** When the webhook's delivery arrived, or the look. */
  at: Date
}

/** How the source of a head begins that the platform found itself, by a look or by reading again. */
export const LOOKED = 'look:'

interface HeadRow {
  branch: string | null
  commit: string | null
  source: string | null
  checkedAt: Date | null
}

/**
 * Keeps that a webhook reported a push of the repository, to any branch or tag, and the default branch its message names
 * (null when the host does not say it). Tells whether that is another one than before: what the push starts then reads the
 * new branch at once, and the caller has the list refreshed, since a message that comes late can name an old one.
 */
export async function keepPushReported(tx: OrgTx, repositoryId: string, at: Date, defaultBranch: string | null): Promise<boolean> {
  const [row] = await tx.named('git.heads.reported')<{ changed: boolean; branch: string | null }>`
    update repositories r set push_reported_at = greatest(r.push_reported_at, ${at}), pushed_at = greatest(r.pushed_at, ${at}), default_branch = coalesce(${defaultBranch}::text, r.default_branch),
      earlier_branch = case when before.default_branch <> ${defaultBranch}::text then before.default_branch else r.earlier_branch end,
      earlier_branch_until = case when before.default_branch <> ${defaultBranch}::text then ${at}::timestamptz else r.earlier_branch_until end
    from (select id, default_branch from repositories where org_id = ${tx.orgId} and id = ${repositoryId} for update) before
    where r.org_id = ${tx.orgId} and r.id = before.id
    returning r.default_branch is distinct from before.default_branch as changed, before.default_branch as branch`
  if (row?.changed && row.branch !== null) await tellMainBranch(tx, [{ id: repositoryId, branch: row.branch }], at)
  return row?.changed ?? false
}

/**
 * Keeps the head of the default branch a webhook's delivery reports, and tells whether its push is to be published. It is
 * not when something else already reported this very head: the push was published then. (A head without a source is one a
 * first look saw, which published nothing.) A delivery that comes late, after a newer report, is published and leaves the
 * newer head. `isSentOnce`: the host sends a push once (GitHub), so another delivery of the same commit is one that a person sent again, and only
 * a push that a look found counts as told.
 */
export async function reportHead(tx: OrgTx, repositoryId: string, r: HeadReport, { isSentOnce = false } = {}): Promise<boolean> {
  const [known] = await tx.named('git.heads.known')<HeadRow>`
    select head_branch as branch, head_commit as commit, head_source as source, head_checked_at as "checkedAt"
    from repositories where org_id = ${tx.orgId} and id = ${repositoryId} for update`
  if (!known) return false
  const same = known.commit === r.commit && known.branch === r.branch
  if (same && known.source !== null && known.source !== r.source && (!isSentOnce || known.source.startsWith(LOOKED))) return false
  if (known.source !== null && known.checkedAt !== null && known.checkedAt > r.at) return true
  await tx.named('git.heads.report')`
    update repositories set head_branch = ${r.branch}, head_commit = ${r.commit}, head_source = ${r.source}, head_checked_at = ${r.at}
    where org_id = ${tx.orgId} and id = ${repositoryId}`
  return true
}

/** A repository whose default branch is to be looked at. */
export interface HeadToLookAt {
  id: string
  installationId: string
  defaultBranch: string
  headBranch: string | null
  headCommit: string | null
}

/**
 * Keeps what a look found. `moved` when the branch went from the commit known before to another one; `switched` when the default
 * branch is another one now and stands at another commit; `first` when nothing was known of the repository, so that nothing can be said to be
 * pushed; `same`, also where the branch only got another name; or `overtaken` when a delivery reported a head meanwhile, which is newer than
 * what the look read. `isFirstTold`: what the look found is told also when it is the first.
 */
export async function keepLook(tx: OrgTx, repo: HeadToLookAt, r: Omit<HeadReport, 'branch'>, { isFirstTold = false } = {}): Promise<'moved' | 'switched' | 'first' | 'same' | 'overtaken'> {
  const result = repo.headCommit === null ? 'first' : repo.headCommit === r.commit ? 'same' : repo.headBranch === repo.defaultBranch ? 'moved' : 'switched'
  const rows = await tx.named('git.heads.look')`
    update repositories
    set head_branch = ${repo.defaultBranch}, head_commit = ${r.commit}, head_checked_at = ${r.at},
        head_source = case when ${result === 'same'} then head_source when ${result !== 'first' || isFirstTold} then ${r.source} end,
        pushed_at = case ${result}::text when 'moved' then greatest(pushed_at, ${r.at}) else pushed_at end
    where org_id = ${tx.orgId} and id = ${repo.id}
      and head_commit is not distinct from ${repo.headCommit}::text and head_branch is not distinct from ${repo.headBranch}::text
    returning id`
  return rows.length === 0 ? 'overtaken' : result
}

/** A look that got no answer, or found no such branch: the repository takes its next turn, and keeps the head known before. */
export async function keepNoHead(tx: OrgTx, repositoryId: string, at: Date): Promise<void> {
  await tx.named('git.heads.none')`update repositories set head_checked_at = ${at} where org_id = ${tx.orgId} and id = ${repositoryId}`
}
