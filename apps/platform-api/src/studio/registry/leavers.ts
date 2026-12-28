/**
 * Somebody who answers for agents is no member any more (LIB-1): nobody answers for these agents from that moment on, and the Owners and Admins
 * hear it once. It runs in the transaction in which the person goes, whoever takes them out: they themselves, an Owner, the company's directory,
 * or the last day of their membership.
 */
import type { OrgTx } from '@nexgile/db'
import { registerOnMemberRemoved, auditActorOf } from '../../modules/orgs/hooks.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { registryOf } from './notes.ts'
import { clearOwner } from './store.ts'

export interface LeaversDeps {
  notifier: Notifier
  /** Whether `studio.enabled` and `studio.gaps.lib` are on: without them there is no page to which a notice could lead. */
  enabled: (orgId: string) => boolean
}

async function managers(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('studio.registry.managers')<{ id: string }>`select user_id::text as id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`
  return rows.map(({ id }) => id)
}

export function registerStudioRegistryLeavers({ notifier, enabled }: LeaversDeps): () => void {
  return registerOnMemberRemoved('studio.registry.owner', async (tx, { orgId, userId, name, actor, at, audit, ...event }) => {
    const agents = await clearOwner(tx, userId, at)
    if (agents === 0) return
    await audit.record({
      action: 'studio.registry.owner_left', orgId, actor: auditActorOf({ actor, ...event }), target: registryOf(tx), outcome: 'success', details: { userId, agents },
      requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent,
    }, tx)
    if (!enabled(orgId)) return
    await notifier.notify(tx, {
      type: 'studio.agents.nobody', orgId, recipients: (await managers(tx)).filter((id) => id !== userId), actorId: null, dedupeKey: `studio:agents:nobody:${userId}:${at.getTime()}`,
      payload: { personName: name?.slice(0, 200) || null, count: agents },
    })
  })
}
