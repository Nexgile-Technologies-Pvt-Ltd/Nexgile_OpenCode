/**
 * CTL-5: the places of people in workspaces that hold a repository which they may not read (docs/cloud/repository-rights.md, "Workspaces").
 *
 * Whoever loses a right loses the workspace, and the others keep it. Their row is taken out of `workspace_access`, which every question about a
 * workspace reads, and kept in `workspace_access_held`: so no page, no route, no agent and no schedule has to think of it, and what is written tomorrow
 * does it right too. When they may read all again, or an owner allows them by name, the row goes back as it was.
 */
import { asUpkeep, type OrgTx } from '@nexgile/db'
import type { ClosedPlace, GitProvider, RepositoryRightsProblem, WorkspaceRole } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { serverName } from '../git/person/hosts.ts'
import { type InWorkspace, notifyAccesses } from '../runners/access.ts'
import { lockWorkspaces } from '../runners/store.ts'
import { ApiError } from '../../http/errors.ts'
import { mayReadRow, serverOf, uuidList, whyNotRow, withServer } from './store.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

export interface HeldRepository {
  id: string
  fullName: string
}

/** Why something is closed, and at which Git server. */
export interface At {
  why: RepositoryRightsProblem
  provider: GitProvider
  baseUrl: string
}

export const closedJson = ({ why, provider, baseUrl }: At): ClosedPlace => ({ why, provider, baseUrl, host: serverName(baseUrl) })

/** What whoever has a closed place in a workspace is told there. Which repository it is, is not. `workspaceId` where they did not name the workspace: the one of their own chats. */
export const workspaceClosed = (at: At, workspaceId?: string): ApiError =>
  new ApiError('forbidden', 'This workspace is closed for you: its Git host does not say that you may read all of its repositories.', {
    details: { reason: 'repository_rights', closed: closedJson(at), ...(workspaceId === undefined ? {} : { workspaceId }) },
  })

/** An owner let `userId` use the repository of `wr` (a row of `workspace_repositories`) there. */
const isAllowed = (tx: OrgTx, userId: ReturnType<OrgTx['fragment']>) => tx.fragment`exists (
  select 1 from workspace_repository_allowances w where w.org_id = wr.org_id and w.workspace_id = wr.workspace_id and w.user_id = ${userId} and w.repository_id = wr.repository_id)`

/** The repositories of the workspace `at` that `userId` may not read, and that no owner allowed them there: `wr`, `r` and what `serverOf` reads. */
const inTheWay = (tx: OrgTx, at: ReturnType<OrgTx['fragment']>, userId: ReturnType<OrgTx['fragment']>, since: Date) => tx.fragment`
  from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id ${withServer(tx)}
  where wr.org_id = ${tx.orgId} and wr.workspace_id = ${at} and not ${mayReadRow(tx, userId, since)} and not ${isAllowed(tx, userId)}`

/** For a list of what lies in workspaces: `userId` may read all that the workspace `at` works with. A repository that the transaction does not show is one that they may not. */
export const readsAllOf = (tx: OrgTx, at: ReturnType<OrgTx['fragment']>, userId: string, since: Date) => tx.fragment`not exists (
  select 1 from workspace_repositories wr left join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
  where wr.org_id = ${tx.orgId} and wr.workspace_id = ${at} and (r.id is null or not ${mayReadRow(tx, userId, since)}) and not ${isAllowed(tx, tx.fragment`${userId}::uuid`)})`

/** Why somebody may not read what lies in a workspace, whether they have a place there or not; null: they may. */
export async function whyNotIn(tx: OrgTx, workspaceId: string, userId: string, since: Date, gitHubUrl: string): Promise<At | null> {
  const who = tx.fragment`${userId}::uuid`
  const [first] = await tx.named('repository_rights.why_not_in')<At>`
    select ${whyNotRow(tx, who, since, gitHubUrl)} as why, r.provider, ${serverOf(tx, gitHubUrl)} as "baseUrl" ${inTheWay(tx, tx.fragment`${workspaceId}::uuid`, who, since)} order by wr.position, r.id limit 1`
  return first ?? null
}

