/** The workspaces of a person in Cowork, as another AI tool sees them (DOR-3): those that they may open, the one that they used last first. */
import type { OrgTx } from '@nexgile/db'
import { mayThere, placeIn, type WorkspaceRole, type WorkspaceState } from '@nexgile/platform-client'
import { standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'

export interface SeenWorkspace {
  id: string
  name: string
  state: 'ready' | 'asleep' | 'starting' | 'failed'
  /** `owner/name`, in the order of the workspace. */
  repositories: string[]
  /** The person may let work be done in it. */
  canStart: boolean
  /** Threads from outside that have not ended. */
  openThreads: number
}

/** `stopping` is asleep in a moment, and a thread that comes meanwhile wakes it as well. */
export function stateSeen(state: WorkspaceState): SeenWorkspace['state'] {
  if (state === 'running') return 'ready'
  if (state === 'failed') return 'failed'
  return state === 'stopped' || state === 'stopping' ? 'asleep' : 'starting'
}

/** As many as one person can have in an organisation; an answer names fewer. */
const MOST = 500

export async function workspacesOf(tx: OrgTx, userId: string): Promise<SeenWorkspace[]> {
  const rows = await tx.named('mcp.cowork.workspaces')<{ id: string; name: string; state: WorkspaceState; role: WorkspaceRole; who: Standing; repositories: string[]; openThreads: number }>`
    select w.id, w.name, w.state, a.role, ${standingOfRow(tx)} as who,
      array(select r.full_name from workspace_repositories wr join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
            where wr.org_id = w.org_id and wr.workspace_id = w.id and r.removed_at is null and r.provider <> 'import' order by wr.position) as repositories,
      (select count(*)::int from cowork_threads t where t.org_id = w.org_id and t.workspace_id = w.id and t.state in ('queued', 'starting', 'working', 'needs_you')) as "openThreads"
    from workspaces w
      join workspace_access a on a.workspace_id = w.id and a.org_id = w.org_id and a.user_id = ${userId}
      join memberships m on m.org_id = w.org_id and m.user_id = ${userId}
    where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted'
    order by w.last_active_at desc nulls last, w.created_at desc, w.id limit ${MOST}`
  return rows.map(({ id, name, state, role, who, repositories, openThreads }) => ({ id, name, state: stateSeen(state), repositories, canStart: mayThere(placeIn(role, who), 'cowork.threads.start'), openThreads }))
}
