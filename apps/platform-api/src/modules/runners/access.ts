/**
 * Who may connect to a workspace (PLT-07 step 1, D11) and its access list.
 *
 * A workspace has one owner (its creator). The owner adds organisation members as `editor` (works in the sessions
 * with the owner's AI connections) or `viewer` (reads; RUN-10's channel table and PLT-08 decide which calls). The
 * owner, editors and viewers get `workspace.connect`; only the owner gets `workspace.secret.manage` and changes the
 * list. A member whose organisation role is `viewer` is a workspace `viewer` at most: an `editor` row of someone who
 * became an organisation viewer counts as `viewer` (`effectiveRole`). Organisation owners and admins have
 * `workspace.manage` from their role but no `workspace.connect` unless the owner adds them. Nobody connects to a
 * `specs_agent` workspace (SAG-01): platform services reach it through PLT-15's `callRunner`.
 *
 * For later issues:
 * - the `workspace` resource grant resolver (registered below) answers `authorize()` for `workspace.connect` and
 *   `workspace.secret.manage`;
 * - `workspaceRoleFor(tx, workspaceId, userId)` is the role PLT-08 puts in the runner access token's `role` claim;
 * - every change of someone's access (set, remove, transfer, leaving the organisation) sends a `workspace_access`
 *   notification on commit (`WORKSPACE_ACCESS_CHANNEL`, payload `{ org_id, workspace_id, user_id, role }`, `role`
 *   null when removed), so PLT-08 closes that person's open connections and the next token carries the new role;
 * - the `workspace` rule of PLT-10's activity feed (registered below): `resource` rows of a workspace are visible to
 *   the people on its access list.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgRole, WorkspaceKind, WorkspaceMemberRole, WorkspaceRole } from '@nexgile/platform-client'
import { WORKSPACE_ACCESS_MAX } from '@nexgile/platform-client'
import { registerActivityVisibility } from '../../audit/activity.ts'
import type { Action } from '../../authz/actions.ts'
import { memberIdOf, registerResourceGrantResolver, type ResourceGrantResolver } from '../../authz/authorize.ts'
import type { WorkspaceRow } from './store.ts'

/** The notification channel of access changes (PLT-08 listens with `Db.listen`). */
export const WORKSPACE_ACCESS_CHANNEL = 'workspace_access'

/** The role that applies: an `editor` whose organisation role is `viewer` is a `viewer`; no membership, no role. */
export function effectiveRole(role: WorkspaceRole | null, orgRole: OrgRole | null): WorkspaceRole | null {
  if (!role || !orgRole) return null
  if (role === 'editor' && orgRole === 'viewer') return 'viewer'
  return role
}

/** AUT-1: who may do what with the scheduled tasks is as in the workspace itself: everybody there sees them, only the owner makes and changes them. */
const VIEWER_GRANTS: ReadonlySet<Action> = new Set<Action>(['workspace.connect', 'workspace.tasks.read'])
const EDITOR_GRANTS: ReadonlySet<Action> = new Set<Action>([...VIEWER_GRANTS, 'workspace.tasks.run'])
const OWNER_GRANTS: ReadonlySet<Action> = new Set<Action>([...EDITOR_GRANTS, 'workspace.tasks.manage', 'workspace.secret.manage'])
const NO_GRANTS: ReadonlySet<Action> = new Set<Action>()

interface RoleRow {
  kind: WorkspaceKind
  state: string
  desired_state: string
  role: WorkspaceRole | null
  org_role: OrgRole | null
}

async function roleRow(tx: OrgTx, workspaceId: string, userId: string): Promise<RoleRow | null> {
  const rows = await tx.named('runners.access_role')<RoleRow>`
    select w.kind, w.state, w.desired_state, a.role, m.role as org_role
    from workspaces w
      left join workspace_access a on a.workspace_id = w.id and a.user_id = ${userId}
      left join memberships m on m.org_id = w.org_id and m.user_id = ${userId}
    where w.id = ${workspaceId}`
  return rows[0] ?? null
}

/**
 * The workspace role `userId` connects with (PLT-08's `role` claim): null when the workspace is unknown, deleted or
 * being deleted, an agent's workspace, or the person is not on its list (or no longer a member).
 */
