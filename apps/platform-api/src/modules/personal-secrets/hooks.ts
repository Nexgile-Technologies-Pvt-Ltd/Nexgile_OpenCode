/**
 * CTL-8 (#2388): when a person's own secrets end without them: they leave the organisation (or are removed), and the rows go with their membership, or they leave
 * a workspace, and what was for it alone is for nothing any more.
 */
import { auditActorOf, registerOnMemberLeaving } from '../orgs/hooks.ts'
import { onAccessChanged } from '../runners/access.ts'
import { forgetPlace } from './store.ts'

export function registerPersonalSecretHooks(): () => void {
  const removers = [
    registerOnMemberLeaving('personal_secrets', async (tx, { orgId, userId }) => {
      const [had] = await tx.named('personal_secrets.of_leaver')<{ n: number }>`select count(*)::int as n from personal_secrets where org_id = ${tx.orgId} and user_id = ${userId}`
      if (!had?.n) return null
      return async (tx, event) => {
        const { requestId, ip, userAgent } = event.actor
        await event.audit.record({ action: 'personal_secret.deleted', orgId, actor: auditActorOf(event), target: { type: 'user', id: userId }, outcome: 'success', requestId, ip, userAgent, details: { reason: 'left', count: had.n } }, tx)
      }
    }),
    onAccessChanged('personal_secrets', async (tx, workspaceId, userId, role) => {
      if (role === null) await forgetPlace(tx, workspaceId, userId)
    }),
  ]
  return () => {
    for (const remove of removers) remove()
  }
}