type PlaceRow = At & InWorkspace

/**
 * So many places close, and so many open, in one transaction where everybody's are looked at: each holds the lock of its workspace until the end, and the
 * database has a few thousand locks for all that goes on in it.
 */
export const PLACES_AT_ONCE = 500

/** Where a look at everybody's places goes on. */
export interface PlacesAfter {
  closing: InWorkspace | null
  opening: InWorkspace | null
}
export interface Settled {
  held: number
  back: number
  /** There are more: of everybody's places only the first ones were looked at. */
  next: PlacesAfter | null
}

/**
 * Brings the places in line with what is known now: of one person, of one workspace, or of everybody. `since` null: the list holds for all, so nobody's
 * place is held. Each change is told as any other of the access list, so what is open closes, and what the person has running there ends. Of everybody's it
 * does `PLACES_AT_ONCE`, those behind `after`, and answers where the next ones are.
 */
export async function settlePlaces(tx: OrgTx, audit: AuditSink, which: { userId?: string; workspaceId?: string; after?: PlacesAfter }, since: Date | null, now: Date, gitHubUrl: string): Promise<Settled> {
  const [userId, workspaceId, after] = [which.userId ?? null, which.workspaceId ?? null, which.after ?? null]
  const isForAll = userId === null && workspaceId === null
  const some = (from: InWorkspace | null | undefined) => tx.fragment`
    ${from ? tx.fragment`and (a.workspace_id, a.user_id) > (${from.workspaceId}::uuid, ${from.userId}::uuid)` : tx.fragment``} order by a.workspace_id, a.user_id ${isForAll ? tx.fragment`limit ${PLACES_AT_ONCE}` : tx.fragment``}`
  const firstClosed = since && tx.fragment`
    select ${whyNotRow(tx, tx.fragment`a.user_id`, since, gitHubUrl)} as why, r.provider, ${serverOf(tx, gitHubUrl)} as "baseUrl" ${inTheWay(tx, tx.fragment`a.workspace_id`, tx.fragment`a.user_id`, since)}
    order by wr.position, r.id limit 1`
  const theirs = tx.fragment`a.org_id = ${tx.orgId} and (${userId}::uuid is null or a.user_id = ${userId}::uuid) and (${workspaceId}::uuid is null or a.workspace_id = ${workspaceId}::uuid)`
  const closing = firstClosed === null || (after && !after.closing) ? [] : await tx.named('repository_rights.to_hold')<PlaceRow>`
    select a.workspace_id as "workspaceId", a.user_id as "userId", v.why, v.provider, v."baseUrl"
    from workspace_access a join workspaces w on w.id = a.workspace_id and w.kind = 'interactive' and w.state <> 'deleted' cross join lateral (${firstClosed}) v
    where ${theirs} ${some(after?.closing)}`
  const opening = after && !after.opening ? [] : await tx.named('repository_rights.to_give_back')<InWorkspace>`
    select a.workspace_id as "workspaceId", a.user_id as "userId" from workspace_access_held a
    where ${theirs} ${firstClosed === null ? tx.fragment`` : tx.fragment`and not exists (${firstClosed})`} ${some(after?.opening)}`
  await lockWorkspaces(tx, [...closing, ...opening].map((p) => p.workspaceId))
  const held = await hold(tx, audit, closing, now)
  const back = await giveBack(tx, audit, opening)
  const lastOf = (places: readonly InWorkspace[]) => (isForAll && places.length === PLACES_AT_ONCE ? places.at(-1)! : null)
  const next = { closing: lastOf(closing), opening: lastOf(opening) }
  if (next.closing || next.opening) return { held, back, next }
  if (firstClosed !== null) {
    // why it is closed can change: the host was away, and now says no
    await asUpkeep(tx, () => tx.named('repository_rights.why_held')`
      update workspace_access_held h set why = v.why, provider = v.provider, base_url = v."baseUrl"
      from workspace_access_held a cross join lateral (${firstClosed}) v
      where ${theirs} and h.org_id = a.org_id and h.workspace_id = a.workspace_id and h.user_id = a.user_id and (h.why, h.base_url) is distinct from (v.why, v."baseUrl")`)
  }
  return { held, back, next: null }
}

