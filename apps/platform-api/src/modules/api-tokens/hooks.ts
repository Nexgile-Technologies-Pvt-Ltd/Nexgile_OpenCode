/**
 * When a token stops working before its expiry (PLT-14 step 8), registered by `registerApiTokenHooks` (main.ts):
 * - PLT-04 `onMemberRemoved` (in the removal's transaction): the person's personal tokens for that organisation are
 *   revoked with `member_removed`;
 * - PLT-04 `onOrgDeleted` (the retried `org.on_deleted` job): every token of the organisation is revoked with
 *   `org_deleted` (until then, authentication already refuses the tokens of a deleted organisation);
 * - PLT-03 `onUserDisabled` (in the transaction that disables the person): their personal tokens in every
 *   organisation are revoked with `user_disabled`; the audit rows, which belong to each organisation, follow the commit.
 * Each revocation is audited `api_token.revoked`. A service token keeps working when its creator leaves.
 */
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { registerOnUserDisabled } from '../identity/hooks.ts'
import { registerOnMemberRemoved, registerOnOrgDeleted } from '../orgs/hooks.ts'
import { revokeWhere } from './store.ts'

export function registerApiTokenHooks(deps: { auditSink: AuditSink; logger: Logger }): () => void {
  const removeMember = registerOnMemberRemoved('api_tokens.member_tokens', async (tx, event) => {
    const revoked = await revokeWhere(tx, { orgId: event.orgId, userId: event.userId, kind: 'personal' }, 'member_removed', event.actor.userId, event.at)
    for (const t of revoked) {
      await event.audit.record(
        {
          action: 'api_token.revoked',
          orgId: event.orgId,
          actor: { type: 'user', id: event.actor.userId },
          target: { type: 'api_token', id: t.id },
          outcome: 'success',
          details: { kind: t.kind, reason: 'member_removed' },
          requestId: event.actor.requestId,
          ip: event.actor.ip,
          userAgent: event.actor.userAgent,
        },
        tx,
      )
    }
  })
  const removeOrg = registerOnOrgDeleted('api_tokens.org_tokens', async (orgId, ctx) => {
    // Safe to run again: only tokens still active are revoked and audited.
    const n = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const revoked = await revokeWhere(tx, { orgId }, 'org_deleted', null, ctx.now())
        for (const t of revoked) {
          await deps.auditSink.record(
            { action: 'api_token.revoked', orgId, actor: { type: 'system', id: null }, target: { type: 'api_token', id: t.id }, outcome: 'success', details: { kind: t.kind, reason: 'org_deleted' } },
            tx,
          )
        }
        return revoked.length
      },
      { name: 'api_tokens.org_deleted' },
    )
    if (n > 0) ctx.log.info('API tokens of a deleted organisation revoked', { event: 'api_tokens_org_deleted', org_id: orgId, revoked: n })
  })
  const removeUser = registerOnUserDisabled('api_tokens.personal_tokens', async (tx, event) => {
    const revoked = await revokeWhere(tx, { userId: event.userId, kind: 'personal' }, 'user_disabled', null, event.at)
    if (revoked.length === 0) return
    return async () => {
      for (const t of revoked) {
        await deps.auditSink
          .record({ action: 'api_token.revoked', orgId: t.orgId, actor: { type: 'system', id: null }, target: { type: 'api_token', id: t.id }, outcome: 'success', details: { kind: t.kind, reason: 'user_disabled' } })
          .catch((err) => deps.logger.warn('Audit of a revoked API token failed', { event: 'api_token_revoked_audit_failed', org_id: t.orgId, actor_id: t.id, err }))
      }
    }
  })
  return () => {
    removeMember()
    removeOrg()
    removeUser()
  }
}
