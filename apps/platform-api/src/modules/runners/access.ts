/**
 * Who may connect to a workspace (PLT-07 step 1, D11) and its access list.
 *
 * A workspace has one owner (its creator). The owner adds organisation members as `editor` (works in the sessions
 * with the owner's AI connections) or `viewer` (reads; RUN-10's channel table and PLT-08 decide which calls). The
 * owner, editors and viewers get `workspace.connect`; only the owner gets `workspace.secret.manage` and changes the
 * list. What somebody may do there is their place on the list together with their rights in the organisation (`placeIn` of the
 * client: an organisation viewer without an own role looks only, also with an `editor` row; CTL-3), so ask `placeFor` and
 * `mayThere(place, right)`. Whoever may manage all workspaces (`workspace.manage`) has no `workspace.connect` unless the owner adds them. Nobody connects to a
 * `specs_agent` workspace (SAG-01): platform services reach it through PLT-15's `callRunner`.
 *
 * The machine of a thread (`kind: 'thread'`, MCH-1) has no list of its own: the list of the workspace that the thread belongs
 * to is read each time, so whoever loses that workspace loses the machines of its threads in the same moment. Nobody has more
 * than `workspace.connect` there.
 *
 * For later issues:
 * - the `workspace` resource grant resolver (registered below) answers `authorize()` for `workspace.connect` and
 *   `workspace.secret.manage`;
 * - `placeFor(tx, workspaceId, userId)` is what PLT-08 puts in the runner access token: the `role` claim and the rights;
 * - every change of someone's access (set, remove, transfer, leaving the organisation) sends a `workspace_access`
 *   notification on commit (`WORKSPACE_ACCESS_CHANNEL`, payload `{ org_id, workspace_id, user_id, role }`, `role`
 *   null when removed), so PLT-08 closes that person's open connections and the next token carries the new role;
 * - the `workspace` rule of PLT-10's activity feed (registered below): `resource` rows of a workspace are visible to
 *   the people on its access list.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { COWORK_RIGHTS, type CoworkRight, type MachineKind, mayThere, ownsIt, type PersonPlace, placeIn, WORKSPACE_ACCESS_MAX, type WorkspaceMemberRole, type WorkspaceRole, worksThere } from '@nexgile/platform-client'
import type { RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { registerActivityVisibility } from '../../audit/activity.ts'
import type { Action } from '../../authz/actions.ts'
import { isByPerson } from '../repository-rights/rule.ts'
import { memberIdOf, registerResourceGrantResolver, type ResourceGrantResolver } from '../../authz/authorize.ts'
import { hasNoOwnRole, isActiveRow, isViewerRow, memberMay, ownRolesOn, standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { WorkspaceRow } from './store.ts'

/** The notification channel of access changes (PLT-08 listens with `Db.listen`). */
export const WORKSPACE_ACCESS_CHANNEL = 'workspace_access'

/** What a place in a workspace opens beyond looking at it. AUT-1: everybody there sees its scheduled tasks, only the owner makes and changes them. */
function grantsOf(place: PersonPlace): ReadonlySet<Action> {
  const grants = new Set<Action>(['workspace.connect', 'workspace.tasks.read'])
  if (mayThere(place, 'cowork.threads.start')) grants.add('workspace.tasks.run')
  if (ownsIt(place) && mayThere(place, 'cowork.settings')) grants.add('workspace.tasks.manage').add('workspace.secret.manage')
  return grants
}
/** MCH-1: on the machine of a thread there is nothing to manage: its secrets and its tasks are those of its workspace. */
const THREAD_GRANTS: ReadonlySet<Action> = new Set<Action>(['workspace.connect'])
const NO_GRANTS: ReadonlySet<Action> = new Set<Action>()

interface RoleRow {
  kind: MachineKind
  is_deleted: boolean
  is_going: boolean
  role: WorkspaceRole | null
  who: Standing | null
}