interface Changed extends InWorkspace {
  role: WorkspaceRole
}
/** One after the other in the log, whatever order the database changed them in. */
const inOrder = <T extends InWorkspace>(rows: readonly T[]): T[] => {
  const key = (r: T) => `${r.workspaceId} ${r.userId}`
  return rows.toSorted((a, b) => (key(a) < key(b) ? -1 : 1))
}
const entry = (tx: OrgTx, { workspaceId }: InWorkspace) => ({ orgId: tx.orgId, actor: { type: 'system', id: 'repository_rights' }, target: { type: 'workspace', id: workspaceId }, outcome: 'success' }) as const

async function hold(tx: OrgTx, audit: AuditSink, places: readonly PlaceRow[], now: Date): Promise<number> {
  if (places.length === 0) return 0
  const rows = inOrder(await tx.named('repository_rights.hold')<Changed & Pick<At, 'why'>>`
    with gone as (
      delete from workspace_access a using jsonb_to_recordset(${JSON.stringify(places)}::text::jsonb) as l("workspaceId" uuid, "userId" uuid, why text, provider text, "baseUrl" text)
      where a.org_id = ${tx.orgId} and a.workspace_id = l."workspaceId" and a.user_id = l."userId" returning a.workspace_id, a.user_id, a.role, a.added_by, a.created_at, l.why, l.provider, l."baseUrl"
    )
    insert into workspace_access_held (org_id, workspace_id, user_id, role, added_by, created_at, held_at, why, provider, base_url)
    select ${tx.orgId}, workspace_id, user_id, role, added_by, created_at, ${now}, why, provider, "baseUrl" from gone
    on conflict (org_id, workspace_id, user_id) do update set role = excluded.role, added_by = excluded.added_by, created_at = excluded.created_at, held_at = excluded.held_at, why = excluded.why, provider = excluded.provider, base_url = excluded.base_url
    returning workspace_id as "workspaceId", user_id as "userId", role, why`)
  await notifyAccesses(tx, rows.map((r) => ({ ...r, role: null })))
  await audit.recordAll(rows.map((r) => ({ ...entry(tx, r), action: 'workspace.access_held', details: { user_id: r.userId, role: r.role, reason: r.why } })), tx)
  return rows.length
}

async function giveBack(tx: OrgTx, audit: AuditSink, places: readonly InWorkspace[]): Promise<number> {
  if (places.length === 0) return 0
  const rows = inOrder(await tx.named('repository_rights.give_back')<Changed>`
    with back as (
      delete from workspace_access_held a using unnest(${uuidList(places.map((p) => p.workspaceId))}::uuid[], ${uuidList(places.map((p) => p.userId))}::uuid[]) l(workspace_id, user_id)
      where a.org_id = ${tx.orgId} and a.workspace_id = l.workspace_id and a.user_id = l.user_id returning a.workspace_id, a.user_id, a.role, a.added_by, a.created_at
    )
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    select workspace_id, ${tx.orgId}, user_id, role, added_by, created_at from back on conflict (workspace_id, user_id) do nothing returning workspace_id as "workspaceId", user_id as "userId", role`)
  await notifyAccesses(tx, rows)
  await audit.recordAll(rows.map((r) => ({ ...entry(tx, r), action: 'workspace.access_given_back', details: { user_id: r.userId, role: r.role } })), tx)
  return rows.length
}

// ── what the pages say ───────────────────────────────────────────────────────

/** The person's own workspaces that are closed for them now. */
export async function closedForPerson(tx: OrgTx, userId: string): Promise<Array<{ id: string; name: string } & At>> {
  return tx.named('repository_rights.closed_mine')<{ id: string; name: string } & At>`
    select w.id, w.name, h.why, h.provider, h.base_url as "baseUrl" from workspace_access_held h join workspaces w on w.id = h.workspace_id
    where h.org_id = ${tx.orgId} and h.user_id = ${userId} and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted' order by lower(w.name), w.id limit 1000`
}

