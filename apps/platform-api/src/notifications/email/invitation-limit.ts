/**
 * Invitation emails (PLT-12): an address gets at most {@link INVITATION_EMAILS_PER_DAY} a day, from all organisations
 * together, and none once mail to it came back. The sender holds to it when an email's turn comes; whoever invites hears
 * it at once, since the invitation itself is made and its link has to reach the person another way.
 */
import type { Db, Tx } from '@nexgile/db'
import { isClosed } from '../../modules/installation/gate.ts'
import type { NotificationType } from '../catalogue.ts'
import { suppressionOf } from './suppressions.ts'

export const INVITATION_EMAILS_PER_DAY = 3
const TEMPLATES = ['invitation.received', 'guest.invitation_received', 'setup.step_received'] as const satisfies readonly NotificationType[]
const DAY = 86_400_000

/** The emails with a link for an address that asked for nothing: to become a member or a guest (SGN-2), or to do one step of a setup. All count together. */
export const isInvitationEmail = (type: NotificationType): boolean => (TEMPLATES as readonly NotificationType[]).includes(type)

/** The invitation emails an address got in the last day. */
export async function invitationEmailsSent(tx: Tx, address: string, now: number): Promise<number> {
  const [row] = await tx.named('email.invitation_count')<{ n: number }>`
    select count(*)::int as n from email_outbox
    where template in (${TEMPLATES[0]}, ${TEMPLATES[1]}, ${TEMPLATES[2]}) and to_address = ${address} and created_at > ${new Date(now - DAY)} and status = 'sent'`
  return row?.n ?? 0
}

/** Whether the email of an invitation made now goes out. Not why: that is about the person invited, or other organisations. */
export async function invitationEmailGoesOut(db: Db, address: string, now: number): Promise<boolean> {
  if (isClosed('mail')) return false
  return db.system('email.send', async (tx) => {
    const suppressed = await suppressionOf(tx, address)
    if (suppressed === 'bounce' || suppressed === 'complaint') return false
    return (await invitationEmailsSent(tx, address, now)) < INVITATION_EMAILS_PER_DAY
  }, { name: 'email.invitation_goes_out' })
}