/** A workspace that people open, or the machine of a thread of one. */
const isOpenToPeople = (kind: MachineKind): boolean => kind === 'interactive' || kind === 'thread'

/** The columns of `RoleRow` for the workspace `w` and the person `userId`. */
const roleColumns = (tx: OrgTx) => tx.fragment`w.kind, a.role, case when m.user_id is not null then ${standingOfRow(tx)} end as who,
      w.state = 'deleted' or coalesce(p.state = 'deleted', false) as is_deleted,
      'deleted' in (w.desired_state, coalesce(p.desired_state, '')) or w.state in ('deleting', 'deleted') or coalesce(p.state in ('deleting', 'deleted'), false) as is_going`
const roleJoins = (tx: OrgTx, userId: ReturnType<OrgTx['fragment']>) => tx.fragment`
      left join workspaces p on p.id = w.thread_of
      left join workspace_access a on a.workspace_id = case when w.thread_of is null then w.id else w.thread_of end and a.user_id = ${userId}
      left join memberships m on m.org_id = w.org_id and m.user_id = ${userId} and ${isActiveRow(tx)}`

async function roleRow(tx: OrgTx, workspaceId: string, userId: string): Promise<RoleRow | null> {
  const rows = await tx.named('runners.access_role')<RoleRow>`
    select ${roleColumns(tx)} from workspaces w ${roleJoins(tx, tx.fragment`${userId}::uuid`)} where w.id = ${workspaceId}`
  return rows[0] ?? null
}

const placeOf = (r: RoleRow | null): PersonPlace | null => (!r || !isOpenToPeople(r.kind) || r.is_going ? null : placeIn(r.role, r.who))

/**
 * What `userId` is and may do in the workspace (PLT-08's claims): null when the workspace is unknown, deleted or
 * being deleted, an agent's workspace, or the person is not on its list (or no longer a member, or switched off: a job
 * that works for somebody asks here too, and no sign-in stands before it).
 */
export async function placeFor(tx: OrgTx, workspaceId: string, userId: string): Promise<PersonPlace | null> {
  return placeOf(await roleRow(tx, workspaceId, userId))
}

/** Somebody in a workspace. */
export interface InWorkspace {
  workspaceId: string
  userId: string
}

/** Of these, whoever may not do this in that workspace: `mayThere(placeFor(…), right)` for thousands with one question. */
export async function thoseWithout(tx: OrgTx, those: readonly InWorkspace[], right: CoworkRight): Promise<InWorkspace[]> {
  if (those.length === 0) return []
  const rows = await tx.named('runners.access_roles')<RoleRow & { n: number }>`
    select l.n::int as n, ${roleColumns(tx)}
    from unnest(${list(those.map((t) => t.workspaceId))}::uuid[], ${list(those.map((t) => t.userId))}::uuid[]) with ordinality l(workspace_id, user_id, n)
      join workspaces w on w.id = l.workspace_id ${roleJoins(tx, tx.fragment`l.user_id`)}`
  const may = new Set(rows.filter((r) => mayThere(placeOf(r), right)).map((r) => r.n))
  return those.filter((_, i) => !may.has(i + 1))
}
const list = (ids: readonly string[]): string => `{${ids.join(',')}}`

/**
 * Why somebody with this place may not do this there. An editor lacks the right itself, which no place in a workspace gives: they are told that, and not to
 * ask whoever the workspace belongs to. `words` are for whoever only looks on there, or has no place at all.
 */
export const mayNotThere = (place: PersonPlace | null, right: CoworkRight, words: string): ApiError =>
  worksThere(place)
    ? new ApiError('forbidden', `Your roles in the organisation do not have a right that this needs (${right}).`, { details: { right } })
    : new ApiError('forbidden', words, { details: { workspaceRole: place?.role ?? null } })