/** One of them; null: it is not closed for them, or they have no place there. */
export async function closedPlace(tx: OrgTx, workspaceId: string, userId: string): Promise<({ role: WorkspaceRole } & At) | null> {
  const [row] = await tx.named('repository_rights.closed_one')<{ role: WorkspaceRole } & At>`
    select role, why, provider, base_url as "baseUrl" from workspace_access_held where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and user_id = ${userId}`
  return row ?? null
}

/** How many workspaces are closed for one of their people. */
export async function closedWorkspaces(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('repository_rights.closed_count')<{ n: number }>`
    select count(distinct h.workspace_id)::int as n from workspace_access_held h join workspaces w on w.id = h.workspace_id
    where h.org_id = ${tx.orgId} and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'`
  return row?.n ?? 0
}

export interface ClosedRow extends At {
  workspaceId: string
  workspaceName: string
  userId: string
  displayName: string | null
  email: string | null
  role: WorkspaceRole
  heldAt: Date
  addedBy: string | null
  createdAt: Date
  repositories: HeldRepository[]
  allowed: HeldRepository[]
}

/** The closed places of the organisation, by the name of the workspace, or of one workspace; `after`: the last one of the page before. */
export async function closedPlaces(
  tx: OrgTx, which: { workspaceId?: string; q?: string | undefined; after?: { name: string; workspaceId: string; userId: string } | null; limit: number }, since: Date, gitHubUrl: string,
): Promise<ClosedRow[]> {
  const { after = null } = which
  const rows = await tx.named('repository_rights.closed_places')<ClosedRow>`
    select h.workspace_id as "workspaceId", w.name as "workspaceName", h.user_id as "userId", u.display_name as "displayName", u.primary_email as email, h.role, h.why, h.provider, h.base_url as "baseUrl", h.held_at as "heldAt",
      h.added_by as "addedBy", h.created_at as "createdAt", coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'fullName', r.full_name) order by wr.position, r.id)
        from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id ${withServer(tx)}
        where wr.org_id = h.org_id and wr.workspace_id = h.workspace_id and not ${mayReadRow(tx, tx.fragment`h.user_id`, since)} and not ${isAllowed(tx, tx.fragment`h.user_id`)}), '[]'::jsonb) as repositories,
      coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'fullName', r.full_name) order by r.full_name, r.id)
        from workspace_repository_allowances a join repositories r on r.org_id = a.org_id and r.id = a.repository_id
        where a.org_id = h.org_id and a.workspace_id = h.workspace_id and a.user_id = h.user_id), '[]'::jsonb) as allowed
    from workspace_access_held h join workspaces w on w.id = h.workspace_id join users u on u.id = h.user_id
    where h.org_id = ${tx.orgId} and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted' and (${which.workspaceId ?? null}::uuid is null or h.workspace_id = ${which.workspaceId ?? null}::uuid)
      and ${holdsWords(tx, tx.fragment`concat_ws(' ', w.name, u.display_name, u.primary_email, (select string_agg(r.full_name, ' ') from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
        where wr.org_id = h.org_id and wr.workspace_id = h.workspace_id))`, which.q)}
      and (${after?.name ?? null}::text is null or (w.name, h.workspace_id, h.user_id) > (${after?.name ?? null}::text, ${after?.workspaceId ?? null}::uuid, ${after?.userId ?? null}::uuid))
    order by w.name, h.workspace_id, h.user_id limit ${which.limit}`
  return rows.map((r) => ({ ...r, heldAt: new Date(r.heldAt), createdAt: new Date(r.createdAt) }))
}

/** What owners allowed the people of a workspace (`userId`: one of them) by name. */
export async function allowancesOf(tx: OrgTx, workspaceId: string, userId: string | null = null): Promise<Map<string, HeldRepository[]>> {
  const rows = await tx.named('repository_rights.allowances')<HeldRepository & { userId: string }>`
    select a.user_id as "userId", r.id, r.full_name as "fullName" from workspace_repository_allowances a join repositories r on r.org_id = a.org_id and r.id = a.repository_id
    where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and (${userId}::uuid is null or a.user_id = ${userId}::uuid) order by r.full_name, r.id`
  const allowed = new Map<string, HeldRepository[]>()
  for (const { userId: of, id, fullName } of rows) allowed.set(of, [...(allowed.get(of) ?? []), { id, fullName }])
  return allowed
}

