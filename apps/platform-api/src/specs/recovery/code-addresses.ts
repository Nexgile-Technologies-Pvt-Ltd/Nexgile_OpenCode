/** Where the repositories of a project stand on their Git hosts, by the connection's id: a place in the code opens there. */
import type { OrgTx } from '@nexgile/db'
import { repositoryUrlSql } from '../code-imports/address.ts'
import type { CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import { uuidArray } from '../work-items/rules.ts'

export async function codeAddresses(tx: OrgTx, ids: readonly string[]): Promise<Map<string, CodeRepositoryAddress & { gitRepositoryId: string }>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.report_addresses')<CodeRepositoryAddress & { id: string; gitRepositoryId: string }>`
    select c.id, c.git_repository_id as "gitRepositoryId", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}
