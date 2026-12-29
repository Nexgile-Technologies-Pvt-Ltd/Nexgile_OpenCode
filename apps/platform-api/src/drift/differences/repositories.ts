/** The Git repositories that the code of differences is in, as their pages on the host need them, and who of a project may not see its code. */
import type { OrgTx } from '@nexgile/db'
import type { GitProvider } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { repositoryUrlSql } from '../../specs/code-imports/address.ts'
import { unreadColumns, type UnreadColumns } from '../../specs/repo-sync/unread.ts'

export interface RepositoryRow extends UnreadColumns {
  id: string
  fullName: string
  provider: GitProvider | null
  htmlUrl: string | null
  /** It is one of the project's, also while it cannot be read (`unreadWhy`). */
  isConnected: boolean
}

export async function repositoriesOf(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, RepositoryRow>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.repositories_of')<RepositoryRow>`
    select r.id, r.full_name as "fullName", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl",
      exists (select 1 from spec_project_repositories c where c.org_id = r.org_id and c.project_id = ${projectId} and c.git_repository_id = r.id) as "isConnected", ${unreadColumns(tx)}
    from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/**
 * Who reads a project's work items, or comments on its documents, without seeing all of what a difference names. `parts`: people with a role on a part of it
 * (SGN-7), who see neither its code nor its other documents. `guests`: guests of the whole project (SGN-10), who see its documents and no code.
 */
export async function readersOfLess(tx: OrgTx, projectId: string): Promise<{ parts: boolean; guests: boolean }> {
  const [row] = await tx.named('drift.differences.readers_of_less')<{ parts: boolean; guests: boolean }>`
    select exists (select 1 from spec_project_area_members a where a.org_id = ${tx.orgId} and a.project_id = ${projectId}) as parts,
      exists (select 1 from org_guest_grants g where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.spec_id is null and g.document_id is null and g.ended_at is null and g.ends_at > now()) as guests`
  return row!
}
