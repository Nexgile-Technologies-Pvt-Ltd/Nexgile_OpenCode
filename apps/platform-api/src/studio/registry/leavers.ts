/**
 * Somebody who answers for agents is no member any more (LIB-1): nobody answers for these agents from that moment on, and the Owners and Admins
 * hear it once, of the agents that they see; of those in a project of some people, its managers do too (ORG-1). It runs in the transaction in which the person goes, whoever takes them out: they themselves, an Owner, the company's directory,
 * or the last day of their membership.
 */
import { registerOnMemberRemoved, auditActorOf } from '../../modules/orgs/hooks.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { registryOf } from './notes.ts'
import { clearOwner, whoHears } from './store.ts'

export interface LeaversDeps {
  notifier: Notifier
  /** Whether `studio.enabled` and `studio.gaps.lib` are on: without them there is no page to which a notice could lead. */
  enabled: (orgId: string) => boolean
}

export function registerStudioRegistryLeavers({ notifier, enabled }: LeaversDeps): () => void {
  return registerOnMemberRemoved('studio.registry.owner', async (tx, { orgId, userId, name, actor, at, audit, ...event }) => {
    const left = await clearOwner(tx, userId, at)
    const agents = left.projects.length + left.outside
    if (agents === 0) return
    await audit.record({
      action: 'studio.registry.owner_left', orgId, actor: auditActorOf({ actor, ...event }), target: registryOf(tx), outcome: 'success', details: { userId, agents },
      requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent,
    }, tx)
    if (!enabled(orgId)) return
    const heard = Map.groupBy((await whoHears(tx, left)).filter(({ id }) => id !== userId), (one) => one.agents)
    for (const [count, people] of heard) {
      await notifier.notify(tx, {
        type: 'studio.agents.nobody', orgId, recipients: people.map(({ id }) => id), actorId: null, dedupeKey: `studio:agents:nobody:${userId}:${at.getTime()}`, payload: { personName: name?.slice(0, 200) || null, count },
      })
    }
  })
}
