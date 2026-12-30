/**
 * `gateway_connections` (PLT-08 step 8, migration 0015_gateway.sql): one row per browser connection the gateway
 * accepted, for the connection limits across instances and PLT-07's idle stop.
 *
 * - `reserveConnection` runs in the upgrade's own `withOrg` transaction (the authorizer's, which also sets
 *   `app.user_id`, so the `user_own` policy shows the person's rows of every organisation): it takes advisory locks on
 *   the person, the workspace and the organisation (always in that order), counts the open rows and inserts the new
 *   one, so two instances cannot both take the last place.
 * - A row is open while `closed_at` is null and its instance updated `last_seen_at` within STALE_AFTER_MS (25 s): the
 *   instance touches its rows every TOUCH_INTERVAL_MS (10 s), one update per organisation, and a row it stopped
 *   touching (the instance crashed) stops counting. A crashed instance's browsers reconnect to another one at once,
 *   and their old rows hold places under the limits until then: OPS-08's L8 measured 89 s to reconnect every tab
 *   with the earlier 30 s and 90 s (each person's and workspace's tabs were refused 429 `too_many_connections`), so
 *   these are short enough for the 30 s reconnect target, with one missed touch allowed.
 * - `closeConnection` sets `closed_at` and `close_code`; `closeInstanceRows` does it for every row of one instance at
 *   shutdown.
 * Times come from the caller's clock (`deps.now`), so tests move them.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'

export const TOUCH_INTERVAL_MS = 10_000
export const STALE_AFTER_MS = 25_000
export const CLOSED_ROW_RETENTION_DAYS = 30

export interface GatewayConnectionRow {
  id: string
  orgId: string
  workspaceId: string
  userId: string
  /** The web session of a cookie connection; null for a token connection (HND-05), which has `grantId`. */
  sessionId: string | null
  /** The OAuth grant of a token connection (HND-05); null for a cookie connection. */
  grantId?: string | null
  instanceId: string
}

export interface ConnectionLimits {
  perUser: number
  perWorkspace: number
  perOrg: number
}

export type ReserveResult = { ok: true } | { ok: false; limit: 'user' | 'workspace' | 'org'; open: number; max: number }

const lockKey = (kind: string, id: string) => `gateway_connections:${kind}:${id}`

/** Counts the open rows and inserts `row` when every limit has room (see the module comment). */
export async function reserveConnection(tx: OrgTx, row: GatewayConnectionRow, limits: ConnectionLimits, now: Date): Promise<ReserveResult> {
  if (tx.orgId !== row.orgId) throw new Error('reserveConnection: the transaction is for another organisation')
  for (const [kind, id] of [['user', row.userId], ['workspace', row.workspaceId], ['org', row.orgId]] as const) {
    await tx.named('gateway.lock')`select pg_advisory_xact_lock(hashtextextended(${lockKey(kind, id)}, 0))`
  }
  const fresh = new Date(now.getTime() - STALE_AFTER_MS)
  const [counts] = await tx.named('gateway.count_open')<{ user_open: number; workspace_open: number; org_open: number }>`
    select
      count(*) filter (where user_id = ${row.userId})::int as user_open,
      count(*) filter (where org_id = ${row.orgId} and workspace_id = ${row.workspaceId})::int as workspace_open,
      count(*) filter (where org_id = ${row.orgId})::int as org_open
    from gateway_connections
    where closed_at is null and last_seen_at > ${fresh} and (user_id = ${row.userId} or org_id = ${row.orgId})`
  const c = counts ?? { user_open: 0, workspace_open: 0, org_open: 0 }
  if (c.user_open >= limits.perUser) return { ok: false, limit: 'user', open: c.user_open, max: limits.perUser }
  if (c.workspace_open >= limits.perWorkspace) return { ok: false, limit: 'workspace', open: c.workspace_open, max: limits.perWorkspace }
  if (c.org_open >= limits.perOrg) return { ok: false, limit: 'org', open: c.org_open, max: limits.perOrg }
  await tx.named('gateway.insert')`
    insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, grant_id, instance_id, opened_at, last_seen_at)
    values (${row.id}, ${row.orgId}, ${row.workspaceId}, ${row.userId}, ${row.sessionId}, ${row.grantId ?? null}, ${row.instanceId}, ${now}, ${now})`
  return { ok: true }
}

