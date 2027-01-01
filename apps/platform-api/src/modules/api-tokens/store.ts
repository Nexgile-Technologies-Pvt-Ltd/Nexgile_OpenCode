/**
 * The `api_tokens` rows (PLT-14 step 2). The lookup by hash runs through the system task `auth.api_token_lookup`
 * (the organisation is not known yet) and reads only what authentication needs; every other query runs in the
 * organisation's transaction, or the person's for their own tokens.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { generateApiToken, type ApiTokenKind, type NewApiToken } from '../../auth/api-token-format.ts'

export type ServiceRole = 'admin' | 'editor' | 'viewer'
export type RevokeReason = 'revoked' | 'member_removed' | 'org_deleted' | 'user_disabled'

/** What authentication reads by hash. */
export interface TokenLookup {
  id: string
  orgId: string
  kind: ApiTokenKind
  userId: string | null
  createdBy: string
  scopes: string[]
  serviceRole: ServiceRole | null
  expiresAt: Date
  revokedAt: Date | null
  lastUsedAt: Date | null
  /** The organisation was deleted (its tokens are revoked by the `onOrgDeleted` hook, which may not have run yet). */
  orgDeleted: boolean
  /** A personal token's owner is disabled or deleted (PLT-03), or suspended by an operator (OPS-13). */
  ownerDisabled: boolean
}

interface LookupRow {
  id: string
  org_id: string
  kind: ApiTokenKind
  user_id: string | null
  created_by: string
  scopes: string[]
  service_role: ServiceRole | null
  expires_at: Date
  revoked_at: Date | null
  last_used_at: Date | null
  org_deleted: boolean
  owner_disabled: boolean
}

export async function lookupToken(db: Db, hash: Buffer): Promise<TokenLookup | null> {
  const rows = await db.system('auth.api_token_lookup', (tx) =>
    tx.named('api_tokens.lookup')<LookupRow>`
      select t.id, t.org_id, t.kind, t.user_id, t.created_by, t.scopes, t.service_role, t.expires_at, t.revoked_at, t.last_used_at,
        o.deleted_at is not null as org_deleted,
        coalesce(u.disabled_at is not null or u.suspended_at is not null or u.deleted_at is not null, false) as owner_disabled
      from api_tokens t
      join organizations o on o.id = t.org_id
      left join users u on u.id = t.user_id
      where t.token_hash = ${hash}`,
  )
  const r = rows[0]
  if (!r) return null
  return {
    id: r.id,
    orgId: r.org_id,
    kind: r.kind,
    userId: r.user_id,
    createdBy: r.created_by,
    scopes: r.scopes,
    serviceRole: r.service_role,
    expiresAt: new Date(r.expires_at),
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
    orgDeleted: r.org_deleted,
    ownerDisabled: r.owner_disabled,
  }
}

/** The rights of the organisation's own roles that a service token has (CTL-3, authz/own-roles.ts). */
export async function rightsOfToken(db: Db, orgId: string, id: string): Promise<string[]> {
  const [row] = await db.withOrg(orgId, (tx) => tx.named('api_tokens.own_rights')<{ rights: string[] }>`select own_token_rights(${orgId}, ${id}) as rights`, { name: 'api_tokens.own_rights' })
  return row?.rights ?? []
}

/** A token that nobody used for so many days, and is used again, is worth a look (audit/overview/look.ts): its last rest is kept. */
export const TOKEN_REST_DAYS = 90

/** `last_used_at` and `last_used_ip`, at most once every 5 minutes per token (the caller checks the age), and the last time that it was used after a rest of months. */
export async function touchToken(db: Db, orgId: string, id: string, at: Date, ip: string): Promise<void> {
  const rested = new Date(at.getTime() - TOKEN_REST_DAYS * 86_400_000)
  await db.withOrg(
    orgId,
    (tx) =>
      tx.named('api_tokens.touch')`
        update api_tokens set last_used_at = ${at}, last_used_ip = ${isIp(ip) ? ip : null}::inet,
          rested_from = case when coalesce(last_used_at, created_at) < ${rested} then coalesce(last_used_at, created_at) else rested_from end,
          rested_until = case when coalesce(last_used_at, created_at) < ${rested} then ${at}::timestamptz else rested_until end
        where id = ${id} and (last_used_at is null or last_used_at < ${new Date(at.getTime() - TOUCH_EVERY_MS)})`,
    { name: 'api_tokens.touch' },
  )
}