export async function workspaceRoleFor(tx: OrgTx, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const r = await roleRow(tx, workspaceId, userId)
  if (!r || r.kind !== 'interactive' || r.state === 'deleted' || r.state === 'deleting' || r.desired_state === 'deleted') return null
  return effectiveRole(r.role, r.org_role)
}

/** Who may answer the agent in a workspace: its owner and its editors, without those who may only view (`effectiveRole`). */
export async function workspaceWriters(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('runners.access_writers')<{ user_id: string; role: WorkspaceRole; org_role: OrgRole }>`
    select a.user_id, a.role, m.role as org_role
    from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
    where a.workspace_id = ${workspaceId} and a.org_id = ${tx.orgId}
    order by a.user_id`
  return rows.filter((r) => effectiveRole(r.role, r.org_role) !== 'viewer').map((r) => r.user_id)
}

/** `workspace.connect` for the owner, editors and viewers of an interactive workspace; `workspace.secret.manage` for the owner. */
export const workspaceGrantResolver: ResourceGrantResolver = {
  type: 'workspace',
  async resolve(tx, principal, ref) {
    const userId = memberIdOf(principal)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref.id)) return null
    const r = await roleRow(tx, ref.id, userId ?? '00000000-0000-0000-0000-000000000000')
    if (!r || r.state === 'deleted') return null
    if (!userId || r.kind !== 'interactive' || r.state === 'deleting' || r.desired_state === 'deleted') return NO_GRANTS
    const role = effectiveRole(r.role, r.org_role)
    return role === 'owner' ? OWNER_GRANTS : role === 'editor' ? EDITOR_GRANTS : role ? VIEWER_GRANTS : NO_GRANTS
  },
}

registerResourceGrantResolver(workspaceGrantResolver)

// PLT-10's activity feed: a workspace's `resource` rows (runner events) for the people on its access list.
registerActivityVisibility(
  'workspace',
  (sql, userId) => sql`exists (
    select 1 from workspace_access wa join workspaces w on w.id = wa.workspace_id
    where wa.user_id::text = ${userId} and w.kind = 'interactive' and w.state <> 'deleted'
      and (wa.workspace_id = a.workspace_id or wa.workspace_id::text = a.object_id))`,
)

// ---- the access list ----

export interface AccessEntry {
  userId: string
  displayName: string | null
  role: WorkspaceRole
  addedBy: string | null
  createdAt: Date
}

interface RawEntry {
  user_id: string
  display_name: string | null
  role: WorkspaceRole
  org_role: OrgRole | null
  added_by: string | null
  created_at: Date
}

const entryOf = (r: RawEntry): AccessEntry => ({
  userId: r.user_id,
  displayName: r.display_name,
  role: effectiveRole(r.role, r.org_role) ?? r.role,
  addedBy: r.added_by,
  createdAt: r.created_at,
})

/** The access list: the owner first, then editors and viewers by when they were added (current members only). */
export async function listAccess(tx: OrgTx, workspaceId: string, userId: string | null = null): Promise<AccessEntry[]> {
  const rows = await tx.named('runners.access_list')<RawEntry>`
    select a.user_id, u.display_name, a.role, m.role as org_role, a.added_by, a.created_at
    from workspace_access a
      join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
      left join users u on u.id = a.user_id
    where a.workspace_id = ${workspaceId} and (${userId}::uuid is null or a.user_id = ${userId}::uuid)
    order by case a.role when 'owner' then 0 when 'editor' then 1 else 2 end, a.created_at, a.user_id
    limit ${WORKSPACE_ACCESS_MAX}`
  return rows.map(entryOf)
}

/** The stored role of `userId` on the workspace (not capped), or null. */
export async function storedRole(tx: OrgTx, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const rows = await tx.named('runners.access_get')<{ role: WorkspaceRole }>`select role from workspace_access where workspace_id = ${workspaceId} and user_id = ${userId}`
  return rows[0]?.role ?? null
}

export async function countAccess(tx: OrgTx, workspaceId: string): Promise<number> {
  const rows = await tx.named('runners.access_count')<{ n: number }>`select count(*)::int as n from workspace_access where workspace_id = ${workspaceId}`
  return rows[0]?.n ?? 0
}

