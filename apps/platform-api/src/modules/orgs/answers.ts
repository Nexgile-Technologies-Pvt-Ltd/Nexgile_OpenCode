/** What the routes of an organisation answer about a member and an invitation, and who acts on them. */
import { memberAllows, standingOf } from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { cut } from '../identity/store.ts'
import { lastDayOf } from './last-day.ts'
import type { Actor, InvitationRow, MemberRow } from './store.ts'

const iso = (d: Date) => d.toISOString()

/** A member as the caller may see them: emails only for owners and admins (privacy). */
export function memberJson(m: MemberRow, caller: Who, callerId: string | null, ownRoles?: string[]) {
  const base = { userId: m.userId, displayName: m.displayName, role: m.role, joinedAt: iso(m.joinedAt), ...(m.studioApprover && { studioApprover: true as const }), ...(m.auditor && { auditor: true as const }), ...(ownRoles && ownRoles.length > 0 && { ownRoles }), ...(m.gone && { accountDeleted: true as const }) }
  // a last day (SGN-10) is between the member and those who set it
  const end = m.endsAt ? { endsOn: lastDayOf(m.endsAt) } : {}
  const group = m.roleGroup ? { roleGroup: m.roleGroup } : {}
  if (memberAllows(standingOf(caller), 'member.role.update')) return { ...base, email: m.email, ...end, ...group }
  return m.userId === callerId ? { ...base, ...end, ...group } : base
}

export function invitationJson(i: InvitationRow, nowMs: number) {
  return {
    id: i.id,
    email: i.email,
    role: i.role,
    invitedBy: i.invitedBy,
    createdAt: iso(i.createdAt),
    expiresAt: iso(i.expiresAt),
    expired: i.expiresAt.getTime() <= nowMs,
  }
}

export function signedInUser(ctx: RequestContext): { userId: string; sessionId: string } {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, sessionId: ctx.principal.sessionId }
}

/**
 * Who acts: a signed-in person, or an API token (PLT-14) on the routes that take one, acting for its owner (personal)
 * or its creator (service); the store audits a token's changes with `actor_type = 'api_token'`.
 */
export function actorOf(ctx: RequestContext): Actor {
  const base = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  if (ctx.principal.kind === 'api_token') return { ...base, userId: ctx.principal.userId, tokenId: ctx.principal.tokenId }
  return { ...base, userId: signedInUser(ctx).userId }
}
