/** An invitation goes out by email, as often as an organisation may send one. */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { notifyInvitation } from '../../notifications/producers.ts'
import { invitationsAllowed } from './invitation-counts.ts'
import { acceptUrl, invitationTokenHash } from './invitation-token.ts'
import type { InvitationRow } from './store.ts'

export interface MadeInvitation {
  invitation: InvitationRow
  token: string
}

/** 429 after as many invitations of one organisation in an hour or a day as `invitationsAllowed` (only members reach this). */
export async function invitationQuota(deps: AppDeps, tx: OrgTx): Promise<void> {
  const allowed = invitationsAllowed((await deps.usage.quotas.planOf(tx)).limits['members.max'], deps.config.orgs.defaultMaxMembers)
  for (const [key, limit, windowSeconds] of [
    [`orgs.invitations:${tx.orgId}`, allowed.hour, 3600],
    [`orgs.invitations.day:${tx.orgId}`, allowed.day, 86_400],
  ] as const) {
    const result = await deps.rateLimitStore.hit(key, limit, windowSeconds)
    if (result.allowed) continue
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'orgs.invitations' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
}

/** PLT-12: the invitation email, in the transaction that made the invitation (or its new token). */
export async function sendInvitation(deps: AppDeps, tx: OrgTx, r: MadeInvitation): Promise<MadeInvitation> {
  await notifyInvitation(deps.notifier, tx, {
    invitationId: r.invitation.id,
    email: r.invitation.email,
    role: r.invitation.role,
    acceptUrl: acceptUrl(deps.config.publicUrl, r.token),
    expiresAt: r.invitation.expiresAt,
    invitedBy: r.invitation.invitedBy,
    // A resend makes a new token, so each token's email is sent once (the key is part of the token's hash).
    sendKey: Buffer.from(invitationTokenHash(r.token) ?? new TextEncoder().encode(r.invitation.id)).toString('hex').slice(0, 32),
  })
  return r
}
