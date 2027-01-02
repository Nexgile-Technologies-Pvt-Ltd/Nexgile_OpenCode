/** What the routes of an organisation answer about a member and an invitation, and who acts on them. */
import { canWorkIn, canWorkInWorkspaces, leadsSpecs, memberAllows, standingOf } from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { cut } from '../identity/store.ts'
import type { RolesOfPerson } from '../own-roles/store.ts'
import { lastDayOf } from './last-day.ts'
import type { Actor, InvitationRow, MemberRow } from './store.ts'

const iso = (d: Date) => d.toISOString()

/** A member as the caller may see them: emails only for owners and admins (privacy). */
export function memberJson(m: MemberRow, caller: Who, callerId: string | null, own?: RolesOfPerson) {
  const who = { role: m.role, rights: own?.rights }
  // what their own roles add to the role, where somebody is chosen from this list
  const adds = { cowork: !canWorkIn({ role: m.role }, 'cowork') && canWorkInWorkspaces(who), specs: !canWorkIn({ role: m.role }, 'specs') && memberAllows(who, 'specs.work'), data: !canWorkIn({ role: m.role }, 'data') && memberAllows(who, 'data.ask'), all_specs: !leadsSpecs({ role: m.role }) && memberAllows(who, 'specs.manage') }
  const worksIn = (['cowork', 'specs', 'all_specs', 'data'] as const).filter((where) => adds[where])
  const base = { userId: m.userId, displayName: m.displayName, role: m.role, joinedAt: iso(m.joinedAt), ...(m.studioApprover && { studioApprover: true as const }), ...(m.auditor && { auditor: true as const }), ...(own && { ownRoles: own.names }), ...(worksIn.length > 0 && { worksIn }), ...(m.gone && { accountDeleted: true as const }) }
  // a last day (SGN-10) is between the member and those who set it
  const end = m.endsAt ? { endsOn: lastDayOf(m.endsAt) } : {}
  const group = m.roleGroup ? { roleGroup: m.roleGroup } : {}
  if (memberAllows(standingOf(caller), 'member.role.update')) return { ...base, email: m.email, ...end, ...group }
  return m.userId === callerId ? { ...base, ...end, ...group } : base
}

/** `notArrived`: those whose email did not, of a list. */
export function invitationJson(i: InvitationRow, nowMs: number, notArrived?: ReadonlySet<string>) {
  return {
    id: i.id,
    email: i.email,
    role: i.role,
    invitedBy: i.invitedBy,
    createdAt: iso(i.createdAt),
    expiresAt: iso(i.expiresAt),
    expired: i.expiresAt.getTime() <= nowMs,
    ...(notArrived?.has(i.id) && { notArrived: true as const }),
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
