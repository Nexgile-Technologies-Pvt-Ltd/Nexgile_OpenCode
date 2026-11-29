/**
 * Disable a person (PLT-03 step 7). OPS-13 (abuse) and OPS-07 (account deletion: `DELETE /api/v1/me` calls this
 * first) use it. In one transaction `users.disabled_at` is set and every open session is revoked with
 * `revoked_reason: 'user_disabled'`, each with its `auth.session.revoked` audit row and one `session_revoked`
 * notification (PLT-08 closes that session's gateway connections). The person's next request answers 401, and a new
 * sign-in ends at `/sign-in?error=user_disabled`.
 */
import type { AppDeps } from '../../http/deps.ts'
import { IdentityStore } from './store.ts'

/** Returns the number of sessions ended. Calling it again for a disabled person changes nothing and returns 0. */
export function disableUser(deps: Pick<AppDeps, 'db' | 'config' | 'now' | 'logger' | 'auditSink'>, userId: string, reason: string): Promise<number> {
  return new IdentityStore(deps.db, deps.config.identity, deps.now, deps.logger, deps.auditSink).disableUser(userId, reason)
}
