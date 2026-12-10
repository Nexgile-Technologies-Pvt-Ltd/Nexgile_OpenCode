/**
 * Connected apps (HND-06 step 11) and an operator's revocation of a client (docs/runbooks/oauth.md).
 *
 * - **Connected apps** (`GET` and `DELETE /api/v1/me/oauth-grants`) run in the person's own `Db.withUser` transaction:
 *   row-level security shows a person only their grants, so another person's grant id is "not found". A grant revoked
 *   here (`revoked_reason` `person`) stops every token of it on the next request: the token endpoint and
 *   `verifyAccessToken` read the grant on every call, without a cache. The page also lists the grants Nexgile ended in
 *   the last 30 days because a new one went past the 50 live grants (`grant_limit`), unless the person connected that
 *   app again since.
 * - **An operator** (`bun run admin oauth revoke-client`) revokes every live grant of one client (`admin`) and its
 *   tokens, and may turn the client off (`disabled_at`: authorize shows the error page, the token endpoint and
 *   `verifyAccessToken` refuse it); `enable-client` turns it back on. These run in `Db.system('oauth.clients')`, since a
 *   client's grants belong to many people. Nexgile's own client cannot be turned off this way: that would sign
 *   everyone out of the desktop app until a deploy.
 *
 * Every grant revoked writes `oauth.grant_revoked` in the same transaction (no organisation: these rows are a person's),
 * and the trigger of migration 0077 sends `pg_notify('oauth_grant_revoked', <grant id>)` when it commits, whichever
 * path revoked it: the runner gateway closes the grant's token connections (HND-05).
 */
import { FIRST_PARTY_CLIENT_ID, type OAuthClientKind, type OAuthGrantItem, type OAuthGrantsList, type OAuthResourcePath, type OAuthScope } from '@nexgile/platform-client'
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { textArray } from './clients.ts'
import { clientHostOf } from './consent.ts'
import { MAX_LIVE_GRANTS, orderedResources, orderedScopes } from './store.ts'
import { INTERNAL_AGENT_CLIENT_ID } from './internal-agent-client.ts'

/** The notification a revoked grant sends (migration 0077's trigger); the payload is the grant id. */
export const OAUTH_GRANT_REVOKED_CHANNEL = 'oauth_grant_revoked'

/** How long Connected apps tells the person about a grant ended by the 50 limit (cleanup deletes it then). */
export const ENDED_BY_LIMIT_DAYS = 30

interface ClientCols {
  client_id: string
  client_name: string
  client_kind: OAuthClientKind
  client_uri: string | null
}

interface GrantRow extends ClientCols {
  id: string
  scopes: string[]
  resources: string[]
  created_at: Date
  last_used_at: Date | null
  last_client_info: unknown
}

interface EndedRow extends ClientCols {
  id: string
  revoked_at: Date
}

const clientOf = (r: ClientCols) => ({
  id: r.client_id,
  name: r.client_name,
  kind: r.client_kind,
  host: clientHostOf(r.client_kind, r.client_id, r.client_uri),
  verified: r.client_kind === 'first_party',
})

/** The stored client information as the API shows it: only a `userAgent` string, cut to 200 characters. */
export function lastClientInfoOf(value: unknown): OAuthGrantItem['lastClientInfo'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const ua = (value as Record<string, unknown>).userAgent
  return typeof ua === 'string' && ua.length > 0 ? { userAgent: ua.slice(0, 200) } : null
}

/** The person's live grants, the most recently used first, and the grants the limit ended lately. */
export async function listGrants(db: Db, userId: string, now: Date): Promise<OAuthGrantsList> {
  const since = new Date(now.getTime() - ENDED_BY_LIMIT_DAYS * 86_400_000)
  return db.withUser(
    userId,
    async (tx) => {
      const live = await tx.named('oauth.grants.list')<GrantRow>`
        select g.id, g.client_id, c.client_name, c.kind as client_kind, c.client_uri, g.scopes, g.resources,
          g.created_at, g.last_used_at, g.last_client_info
        from oauth_grants g join oauth_clients c on c.id = g.client_id
        where g.user_id = ${userId} and g.revoked_at is null and g.client_id <> ${INTERNAL_AGENT_CLIENT_ID}
        order by coalesce(g.last_used_at, g.created_at) desc, g.id
        limit ${MAX_LIVE_GRANTS}`
      const ended = await tx.named('oauth.grants.ended_by_limit')<EndedRow>`
        select g.id, g.client_id, c.client_name, c.kind as client_kind, c.client_uri, g.revoked_at
        from oauth_grants g join oauth_clients c on c.id = g.client_id
        where g.user_id = ${userId} and g.revoked_reason = 'grant_limit' and g.revoked_at > ${since}
          and not exists (select 1 from oauth_grants l where l.user_id = g.user_id and l.client_id = g.client_id and l.revoked_at is null)
        order by g.revoked_at desc, g.id
        limit 100`
      return {
        grants: live.map((g) => ({
          id: g.id,
          client: clientOf(g),
          scopes: orderedScopes(g.scopes) as OAuthScope[],
          resources: orderedResources(g.resources) as OAuthResourcePath[],
          createdAt: new Date(g.created_at).toISOString(),
          lastUsedAt: g.last_used_at ? new Date(g.last_used_at).toISOString() : null,
          lastClientInfo: lastClientInfoOf(g.last_client_info),
        })),
        endedByLimit: ended.map((g) => ({ id: g.id, client: clientOf(g), revokedAt: new Date(g.revoked_at).toISOString() })),
        limit: MAX_LIVE_GRANTS,
      }
    },
    { name: 'oauth.grants.list' },
  )
}

