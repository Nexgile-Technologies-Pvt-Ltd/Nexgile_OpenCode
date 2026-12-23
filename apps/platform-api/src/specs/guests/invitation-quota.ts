/** How many invitations of guests one organisation sends (SGN-2), whether to documents or to questions (SCP-6). */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'

/** Invitations of guests (made or sent again) of one organisation in an hour and in a day, apart from its members'. */
export const GUEST_INVITATIONS_PER_ORG_HOUR = 50
export const GUEST_INVITATIONS_PER_ORG_DAY = 100

/** 429 past the invitations an organisation may send, counted after the check of the caller's rights. */
export async function countInvitation(deps: Pick<AppDeps, 'rateLimitStore' | 'now' | 'metrics'>, orgId: string): Promise<void> {
  for (const [key, limit, windowSeconds] of [
    [`guests.invitations:${orgId}`, GUEST_INVITATIONS_PER_ORG_HOUR, 3600],
    [`guests.invitations.day:${orgId}`, GUEST_INVITATIONS_PER_ORG_DAY, 86_400],
  ] as const) {
    const result = await deps.rateLimitStore.hit(key, limit, windowSeconds)
    if (result.allowed) continue
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'specs.guests' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
}
