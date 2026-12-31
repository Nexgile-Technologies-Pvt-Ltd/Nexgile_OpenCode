/**
 * The `previews` and `preview_passes` rows (SHW-1, migration 0622): every query of the module, in the caller's transaction. Each runs under the
 * organisation's row-level security (`Db.withOrg`), except those that a visitor causes before the organisation is known (`previews.door`) and the
 * sweep's (`previews.sweep`; both in SYSTEM_DB_USES.md).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { OrgRole, PreviewAudience, PreviewEndReason, WorkspaceRole } from '@nexgile/platform-client'
import { effectiveRole } from '../runners/access.ts'
import type { SessionTimes } from '../identity/session-expiry.ts'

/** Rows of ended previews are kept this long; their names stay taken until then. */
export const PREVIEW_KEPT_MS = 30 * 86_400_000
/** How long a code in an address works. */
export const PREVIEW_CODE_MS = 60_000

export interface PreviewRow {
  id: string
  orgId: string
  workspaceId: string
  name: string
  port: number
  appOwner: string
  sessionId: string | null
  title: string | null
  command: string | null
  audience: PreviewAudience
  namesVisitors: boolean
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  expiresAt: Date
  endedAt: Date | null
  endReason: PreviewEndReason | null
}

const columns = (tx: Tx) => tx.fragment`p.id, p.org_id as "orgId", p.workspace_id as "workspaceId", p.name, p.port, p.app_owner as "appOwner", p.session_id as "sessionId", p.title, p.command, p.audience,
  p.names_visitors as "namesVisitors", p.created_by as "createdBy", (select u.display_name from users u where u.id = p.created_by) as "createdByName", p.created_at as "createdAt", p.expires_at as "expiresAt",
  p.ended_at as "endedAt", p.end_reason as "endReason"`

export interface NewPreview {
  id: string
  workspaceId: string
  name: string
  port: number
  appOwner: string
  sessionId: string | null
  title: string | null
  command: string | null
  audience: PreviewAudience
  namesVisitors: boolean
  createdBy: string
  createdAt: Date
  expiresAt: Date
}

/** False when the name is taken, or the same app was shared in this moment. */
export async function insertPreview(tx: OrgTx, p: NewPreview): Promise<boolean> {
  const rows = await tx.named('previews.insert')`
    insert into previews (id, org_id, workspace_id, name, port, app_owner, session_id, title, command, audience, names_visitors, created_by, created_at, expires_at)
    values (${p.id}, ${tx.orgId}, ${p.workspaceId}, ${p.name}, ${p.port}, ${p.appOwner}, ${p.sessionId}, ${p.title}, ${p.command}, ${p.audience}, ${p.namesVisitors}, ${p.createdBy}, ${p.createdAt}, ${p.expiresAt})
    on conflict do nothing returning id`
  return rows.length > 0
}

export async function openPreviewOfApp(tx: OrgTx, workspaceId: string, port: number, appOwner: string): Promise<PreviewRow | null> {
  const [row] = await tx.named('previews.of_app')<PreviewRow>`
    select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.port = ${port} and p.app_owner = ${appOwner} and p.ended_at is null`
  return row ?? null
}

export async function findPreview(tx: OrgTx, workspaceId: string, id: string): Promise<PreviewRow | null> {
  const [row] = await tx.named('previews.find')<PreviewRow>`select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.id = ${id} and p.workspace_id = ${workspaceId}`
  return row ?? null
}

export async function openPreviews(tx: OrgTx, workspaceId: string, at: Date): Promise<PreviewRow[]> {
  return tx.named('previews.list')<PreviewRow>`
    select ${columns(tx)} from previews p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.ended_at is null and p.expires_at > ${at} order by p.created_at desc, p.id desc`
}

/** Ends it and every pass to it. Null when it had ended before. */
export async function markEnded(tx: OrgTx, id: string, at: Date, reason: PreviewEndReason, by: string | null): Promise<{ workspaceId: string } | null> {
  const [row] = await tx.named('previews.end')<{ workspaceId: string }>`
    update previews set ended_at = ${at}, end_reason = ${reason}, ended_by = ${by} where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning workspace_id as "workspaceId"`
  if (!row) return null
  await tx.named('previews.end_passes')`delete from preview_passes where org_id = ${tx.orgId} and preview_id = ${id}`
  return row
}

export async function previewsOfChat(tx: OrgTx, workspaceId: string, sessionId: string): Promise<string[]> {
  const rows = await tx.named('previews.of_chat')<{ id: string }>`
    select id from previews where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and session_id = ${sessionId} and ended_at is null`
  return rows.map((row) => row.id)
}

// ── who may open it ──────────────────────────────────────────────────────────

/** A preview as somebody comes to it: whose it is, and what they may do. */
export interface PreviewVisit {
  preview: PreviewRow
  organization: string
  workspace: { state: string; name: string; isWanted: boolean }
  /** The visitor's role in the workspace; null: they are not on its list. */
  role: WorkspaceRole | null
  /** The people who may start the workspace, for one who may not: its owner. */
  ownerName: string | null
  /** `gone`: nobody opens it any more, and why. */
  gone: PreviewEndReason | null
  mayOpen: boolean
}

