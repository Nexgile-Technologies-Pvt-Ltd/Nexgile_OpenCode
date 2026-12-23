/**
 * RUL-7: the commit of each repository that the rules of a feature document are known to be right at
 * (`feature_code_commits`): from there on **What changed?** compares.
 *
 * - The first one comes from the document's evidence (RUL-1). That moves on to newer commits with every push it is found
 *   in, so the commit is kept before a push is followed (`rule-evidence/pushes.ts`): of evidence that is lost already the
 *   one it was last found at, else of the oldest evidence.
 * - After that it moves only when a look found that the code does what it did, when the agent read what changed, or when
 *   somebody said that the rules are right as they are. Not when a run left the feature out, failed or was stopped: the
 *   next one starts from the same commit.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecheckItemRow } from './store.ts'

export interface FeatureCommit {
  documentId: string
  repositoryId: string
  commit: string
  /** Since when: evidence that was lost before is known already. */
  foundAt: Date
}

/** Keeps the first commit of the features that have evidence in a repository and none yet. */
export async function rememberFirstCommits(tx: OrgTx, projectId: string, repositoryId: string): Promise<void> {
  await tx.named('specs.feature_rechecks.first_commits')`
    insert into feature_code_commits (org_id, project_id, document_id, repository_id, commit_sha, found_at)
    select distinct on (r.document_id) x.org_id, x.project_id, r.document_id, x.repository_id, x.commit_sha, r.created_at
    from requirement_source_code x
      join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id and r.removed_at is null
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id = ${repositoryId} and x.state in ('checked', 'changed', 'gone') and x.commit_sha is not null
    order by r.document_id, (x.state = 'checked'), x.changed_at, r.created_at, r.id
    on conflict (org_id, document_id, repository_id) do nothing`
}

export async function readCommits(tx: OrgTx, projectId: string, repositoryId: string): Promise<Map<string, FeatureCommit>> {
  const rows = await tx.named('specs.feature_rechecks.commits')<FeatureCommit>`
    select document_id as "documentId", repository_id as "repositoryId", commit_sha as commit, found_at as "foundAt" from feature_code_commits
    where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id = ${repositoryId}`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** The commits of now that a look saw a feature at. */
export const commitsOf = (item: Pick<RecheckItemRow, 'documentId' | 'commits'>) => item.commits.map((c) => ({ documentId: item.documentId, repositoryId: c.repositoryId, commit: c.to }))

/** The rules of these features are right at these commits, as a look at `at` saw them. A repository that was disconnected meanwhile has none. */
export async function writeCommits(tx: OrgTx, projectId: string, commits: ReadonlyArray<Pick<FeatureCommit, 'documentId' | 'repositoryId' | 'commit'>>, at: Date): Promise<void> {
  if (commits.length === 0) return
  await tx.named('specs.feature_rechecks.commits_write')`
    insert into feature_code_commits (org_id, project_id, document_id, repository_id, commit_sha, found_at)
    select ${tx.orgId}, ${projectId}, d.id, c.id, w.commit, ${at}
    from jsonb_to_recordset((${{ v: commits }}::jsonb) -> 'v') as w("documentId" uuid, "repositoryId" uuid, commit text)
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = w."documentId"
      join spec_project_repositories c on c.org_id = ${tx.orgId} and c.id = w."repositoryId"
    on conflict (org_id, document_id, repository_id) do update set commit_sha = excluded.commit_sha, found_at = excluded.found_at`
}
