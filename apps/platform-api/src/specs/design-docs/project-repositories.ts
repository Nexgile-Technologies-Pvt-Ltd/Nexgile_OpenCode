/**
 * The repositories a project is connected to, with what the project says of their code: read by the code coverage, the
 * drift checks, the link checks (RPO-11: whose submodules may be another one of them) and the lookups of missing links.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_REPOSITORIES_MAX } from '@nexgile/platform-client'
import { databaseCopySql } from '../code-imports/kinds.ts'
import { ownerAndName } from '../repo-sync/store.ts'
import type { ProjectRepository } from './code-rules.ts'

/**
 * All of the project's connected repositories, the first connected first (the one a document's links point into by
 * default), imported databases last. Never a part of them: whoever looks for one would say that it is not connected.
 */
export async function projectRepositories(tx: OrgTx, projectId: string): Promise<ProjectRepository[]> {
  const rows = await tx.named('specs.design_docs.coverage.repositories')<Omit<ProjectRepository, 'owner' | 'name'>>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider,
           r.full_name as "fullName", r.clone_url as "cloneUrl", r.default_branch as "defaultBranch", c.specs_root as "specsRoot", c.steering_root as "steeringRoot",
           (r.removed_at is not null) as removed, c.code_folders as "codeFolders", c.code_rules_note as "codeRulesNote", c.code_areas as "codeAreas",
           c.code_page as "codePage", (select f.base_id from project_forks f where f.org_id = c.org_id and f.repository_id = c.id) as "forkOf"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    order by ${databaseCopySql(tx)}, c.created_at, c.id
    limit ${PROJECT_REPOSITORIES_MAX}`
  return rows.map((r) => ({ ...r, ...ownerAndName(r.fullName) }))
}
