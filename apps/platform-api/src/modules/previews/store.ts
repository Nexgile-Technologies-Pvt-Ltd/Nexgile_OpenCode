/**
 * The rows of the preview addresses (SHW-1 and SHW-2, migrations 0622 and 0660): every query of the module, in the caller's transaction. Each runs under
 * the organisation's row-level security (`Db.withOrg`), except those that a visitor causes before the organisation is known (`previews.door`) and the
 * sweep's (`previews.sweep`; both in SYSTEM_DB_USES.md).
 */
import type { StoredLanguages } from '../../languages/index.ts'
import type { OrgTx, Tx } from '@nexgile/db'
import { audiencesWithin, mayThere, mayUseEditor, type OrgRole, ownsIt, type PersonPlace, placeIn, PREVIEW_RULES, type PreviewAudience, type PreviewEndReason, type PreviewReach, type PreviewRules, type WorkspaceRole } from '@nexgile/platform-client'
import { threadAppOwner } from '@nexgile/shared/threads/apps'
import { isOpenOrg } from '../../authz/halted.ts'
import { standingAcross, standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import type { SessionTimes } from '../identity/session-expiry.ts'
import { rulesFor, within } from '../rule-sets/hold.ts'

/** Rows of ended previews are kept this long; their names stay taken until then. */
export const PREVIEW_KEPT_MS = 30 * 86_400_000
/** How long a code in an address works. */
export const PREVIEW_CODE_MS = 60_000

/** `editor`: the address of one person's own editor (SHW-6, `web-editor/`): that person alone opens it, and it stands in no list of shared apps. */
export type PreviewSort = 'app' | 'web_editor'

export interface PreviewRow {
  id: string
  kind: PreviewSort
  orgId: string
  workspaceId: string
  name: string
  port: number
  appOwner: string
  sessionId: string | null
  title: string | null
  command: string | null
  branch: string | null
  audience: PreviewAudience
  /** Whom it names, with `people`. */
  people: Array<{ userId: string; displayName: string | null }>
  passwordHash: string | null
  namesVisitors: boolean
  inPullRequest: boolean
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  expiresAt: Date
  endedAt: Date | null
  endReason: PreviewEndReason | null
  revision: number
}

const columns = (tx: Tx) => tx.fragment`p.id, p.kind, p.org_id as "orgId", p.workspace_id as "workspaceId", p.name, p.port, p.app_owner as "appOwner", p.session_id as "sessionId", p.title, p.command, p.branch, p.audience,
  case when p.audience = 'people' then coalesce((select json_agg(json_build_object('userId', pp.user_id, 'displayName', u.display_name) order by u.display_name, pp.user_id) from preview_people pp join users u on u.id = pp.user_id where pp.org_id = p.org_id and pp.preview_id = p.id), '[]'::json) else '[]'::json end as people,
  p.password_hash as "passwordHash", p.names_visitors as "namesVisitors", p.in_pull_request as "inPullRequest", p.created_by as "createdBy", (select u.display_name from users u where u.id = p.created_by) as "createdByName", p.created_at as "createdAt", p.expires_at as "expiresAt",
  p.ended_at as "endedAt", p.end_reason as "endReason", p.revision`

export interface NewPreview {
  id: string
  workspaceId: string
  name: string
  port: number
  appOwner: string
  sessionId: string | null
  title: string | null
  command: string | null
  branch: string | null
  audience: PreviewAudience
  people: readonly string[]
  passwordHash: string | null
  namesVisitors: boolean
  inPullRequest: boolean
  /** The workspace's runner is to be told of it. */
  linkDue: boolean
  createdBy: string
  createdAt: Date
  expiresAt: Date
}

/** False when the name is taken, or the same app was shared in this moment. */
export async function insertPreview(tx: OrgTx, p: NewPreview): Promise<boolean> {
  const rows = await tx.named('previews.insert')`
    insert into previews (id, org_id, workspace_id, name, port, app_owner, session_id, title, command, branch, audience, password_hash, names_visitors, in_pull_request, link_due, created_by, created_at, expires_at)
    values (${p.id}, ${tx.orgId}, ${p.workspaceId}, ${p.name}, ${p.port}, ${p.appOwner}, ${p.sessionId}, ${p.title}, ${p.command}, ${p.branch}, ${p.audience}, ${p.passwordHash}, ${p.namesVisitors}, ${p.inPullRequest}, ${p.linkDue}, ${p.createdBy}, ${p.createdAt}, ${p.expiresAt})
    on conflict do nothing returning id`
  if (rows.length === 0) return false
  await setPeople(tx, p.id, p.people, p.createdAt)
  return true
}

/** Ids as PostgreSQL writes an array. Each was checked to be one. */
const idList = (ids: readonly string[]): string => `{${ids.join(',')}}`

async function setPeople(tx: OrgTx, id: string, people: readonly string[], at: Date): Promise<void> {
  await tx.named('previews.people_clear')`delete from preview_people where org_id = ${tx.orgId} and preview_id = ${id}`
  for (const userId of new Set(people)) await tx.named('previews.people_add')`insert into preview_people (org_id, preview_id, user_id, created_at) values (${tx.orgId}, ${id}, ${userId}, ${at})`
}

/** Every copy of the platform that shows something of this address asks again who may. The payload is its id. */
export const PREVIEW_CHANGED_CHANNEL = 'preview_changed'
const previewChanged = async (tx: OrgTx, id: string): Promise<void> => {
  await tx.named('previews.changed_notify')`select pg_notify(${PREVIEW_CHANGED_CHANNEL}, ${id})`
}

export interface PreviewChange {
  audience: PreviewAudience
  people: readonly string[]
  passwordHash: string | null
  namesVisitors: boolean
  inPullRequest: boolean
  expiresAt: Date
}

/** False when it ended, or somebody else changed it, meanwhile. `isNewPassword`: whoever came with the one before has to give the new one. */
export async function changePreview(tx: OrgTx, { id, revision }: Pick<PreviewRow, 'id' | 'revision'>, to: PreviewChange, isNewPassword: boolean, at: Date): Promise<boolean> {
  const rows = await tx.named('previews.change')`
    update previews set audience = ${to.audience}, password_hash = ${to.passwordHash}, names_visitors = ${to.namesVisitors}, in_pull_request = ${to.inPullRequest}, expires_at = ${to.expiresAt}, revision = revision + 1,
      link_due = link_due or in_pull_request <> ${to.inPullRequest} or (in_pull_request and expires_at <> ${to.expiresAt})
    where org_id = ${tx.orgId} and id = ${id} and ended_at is null and revision = ${revision} returning id`
  if (rows.length === 0) return false
  await setPeople(tx, id, to.people, at)
  if (isNewPassword) await tx.named('previews.change_guests')`delete from preview_guest_passes where org_id = ${tx.orgId} and preview_id = ${id}`
  await previewChanged(tx, id)
  // A pass lasts as long as its address
  await tx.named('previews.change_passes')`update preview_passes set expires_at = ${to.expiresAt} where org_id = ${tx.orgId} and preview_id = ${id} and kind = 'pass'`
  await tx.named('previews.change_guest_passes')`update preview_guest_passes set expires_at = ${to.expiresAt} where org_id = ${tx.orgId} and preview_id = ${id} and kind = 'pass'`
  return true
}

/** Those of these people who are in the organisation. */
export async function membersAmong(tx: OrgTx, userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return []
  const rows = await tx.named('previews.members')<{ userId: string }>`select user_id as "userId" from memberships where org_id = ${tx.orgId} and user_id = any(${idList(userIds)}::uuid[])`
  return rows.map((row) => row.userId)
}

// ── the organisation's rules ─────────────────────────────────────────────────

export interface KeptRules {
  rules: PreviewRules
  /** 0: the usual ones. */
  revision: number
}

export async function readRules(tx: OrgTx): Promise<KeptRules> {
  const [row] = await tx.named('previews.rules')<PreviewRules & { revision: number }>`select owners, editors, days, revision from preview_rules where org_id = ${tx.orgId}`
  if (!row) return { rules: PREVIEW_RULES, revision: 0 }
  const { revision, ...rules } = row
  return { rules, revision }
}

export async function writeRules(tx: OrgTx, rules: PreviewRules, by: string, at: Date): Promise<void> {
  await tx.named('previews.rules_save')`
    insert into preview_rules (org_id, owners, editors, days, updated_at, updated_by) values (${tx.orgId}, ${rules.owners}, ${rules.editors}, ${rules.days}, ${at}, ${by})
    on conflict (org_id) do update set owners = excluded.owners, editors = excluded.editors, days = excluded.days, revision = preview_rules.revision + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
}

/** How far somebody with this place in the workspace may share. */
export const reachOf = (rules: PreviewRules, place: PersonPlace | null): PreviewReach => (!mayThere(place, 'cowork.browser.use') ? 'nobody' : ownsIt(place) ? rules.owners : rules.editors)

/** No address of the organisation lasts longer than this from now on. */
export async function capExpiry(tx: OrgTx, until: Date): Promise<number> {
  const rows = await tx.named('previews.cap')<{ id: string }>`update previews set expires_at = greatest(${until}, created_at + interval '1 minute'), link_due = link_due or in_pull_request where org_id = ${tx.orgId} and kind = 'app' and ended_at is null and expires_at > ${until} returning id`
  return rows.length
}

/** Every open address with the place in its workspace of who made it. */
export async function openWithMaker(tx: OrgTx): Promise<Array<{ id: string; workspaceId: string; createdBy: string | null; audience: PreviewAudience; place: PersonPlace | null }>> {
  const rows = await tx.named('previews.open_makers')<{ id: string; workspaceId: string; createdBy: string | null; audience: PreviewAudience; role: WorkspaceRole | null; who: Standing | null }>`
    select p.id, p.workspace_id as "workspaceId", p.created_by as "createdBy", p.audience, a.role, ${standingAcross(tx)} as who from previews p left join workspace_access a on a.workspace_id = p.workspace_id and a.user_id = p.created_by left join memberships m on m.org_id = p.org_id and m.user_id = p.created_by
    where p.org_id = ${tx.orgId} and p.kind = 'app' and p.ended_at is null`
  return rows.map(({ role, who, ...row }) => ({ ...row, place: placeIn(role, who) }))
}

/** The organisations that share something, and have a set of rules that says how far (CTL-6). */
export async function orgsWithSharingRules(tx: Tx): Promise<string[]> {
  const rows = await tx.named('previews.sharing_rules')<{ orgId: string }>`
    select distinct s.org_id as "orgId" from org_rule_sets s where s.rules ? 'sharing' and exists (select 1 from org_rule_set_places g where g.org_id = s.org_id and g.set_id = s.id)
      and exists (select 1 from previews p where p.org_id = s.org_id and p.kind = 'app' and p.ended_at is null)`
  return rows.map((row) => row.orgId)
}

// ── for administrators ───────────────────────────────────────────────────────

export interface OrgPreviewRow extends PreviewRow {
  workspaceName: string
  visitors: Array<{ userId: string; displayName: string | null }>
  visitorCount: number
  guestVisits: number
}

const pattern = (search: string): string => `%${search.replace(/[\\%_]/g, '\\$&')}%`

/** The open addresses, the newest first. The id begins with the time, so the primary key has them in this order. */
export async function orgPreviews(tx: OrgTx, of: { at: Date; search: string | null; before: string | null; limit: number }): Promise<{ rows: OrgPreviewRow[]; total: number }> {
  const like = of.search === null ? null : pattern(of.search)
  const found = tx.fragment`p.org_id = ${tx.orgId} and p.kind = 'app' and p.ended_at is null and p.expires_at > ${of.at} and (${like}::text is null or p.name ilike ${like} or p.title ilike ${like} or p.branch ilike ${like} or w.name ilike ${like} or c.display_name ilike ${like})`
  const from = tx.fragment`previews p join workspaces w on w.id = p.workspace_id left join users c on c.id = p.created_by`
  const rows = await tx.named('previews.of_org')<OrgPreviewRow>`
    select ${columns(tx)}, w.name as "workspaceName", p.guest_visits as "guestVisits",
      coalesce((select json_agg(json_build_object('userId', v.user_id, 'displayName', v.display_name) order by v.last desc) from (
        select s.user_id, u.display_name, max(s.created_at) as last from preview_passes s join users u on u.id = s.user_id where s.org_id = p.org_id and s.preview_id = p.id and s.kind = 'pass' group by s.user_id, u.display_name order by last desc limit 3) v), '[]'::json) as visitors,
      (select count(distinct s.user_id)::int from preview_passes s where s.org_id = p.org_id and s.preview_id = p.id and s.kind = 'pass') as "visitorCount"
    from ${from} where ${found} and (${of.before}::uuid is null or p.id < ${of.before}::uuid) order by p.id desc limit ${of.limit}`
  const [all] = await tx.named('previews.of_org_count')<{ total: number }>`select count(*)::int as total from ${from} where ${found}`
  return { rows, total: all?.total ?? 0 }
}

/** The open ones among these, or of one person, or all. */
export async function openOnes(tx: OrgTx, of: { ids: string[] } | { createdBy: string } | { all: true }): Promise<string[]> {
  const which = 'ids' in of ? tx.fragment`and id = any(${idList(of.ids)}::uuid[])` : 'createdBy' in of ? tx.fragment`and created_by = ${of.createdBy}` : tx.fragment``
  const rows = await tx.named('previews.open_ones')<{ id: string }>`select id from previews where org_id = ${tx.orgId} and kind = 'app' and ended_at is null ${which} order by id for update`
  return rows.map((row) => row.id)
}

export async function openPreviewOfApp(tx: OrgTx, workspaceId: string, port: number, appOwner: string): Promise<PreviewRow | null> {
  const [row] = await tx.named('previews.of_app')<PreviewRow>`
    select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.kind = 'app' and p.port = ${port} and p.app_owner = ${appOwner} and p.ended_at is null`
  return row ?? null
}

export async function findPreview(tx: OrgTx, workspaceId: string, id: string): Promise<PreviewRow | null> {
  const [row] = await tx.named('previews.find')<PreviewRow>`select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.id = ${id} and p.workspace_id = ${workspaceId} and p.kind = 'app'`
  return row ?? null
}

export async function openPreviews(tx: OrgTx, workspaceId: string, at: Date): Promise<PreviewRow[]> {
  return tx.named('previews.list')<PreviewRow>`
    select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.kind = 'app' and p.ended_at is null and p.expires_at > ${at} order by p.created_at desc, p.id desc`
}

/** Ends it and every pass to it. Null when it had ended before. */
export async function markEnded(tx: OrgTx, id: string, at: Date, reason: PreviewEndReason, by: string | null): Promise<{ workspaceId: string; kind: PreviewSort } | null> {
  const [row] = await tx.named('previews.end')<{ workspaceId: string; kind: PreviewSort }>`
    update previews set ended_at = ${at}, end_reason = ${reason}, ended_by = ${by}, link_due = (link_due or in_pull_request) and ${reason}::text not in ('chat_deleted', 'workspace_deleted') where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning workspace_id as "workspaceId", kind`
  if (!row) return null
  await tx.named('previews.end_passes')`delete from preview_passes where org_id = ${tx.orgId} and preview_id = ${id}`
  await previewChanged(tx, id)
  await tx.named('previews.end_guests')`delete from preview_guest_passes where org_id = ${tx.orgId} and preview_id = ${id}`
  return row
}

export async function previewsOfChat(tx: OrgTx, workspaceId: string, sessionId: string): Promise<string[]> {
  const rows = await tx.named('previews.of_chat')<{ id: string }>`
    select id from previews where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and session_id = ${sessionId} and ended_at is null`
  return rows.map((row) => row.id)
}

// ── who may open it ──────────────────────────────────────────────────────────

/** Where an app runs: in the workspace itself, or on the machine that its thread has for itself (MCH-2). Each is a workspace with a runner. */
export interface AppPlace {
  workspaceId: string
  state: string
  isWanted: boolean
}

const THREAD_APP = threadAppOwner('')
/** The machine of the thread whose app a preview is, while the thread may still start it: "t". */
const threadPlace = (tx: Tx) => tx.fragment`left join thread_machines t on starts_with(p.app_owner, ${THREAD_APP}) and t.org_id = p.org_id and t.parent_id = p.workspace_id
  and t.thread_id = substr(p.app_owner, ${THREAD_APP.length + 1}::int) and t.gone_at is null and t.over_at is null`

/** Whether the app of a preview runs on a machine of its thread. */
export async function isOnThreadMachine(tx: OrgTx, previewId: string): Promise<boolean> {
  return (await tx.named('previews.on_thread_machine')`select 1 from previews p ${threadPlace(tx)} where p.org_id = ${tx.orgId} and p.id = ${previewId} and t.workspace_id is not null`).length > 0
}

/** A preview as somebody comes to it: whose it is, and what they may do. */
export interface PreviewVisit {
  preview: PreviewRow
  organization: string
  workspace: { name: string }
  app: AppPlace
  /** What the visitor is in the workspace; null: they are not on its list, or came with the password. */
  place: PersonPlace | null
  /** The people who may start the workspace, for one who may not: its owner. */
  ownerName: string | null
  /** The language in which the organisation begins for whoever chose none. */
  standard: string | null
  /** `gone`: nobody opens it any more, and why. */
  gone: PreviewEndReason | null
  mayOpen: boolean
}

interface VisitRow extends PreviewRow {
  organization: string
  standard: string | null
  state: string
  desiredState: string
  workspaceKind: string
  workspaceName: string
  appId: string
  appState: string
  appDesired: string
  ownerName: string | null
  visitorRole: WorkspaceRole | null
  isNamed: boolean
  owners: PreviewReach | null
  editors: PreviewReach | null
  makerRole: WorkspaceRole | null
  makerWho: Standing | null
  makerBarredAt: Date | null
}

/**
 * The preview for a member of its organisation (`who`, which the authorizer read in this transaction), or for somebody who gave its password (null).
 * An address works as long as the person who made it may change the workspace, and may share it so far: with them goes what they shared. Null also while the
 * organisation is suspended, deleted or without its own key: the address is not ended by that, and a visitor with a password is nobody whom the authorizer asks.
 */
export async function readVisit(tx: OrgTx, id: string, visitor: { userId: string; who: Standing } | null, at: Date): Promise<PreviewVisit | null> {
  const userId = visitor?.userId ?? null
  const [row] = await tx.named('previews.visit')<VisitRow>`
    select ${columns(tx)}, o.name as organization, o.settings->>'language' as standard, w.state, w.desired_state as "desiredState", w.kind as "workspaceKind", w.name as "workspaceName",
      coalesce(m.id, w.id) as "appId", coalesce(m.state, w.state) as "appState", coalesce(m.desired_state, w.desired_state) as "appDesired", (select u.display_name from users u where u.id = w.owner_user_id) as "ownerName",
      (select a.role from workspace_access a where a.workspace_id = w.id and a.user_id = ${userId}::uuid) as "visitorRole",
      exists (select 1 from preview_people pp where pp.org_id = p.org_id and pp.preview_id = p.id and pp.user_id = ${userId}::uuid) as "isNamed", r.owners, r.editors,
      (select a.role from workspace_access a where a.workspace_id = w.id and a.user_id = p.created_by) as "makerRole",
      (select ${standingOfRow(tx)} from memberships m where m.org_id = p.org_id and m.user_id = p.created_by) as "makerWho",
      (select coalesce(u.disabled_at, u.suspended_at, u.deleted_at) from users u where u.id = p.created_by) as "makerBarredAt"
    from previews p join workspaces w on w.id = p.workspace_id join organizations o on o.id = p.org_id and ${isOpenOrg(tx, tx.fragment`p.org_id`)} left join preview_rules r on r.org_id = p.org_id
      ${threadPlace(tx)} left join workspaces m on m.id = t.workspace_id
    where p.org_id = ${tx.orgId} and p.id = ${id}`
  if (!row) return null
  const { organization, standard, state, desiredState, workspaceKind, workspaceName, appId, appState, appDesired, ownerName, visitorRole, isNamed, owners, editors, makerRole, makerWho, makerBarredAt, ...preview } = row
  const place = placeIn(visitorRole, visitor?.who)
  const maker = placeIn(makerRole, makerWho)
  const isDeleted = workspaceKind !== 'interactive' || state === 'deleted' || state === 'deleting' || desiredState === 'deleted'
  const rules = { ...PREVIEW_RULES, ...(owners && editors && { owners, editors }) }
  const gone = preview.endReason ?? (preview.expiresAt <= at ? 'expired' : isDeleted ? 'workspace_deleted' : makerBarredAt !== null || !(preview.kind === 'web_editor' ? mayUseEditor(maker) : mayThere(maker, 'cowork.browser.use')) ? 'creator_left'
    : preview.kind === 'app' && !audiencesWithin(within(reachOf(rules, maker), await rulesFor(tx, { workspaceId: preview.workspaceId, people: [preview.createdBy] }))).includes(preview.audience) ? 'rules' : null)
  const { audience } = preview
  // An editor is its person's alone, whatever others may do in the workspace
  const isShared = preview.kind === 'web_editor' ? userId !== null && preview.createdBy === userId : visitor === null ? audience === 'public' : place !== null || audience === 'org' || audience === 'public' || (audience === 'people' && isNamed)
  return { preview, organization, workspace: { name: workspaceName }, app: { workspaceId: appId, state: appState, isWanted: appDesired === 'running' }, place, ownerName, standard, gone, mayOpen: gone === null && isShared }
}

// ── the door ─────────────────────────────────────────────────────────────────

/** Which preview a name leads to, for somebody whose organisation is not known yet. */
export async function previewByName(tx: Tx, name: string): Promise<{ orgId: string; id: string; kind: PreviewSort } | null> {
  const [row] = await tx.named('previews.by_name')<{ orgId: string; id: string; kind: PreviewSort }>`select org_id as "orgId", id, kind from previews where name = ${name} and ended_at is null`
  return row ?? null
}

/** What the password of an address is checked with; null: no address with one has this name. */
export async function passwordByName(tx: Tx, name: string, at: Date): Promise<{ orgId: string; id: string; passwordHash: string } | null> {
  const [row] = await tx.named('previews.password')<{ orgId: string; id: string; passwordHash: string }>`
    select org_id as "orgId", id, password_hash as "passwordHash" from previews where name = ${name} and ended_at is null and expires_at > ${at} and password_hash is not null`
  return row ?? null
}

export async function insertGuestPass(tx: Tx, orgId: string, pass: { previewId: string; hash: Uint8Array; kind: 'code' | 'pass'; at: Date; expiresAt: Date }): Promise<void> {
  await tx.named('previews.guest_insert')`insert into preview_guest_passes (org_id, preview_id, hash, kind, created_at, expires_at) values (${orgId}, ${pass.previewId}, ${pass.hash}, ${pass.kind}, ${pass.at}, ${pass.expiresAt})`
}

export async function countGuest(tx: OrgTx, previewId: string): Promise<void> {
  await tx.named('previews.guest_count')`update previews set guest_visits = guest_visits + 1 where org_id = ${tx.orgId} and id = ${previewId}`
}

export async function takeGuestCode(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<{ orgId: string; previewId: string; expiresAt: Date } | null> {
  const [row] = await tx.named('previews.guest_code_use')<{ orgId: string; previewId: string; expiresAt: Date }>`
    delete from preview_guest_passes c using previews p
    where c.hash = ${hash} and c.kind = 'code' and c.expires_at > ${at} and p.org_id = c.org_id and p.id = c.preview_id and p.name = ${name} and p.ended_at is null and p.expires_at > ${at}
    returning c.org_id as "orgId", c.preview_id as "previewId", p.expires_at as "expiresAt"`
  return row ?? null
}

export async function readGuestPass(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<{ orgId: string; previewId: string } | null> {
  const [row] = await tx.named('previews.guest_pass')<{ orgId: string; previewId: string }>`
    select c.org_id as "orgId", c.preview_id as "previewId" from preview_guest_passes c join previews p on p.org_id = c.org_id and p.id = c.preview_id
    where c.hash = ${hash} and c.kind = 'pass' and c.expires_at > ${at} and p.name = ${name} and p.ended_at is null`
  return row ?? null
}

export async function insertPass(tx: Tx, orgId: string, pass: { previewId: string; hash: Uint8Array; kind: 'code' | 'pass'; userId: string; sessionId: string; at: Date; expiresAt: Date }): Promise<void> {
  await tx.named('previews.pass_insert')`
    insert into preview_passes (org_id, preview_id, hash, kind, user_id, session_id, created_at, expires_at)
    values (${orgId}, ${pass.previewId}, ${pass.hash}, ${pass.kind}, ${pass.userId}, ${pass.sessionId}, ${pass.at}, ${pass.expiresAt})`
}

/** Whether this person opened it before, in any browser. */
export async function openedBefore(tx: OrgTx, previewId: string, userId: string): Promise<boolean> {
  return (await tx.named('previews.opened_before')`select 1 from preview_passes where org_id = ${tx.orgId} and preview_id = ${previewId} and user_id = ${userId} and kind = 'pass' limit 1`).length > 0
}

export interface UsedCode {
  orgId: string
  previewId: string
  userId: string
  sessionId: string
  expiresAt: Date
  kind: PreviewSort
}

/** A code works once: whoever comes second with it gets nothing. */
export async function takeCode(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<UsedCode | null> {
  const [row] = await tx.named('previews.code_use')<UsedCode>`
    delete from preview_passes c using previews p
    where c.hash = ${hash} and c.kind = 'code' and c.expires_at > ${at} and p.org_id = c.org_id and p.id = c.preview_id and p.name = ${name} and p.ended_at is null and p.expires_at > ${at}
    returning c.org_id as "orgId", c.preview_id as "previewId", c.user_id as "userId", c.session_id as "sessionId", p.expires_at as "expiresAt", p.kind`
  return row ?? null
}

export interface PassRow extends SessionTimes, StoredLanguages {
  orgId: string
  kind: PreviewSort
  previewId: string
  userId: string
  name: string | null
  sessionId: string
  provider: string | null
}

export async function readPass(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<PassRow | null> {
  const [row] = await tx.named('previews.pass')<PassRow>`
    select c.org_id as "orgId", p.kind, c.preview_id as "previewId", c.user_id as "userId", u.display_name as name, u.language, u.browser_language, s.id as "sessionId", s.identity_provider_id as provider, s.revoked_at as "revokedAt",
      s.last_seen_at as "lastSeenAt", s.idle_expires_at as "idleExpiresAt", s.absolute_expires_at as "absoluteExpiresAt", coalesce(u.disabled_at, u.suspended_at) as "userDisabledAt", u.deleted_at as "userDeletedAt"
    from preview_passes c join previews p on p.org_id = c.org_id and p.id = c.preview_id join user_sessions s on s.id = c.session_id and s.user_id = c.user_id join users u on u.id = c.user_id
    where c.hash = ${hash} and c.kind = 'pass' and c.expires_at > ${at} and p.name = ${name} and p.ended_at is null`
  return row ?? null
}

// ── a person's own editor (SHW-6) ────────────────────────────────────────────

/** The address of this person's editor in the workspace, usable until `until`. Null: they have none, or it ended. */
export async function editorAddress(tx: OrgTx, workspaceId: string, userId: string, at: Date, until: Date): Promise<PreviewRow | null> {
  const [found] = await tx.named('previews.editor_extend')<{ id: string }>`
    update previews set expires_at = greatest(expires_at, ${until}) where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and kind = 'web_editor' and created_by = ${userId} and ended_at is null and expires_at > ${at} returning id`
  if (!found) return null
  const [row] = await tx.named('previews.editor')<PreviewRow>`select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.id = ${found.id}`
  return row ?? null
}

/** False: the name is taken, or the person has one since this moment. */
export async function insertEditorAddress(tx: OrgTx, of: { id: string; workspaceId: string; name: string; port: number; owner: string; userId: string; at: Date; until: Date }): Promise<boolean> {
  const rows = await tx.named('previews.editor_insert')`
    insert into previews (id, org_id, workspace_id, kind, name, port, app_owner, audience, created_by, created_at, expires_at)
    values (${of.id}, ${tx.orgId}, ${of.workspaceId}, 'web_editor', ${of.name}, ${of.port}, ${of.owner}, 'people', ${of.userId}, ${of.at}, ${of.until})
    on conflict do nothing returning id`
  return rows.length > 0
}

/** Those of this person that are over, or whose time is: a new one can take their place. */
export async function endedEditorAddresses(tx: OrgTx, workspaceId: string, userId: string, at: Date): Promise<string[]> {
  const rows = await tx.named('previews.editor_over')<{ id: string }>`
    select id from previews where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and kind = 'web_editor' and created_by = ${userId} and ended_at is null and expires_at <= ${at}`
  return rows.map((row) => row.id)
}

/** The organisations where somebody has an editor. */
export async function orgsWithEditors(tx: Tx): Promise<string[]> {
  return (await tx.named('previews.editor_orgs')<{ orgId: string }>`select distinct org_id as "orgId" from previews where kind = 'web_editor' and ended_at is null`).map((row) => row.orgId)
}

/** Editors of people who may not have one there any more. */
export async function lostEditors(tx: OrgTx): Promise<Array<{ id: string; workspaceId: string; userId: string | null }>> {
  const rows = await tx.named('previews.editors_lost')<{ id: string; workspaceId: string; userId: string | null; role: WorkspaceRole | null; who: Standing | null }>`
    select p.id, p.workspace_id as "workspaceId", p.created_by as "userId", a.role, ${standingAcross(tx)} as who from previews p left join workspace_access a on a.workspace_id = p.workspace_id and a.user_id = p.created_by left join memberships m on m.org_id = p.org_id and m.user_id = p.created_by
    where p.org_id = ${tx.orgId} and p.kind = 'web_editor' and p.ended_at is null`
  return rows.filter(({ role, who }) => !mayUseEditor(placeIn(role, who))).map(({ id, workspaceId, userId }) => ({ id, workspaceId, userId }))
}

/** Whether this person ever had an editor in the workspace, as far as its rows are kept. */
export async function hadEditor(tx: OrgTx, workspaceId: string, userId: string): Promise<boolean> {
  return (await tx.named('previews.editor_had')`select 1 from previews where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and kind = 'web_editor' and created_by = ${userId} limit 1`).length > 0
}

// ── the sweep ────────────────────────────────────────────────────────────────

const PER_SWEEP = 1_000

/** Open previews whose time is over or whose workspace is gone. */
export async function overduePreviews(tx: Tx, at: Date): Promise<Array<{ orgId: string; id: string; reason: PreviewEndReason }>> {
  return tx.named('previews.overdue')<{ orgId: string; id: string; reason: PreviewEndReason }>`
    select p.org_id as "orgId", p.id, case when w.state in ('deleting', 'deleted') or w.desired_state = 'deleted' then 'workspace_deleted' else 'expired' end as reason
    from previews p join workspaces w on w.id = p.workspace_id
    where p.ended_at is null and (p.expires_at <= ${at} or w.state in ('deleting', 'deleted') or w.desired_state = 'deleted')
    order by p.expires_at limit ${PER_SWEEP}`
}

/** Those whose workspace runs and has not heard yet that they came into a pull request, or out of it: for a day after their end. Of one organisation, or of all. */
export async function dueLinks(tx: Tx, at: Date, orgId: string | null): Promise<Array<PreviewRow & { ownerUserId: string }>> {
  return tx.named('previews.links_due')<PreviewRow & { ownerUserId: string }>`
    select ${columns(tx)}, w.owner_user_id as "ownerUserId" from previews p join workspaces w on w.id = p.workspace_id
    where p.link_due and w.state = 'running' and (p.ended_at is null or p.ended_at > ${new Date(at.getTime() - 86_400_000)}) and (${orgId}::uuid is null or p.org_id = ${orgId}::uuid) order by p.id limit ${PER_SWEEP}`
}

/** The runner knows it now, as it was when it was told. */
export async function linkTold(tx: OrgTx, { id, revision, expiresAt, endedAt }: Pick<PreviewRow, 'id' | 'revision' | 'expiresAt' | 'endedAt'>): Promise<void> {
  await tx.named('previews.link_told')`
    update previews set link_due = false where org_id = ${tx.orgId} and id = ${id} and link_due and revision = ${revision} and expires_at = ${expiresAt} and (ended_at is null) = ${endedAt === null}`
}

export async function deleteOldPreviews(tx: Tx, at: Date): Promise<{ passes: number; previews: number }> {
  const passes = await tx.named('previews.passes_expired')`
    delete from preview_passes where hash in (select hash from preview_passes where expires_at <= ${at} limit ${PER_SWEEP * 10}) returning 1`
  const guests = await tx.named('previews.guests_expired')`
    delete from preview_guest_passes where hash in (select hash from preview_guest_passes where expires_at <= ${at} limit ${PER_SWEEP * 10}) returning 1`
  const previews = await tx.named('previews.delete_old')`
    delete from previews where id in (select id from previews where ended_at <= ${new Date(at.getTime() - PREVIEW_KEPT_MS)} limit ${PER_SWEEP}) returning 1`
  return { passes: passes.length + guests.length, previews: previews.length }
}