export const TOUCH_EVERY_MS = 5 * 60_000

const isIp = (s: string) => /^[0-9.]{7,15}$|^[0-9a-fA-F:]{2,39}$/.test(s)

export interface NewTokenInput {
  kind: ApiTokenKind
  /** A personal token's owner (null for a service token). */
  userId: string | null
  name: string
  scopes: readonly string[]
  serviceRole: ServiceRole | null
  createdBy: string
  createdAt: Date
  expiresAt: Date
}

export interface TokenRow {
  id: string
  orgId: string
  kind: ApiTokenKind
  userId: string | null
  name: string
  displayPrefix: string
  scopes: string[]
  serviceRole: ServiceRole | null
  createdBy: string
  createdAt: Date
  expiresAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
  revokedReason: RevokeReason | null
}

interface RawRow {
  id: string
  org_id: string
  kind: ApiTokenKind
  user_id: string | null
  name: string
  display_prefix: string
  scopes: string[]
  service_role: ServiceRole | null
  created_by: string
  created_at: Date
  expires_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
  revoked_reason: RevokeReason | null
}

export const rowOf = (r: RawRow): TokenRow => ({
  id: r.id,
  orgId: r.org_id,
  kind: r.kind,
  userId: r.user_id,
  name: r.name,
  displayPrefix: r.display_prefix,
  scopes: r.scopes,
  serviceRole: r.service_role,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
  expiresAt: new Date(r.expires_at),
  lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
  revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
  revokedReason: r.revoked_reason,
})

/** A Postgres text[] literal (scope names are `^[a-z_]+:[a-z_]+$`, so no quoting is needed beyond the braces). */
const textArray = (values: readonly string[]) => `{${values.join(',')}}`

/**
 * Inserts a new token in the organisation's transaction; returns the row and the secret (shown once). `made` is the
 * token to insert: a random one unless the development seed passes its own (`dev-token.ts`).
 */
export async function insertToken(tx: OrgTx, input: NewTokenInput, made: NewApiToken = generateApiToken(input.kind)): Promise<{ row: TokenRow; token: string }> {
  const { token, hash, displayPrefix } = made
  const id = Bun.randomUUIDv7()
  const rows = await tx.named('api_tokens.insert')<RawRow>`
    insert into api_tokens (id, org_id, kind, user_id, name, token_hash, display_prefix, scopes, service_role, created_by, created_at, expires_at)
    values (${id}, ${tx.orgId}, ${input.kind}, ${input.userId}, ${input.name}, ${hash}, ${displayPrefix}, ${textArray(input.scopes)}::text[],
      ${input.serviceRole}, ${input.createdBy}, ${input.createdAt}, ${input.expiresAt})
    returning id, org_id, kind, user_id, name, display_prefix, scopes, service_role, created_by, created_at, expires_at, last_used_at, revoked_at, revoked_reason`
  return { row: rowOf(rows[0]!), token }
}

/** Revokes active tokens matching `where` in `tx`; returns the rows it ended. */
export async function revokeWhere(
  tx: Tx,
  where: { orgId?: string; userId?: string; id?: string; kind?: ApiTokenKind },
  reason: RevokeReason,
  by: string | null,
  at: Date,
): Promise<Array<{ id: string; orgId: string; kind: ApiTokenKind }>> {
  const rows = await tx.named('api_tokens.revoke')<{ id: string; org_id: string; kind: ApiTokenKind }>`
    update api_tokens set revoked_at = ${at}, revoked_reason = ${reason}, revoked_by = ${by}
    where revoked_at is null
      and (${where.orgId ?? null}::uuid is null or org_id = ${where.orgId ?? null}::uuid)
      and (${where.userId ?? null}::uuid is null or user_id = ${where.userId ?? null}::uuid)
      and (${where.id ?? null}::uuid is null or id = ${where.id ?? null}::uuid)
      and (${where.kind ?? null}::text is null or kind = ${where.kind ?? null}::text)
    returning id, org_id, kind`
  return rows.map((r) => ({ id: r.id, orgId: r.org_id, kind: r.kind }))
}
