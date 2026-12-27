/**
 * The last days of a step that a colleague has (docs/cloud/setup.md): `SETUP_HANDOVER_TOLD_DAYS` before the end the colleague gets
 * an email, and whoever handed the step over hears that it is still open and can give 7 more days. Once for each period, and not
 * when the step is done. The job `guests.expire` runs it every minute (`../../specs/guests/expiry.ts`), beside what else ends by itself.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { SETUP_HANDOVER_TOLD_DAYS, type SetupHandoverStepName } from '@nexgile/platform-client'
import type { Notifier } from '../../notifications/notify.ts'
import { notifyHandoverEnding, notifySetupStepEnding } from '../../notifications/producers.ts'
import { decidersOf, HANDOVER_TTL_MS, stepsDone } from './store.ts'

/** Whether the last days of a handover `h` have begun and nobody was told. */
export function handoverEndsSoon(tx: Tx, now: Date, h: SqlFragment): SqlFragment {
  return tx.fragment`(${h}.revoked_at is null and ${h}.ending_told_at is null and ${h}.expires_at > ${now} and ${h}.expires_at <= ${new Date(now.getTime() + SETUP_HANDOVER_TOLD_DAYS * 86_400_000)})`
}

export async function tellBeforeHandoversEnd(env: { notifier: Notifier }, tx: OrgTx, now: Date): Promise<number> {
  const due = await tx.named('setup.handovers_ending')<{ id: string; step: SetupHandoverStepName; email: string; expiresAt: Date; handedBy: string | null; acceptedBy: string | null }>`
    update setup_handovers h set ending_told_at = ${now} where h.org_id = ${tx.orgId} and ${handoverEndsSoon(tx, now, tx.fragment`h`)}
    returning h.id, h.step, h.email::text as email, h.expires_at as "expiresAt", h.handed_by::text as "handedBy", h.accepted_by::text as "acceptedBy"`
  if (due.length === 0) return 0
  const done = await stepsDone(tx)
  const waiting = due.filter((h) => !done[h.step])
  for (const h of waiting) {
    // the link is as old as its 7 days: 7 more bring a new one
    await notifySetupStepEnding(env.notifier, tx, { ...h, sentOn: new Date(h.expiresAt.getTime() - HANDOVER_TTL_MS) })
    await notifyHandoverEnding(env.notifier, tx, { ...h, recipients: await decidersOf(tx, h.step, h.handedBy) })
  }
  return waiting.length
}