/** Who may do this in a workspace, of the people on its list: `cowork.approve` for those who may answer the agent. */
export async function workspacePeopleWho(tx: OrgTx, workspaceId: string, right: CoworkRight): Promise<string[]> {
  const rows = await tx.named('runners.access_writers')<{ user_id: string; role: WorkspaceRole; who: Standing }>`
    select a.user_id, a.role, ${standingOfRow(tx)} as who
    from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
    where a.workspace_id = ${workspaceId} and a.org_id = ${tx.orgId} and ${isActiveRow(tx)}
    order by a.user_id`
  return rows.filter((r) => mayThere(placeIn(r.role, r.who), right)).map((r) => r.user_id)
}

/** Everybody who can read what stands in a workspace: the people on its list, who are in the organisation and not switched off. */
export async function workspacePeople(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('runners.access_readers')<{ user_id: string }>`
    select a.user_id from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
    where a.workspace_id = ${workspaceId} and a.org_id = ${tx.orgId} and ${isActiveRow(tx)} order by a.user_id`
  return rows.map((row) => row.user_id)
}

/**
 * CTL-3: whoever may work in the workspace, as the heartbeat tells its runner; undefined where the organisation has no roles of its own, and the rights at the
 * Git host close no place either (CTL-5: a person whose place is closed is not on the list, so nothing is done for them any more).
 */
export async function peopleForRunner(tx: OrgTx, workspaceId: string): Promise<RunnerHeartbeatResponse['people']> {
  if (!ownRolesOn(tx.orgId) && !(await isByPerson(tx))) return undefined
  const rows = await tx.named('runners.access_people')<{ user_id: string; role: WorkspaceRole; who: Standing }>`
    select a.user_id, a.role, ${standingOfRow(tx)} as who
    from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
    where a.workspace_id = ${workspaceId} and a.org_id = ${tx.orgId} and ${isActiveRow(tx)}
    order by a.user_id limit ${WORKSPACE_ACCESS_MAX + 1}`
  return rows.flatMap((r) => {
    const place = placeIn(r.role, r.who)
    if (!worksThere(place)) return []
    return [{ id: r.user_id, ...(ownsIt(place) ? { isOwner: true as const } : {}), ...(place!.rights.length < COWORK_RIGHTS.length ? { rights: [...place!.rights] } : {}) }]
  })
}

/** The rows of `workspace_access a` and `memberships m` of somebody who may work in the workspace: `worksThere(placeIn(…))` in a statement. */
export const worksInWorkspaceRow = (tx: OrgTx) => tx.fragment`(${isOwnerPlace(tx)} or (a.role = 'editor' and ${memberMay(tx, COWORK_RIGHTS)}))`
/** The same rows of somebody who may do this there: `mayThere(placeIn(…), right)` in a statement. */
export const mayThereRow = (tx: OrgTx, right: CoworkRight) =>
  tx.fragment`((a.role <> 'viewer' and ${memberMay(tx, right)}) or (${isOwnerPlace(tx)} and ${isViewerRow(tx)} and ${hasNoOwnRole(tx)}))`
/** A row of `workspace_access` of whoever the workspace belongs to. */
export const isOwnerPlace = (tx: Pick<Tx, 'fragment'>, a = tx.fragment`a`) => tx.fragment`(${a}.role = 'owner')`

/** The same of a role that was read; it is then an editor's or a viewer's where this is false. */
export const isOwnersRole = (role: WorkspaceRole): role is 'owner' => ownsIt({ role })

/** `workspace.connect` for the owner, editors and viewers of an interactive workspace; `workspace.secret.manage` for the owner. */
export const workspaceGrantResolver: ResourceGrantResolver = {
  type: 'workspace',
  async resolve(tx, principal, ref) {
    const userId = memberIdOf(principal)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref.id)) return null
    const r = await roleRow(tx, ref.id, userId ?? '00000000-0000-0000-0000-000000000000')
    if (!r || r.is_deleted) return null
    if (!userId || !isOpenToPeople(r.kind) || r.is_going) return NO_GRANTS
    const place = placeIn(r.role, r.who)
    if (!place) return NO_GRANTS
    return r.kind === 'thread' ? THREAD_GRANTS : grantsOf(place)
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
  who: Standing
  added_by: string | null
  created_at: Date
}