export interface RevokeMeta {
  ip: string | null
  userAgent: string | null
  requestId: string | null
}

/** Revoke on Connected apps: false when the person has no live grant with this id (theirs or not). */
export async function revokeOwnGrant(db: Db, audit: AuditSink, userId: string, grantId: string, now: Date, meta: RevokeMeta): Promise<boolean> {
  return db.withUser(
    userId,
    async (tx) => {
      const [g] = await tx.named('oauth.grants.revoke_own')<{ client_id: string; client_kind: OAuthClientKind }>`
        update oauth_grants g set revoked_at = ${now}, revoked_reason = 'person'
        from oauth_clients c
        where g.id = ${grantId} and g.user_id = ${userId} and g.revoked_at is null and c.id = g.client_id
        returning g.client_id, c.kind as client_kind`
      if (!g) return false
      await audit.record(
        {
          action: 'oauth.grant_revoked',
          orgId: null,
          actor: { type: 'user', id: userId },
          target: { type: 'oauth_grant', id: grantId },
          outcome: 'success',
          ...meta,
          details: { client_id: g.client_id, client_kind: g.client_kind, reason: 'person' },
        },
        tx,
      )
      return true
    },
    { name: 'oauth.grants.revoke_own' },
  )
}

/** Revokes grants (and every token of them) in a system transaction, one `oauth.grant_revoked` each. */
export async function revokeGrantsWhere(
  tx: Tx,
  audit: AuditSink,
  where: { userId: string } | { clientId: string },
  reason: 'admin' | 'account_deleted',
  actor: { type: 'operator' | 'system'; id: string | null },
  now: Date,
): Promise<number> {
  const userId = 'userId' in where ? where.userId : null
  const clientId = 'clientId' in where ? where.clientId : null
  const revoked = await tx.named('oauth.grants.revoke_where')<{ id: string; client_id: string; client_kind: OAuthClientKind }>`
    update oauth_grants g set revoked_at = ${now}, revoked_reason = ${reason}
    from oauth_clients c
    where c.id = g.client_id and g.revoked_at is null
      and (${userId}::uuid is null or g.user_id = ${userId}::uuid)
      and (${clientId}::text is null or g.client_id = ${clientId}::text)
    returning g.id, g.client_id, c.kind as client_kind`
  if (revoked.length === 0) return 0
  const ids = revoked.map((g) => g.id)
  await tx.named('oauth.grants.revoke_where_tokens')`
    update oauth_tokens set revoked_at = ${now} where grant_id = any(${textArray(ids)}::uuid[]) and revoked_at is null`
  for (const g of revoked) {
    await audit.record(
      {
        action: 'oauth.grant_revoked',
        orgId: null,
        actor,
        target: { type: 'oauth_grant', id: g.id },
        outcome: 'success',
        details: { client_id: g.client_id, client_kind: g.client_kind, reason },
      },
      tx,
    )
  }
  return revoked.length
}

export type ClientChangeResult =
  | { kind: 'done'; clientId: string; clientKind: OAuthClientKind; grantsRevoked: number; disabled: boolean; changed: boolean }
  | { kind: 'not_found' }
  | { kind: 'first_party' }

/**
 * `admin oauth revoke-client` (`disable` false: revoke every live grant; true: also turn the client off) and
 * `admin oauth enable-client` (`enable`). Writes `oauth.client_changed` with the operator's reason.
 */
export async function changeClient(
  db: Db,
  audit: AuditSink,
  clientId: string,
  change: { action: 'revoke' | 'disable' | 'enable'; operator: string; reason: string; now: Date },
): Promise<ClientChangeResult> {
  return db.system(
    'oauth.clients',
    async (tx): Promise<ClientChangeResult> => {
      const [c] = await tx.named('oauth.client.lock')<{ id: string; kind: OAuthClientKind; disabled_at: Date | null }>`
        select id, kind, disabled_at from oauth_clients where id = ${clientId} for update`
      if (!c) return { kind: 'not_found' }
      if (change.action === 'disable' && (c.kind === 'first_party' || c.id === FIRST_PARTY_CLIENT_ID)) return { kind: 'first_party' }
      const actor = { type: 'operator' as const, id: change.operator }
      const grantsRevoked = change.action === 'enable' ? 0 : await revokeGrantsWhere(tx, audit, { clientId }, 'admin', actor, change.now)
      let disabled = c.disabled_at !== null
      let changed = grantsRevoked > 0
      if (change.action === 'disable' && !disabled) {
        await tx.named('oauth.client.disable')`update oauth_clients set disabled_at = ${change.now} where id = ${clientId}`
        disabled = changed = true
      } else if (change.action === 'enable' && disabled) {
        await tx.named('oauth.client.enable')`update oauth_clients set disabled_at = null where id = ${clientId}`
        disabled = false
        changed = true
      }
      if (changed) {
        await audit.record(
          {
            action: 'oauth.client_changed',
            orgId: null,
            actor,
            target: { type: 'oauth_client', id: clientId },
            outcome: 'success',
            details: { client_id: clientId, client_kind: c.kind, disabled, grants_revoked: grantsRevoked, reason: change.reason },
          },
          tx,
        )
      }
      return { kind: 'done', clientId, clientKind: c.kind, grantsRevoked, disabled, changed }
    },
    { name: 'oauth.client.change' },
  )
}
