/**
 * Where a cloud run may run (HND-02 steps 8 and 9): a person's interactive workspaces that they may work in (its owner
 * or an editor; a viewer only reads, and an editor who became an organisation viewer counts as one) and that hold a
 * repository connected to the project, and the one they used most recently (where they ran last, else the one active
 * last). The Run in cloud dialog offers them (`specs.cloudRuns.options`); `startCloudTask` takes the most recent one
 * when an automation names no workspace.
 */
import type { OrgTx } from '@nexgile/db'
import { mayThere, type OrgRole, placeIn, PROJECT_REPOSITORIES_MAX, type WorkspaceRole } from '@nexgile/platform-client'
import { isActiveRow, standingOfRow } from '../authz/own-roles.ts'
import type { Standing } from '../authz/policy.ts'
import { ApiError } from '../http/errors.ts'
import { isArchivedSql } from '../specs/repo-sync/unread.ts'
import { uuidArray } from '../specs/work-items/rules.ts'

export interface ProjectRepository {
  id: string
  fullName: string
  defaultBranch: string | null
}

export interface RunnableWorkspace {
  id: string
  name: string
  state: string
  /** The project's repositories the workspace holds, in the workspace's order. */
  repositories: string[]
  lastRun: Date | null
  lastActive: Date | null
}

interface WorkspaceRow extends Omit<RunnableWorkspace, 'repositories'> {
  role: WorkspaceRole | null
  who: Standing
  repositories: string[] | null
}

/** The repositories connected to the project (not removed), oldest connection first. No run starts in an import or an archived one, since its work ends in a pull request and nothing can be pushed there. */
export async function projectRepositories(tx: OrgTx, projectId: string): Promise<ProjectRepository[]> {
  return tx.named('handoff.options.repositories')<ProjectRepository>`
    select r.id, r.full_name as "fullName", r.default_branch as "defaultBranch"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and r.provider <> 'import' and not ${isArchivedSql(tx)}
    order by c.created_at, c.id limit ${PROJECT_REPOSITORIES_MAX}`
}

/** The names of the project's repositories that a run would start in, were they not archived at their Git host. */
export async function archivedRepositories(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('handoff.options.archived')<{ fullName: string }>`
    select r.full_name as "fullName" from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and r.provider <> 'import' and ${isArchivedSql(tx)}
    order by c.created_at, c.id limit ${PROJECT_REPOSITORIES_MAX}`
  return rows.map((r) => r.fullName)
}

/** 409 for work that would go to an archived repository. */
export const repositoryArchived = (names: readonly string[]): ApiError =>
  new ApiError('conflict', `${names.slice(0, 5).join(', ')} ${names.length === 1 ? 'is' : 'are'} archived on the Git host, so nothing can be pushed there.`, { details: { reason: 'repository_archived' } })

/**
 * `userId`'s workspaces they may work in that hold one of `repositoryIds`, oldest first (`onlyId`: that workspace
 * only). An unknown, deleted or `specs_agent` workspace, or one they are not on, is left out.
 */
export async function runnableWorkspaces(tx: OrgTx, userId: string, repositoryIds: readonly string[], onlyId?: string): Promise<RunnableWorkspace[]> {
  if (repositoryIds.length === 0) return []
  const rows = await tx.named('handoff.options.workspaces')<WorkspaceRow>`
    select w.id, w.name, w.state, a.role, ${standingOfRow(tx)} as who, w.last_active_at as "lastActive",
      array(select wr.repository_id::text from workspace_repositories wr
            where wr.org_id = w.org_id and wr.workspace_id = w.id and wr.repository_id = any(${uuidArray(repositoryIds)}::uuid[]) order by wr.position) as repositories,
      greatest((select max(x.created_at) from work_item_runs x where x.org_id = w.org_id and x.workspace_id = w.id and x.requested_by = ${userId}),
        (select max(t.created_at) from cowork_threads t where t.org_id = w.org_id and t.workspace_id = w.id and t.acts_for = ${userId})) as "lastRun"
    from workspaces w
      join workspace_access a on a.workspace_id = w.id and a.user_id = ${userId}
      join memberships m on m.org_id = w.org_id and m.user_id = ${userId} and ${isActiveRow(tx)}
    where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted'
      and (${onlyId ?? null}::uuid is null or w.id = ${onlyId ?? null}::uuid)
    order by w.created_at, w.id limit 500`
  return rows
    .filter((w) => mayThere(placeIn(w.role, w.who), 'cowork.threads.start') && (w.repositories?.length ?? 0) > 0)
    .map((w) => ({ id: w.id, name: w.name, state: w.state, repositories: w.repositories ?? [], lastRun: w.lastRun, lastActive: w.lastActive }))
}

/**
 * The repository the work of an item goes into, as far as its runs say: the one where a run of the item, or of another item
 * of its spec, opened a pull request last, else the one its last run was in; for the first item of a spec, the repository
 * the spec was written for, else the one where the project's last pull request of a run is. Null without any of them, and
 * for a repository that is not among `repositoryIds` (the project's) any more.
 */
export async function usualRepository(tx: OrgTx, item: { id: string; projectId: string; specId: string | null }, repositoryIds: readonly string[]): Promise<string | null> {
  if (repositoryIds.length === 0) return null
  const rows = await tx.named('handoff.options.usual_repository')<{ repositoryId: string; ofSpec: boolean }>`
    select x.repository_id as "repositoryId", (i.id = ${item.id} or coalesce(i.spec_id = ${item.specId}::uuid, false)) as "ofSpec"
    from work_item_runs x join work_items i on i.id = x.work_item_id and i.org_id = x.org_id
    where x.org_id = ${tx.orgId} and x.project_id = ${item.projectId} and x.repository_id = any(${uuidArray(repositoryIds)}::uuid[])
      and (i.id = ${item.id} or i.spec_id = ${item.specId}::uuid or x.pr_url is not null)
    order by (i.id = ${item.id} or coalesce(i.spec_id = ${item.specId}::uuid, false)) desc, (x.pr_url is not null) desc, (i.id = ${item.id}) desc, x.created_at desc, x.id desc limit 1`
  if (rows[0]?.ofSpec || !item.specId) return rows[0]?.repositoryId ?? null
  const written = await tx.named('handoff.options.spec_repository')<{ repositoryId: string }>`
    select c.git_repository_id as "repositoryId" from specs s join spec_project_repositories c on c.id = s.repository_id and c.org_id = s.org_id
    where s.id = ${item.specId} and s.org_id = ${tx.orgId} and c.git_repository_id = any(${uuidArray(repositoryIds)}::uuid[])`
  return written[0]?.repositoryId ?? rows[0]?.repositoryId ?? null
}

/** The workspace used most recently: where the person ran last, else the one active last; null for none. */
export function mostRecentlyUsed<T extends Pick<RunnableWorkspace, 'lastRun' | 'lastActive'>>(workspaces: readonly T[]): T | null {
  const ranked = [...workspaces].sort((a, b) => (b.lastRun?.getTime() ?? 0) - (a.lastRun?.getTime() ?? 0) || (b.lastActive?.getTime() ?? 0) - (a.lastActive?.getTime() ?? 0))
  return ranked[0] ?? null
}
