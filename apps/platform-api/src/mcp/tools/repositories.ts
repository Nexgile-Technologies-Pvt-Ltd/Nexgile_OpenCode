/**
 * Where SYNC-1.1's tools find a repository their arguments name: a Git repository connected to a live project of the
 * organisation that the person may see (`project.view`, their role alone; every project role, Viewers too, as Ask the
 * agent reads the code of the project's repositories). The argument is the repository's id (`repositories.id`, the
 * `repositoryId` of a code push trigger and of its runs), the project's connection to it (`spec_project_repositories.id`,
 * as SPC-09's link routes name it) or its `owner/name` (any case, as get_work_item lists it). A repository the person
 * cannot see through any project is not found, never forbidden.
 */
import type { SpecsRepositoryProvider } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { SpecsActor } from '../../specs/authz.ts'
import type { McpToolDeps } from './define.ts'
import { canSee } from './lookup.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface VisibleRepository {
  /** `repositories.id`. */
  id: string
  fullName: string
  provider: SpecsRepositoryProvider
  /** The repository was removed from the organisation's GitHub App installation or its connection of another Git host (or that was). */
  removed: boolean
  /** The project it was found through, and that project's connection to it (`spec_project_repositories.id`). */
  projectId: string
  connectionId: string
}

/**
 * The repository `ref` names, connected to a live project the person may see (with `projectId`, to that project only;
 * the oldest connection when several projects have it), or null.
 */
export async function findVisibleRepository(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, ref: string, projectId: string | null = null): Promise<VisibleRepository | null> {
  const id = UUID.test(ref) ? ref.toLowerCase() : null
  const rows = await tx.named('mcp.repository_by_ref')<VisibleRepository>`
    select r.id, r.full_name as "fullName", r.provider, (r.removed_at is not null) as removed, c.project_id as "projectId", c.id as "connectionId"
    from spec_project_repositories c
    join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
    where c.org_id = ${tx.orgId}
      and (${id}::uuid is not null and (r.id = ${id}::uuid or c.id = ${id}::uuid) or ${id}::uuid is null and lower(r.full_name) = lower(${ref}))
      and (${projectId}::uuid is null or c.project_id = ${projectId}::uuid)
    order by c.created_at, c.id
    limit 50`
  for (const r of rows) if (await canSee(deps, tx, actor, 'project.view', { projectId: r.projectId })) return r
  return null
}
