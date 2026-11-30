/**
 * The development command's token (PLT-14 step 14, `scripts/api-token.ts`): a personal token of one person in one
 * organisation, audited `api_token.created` with `source: 'dev_script'`. The script refuses to run outside
 * `development`; this function finds the organisation by slug and the person by address through the system task
 * `api_tokens.dev_script`, then works in the organisation's `withOrg`.
 */
import { PERSONAL_TOKENS_MAX } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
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
