/**
 * The `source_sign_ins` rows of WEB-16 (migration 0031): every query of the module, in the caller's transaction.
 * The runner's record runs under the organisation's row-level security (`Db.withOrg`); the callback's lookup and the
 * sweep cross organisations (the `source_sign_in.lookup` and `source_sign_ins.sweep` system tasks, SYSTEM_DB_USES.md).
 * A row holds the SHA-256 of a sign-in's state, never the state, and no code, token or provider answer.
 */
import { createHash } from 'node:crypto'
import type { OrgTx, Tx } from '@nexgile/db'

/** A recorded sign-in, as the callback reads it once. */
export interface SignInRow {
  orgId: string
  workspaceId: string
  userId: string
  flowId: string
  sourceSlug: string
  expiresAt: Date
}

/** A row is kept this long after it expired (consumed or not), then the daily sweep deletes it. */
export const SIGN_IN_ROW_RETENTION_MS = 86_400_000

/** The SHA-256 of a state, as stored: the runner sends it base64url-encoded, the callback hashes the state itself. */
export const stateHashOf = (state: string): Buffer => createHash('sha256').update(state, 'utf8').digest()

/** The 32 bytes of a base64url (no padding) SHA-256. */
export const stateHashFromBase64url = (value: string): Buffer => Buffer.from(value, 'base64url')

interface Raw {
  org_id: string
  workspace_id: string
  user_id: string
  flow_id: string
  source_slug: string
  expires_at: Date | string
}

const rowOf = (r: Raw): SignInRow => ({
  orgId: r.org_id,
  workspaceId: r.workspace_id,
  userId: r.user_id,
  flowId: r.flow_id,
  sourceSlug: r.source_slug,
  expiresAt: r.expires_at instanceof Date ? r.expires_at : new Date(r.expires_at),
})

/** Serialises the records of one workspace, so the pending limit holds when two arrive together. */
export async function lockWorkspaceSignIns(tx: OrgTx, workspaceId: string): Promise<void> {
  await tx.named('source_sign_ins.lock_workspace')`select pg_advisory_xact_lock(hashtextextended(${`source_sign_ins:${workspaceId}`}, 0))`
}

/** Sign-ins of the workspace neither used nor expired. */
export async function pendingSignIns(tx: OrgTx, workspaceId: string, now: Date): Promise<number> {
  const rows = await tx.named('source_sign_ins.pending')<{ n: number }>`
    select count(*)::int as n from source_sign_ins
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and consumed_at is null and expires_at > ${now}`
  return rows[0]?.n ?? 0
}

export interface NewSignIn {
  stateHash: Buffer
  workspaceId: string
  userId: string
  flowId: string
  sourceSlug: string
  createdAt: Date
  expiresAt: Date
}

/** Records a sign-in; false when a row with this state hash exists already (nothing is changed then). */
export async function insertSignIn(tx: OrgTx, s: NewSignIn): Promise<boolean> {
  const rows = await tx.named('source_sign_ins.insert')`
    insert into source_sign_ins (state_hash, org_id, workspace_id, user_id, flow_id, source_slug, created_at, expires_at)
    values (${s.stateHash}, ${tx.orgId}, ${s.workspaceId}, ${s.userId}, ${s.flowId}, ${s.sourceSlug}, ${s.createdAt}, ${s.expiresAt})
    on conflict (state_hash) do nothing
    returning 1 as ok`
  return rows.length === 1
}

/**
 * The callback's one read (the `source_sign_in.lookup` system task): the sign-in whose state hashes to `hash`, marked
 * consumed in the same statement, or null when there is none, it expired, or it was used already. A second call with
 * the same state therefore always gets null.
 */
export async function consumeSignIn(tx: Tx, hash: Buffer, now: Date): Promise<SignInRow | null> {
  const rows = await tx.named('source_sign_ins.consume')<Raw>`
    update source_sign_ins set consumed_at = ${now}
    where state_hash = ${hash} and consumed_at is null and expires_at > ${now}
    returning org_id, workspace_id, user_id, flow_id, source_slug, expires_at`
  const r = rows[0]
  return r ? rowOf(r) : null
}

/** One pass of `source_sign_ins.sweep` over every organisation: rows that expired more than a day ago, `batch` at most. */
export async function sweepSignIns(tx: Tx, now: Date, batch = 1000): Promise<number> {
  const cutoff = new Date(now.getTime() - SIGN_IN_ROW_RETENTION_MS)
  const rows = await tx.named('source_sign_ins.sweep')`
    delete from source_sign_ins where state_hash in (
      select state_hash from source_sign_ins where expires_at < ${cutoff} limit ${batch})
    returning 1 as ok`
  return rows.length
}