const entryOf = (r: RawEntry): AccessEntry => ({
  userId: r.user_id,
  displayName: r.display_name,
  role: placeIn(r.role, r.who)?.role ?? r.role,
  addedBy: r.added_by,
  createdAt: r.created_at,
})

/** The access list: the owner first, then editors and viewers by when they were added (current members only). */
export async function listAccess(tx: OrgTx, workspaceId: string, userId: string | null = null): Promise<AccessEntry[]> {
  const rows = await tx.named('runners.access_list')<RawEntry>`
    select a.user_id, u.display_name, a.role, ${standingOfRow(tx)} as who, a.added_by, a.created_at
    from workspace_access a
      join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
      left join users u on u.id = a.user_id
    where a.workspace_id = ${workspaceId} and (${userId}::uuid is null or a.user_id = ${userId}::uuid)
    order by array_position('{owner,editor,viewer}', a.role), a.created_at, a.user_id
    limit ${WORKSPACE_ACCESS_MAX}`
  return rows.map(entryOf)
}

/** The stored role of `userId` on the workspace (not capped), or null. */
export async function storedRole(tx: OrgTx, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  const rows = await tx.named('runners.access_get')<{ role: WorkspaceRole }>`select role from workspace_access where workspace_id = ${workspaceId} and user_id = ${userId}`
  return rows[0]?.role ?? null
}

/** The people on its list, with those whose place is closed (CTL-5). */
export async function countAccess(tx: OrgTx, workspaceId: string): Promise<number> {
  const rows = await tx.named('runners.access_count')<{ n: number }>`
    select (select count(*) from workspace_access where workspace_id = ${workspaceId})::int + (select count(*) from workspace_access_held where org_id = ${tx.orgId} and workspace_id = ${workspaceId})::int as n`
  return rows[0]?.n ?? 0
}

/**
 * Who `userId` is in the organisation, holding their membership row (`for share`) until the transaction ends, or null.
 * Every change that gives someone access or ownership takes it before any workspace lock, so it waits for a removal
 * of that member in progress (which holds the row `for update` and then locks their workspaces in its hook) and then
 * sees that they are gone: no access row or owned workspace outlives a membership.
 */
export async function lockMembership(tx: OrgTx, userId: string): Promise<Standing | null> {
  const rows = await tx.named('runners.member_lock')<{ who: Standing }>`select ${standingOfRow(tx)} as who from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} for share of m`
  return rows[0]?.who ?? null
}

/**
 * In a statement with the workspace as `w`: its owner is a member of the organisation, and has their place in it. Leaving takes the place away and stops the
 * workspace until an administrator gives it to somebody; whoever comes back has no place there before that, so the workspace is still one whose owner left.
 * A place that is closed because of a repository (CTL-5) is a place: the others go on there. The workspaces of agents have no list of people.
 */
export const ownerIsThereRow = (tx: Pick<Tx, 'fragment'>) => tx.fragment`(
  exists (select 1 from memberships m where m.org_id = w.org_id and m.user_id = w.owner_user_id)
  and (w.kind <> 'interactive' or exists (select 1 from workspace_access a where a.workspace_id = w.id and a.user_id = w.owner_user_id and ${isOwnerPlace(tx)})
    or exists (select 1 from workspace_access_held a where a.org_id = w.org_id and a.workspace_id = w.id and a.user_id = w.owner_user_id and ${isOwnerPlace(tx)})))`

/** False once the owner of the workspace left, also when they came back. The machine of a thread belongs to whoever has the workspace of the thread. */
export async function ownerIsThere(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'threadOf'>): Promise<boolean> {
  const [row] = await tx.named('runners.owner_is_there')<{ there: boolean }>`select ${ownerIsThereRow(tx)} as there from workspaces w where w.org_id = ${tx.orgId} and w.id = ${ws.threadOf ?? ws.id}`
  return row?.there ?? false
}

