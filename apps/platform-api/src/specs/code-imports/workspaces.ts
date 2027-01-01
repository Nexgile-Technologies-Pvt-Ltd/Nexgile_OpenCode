/**
 * Uploaded code in a person's own cloud workspace (RPO-17), where coding threads work on it.
 *
 * A project decides who sees its code, and a workspace holds the files as they are, secrets included. So a workspace gets
 * an upload only from a person who may edit the project's documents (an organisation's owners and admins may), and keeps it
 * only as long as they may: after that the upload leaves the list its runner reads, which deletes the copy. An imported
 * database is in no such workspace, and the agents of a project get their repositories from the project (DBR-1.2).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { WORKSPACE_UPLOADS_MAX, type WorkspaceUpload } from '@nexgile/platform-client'
import { memberMay } from '../../authz/own-roles.ts'
import type { PlatformConfig } from '../../config.ts'
import { egressHostsOf, registerWorkspaceEgressHosts } from '../../modules/runners/env.ts'
import { projectRowMay } from '../authz.ts'

/** SQL: `userId` may take the import of the repository `r` into a workspace (the roles as `combineRoles` has them). */
const mayTake = (tx: OrgTx, userId: ReturnType<OrgTx['fragment']> | string) => tx.fragment`exists (
  select 1 from code_imports i
  join spec_projects p on p.org_id = i.org_id and p.id = i.project_id and p.archived_at is null
  join memberships m on m.org_id = i.org_id and m.user_id = ${userId}
  left join spec_project_members pm on pm.org_id = i.org_id and pm.project_id = i.project_id and pm.user_id = m.user_id
  where i.org_id = r.org_id and i.repository_id = r.id and i.kind = 'archive'
    and (${memberMay(tx, 'specs.manage')} or (${memberMay(tx, 'specs.work')} and ${projectRowMay(tx, 'document.edit')})))`

/** SQL: the workspace `w` may have the repository `r`: every one of a Git host, and an import when its owner may take it. */
export const inWorkspace = (tx: OrgTx) => tx.fragment`(r.provider <> 'import' or w.kind <> 'interactive' or ${mayTake(tx, tx.fragment`w.owner_user_id`)})`

/**
 * A workspace that has an import fetches it from this service (`importCloneUrl`), as it does a repository whose Git server is
 * behind a relay (RPO-9, `relayedServerUrl`), so its runner may reach that host too; one that has none may not. Returns a function that removes the registration (PLT-07's `registerWorkspaceEgressHosts`).
 */
export function registerImportHosts(db: Db, config: Pick<PlatformConfig, 'specsAgent'>): () => void {
  return registerWorkspaceEgressHosts(async (orgId, workspaceId) => {
    const rows = await db.withOrg(
      orgId,
      (tx) => tx.named('specs.code_imports.egress_hosts')`
        select 1 from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
        where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.removed_at is null
          and (r.provider = 'import' or exists (select 1 from git_token_credentials c where c.org_id = r.org_id and c.installation_id = r.installation_id and c.relay_source is not null)) limit 1`,
      { name: 'specs.code_imports.egress_hosts' },
    )
    return rows.length > 0 ? egressHostsOf(config.specsAgent.mcpUrl) : []
  })
}

/** The uploads that `userId` may take into a workspace of their own, those of `ids` or all; the last changed first. */
export async function uploadsFor(tx: OrgTx, userId: string, ids?: readonly string[]): Promise<WorkspaceUpload[]> {
  if (ids?.length === 0) return []
  const rows = await tx.named('specs.code_imports.for_person')<WorkspaceUpload>`
    select r.id as "repositoryId", i.id as "importId", i.name, r.full_name as "fullName", p.id as "projectId", p.key as "projectKey", p.name as "projectName", v.number as version, coalesce(v.named, v.file_name) as "versionName"
    from repositories r
    join code_imports i on i.org_id = r.org_id and i.repository_id = r.id and i.kind = 'archive'
    join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
    join lateral (select number, named, file_name from code_import_versions where org_id = i.org_id and import_id = i.id and state = 'ready' order by number desc limit 1) v on true
    where r.org_id = ${tx.orgId} and r.provider = 'import' and r.removed_at is null and ${mayTake(tx, userId)}
      and ${ids ? tx.fragment`r.id in ${tx.sql(ids.map((id) => id.toLowerCase()))}` : tx.fragment`true`}
    order by i.updated_at desc, i.id
    limit ${WORKSPACE_UPLOADS_MAX}`
  return [...rows]
}
