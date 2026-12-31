/**
 * Where a chat can go (CLI-5): the workspaces in which the person may work, those that have the chat's repository first, and
 * whether a new one can be made for it. The desktop app sends the addresses that its folder has, and hears only of a repository
 * that this organisation connected.
 */
import type { OrgTx } from '@nexgile/db'
import type { ChatMoveTargets, WorkspaceState } from '@nexgile/platform-client'
import { isSameRepository, repositoryAddress } from '@nexgile/shared/chat-moves/addresses'
import { memberAllows, type Standing } from '../../authz/policy.ts'

const WORKSPACES_MOST = 100
/** Of a name that many repositories have. */
const NAMESAKES_MOST = 200

interface TargetRow { id: string; name: string; state: WorkspaceState; role: 'owner' | 'editor'; clone_urls: string[] | string | null }

const listed = (value: TargetRow['clone_urls']): string[] => (typeof value === 'string' ? (JSON.parse(value) as string[]) : (value ?? []))

export async function moveTargets(tx: OrgTx, by: { userId: string; standing: Standing }, remotes: readonly string[], mayMake: boolean): Promise<ChatMoveTargets> {
  const isWanted = (cloneUrl: string) => remotes.some((remote) => isSameRepository(remote, cloneUrl))
  const rows = await tx.named('chat_moves.targets')<TargetRow>`
    select w.id, w.name, w.state, a.role,
      (select json_agg(r.clone_url) from workspace_repositories wr join repositories r on r.id = wr.repository_id where wr.workspace_id = w.id and not wr.reading and r.removed_at is null) as clone_urls
    from workspaces w join workspace_access a on a.workspace_id = w.id and a.user_id = ${by.userId}
    where w.org_id = ${tx.orgId} and w.kind = 'interactive' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted' and a.role in ('owner', 'editor')
    order by w.last_active_at desc nulls last, w.created_at desc limit ${WORKSPACES_MOST}`
  // As `workspaceRoleFor`: whoever is a viewer in the organisation is one in every workspace
  const mayWork = by.standing.role !== 'viewer'
  const workspaces = mayWork ? rows.map((w) => ({ id: w.id, name: w.name, state: w.state, hasRepository: listed(w.clone_urls).some(isWanted) })) : []
  return {
    workspaces: workspaces.toSorted((a, b) => Number(b.hasRepository) - Number(a.hasRepository)),
    repository: mayWork ? await connectedRepository(tx, remotes, isWanted) : null,
    mayCreate: mayMake && memberAllows(by.standing, 'workspace.create'),
  }
}

/** The organisation's repository that one of these addresses names. */
async function connectedRepository(tx: OrgTx, remotes: readonly string[], isWanted: (cloneUrl: string) => boolean): Promise<ChatMoveTargets['repository']> {
  const names = [...new Set(remotes.flatMap((remote) => repositoryAddress(remote)?.path.split('/').at(-1)?.toLowerCase() ?? []))]
  if (names.length === 0) return null
  const rows = await tx.named('chat_moves.connected')<{ id: string; full_name: string; clone_url: string }>`
    select id, full_name, clone_url from repositories
    where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' and lower(regexp_replace(full_name, '^.*/', '')) in ${tx.sql(names)}
    order by archived, full_name limit ${NAMESAKES_MOST}`
  const found = rows.find((r) => isWanted(r.clone_url))
  return found ? { id: found.id, fullName: found.full_name } : null
}
