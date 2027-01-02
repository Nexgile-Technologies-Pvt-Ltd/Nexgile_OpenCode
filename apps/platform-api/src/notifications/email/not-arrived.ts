/**
 * An invitation that is open for days, because its email never arrived (#2215): the mail server knows no such address, it came back, or the address had three
 * invitations that day already. Whoever invited hears it when they make the invitation only if that is known then; the list says it afterwards.
 */
import type { OrgTx } from '@nexgile/db'
import { uuidArray } from '../preferences.ts'

/** How the keys of these emails begin; the number of the invitation follows. */
const KEYS = { 'invitation.received': 'invitation', 'guest.invitation_received': 'guest_invitation', 'setup.step_received': 'setup.handover' } as const
/** Each new link is an email of its own, and the newest counts. */
type WithLink = keyof typeof KEYS

/** Those whose newest email did not go out or came back. One that waits to go out, or whose email was deleted after its time, is not among them. */
export async function notArrived(tx: OrgTx, template: WithLink, sent: ReadonlyArray<{ id: string; email: string | null }>): Promise<Set<string>> {
  const asked = sent.filter((one): one is { id: string; email: string } => one.email !== null)
  if (asked.length === 0) return new Set()
  const rows = await tx.named('email.not_arrived')<{ id: string }>`
    select w.id from unnest(${uuidArray(asked.map(({ id }) => id))}::uuid[]) as w (id) join lateral (
      select e.status, e.last_error from email_outbox e
      where e.org_id = ${tx.orgId} and e.template = ${template} and e.to_address = (${JSON.stringify(Object.fromEntries(asked.map(({ id, email }) => [id, email])))}::text::jsonb ->> w.id::text)::citext
        and starts_with(e.dedupe_key, ${`${KEYS[template]}:`}::text || w.id::text || ':')
      order by e.created_at desc limit 1) e on true
    where e.status in ('failed', 'suppressed') or (e.status = 'cancelled' and e.last_error = 'daily_invitation_limit')`
  return new Set(rows.map(({ id }) => id))
}
