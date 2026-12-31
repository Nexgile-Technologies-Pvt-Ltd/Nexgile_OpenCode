/**
 * The workspaces in which an agent reads one repository, one for each repository and kind, with that repository alone in it: `review_agent` for the
 * automatic review of pull requests (PRQ-1) and `search_agent` for the searches of whole repositories (SCN-2). What the code says is read by an agent:
 * whatever the agent is talked into, there is no other code beside it. Nobody connects to such a workspace, it gets no secret of anybody and no
 * address of the platform's. A `search_agent` reaches the model and the Git host and nothing else (search-workspace.ts).
 *
 * Owned by an owner of the organisation, as Studio's (agent-workspace.ts): made with the first use, and given to another owner when the one it had has
 * left. It sleeps ten minutes after its last use, and is deleted when it is switched off for the repository, or after two weeks without a
 * use: it holds nothing but a checkout.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { hasAccount } from '../identity/has-account.ts'
import { lockMembership } from './access.ts'
import { AGENT_WORKSPACE_ACTOR, firstOwner, insertNew, ownerNotMember, retire, transferAgentWorkspace, type AgentWorkspaceDeps } from './agent-workspace.ts'
import { runnerProviderNotConfigured } from './errors.ts'
import { getWorkspace, lockOrgLimits, type WorkspaceRow } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDLE_STOP_MINUTES = 10
/** Without a use. */
export const READING_WORKSPACE_KEPT_DAYS = 14
/** A workspace's name has at most 100 characters. */
const NAME_ROOM = 80

export type ReadingKind = 'review_agent' | 'search_agent'
const KINDS: Readonly<Record<ReadingKind, { name: string; off: string; unused: string }>> = {
  review_agent: { name: 'Review', off: 'review_off', unused: 'review_unused' },
  search_agent: { name: 'Search', off: 'search_off', unused: 'search_unused' },
}

/** The workspace that reads this repository; it is made when there is none. Refuses like `createAgentWorkspace`. */
export async function createReadingWorkspace(deps: AgentWorkspaceDeps, kind: ReadingKind, orgId: string, repositoryId: string): Promise<WorkspaceRow> {
  if (!UUID.test(orgId) || !UUID.test(repositoryId)) throw new TypeError('createReadingWorkspace: orgId and repositoryId must be UUIDs')
  if (!deps.provider) throw runnerProviderNotConfigured()
  const provider = deps.provider
  const { ws, created, ownerLeft } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const ownerUserId = await firstOwner(tx)
      if (!(await lockMembership(tx, ownerUserId))) throw ownerNotMember()
      await lockOrgLimits(tx)
      const [existing] = await tx.named('runners.reading_workspace_existing')<{ id: string; ownerLeft: boolean }>`
        select w.id, not exists (select 1 from memberships m where m.org_id = w.org_id and m.user_id = w.owner_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)}) as "ownerLeft"
        from workspaces w join workspace_repositories r on r.org_id = w.org_id and r.workspace_id = w.id
        where w.org_id = ${tx.orgId} and r.repository_id = ${repositoryId} and w.kind = ${kind} and w.desired_state <> 'deleted' and w.state <> 'deleted'
        order by w.created_at limit 1`
      if (existing) return { ws: (await getWorkspace(tx, existing.id)) as WorkspaceRow, created: false, ownerLeft: existing.ownerLeft ? ownerUserId : null }
      const [repository] = await tx.named('runners.reading_workspace_repository')<{ fullName: string; removed: boolean }>`
        select full_name as "fullName", removed_at is not null as removed from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
      if (!repository) throw new ApiError('not_found', 'The repository of this work was not found.')
      if (repository.removed) throw new ApiError('conflict', 'The repository of this work is no longer reachable.', { details: { reason: 'repository_removed', repositoryId } })
      const id = await insertNew(deps, provider, tx, {
        name: `${KINDS[kind].name}: ${repository.fullName.split('/').at(-1)!.slice(0, NAME_ROOM)}`, ownerUserId, kind, specProjectId: null,
        resourceClass: 'small', idleStopMinutes: IDLE_STOP_MINUTES, timeZone: 'UTC', repositoryIds: [repositoryId],
      }, [repositoryId])
      return { ws: (await getWorkspace(tx, id)) as WorkspaceRow, created: true, ownerLeft: null }
    },
    { name: 'runners.reading_workspace_create' },
  )
  if (ownerLeft) return transferAgentWorkspace(deps, orgId, ws.id, ownerLeft)
  if (created) await deps.kick(orgId, ws.id)
  return ws
}

/** Deletes the workspaces of this kind that read the repository. Returns how many. */
export async function retireReadingWorkspaces(deps: AgentWorkspaceDeps, kind: ReadingKind, orgId: string, repositoryId: string, by: { userId: string; requestId?: string | null } | null): Promise<number> {
  return retireThem(deps, orgId, { reason: KINDS[kind].off, source: by ? 'api' : 'retention', actor: by ? { type: 'user', id: by.userId } : AGENT_WORKSPACE_ACTOR, requestId: by?.requestId ?? null }, async (tx) =>
    tx.named('runners.reading_workspaces_of')<{ id: string }>`
      select w.id from workspaces w join workspace_repositories r on r.org_id = w.org_id and r.workspace_id = w.id
      where w.org_id = ${tx.orgId} and r.repository_id = ${repositoryId} and w.kind = ${kind} and w.desired_state <> 'deleted' and w.state <> 'deleted'`)
}

/** Deletes the workspaces of this kind that nothing used since then, and those whose repository is gone (daily, every organisation). Returns how many. */
export async function retireUnusedReadingWorkspaces(deps: AgentWorkspaceDeps, kind: ReadingKind, unusedSince: Date): Promise<number> {
  const left = await deps.db.system(
    'retention.sweep',
    (tx) => tx.named('runners.reading_workspaces_left')<{ id: string; orgId: string }>`
      select w.id, w.org_id as "orgId" from workspaces w
      where w.kind = ${kind} and w.desired_state <> 'deleted' and w.state <> 'deleted'
        and (greatest(w.last_active_at, w.state_changed_at) < ${unusedSince} or not exists (select 1 from workspace_repositories r where r.org_id = w.org_id and r.workspace_id = w.id))
      order by w.org_id, w.created_at`,
    { name: 'runners.reading_workspaces_left' },
  )
  let deleted = 0
  for (const { id, orgId } of left) deleted += await retireThem(deps, orgId, { reason: KINDS[kind].unused, source: 'retention', actor: AGENT_WORKSPACE_ACTOR, requestId: null }, async () => [{ id }])
  return deleted
}

async function retireThem(deps: AgentWorkspaceDeps, orgId: string, how: Parameters<typeof retire>[4], find: (tx: OrgTx) => Promise<Array<{ id: string }>>): Promise<number> {
  const at = new Date(deps.now())
  const gone = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const done: string[] = []
      for (const { id } of await find(tx)) if (await retire(tx, deps, id, at, how)) done.push(id)
      return done
    },
    { name: 'runners.reading_workspaces_retire' },
  )
  for (const id of gone) await deps.kick(orgId, id)
  return gone.length
}
