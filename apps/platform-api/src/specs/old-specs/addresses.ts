/** Where the code of a project is on its hosts, for the lines that a finding or a difference names. */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import type { CodeRepositoryAddress } from '../rule-evidence/rows.ts'

export const NOWHERE: CodeRepositoryAddress = { provider: null, htmlUrl: null }

/** Where the project's repositories of these names are; one that is no longer connected has no address. */
export async function addressesOf(tx: OrgTx, projectId: string, names: readonly string[]): Promise<Map<string, CodeRepositoryAddress>> {
  if (names.length === 0) return new Map()
  const rows = await tx.named('specs.old_specs.addresses')<CodeRepositoryAddress & { fullName: string }>`
    select r.full_name as "fullName", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.full_name = any(${textArray([...new Set(names)])}::text[])`
  return new Map(rows.map((r) => [r.fullName, r]))
}