/** Marks one connection closed (idempotent: a row closed already keeps its first code). */
export async function closeConnection(db: Db, orgId: string, id: string, code: number, at: Date): Promise<void> {
  await db.withOrg(
    orgId,
    (tx) => tx.named('gateway.close')`update gateway_connections set closed_at = ${at}, close_code = ${clampCode(code)} where id = ${id} and closed_at is null`,
    { name: 'gateway.close' },
  )
}

/** Updates `last_seen_at` of this instance's open rows in one organisation; returns how many. */
export async function touchConnections(db: Db, orgId: string, instanceId: string, ids: readonly string[], at: Date): Promise<number> {
  if (ids.length === 0) return 0
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('gateway.touch')`
      update gateway_connections set last_seen_at = ${at}
      where instance_id = ${instanceId} and closed_at is null and id = any(${idArray(ids)}::text[])
      returning id`,
    { name: 'gateway.touch' },
  )
  return rows.length
}

/** Closes every open row of `instanceId` in one organisation (shutdown). */
export async function closeInstanceRows(db: Db, orgId: string, instanceId: string, code: number, at: Date): Promise<number> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('gateway.close_instance')`
      update gateway_connections set closed_at = ${at}, close_code = ${clampCode(code)}
      where instance_id = ${instanceId} and closed_at is null returning id`,
    { name: 'gateway.close_instance' },
  )
  return rows.length
}

/** Open connections to one workspace, on every instance (PLT-07's idle stop, `WorkspaceActivitySource`); in the caller's transaction when it has one. */
export async function countWorkspaceConnections(db: Db, orgId: string, workspaceId: string, now: Date, own?: OrgTx): Promise<number> {
  const fresh = new Date(now.getTime() - STALE_AFTER_MS)
  const read = (tx: OrgTx) => tx.named('gateway.count_workspace')<{ n: number }>`
    select count(*)::int as n from gateway_connections
    where org_id = ${orgId} and workspace_id = ${workspaceId} and closed_at is null and last_seen_at > ${fresh}`
  const rows = own ? await read(own) : await db.withOrg(orgId, read, { name: 'gateway.count_workspace' })
  return rows[0]?.n ?? 0
}

/** A person's open connections across organisations, read through `withUser` (the `user_own` policy). */
export async function userOpenConnections(tx: Tx, userId: string, now: Date): Promise<Array<{ id: string; orgId: string; sessionId: string | null; grantId: string | null }>> {
  const fresh = new Date(now.getTime() - STALE_AFTER_MS)
  return tx.named('gateway.user_open')<{ id: string; orgId: string; sessionId: string | null; grantId: string | null }>`
    select id, org_id as "orgId", session_id as "sessionId", grant_id as "grantId" from gateway_connections
    where user_id = ${userId} and closed_at is null and last_seen_at > ${fresh}`
}

/**
 * The daily clean-up (`gateway.connections.cleanup`, system task `retention.sweep`): rows closed more than 30 days ago
 * are deleted, and open rows nobody touched for STALE_AFTER_MS (their instance crashed) are closed with 1006, in batches.
 */
export async function cleanupGatewayConnections(db: Db, now: Date, batchRows = 5000): Promise<{ deleted: number; closedStale: number }> {
  const before = new Date(now.getTime() - CLOSED_ROW_RETENTION_DAYS * 86_400_000)
  const stale = new Date(now.getTime() - STALE_AFTER_MS)
  let deleted = 0
  let closedStale = 0
  for (;;) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('gateway.cleanup_closed')`
        delete from gateway_connections where id in (
          select id from gateway_connections where closed_at < ${before} limit ${batchRows})
        returning id`,
      { name: 'gateway.cleanup_closed' },
    )
    deleted += rows.length
    if (rows.length < batchRows) break
  }
  for (;;) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('gateway.cleanup_stale')`
        update gateway_connections set closed_at = last_seen_at, close_code = 1006 where id in (
          select id from gateway_connections where closed_at is null and last_seen_at < ${stale} limit ${batchRows})
        returning id`,
      { name: 'gateway.cleanup_stale' },
    )
    closedStale += rows.length
    if (rows.length < batchRows) break
  }
  return { deleted, closedStale }
}

/** A text[] literal of connection ids (server-made UUIDs: no commas, quotes or braces to escape). */
function idArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new Error('touchConnections: not a connection id')
  return `{${ids.join(',')}}`
}

function clampCode(code: number): number {
  return Number.isInteger(code) && code >= 1000 && code <= 4999 ? code : 1006
}
