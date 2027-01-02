/**
 * Whether an email stands behind a run, and nothing proves that it comes from the address in it (docs/agents/who-sent-it.md). The ready connections to
 * mailboxes say so in `sender` of their answers, and whoever is asked for a yes reads it.
 */
import type { Json } from '../contracts/json.ts'
import { type AreaTx, sqlOf } from './internal.ts'
import { runFamily } from './run-family.ts'

/** `failed`: the check has shown that it comes from somebody else. `not_proven`: nobody can say. */
export const SENDER_DOUBTS = ['not_proven', 'failed'] as const
export type SenderDoubt = (typeof SENDER_DOUBTS)[number]

/** The mails of a conversation stand in a list, and that list can stand in a field. */
const DEEPEST = 3

/** What the answer of a ready connection says about the senders of its mails: the worst. Null: each of them is proven, or it is about no mail. */
export const senderDoubtIn = (answer: Json, depth = DEEPEST): SenderDoubt | null => {
  if (answer === null || typeof answer !== 'object' || depth === 0) return null
  const own = Array.isArray(answer) ? undefined : answer.sender
  if (own === 'failed') return own
  const inner = new Set(Object.values(answer).map((one) => senderDoubtIn(one, depth - 1)))
  return inner.has('failed') ? 'failed' : own === 'not_proven' || inner.has('not_proven') ? 'not_proven' : null
}

/** The worst of the emails that this run, or one that belongs together with it, was begun by or has read. */
export async function senderDoubtOf(tx: AreaTx, runId: string): Promise<SenderDoubt | null> {
  const [row] = await sqlOf(tx)<{ doubt: SenderDoubt | null }>`
    with recursive ${runFamily(tx, runId)}
    -- a value of its own for each run of the family: joined, PostgreSQL reads all runs of the area for a family of two
    select least(
      min((select r.mail_sender from runs r where r.area_id = ${tx.area} and r.id = f.id)),
      min((select min(o.mail_sender) from observations o where o.area_id = ${tx.area} and o.run_id = f.id and o.mail_sender is not null))) as doubt from family f`
  return row?.doubt ?? null
}