/** The repositories of the workspace that an owner lets the person use there from now on, and no others. Null: one of them is not in the workspace. */
export async function allowRepositories(tx: OrgTx, who: { workspaceId: string; userId: string; by: string }, repositoryIds: readonly string[], now: Date): Promise<{ added: string[]; removed: string[] } | null> {
  const { workspaceId, userId, by } = who
  const wanted = [...new Set(repositoryIds.map((id) => id.toLowerCase()))]
  const there = await tx.named('repository_rights.allow_there')<{ id: string }>`
    select repository_id as id from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = any(${uuidList(wanted)}::uuid[])`
  if (there.length < wanted.length) return null
  const removed = await tx.named('repository_rights.allow_less')<{ id: string }>`
    delete from workspace_repository_allowances where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and user_id = ${userId} and repository_id <> all(${uuidList(wanted)}::uuid[]) returning repository_id as id`
  const added = await tx.named('repository_rights.allow_more')<{ id: string }>`
    insert into workspace_repository_allowances (org_id, workspace_id, user_id, repository_id, allowed_by, allowed_at)
    select ${tx.orgId}, ${workspaceId}, ${userId}, id, ${by}, ${now} from unnest(${uuidList(wanted)}::uuid[]) id on conflict do nothing returning repository_id as id`
  return { added: added.map((r) => r.id).sort(), removed: removed.map((r) => r.id).sort() }
}

/** The role of a closed place, for when it opens. False: the person has none there. */
export async function changeClosedPlace(tx: OrgTx, place: { workspaceId: string; userId: string; role: WorkspaceRole; addedBy: string }): Promise<boolean> {
  const rows = await tx.named('repository_rights.change_held')`
    update workspace_access_held set role = ${place.role}, added_by = ${place.addedBy} where org_id = ${tx.orgId} and workspace_id = ${place.workspaceId} and user_id = ${place.userId} returning 1`
  return rows.length > 0
}

/** The closed places of somebody who leaves the organisation: they go with the membership, and the audit log names them before. */
export const closedPlacesOf = (tx: OrgTx, userId: string): Promise<Array<{ workspaceId: string; role: WorkspaceRole }>> =>
  tx.named('repository_rights.held_of_person')<{ workspaceId: string; role: WorkspaceRole }>`
    select workspace_id as "workspaceId", role from workspace_access_held where org_id = ${tx.orgId} and user_id = ${userId} order by workspace_id`

/** What an owner allowed people in one workspace holds in the one that is made after it: the same people, with the same repositories. */
export async function copyAllowances(tx: OrgTx, fromId: string, toId: string): Promise<void> {
  await tx.named('repository_rights.copy_allowances')`
    insert into workspace_repository_allowances (org_id, workspace_id, user_id, repository_id, allowed_by, allowed_at)
    select a.org_id, ${toId}, a.user_id, a.repository_id, a.allowed_by, a.allowed_at from workspace_repository_allowances a
      join workspace_repositories wr on wr.org_id = a.org_id and wr.workspace_id = ${toId} and wr.repository_id = a.repository_id
    where a.org_id = ${tx.orgId} and a.workspace_id = ${fromId} on conflict do nothing`
}

/** Somebody is taken off the list of a workspace: their closed place there goes, and what an owner allowed them. Answers the role that it had. */
export async function dropClosedPlace(tx: OrgTx, workspaceId: string, userId: string): Promise<WorkspaceRole | null> {
  await tx.named('repository_rights.drop_allowances')`delete from workspace_repository_allowances where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and user_id = ${userId}`
  const [row] = await tx.named('repository_rights.drop_held')<{ role: WorkspaceRole }>`delete from workspace_access_held where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and user_id = ${userId} returning role`
  return row?.role ?? null
}