interface VisitRow extends PreviewRow {
  organization: string
  state: string
  desiredState: string
  kind: string
  workspaceName: string
  ownerName: string | null
  visitorRole: WorkspaceRole | null
  makerRole: WorkspaceRole | null
  makerOrgRole: OrgRole | null
  makerBarredAt: Date | null
}

/**
 * The preview for a member of its organisation (`orgRole`, which the authorizer read in this transaction). An address works as long as the person who
 * made it may change the workspace: with them goes what they shared.
 */
export async function readVisit(tx: OrgTx, id: string, userId: string, orgRole: OrgRole, at: Date): Promise<PreviewVisit | null> {
  const [row] = await tx.named('previews.visit')<VisitRow>`
    select ${columns(tx)}, o.name as organization, w.state, w.desired_state as "desiredState", w.kind, w.name as "workspaceName", (select u.display_name from users u where u.id = w.owner_user_id) as "ownerName",
      (select a.role from workspace_access a where a.workspace_id = w.id and a.user_id = ${userId}) as "visitorRole",
      (select a.role from workspace_access a where a.workspace_id = w.id and a.user_id = p.created_by) as "makerRole",
      (select m.role from memberships m where m.org_id = p.org_id and m.user_id = p.created_by) as "makerOrgRole",
      (select coalesce(u.disabled_at, u.suspended_at, u.deleted_at) from users u where u.id = p.created_by) as "makerBarredAt"
    from previews p join workspaces w on w.id = p.workspace_id join organizations o on o.id = p.org_id
    where p.org_id = ${tx.orgId} and p.id = ${id}`
  if (!row) return null
  const { organization, state, desiredState, kind, workspaceName, ownerName, visitorRole, makerRole, makerOrgRole, makerBarredAt, ...preview } = row
  const role = effectiveRole(visitorRole, orgRole)
  const maker = effectiveRole(makerRole, makerOrgRole)
  const isDeleted = kind !== 'interactive' || state === 'deleted' || state === 'deleting' || desiredState === 'deleted'
  const gone = preview.endReason ?? (preview.expiresAt <= at ? 'expired' : isDeleted ? 'workspace_deleted' : makerBarredAt !== null || (maker !== 'owner' && maker !== 'editor') ? 'creator_left' : null)
  return { preview, organization, workspace: { state, name: workspaceName, isWanted: desiredState === 'running' }, role, ownerName, gone, mayOpen: gone === null && (preview.audience === 'org' || role !== null) }
}

// ── the door ─────────────────────────────────────────────────────────────────

/** Which preview a name leads to, for somebody whose organisation is not known yet. */
export async function previewByName(tx: Tx, name: string): Promise<{ orgId: string; id: string } | null> {
  const [row] = await tx.named('previews.by_name')<{ orgId: string; id: string }>`select org_id as "orgId", id from previews where name = ${name} and ended_at is null`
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
}

/** A code works once: whoever comes second with it gets nothing. */
export async function takeCode(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<UsedCode | null> {
  const [row] = await tx.named('previews.code_use')<UsedCode>`
    delete from preview_passes c using previews p
    where c.hash = ${hash} and c.kind = 'code' and c.expires_at > ${at} and p.org_id = c.org_id and p.id = c.preview_id and p.name = ${name} and p.ended_at is null and p.expires_at > ${at}
    returning c.org_id as "orgId", c.preview_id as "previewId", c.user_id as "userId", c.session_id as "sessionId", p.expires_at as "expiresAt"`
  return row ?? null
}

export interface PassRow extends SessionTimes {
  orgId: string
  previewId: string
  userId: string
  name: string | null
  sessionId: string
  provider: string | null
}

export async function readPass(tx: Tx, name: string, hash: Uint8Array, at: Date): Promise<PassRow | null> {
  const [row] = await tx.named('previews.pass')<PassRow>`
    select c.org_id as "orgId", c.preview_id as "previewId", c.user_id as "userId", u.display_name as name, s.id as "sessionId", s.identity_provider_id as provider, s.revoked_at as "revokedAt",
      s.last_seen_at as "lastSeenAt", s.idle_expires_at as "idleExpiresAt", s.absolute_expires_at as "absoluteExpiresAt", coalesce(u.disabled_at, u.suspended_at) as "userDisabledAt", u.deleted_at as "userDeletedAt"
    from preview_passes c join previews p on p.org_id = c.org_id and p.id = c.preview_id join user_sessions s on s.id = c.session_id and s.user_id = c.user_id join users u on u.id = c.user_id
    where c.hash = ${hash} and c.kind = 'pass' and c.expires_at > ${at} and p.name = ${name} and p.ended_at is null`
  return row ?? null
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

export async function deleteOldPreviews(tx: Tx, at: Date): Promise<{ passes: number; previews: number }> {
  const passes = await tx.named('previews.passes_expired')`
    delete from preview_passes where hash in (select hash from preview_passes where expires_at <= ${at} limit ${PER_SWEEP * 10}) returning 1`
  const previews = await tx.named('previews.delete_old')`
    delete from previews where id in (select id from previews where ended_at <= ${new Date(at.getTime() - PREVIEW_KEPT_MS)} limit ${PER_SWEEP}) returning 1`
  return { passes: passes.length, previews: previews.length }
}
