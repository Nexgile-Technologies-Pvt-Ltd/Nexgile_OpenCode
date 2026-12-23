/**
 * Which of a project's repositories its agent workspace checks out, and which the agent opens on demand (RPO-5.1,
 * docs/cloud/code-index.md "Repositories opened on demand"): the first five connected are the main ones. A project admin
 * may choose for a repository (`spec_project_repositories.agent_reads`): one to keep open comes before the ones nobody
 * chose for, one to open when it is needed is never a main one. Every repository that is not a main one is opened on
 * demand, while the kill switch `specs.open_repository` is on.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_WORKSPACE_REPOSITORIES, PROJECT_REPOSITORIES_MAX, type AgentReads } from '@nexgile/platform-client'
import { databaseCopySql } from '../code-imports/kinds.ts'

/** Whether the organisation's agents open repositories on demand: for all its people alike, since they share the workspace. */
export const opensOnDemand = (flagEnabled: (key: 'specs.open_repository', scope: { orgId: string }) => boolean, orgId: string): boolean =>
  flagEnabled('specs.open_repository', { orgId })

/** RPO-5.2: whether they search the code of all repositories at once; a hit is of use only when its repository can be opened. */
export const searchesAllCode = (flagEnabled: (key: 'specs.open_repository' | 'specs.search_all_code', scope: { orgId: string }) => boolean, orgId: string): boolean =>
  opensOnDemand(flagEnabled, orgId) && flagEnabled('specs.search_all_code', { orgId })

/** The connected repositories by kind, in the order they were connected (RPO-5.1). */
export function readingSplit<R extends { agentReads: AgentReads | null }>(connected: readonly R[]): { main: R[]; reading: R[] } {
  const chosen = connected.filter((r) => r.agentReads === 'kept_open')
  const kept = new Set([...chosen, ...connected.filter((r) => r.agentReads === null)].slice(0, AGENT_WORKSPACE_REPOSITORIES))
  return { main: connected.filter((r) => kept.has(r)), reading: connected.filter((r) => !kept.has(r)) }
}

/** The project's repositories an agent may read, in the order they were connected (at most `PROJECT_REPOSITORIES_MAX`). */
export async function connectedRepositories(tx: OrgTx, projectId: string): Promise<Array<{ id: string; fullName: string; agentReads: AgentReads | null }>> {
  return tx.named('specs.agent_jobs.project_repositories')<{ id: string; fullName: string; agentReads: AgentReads | null }>`
    select c.git_repository_id as id, r.full_name as "fullName", c.agent_reads as "agentReads"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null order by ${databaseCopySql(tx)}, c.created_at, c.id limit ${PROJECT_REPOSITORIES_MAX}`
}
