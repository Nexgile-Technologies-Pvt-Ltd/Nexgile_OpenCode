/**
 * The development command's token (PLT-14 step 14, `scripts/api-token.ts`): a personal token of one person in one
 * organisation, audited `api_token.created` with `source: 'dev_script'`. The script refuses to run outside
 * `development`; this function finds the organisation by slug and the person by address through the system task
 * `api_tokens.dev_script`, then works in the organisation's `withOrg`.
 */
import { createHash } from 'node:crypto'
import { PERSONAL_TOKENS_MAX } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { apiTokenOfBytes, type NewApiToken } from '../../auth/api-token-format.ts'
import { insertToken } from './store.ts'

export async function createDevToken(
  deps: { db: Db; auditSink: AuditSink },
  args: { org: string; email: string; scopes: readonly string[]; days: number; now: Date },
): Promise<{ token: string; id: string } | { problem: string }> {
  // The organisation and the person are not known yet (ids, the slug and the address only).
  const found = await deps.db.system('api_tokens.dev_script', async (tx) => {
    const org = await tx.named('api_tokens.dev_org')<{ id: string }>`select id from organizations where slug = ${args.org} and deleted_at is null`
    const user = await tx.named('api_tokens.dev_user')<{ id: string }>`select id from users where lower(primary_email) = ${args.email.toLowerCase()} and deleted_at is null and disabled_at is null`
    return { orgId: org[0]?.id ?? null, userId: user[0]?.id ?? null }
  })
  if (!found.orgId) return { problem: `no organisation with the slug ${args.org}` }
  const { orgId, userId } = found
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const member = userId ? await tx.named('api_tokens.dev_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}` : []
      if (!userId || member.length === 0) return { problem: `${args.email} is not a member of ${args.org}` }
      const active = await tx.named('api_tokens.dev_active')<{ n: number }>`
        select count(*)::int as n from api_tokens where org_id = ${orgId} and user_id = ${userId} and revoked_at is null and expires_at > ${args.now}`
      if ((active[0]?.n ?? 0) >= PERSONAL_TOKENS_MAX) return { problem: `${args.email} already has ${PERSONAL_TOKENS_MAX} active tokens in ${args.org}` }
      const expiresAt = new Date(args.now.getTime() + args.days * 86_400_000)
      const { row, token } = await insertToken(tx, { kind: 'personal', userId, name: `dev script ${args.now.toISOString()}`, scopes: args.scopes, serviceRole: null, createdBy: userId, createdAt: args.now, expiresAt })
      await deps.auditSink.record(
        {
          action: 'api_token.created',
          orgId,
          actor: { type: 'system', id: null },
          target: { type: 'api_token', id: row.id },
          outcome: 'success',
          details: { kind: 'personal', scopes: row.scopes, role: null, expires_at: expiresAt.toISOString(), source: 'dev_script' },
        },
        tx,
      )
      return { token, id: row.id }
    },
    { name: 'api_tokens.dev_script' },
  )
}

/** The name of the fixed development token in lists (one per person and organisation). */
export const FIXED_DEV_TOKEN_NAME = 'fixed development token'

/**
 * The fixed development token of a person: a personal token whose 32 bytes are the SHA-256 of a constant and the
 * person's lower-case address, so it is the same on every developer's machine and can be written down (CLAUDE.md
 * lists the ones of the seeded people). It is a secret of nobody: it opens only a database that the development
 * seed wrote it into, which `ensureFixedDevToken`'s callers do in `development` alone.
 */
export function fixedDevToken(email: string): NewApiToken {
  return apiTokenOfBytes('personal', createHash('sha256').update(`nexgile fixed development token|${email.trim().toLowerCase()}`).digest())
}

/**
 * Makes sure the person's fixed development token works in the organisation until `now` plus `days`: inserts it,
 * or extends it and lifts a revocation when it is there already. Audited `api_token.created` with
 * `source: 'dev_script'` when it inserts (the audit catalogue's value for a token a development script made). The
 * caller refuses to run outside `development`.
 */
export async function ensureFixedDevToken(
  deps: { db: Db; auditSink: AuditSink },
  args: { org: string; email: string; scopes: readonly string[]; days: number; now: Date },
): Promise<{ token: string; id: string; made: boolean } | { problem: string }> {
  const fixed = fixedDevToken(args.email)
  const found = await deps.db.system('api_tokens.dev_script', async (tx) => {
    const org = await tx.named('api_tokens.dev_org')<{ id: string }>`select id from organizations where slug = ${args.org} and deleted_at is null`
    const user = await tx.named('api_tokens.dev_user')<{ id: string }>`select id from users where lower(primary_email) = ${args.email.toLowerCase()} and deleted_at is null and disabled_at is null`
    const taken = await tx.named('api_tokens.dev_fixed_owner')<{ org_id: string }>`select org_id from api_tokens where token_hash = ${fixed.hash}`
    return { orgId: org[0]?.id ?? null, userId: user[0]?.id ?? null, takenBy: taken[0]?.org_id ?? null }
  })
  if (!found.orgId) return { problem: `no organisation with the slug ${args.org}` }
  const { orgId, userId } = found
  // One token value belongs to one organisation (token_hash is unique): the first organisation that got it keeps it
  if (found.takenBy && found.takenBy !== orgId) return { problem: `${args.email}'s fixed token belongs to another organisation already` }
  const expiresAt = new Date(args.now.getTime() + args.days * 86_400_000)
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const member = userId ? await tx.named('api_tokens.dev_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId}` : []
      if (!userId || member.length === 0) return { problem: `${args.email} is not a member of ${args.org}` }
      const kept = await tx.named('api_tokens.dev_fixed_extend')<{ id: string }>`
        update api_tokens set expires_at = ${expiresAt}, revoked_at = null, revoked_by = null, revoked_reason = null, expiry_notified_at = null,
          scopes = ${`{${args.scopes.join(',')}}`}::text[]
        where token_hash = ${fixed.hash} and org_id = ${orgId} and user_id = ${userId}
        returning id`
      if (kept[0]) return { token: fixed.token, id: kept[0].id, made: false }
      const { row } = await insertToken(
        tx,
        { kind: 'personal', userId, name: FIXED_DEV_TOKEN_NAME, scopes: args.scopes, serviceRole: null, createdBy: userId, createdAt: args.now, expiresAt },
        fixed,
      )
      await deps.auditSink.record(
        {
          action: 'api_token.created',
          orgId,
          actor: { type: 'system', id: null },
          target: { type: 'api_token', id: row.id },
          outcome: 'success',
          details: { kind: 'personal', scopes: row.scopes, role: null, expires_at: expiresAt.toISOString(), source: 'dev_script' },
        },
        tx,
      )
      return { token: fixed.token, id: row.id, made: true }
    },
    { name: 'api_tokens.dev_script' },
  )
}