/** The organisation role of `userId`, or null when they are not a member. */
export async function memberRoleOf(tx: OrgTx, userId: string): Promise<OrgRole | null> {
  const rows = await tx.named('runners.member_role')<{ role: OrgRole }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  return rows[0]?.role ?? null
}

/**
 * The organisation role of `userId`, holding their membership row (`for share`) until the transaction ends, or null.
 * Every change that gives someone access or ownership takes it before any workspace lock, so it waits for a removal
 * of that member in progress (which holds the row `for update` and then locks their workspaces in its hook) and then
 * sees that they are gone: no access row or owned workspace outlives a membership.
 */
export async function lockMembership(tx: OrgTx, userId: string): Promise<OrgRole | null> {
  const rows = await tx.named('runners.member_lock')<{ role: OrgRole }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId} for share`
  return rows[0]?.role ?? null
}

/** True while the workspace's owner is a member of its organisation. */
export async function ownerIsMember(tx: OrgTx, ws: Pick<WorkspaceRow, 'ownerUserId'>): Promise<boolean> {
  return (await memberRoleOf(tx, ws.ownerUserId)) !== null
}

/** Add `userId` as `role`, or change their role (the caller holds the workspace's lock). */
export async function putAccess(tx: OrgTx, a: { workspaceId: string; userId: string; role: WorkspaceMemberRole; addedBy: string; at: Date }): Promise<void> {
  await tx.named('runners.access_put')`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${a.workspaceId}, ${tx.orgId}, ${a.userId}, ${a.role}, ${a.addedBy}, ${a.at})
    on conflict (workspace_id, user_id) do update set role = excluded.role, added_by = excluded.added_by`
}

/** Remove `userId`'s row; returns the role it had, or null when there was none. */
export async function deleteAccess(tx: OrgTx, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const rows = await tx.named('runners.access_delete')<{ role: WorkspaceRole }>`
    delete from workspace_access where workspace_id = ${workspaceId} and user_id = ${userId} returning role`
  return rows[0]?.role ?? null
}

/** Every access row of `userId` in the organisation (a member who leaves). */
export async function accessOfUser(tx: OrgTx, userId: string): Promise<Array<{ workspaceId: string; role: WorkspaceRole }>> {
  const rows = await tx.named('runners.access_of_user')<{ workspace_id: string; role: WorkspaceRole }>`
    select workspace_id, role from workspace_access where org_id = ${tx.orgId} and user_id = ${userId} order by workspace_id`
  return rows.map((r) => ({ workspaceId: r.workspace_id, role: r.role }))
}

/** Make `toUserId` the owner: their editor or viewer row (if any) becomes the owner row; any old owner row goes. */
export async function setOwner(tx: OrgTx, workspaceId: string, toUserId: string, addedBy: string, at: Date): Promise<void> {
  await tx.named('runners.owner_set')`update workspaces set owner_user_id = ${toUserId} where id = ${workspaceId}`
  await tx.named('runners.owner_rows_clear')`delete from workspace_access where workspace_id = ${workspaceId} and (role = 'owner' or user_id = ${toUserId})`
  await tx.named('runners.owner_row_insert')`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${tx.orgId}, ${toUserId}, 'owner', ${addedBy}, ${at})`
}

/** What hears of a change of somebody's access, in the transaction of the change. */
export type AccessListener = (tx: OrgTx, workspaceId: string, userId: string, role: WorkspaceRole | null) => Promise<void>
const accessListeners = new Map<string, AccessListener>()

/** Adds a listener, once for each name; the answer takes it away again. */
export function onAccessChanged(name: string, listener: AccessListener): () => void {
  accessListeners.set(name, listener)
  return () => {
    if (accessListeners.get(name) === listener) accessListeners.delete(name)
  }
}

/** The `workspace_access` notification, sent when the transaction commits; what listens here hears of it at once. */
export async function notifyAccess(tx: OrgTx, workspaceId: string, userId: string, role: WorkspaceRole | null): Promise<void> {
  for (const listener of accessListeners.values()) await listener(tx, workspaceId, userId, role)
  await tx.named('runners.access_notify')`select pg_notify(${WORKSPACE_ACCESS_CHANNEL}, ${JSON.stringify({ org_id: tx.orgId, workspace_id: workspaceId, user_id: userId, role })})`
}
