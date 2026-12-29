/**
 * The documents of a project that belong to no spec, by the name that stands in their address: what the product does today
 * (the features), its designs, what it is for and how the team works. `list_spec_documents` lists them
 * (`projectDocumentsOf` in `reads.ts`); `read_spec_document` reads one by its name.
 *
 * Runs in a `withOrg` transaction as the person. Who has a part of the project (SGN-7) gets the documents of that part: the database
 * holds back the others.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProjectLevelDocKind } from '@nexgile/platform-client'
import { familyOf, namesArray } from '../specs/former-names.ts'

/** How many features the person finds in the project; a retired one is not counted. */
export async function countFeatures(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('mcp.feature_count')<{ n: number }>`
    select count(*)::int as n from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and deleted_at is null and retired_at is null and kind = 'feature'`
  return row!.n
}

/** The live documents of this name, those that are called so now first: in one project, or in all of the organisation. */
export async function projectDocumentsNamed(tx: OrgTx, projectId: string | null, kind: ProjectLevelDocKind, name: string): Promise<Array<{ id: string; projectId: string; projectKey: string }>> {
  return tx.named('mcp.project_document_named')<{ id: string; projectId: string; projectKey: string }>`
    select id, "projectId", "projectKey" from (
      select distinct on (p.id) d.id, p.id as "projectId", p.key as "projectKey" from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
      where d.org_id = ${tx.orgId} and (${projectId}::uuid is null or d.project_id = ${projectId}::uuid) and d.spec_id is null and d.deleted_at is null
        and d.kind = any(${namesArray(familyOf(kind))}::text[]) and (d.name = ${name} or ${name} = any(d.former_names))
      order by p.id, d.name = ${name} desc, d.kind = ${kind} desc) named
    order by "projectKey" limit 20`
}
