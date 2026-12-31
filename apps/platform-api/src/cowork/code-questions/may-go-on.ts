/** Whether whoever asked may still be answered (WIS-2): a request is checked when it comes, and an answer about code can take minutes. */
import { type Action } from '../../authz/actions.ts'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { sessionState, type SessionTimes } from '../../modules/identity/session-expiry.ts'

export async function mayGoOn(deps: Pick<AppDeps, 'db' | 'authorizer' | 'now'>, principal: Principal, orgId: string, action: Action): Promise<boolean> {
  if (principal.kind === 'user') {
    const [session] = await deps.db.withUser(
      principal.userId,
      (tx) => tx.named('cowork.session_check')<SessionTimes>`
        select s.revoked_at as "revokedAt", s.last_seen_at as "lastSeenAt", s.idle_expires_at as "idleExpiresAt", s.absolute_expires_at as "absoluteExpiresAt",
          coalesce(u.disabled_at, u.suspended_at) as "userDisabledAt", u.deleted_at as "userDeletedAt"
        from user_sessions s join users u on u.id = s.user_id where s.id = ${principal.sessionId}`,
      { name: 'cowork.session_check' },
    )
    if (!session || sessionState(session, deps.now()) !== 'active') return false
  }
  return (await deps.authorizer.inOrg(principal, action, { orgId }, async () => true, { name: 'cowork.may_go_on' })).allowed
}
