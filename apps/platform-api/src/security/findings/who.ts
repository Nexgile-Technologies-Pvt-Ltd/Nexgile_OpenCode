/** Whoever asks, as the routes of the page Security know them. */
import { auditActor } from '../../audit/route-hook.ts'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import type { RequestContext } from '../../http/context.ts'
import type { FindingActor } from './types.ts'

/** The person who asks, also with a token of theirs; null for a token of the organisation itself, which is nobody, whoever made it. */
export const personOf = ({ principal }: RequestContext): string | null => (isServiceToken(principal) ? null : memberIdOf(principal))

export const actorOf = (ctx: RequestContext): FindingActor => {
  const { actorType, actorId } = auditActor(ctx.principal)
  return { userId: personOf(ctx), audit: { type: actorType, id: actorId }, meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null } }
}
