/**
 * How many invitations of guests one organisation sends (SGN-2), whether to documents or to questions (SCP-6): more when its
 * plan gives it more seats, as for its members (`modules/orgs/invitation-counts.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { INVITATIONS_PER_ORG_DAY, INVITATIONS_PER_ORG_HOUR, invitationsAllowed } from '../../modules/orgs/invitation-counts.ts'

/** Invitations of guests (made or sent again) of one organisation in an hour and in a day, apart from its members'. */
export const GUEST_INVITATIONS_PER_ORG_HOUR = INVITATIONS_PER_ORG_HOUR
export const GUEST_INVITATIONS_PER_ORG_DAY = INVITATIONS_PER_ORG_DAY

/** 429 past the invitations an organisation may send, counted after the check of the caller's rights. */
export async function countInvitation(deps: Pick<AppDeps, 'rateLimitStore' | 'now' | 'metrics' | 'usage' | 'config'>, tx: OrgTx): Promise<void> {
  const allowed = invitationsAllowed((await deps.usage.quotas.planOf(tx)).limits['members.max'], deps.config.orgs.defaultMaxMembers)
  for (const [key, limit, windowSeconds] of [
    [`guests.invitations:${tx.orgId}`, allowed.hour, 3600],
    [`guests.invitations.day:${tx.orgId}`, allowed.day, 86_400],
  ] as const) {
    const result = await deps.rateLimitStore.hit(key, limit, windowSeconds)
    if (result.allowed) continue
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'specs.guests' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
}