/** Add `userId` as `role`, or change their role (the caller holds the workspace's lock). */
export async function putAccess(tx: OrgTx, a: { workspaceId: string; userId: string; role: WorkspaceMemberRole; addedBy: string; at: Date }): Promise<void> {
  await tx.named('runners.access_put')`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${a.workspaceId}, ${tx.orgId}, ${a.userId}, ${a.role}, ${a.addedBy}, ${a.at})
    on conflict (workspace_id, user_id) do update set role = excluded.role, added_by = excluded.added_by`
}

/** Every row of `userId` in the organisation goes. */
export async function deleteAccessOf(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('runners.access_delete_all')`delete from workspace_access where org_id = ${tx.orgId} and user_id = ${userId}`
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

/** Make `toUserId` the owner, of the machines of its threads too: their editor or viewer row (if any) becomes the owner row; any old owner row goes. */
export async function setOwner(tx: OrgTx, workspaceId: string, toUserId: string, addedBy: string, at: Date): Promise<void> {
  await tx.named('runners.owner_set')`update workspaces set owner_user_id = ${toUserId} where org_id = ${tx.orgId} and (id = ${workspaceId} or (thread_of = ${workspaceId} and state <> 'deleted'))`
  await tx.named('runners.owner_rows_clear')`delete from workspace_access a where a.workspace_id = ${workspaceId} and (${isOwnerPlace(tx)} or a.user_id = ${toUserId})`
  await tx.named('runners.owner_rows_clear_held')`delete from workspace_access_held a where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and (${isOwnerPlace(tx)} or a.user_id = ${toUserId})`
  await tx.named('runners.owner_row_insert')`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaceId}, ${tx.orgId}, ${toUserId}, 'owner', ${addedBy}, ${at})`
}

/** Somebody's place in a workspace that changed. `role`: what it is now; null: they have none any more. */
export interface AccessChange extends InWorkspace {
  role: WorkspaceRole | null
}

/** What hears of changes of people's access, in the transaction of the change. They can be thousands (a Git server goes, CTL-5): ask for all of them at once. */
export type AccessListener = (tx: OrgTx, changes: readonly AccessChange[]) => Promise<void>
const accessListeners = new Map<string, AccessListener>()

/** Adds a listener, once for each name; the answer takes it away again. */
export function onAccessChanged(name: string, listener: AccessListener): () => void {
  accessListeners.set(name, listener)
  return () => {
    if (accessListeners.get(name) === listener) accessListeners.delete(name)
  }
}

/**
 * The `workspace_access` notifications for the workspace and the machines of its threads, sent when the transaction commits; what
 * listens here hears of the workspace at once.
 */
export const notifyAccess = (tx: OrgTx, workspaceId: string, userId: string, role: WorkspaceRole | null): Promise<void> => notifyAccesses(tx, [{ workspaceId, userId, role }])

export async function notifyAccesses(tx: OrgTx, changes: readonly AccessChange[]): Promise<void> {
  if (changes.length === 0) return
  for (const listener of accessListeners.values()) await listener(tx, changes)
  await tx.named('runners.access_notify')`
    select pg_notify(${WORKSPACE_ACCESS_CHANNEL}, json_build_object('org_id', ${tx.orgId}::text, 'workspace_id', m.id, 'user_id', l.user_id, 'role', l.role)::text)
    from unnest(${list(changes.map((c) => c.workspaceId))}::uuid[], ${list(changes.map((c) => c.userId))}::uuid[], ${list(changes.map((c) => c.role ?? 'null'))}::text[]) l(workspace_id, user_id, role)
      cross join lateral (select l.workspace_id as id union select w.id from workspaces w where w.org_id = ${tx.orgId} and w.thread_of = l.workspace_id and w.state <> 'deleted') m`
}
