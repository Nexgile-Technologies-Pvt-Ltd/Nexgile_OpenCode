/**
 * The invitation page's rules (WEB-03 step 9), apart from the page so they are unit-tested: what a
 * lookup or an accept answer means for the page, and one accept request at a time.
 *
 * Lookup (`invitations.lookup`): 404 (expired, revoked or already accepted, PLT-04 answers the
 * same for all three) is "can no longer be used"; a token of the wrong form is refused by the
 * client before it is sent ("not a complete link").
 *
 * Accept (`invitations.accept`): 403 `email_mismatch` is the wrong-email view; 403
 * `email_unverified` asks to verify the email at the Nexgile account; 409 `already_member` goes
 * straight to the organisation; 402 `quota_exceeded` (`members`) says the organisation is full;
 * 404 "can no longer be used"; 429 waits; anything else `web.common.unexpected` with the
 * `requestId`.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { codeOf, detailString, isHandledBySession, reasonOf, retryAfterOf, unexpected, type Unexpected } from '../shell/errors'

export type InviteProblem =
  | { kind: 'noLongerValid' }
  | { kind: 'malformed' }
  | { kind: 'wrongEmail'; invitedEmail?: string }
  | { kind: 'emailUnverified' }
  | { kind: 'orgFull' }
  | { kind: 'alreadyMember'; orgId?: string }
  | { kind: 'rateLimited'; seconds: number }
  | Unexpected
  /** A 401: the session signs the tab out or in again; the page shows nothing of its own. */
  | { kind: 'handled' }

function common(error: unknown): InviteProblem {
  if (isHandledBySession(error)) return { kind: 'handled' }
  const code = codeOf(error)
  if (code === 'not_found') return { kind: 'noLongerValid' }
  if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error) }
  return unexpected(error)
}

export function lookupProblem(error: unknown): InviteProblem {
  // The client checks the token's form against the route schema before sending it
  if (codeOf(error) === 'validation_failed') return { kind: 'malformed' }
  return common(error)
}

export function acceptProblem(error: unknown): InviteProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'validation_failed') return { kind: 'malformed' }
  if (code === 'forbidden' && reason === 'email_mismatch') {
    const invitedEmail = detailString(error, 'invitedEmail')
    return invitedEmail ? { kind: 'wrongEmail', invitedEmail } : { kind: 'wrongEmail' }
  }
  if (code === 'forbidden' && reason === 'email_unverified') return { kind: 'emailUnverified' }
  if (code === 'conflict' && reason === 'already_member') {
    const orgId = detailString(error, 'orgId')
    return orgId ? { kind: 'alreadyMember', orgId } : { kind: 'alreadyMember' }
  }
  if (code === 'quota_exceeded' && detailString(error, 'limit') === 'members') return { kind: 'orgFull' }
  return common(error)
}

/** The message key of a problem the page shows as text. */
export function problemKey(problem: InviteProblem): string {
  switch (problem.kind) {
    case 'noLongerValid':
      return 'web.invite.noLongerValid'
    case 'malformed':
      return 'web.invite.malformed'
    case 'wrongEmail':
      return 'web.invite.wrongEmail'
    case 'emailUnverified':
      return 'web.invite.emailUnverified'
    case 'orgFull':
      return 'web.invite.orgFull'
    case 'rateLimited':
      return 'web.common.rateLimited'
    case 'unexpected':
      return problem.words.key
    default:
      return 'web.common.unexpected'
  }
}

/** What its text is about: how long to wait, or the reference for support. */
export const problemValues = (problem: InviteProblem | { kind: 'notAllowed' }): Record<string, string | number> | undefined =>
  ('seconds' in problem ? { seconds: problem.seconds } : 'words' in problem ? problem.words.values : undefined)

export type AcceptOutcome = { kind: 'accepted'; orgId: string } | { kind: 'busy' } | { kind: 'refused'; problem: InviteProblem }

/** Sends `invitations.accept` once at a time: a second press while one is in flight sends nothing. */
export class InvitationAccept {
  private busy = false

  constructor(private readonly client: Pick<PlatformClient, 'call'>) {}

  get inFlight(): boolean {
    return this.busy
  }

  async accept(token: string): Promise<AcceptOutcome> {
    if (this.busy) return { kind: 'busy' }
    this.busy = true
    try {
      const { orgId } = await this.client.call('invitations.accept', { body: { token } })
      return { kind: 'accepted', orgId }
    } catch (error) {
      return { kind: 'refused', problem: acceptProblem(error) }
    } finally {
      this.busy = false
    }
  }
}
