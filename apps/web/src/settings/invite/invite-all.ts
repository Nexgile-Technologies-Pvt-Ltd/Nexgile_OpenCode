/**
 * Several invitations, one call each, in the order of the field. A refusal about one address (a member already, not an
 * address) leaves that one in the field and goes on; any other (no seat left, too many in an hour, no answer) stops there
 * and leaves the rest too, so nothing is lost and nothing goes out twice. Only the wait for the next minute, which a list of
 * a whole department meets, is waited out. Without React (`__tests__/invite-people.test.tsx`).
 */
import type { InvitableRole, InvitationStartRef } from '@nexgile/platform-client'
import type { InviteForm, MembersProblem } from '../pages/members-model'
import type { InviteAddress } from './addresses'

export interface SentInvitation {
  id: string
  email: string
  acceptUrl: string
  emailed: boolean
}
export interface KeptAddress extends InviteAddress {
  /** Why this one was not invited; null for those that were not tried. */
  problem: MembersProblem | null
}
export interface InviteAllResult {
  sent: SentInvitation[]
  kept: KeptAddress[]
  /** What stopped the rest; null when every address was tried. */
  stopped: MembersProblem | null
}
export interface InviteOptions {
  role: InvitableRole
  start: InvitationStartRef | null
  sendEmail: boolean
}

/** A wait up to this long is the limit of a minute; a longer one is the organisation's of an hour or a day, and the person's to decide about. */
export const LONGEST_PAUSE_SECONDS = 90
export const pauseFor = (seconds: number) => new Promise<void>(done => setTimeout(done, (seconds + 1) * 1000))

export async function inviteAll(form: Pick<InviteForm, 'submit'>, addresses: readonly InviteAddress[], { role, start, sendEmail }: InviteOptions, onSent: (count: number) => void = () => {}, pause = pauseFor): Promise<InviteAllResult> {
  const sent: SentInvitation[] = []
  const kept: KeptAddress[] = []
  for (const [index, address] of addresses.entries()) {
    const send = () => form.submit({ email: address.email, role, ...(start ? { start } : {}), ...(sendEmail ? {} : { sendEmail }) })
    let outcome = await send()
    const wait = outcome.kind === 'failed' ? outcome.problem.retryAfterSeconds : undefined
    if (wait && wait <= LONGEST_PAUSE_SECONDS) {
      await pause(wait)
      outcome = await send()
    }
    if (outcome.kind === 'invited') {
      sent.push({ id: outcome.invitation.id, email: outcome.invitation.email, acceptUrl: outcome.acceptUrl, emailed: outcome.emailed })
      onSent(sent.length)
      continue
    }
    if (outcome.kind === 'failed' && outcome.problem.field === 'email') {
      kept.push({ ...address, problem: outcome.problem })
      continue
    }
    kept.push(...addresses.slice(index).map(one => ({ ...one, problem: null })))
    return { sent, kept, stopped: outcome.kind === 'failed' ? outcome.problem : null }
  }
  return { sent, kept, stopped: null }
}
