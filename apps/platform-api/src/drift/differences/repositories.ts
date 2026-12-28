/** The Git repositories that the code of differences is in, as their pages on the host need them. */
import type { OrgTx } from '@nexgile/db'
import type { GitProvider } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { repositoryUrlSql } from '../../specs/code-imports/address.ts'

export interface RepositoryRow {
  id: string
  fullName: string
  provider: GitProvider | null
  htmlUrl: string | null
  isConnected: boolean
}

export async function repositoriesOf(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, RepositoryRow>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.repositories_of')<RepositoryRow>`
    select r.id, r.full_name as "fullName", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl",
      r.removed_at is null and exists (select 1 from spec_project_repositories c where c.org_id = r.org_id and c.project_id = ${projectId} and c.git_repository_id = r.id) as "isConnected"
    from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}
