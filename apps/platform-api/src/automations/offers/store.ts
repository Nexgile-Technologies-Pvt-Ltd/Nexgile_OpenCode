/**
 * SWI-1: the tables of the offers (migration 0583): what became of each offer in a project, what a person has seen, and the chances of an
 * automation that is off. Every query runs in a transaction of the organisation; a person's views are readable for them alone.
 */
import { asUpkeep, type OrgTx } from '@nexgile/db'
import { AUTOMATION_OFFERS, type AutomationOfferAnswer, type AutomationOfferId } from '@nexgile/platform-client'
import { uuidArray } from '../store.ts'
import type { OfferState, View } from './moments.ts'

export interface OfferRow {
  offer: AutomationOfferId
  number: number
  answer: AutomationOfferAnswer | null
  answeredBy: string | null
  answeredAt: Date | null
  quietUntil: Date | null
  triedBy: string | null
  triedAt: Date | null
  runIds: string[]
  closedAt: Date | null
}

const isOffer = (offer: string): offer is AutomationOfferId => (AUTOMATION_OFFERS as readonly string[]).includes(offer)

export async function readOffers(tx: OrgTx, projectId: string): Promise<Map<AutomationOfferId, OfferRow>> {
  const rows = await tx.named('automations.offers')<OfferRow>`
    select offer, number, answer, answered_by as "answeredBy", answered_at as "answeredAt", quiet_until as "quietUntil", tried_by as "triedBy", tried_at as "triedAt",
      to_jsonb(run_ids) as "runIds", closed_at as "closedAt"
    from automation_offers where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Map(rows.filter((r) => isOffer(r.offer)).map((r) => [r.offer, r]))
}

export const stateOf = (row: OfferRow | undefined): OfferState => ({
  number: row?.number ?? 0,
  answer: row?.answer ?? null,
  answeredAt: row?.answeredAt ?? null,
  quietUntil: row?.quietUntil ?? null,
  isTried: row?.triedAt != null,
})

/** Writes an answer. The caller holds the project's row, so two people who answer at once come one after the other. */
export async function writeAnswer(tx: OrgTx, projectId: string, offer: AutomationOfferId, a: { answer: AutomationOfferAnswer; by: string; at: Date; quietUntil: Date | null; runIds: readonly string[] }): Promise<void> {
  await tx.named('automations.offer_answer')`
    insert into automation_offers (org_id, project_id, offer, number, answer, answered_by, answered_at, quiet_until, run_ids)
    values (${tx.orgId}, ${projectId}, ${offer}, 1, ${a.answer}, ${a.by}, ${a.at}, ${a.quietUntil}, ${uuidArray(a.runIds)}::uuid[])
    on conflict (org_id, project_id, offer) do update set number = automation_offers.number + 1, answer = excluded.answer, answered_by = excluded.answered_by, answered_at = excluded.answered_at,
      quiet_until = excluded.quiet_until, run_ids = excluded.run_ids, closed_at = null`
}

/** Writes that somebody tried it; the offer itself stays as it is. */
export async function writeTry(tx: OrgTx, projectId: string, offer: AutomationOfferId, t: { by: string; at: Date; runIds: readonly string[] }): Promise<void> {
  await tx.named('automations.offer_try')`
    insert into automation_offers (org_id, project_id, offer, tried_by, tried_at, run_ids)
    values (${tx.orgId}, ${projectId}, ${offer}, ${t.by}, ${t.at}, ${uuidArray(t.runIds)}::uuid[])
    on conflict (org_id, project_id, offer) do update set tried_by = excluded.tried_by, tried_at = excluded.tried_at, run_ids = excluded.run_ids, closed_at = null`
}

export async function closeOutcome(tx: OrgTx, projectId: string, offer: AutomationOfferId, by: string, at: Date): Promise<void> {
  await tx.named('automations.offer_close')`
    update automation_offers set closed_at = ${at}
    where org_id = ${tx.orgId} and project_id = ${projectId} and offer = ${offer} and closed_at is null and (answered_by = ${by} or tried_by = ${by})`
}

/** What the person has seen here; the first time it is noted that they know the project now. */
export async function viewOf(tx: OrgTx, projectId: string, userId: string, now: Date): Promise<View> {
  const read = () => tx.named('automations.offer_view')<{ since: Date; shown: View['shown']; lastOfferedAt: Date | null }>`
    select v.since, v.shown, (select max(o.offered_at) from automation_offer_views o where o.org_id = v.org_id and o.user_id = v.user_id) as "lastOfferedAt"
    from automation_offer_views v where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.user_id = ${userId}`
  const [known] = await read()
  if (known) return known
  await asUpkeep(tx, () => tx.named('automations.offer_view_first')`
    insert into automation_offer_views (org_id, project_id, user_id, since) values (${tx.orgId}, ${projectId}, ${userId}, ${now}) on conflict (org_id, project_id, user_id) do nothing`)
  return (await read())[0] ?? { since: now, shown: {}, lastOfferedAt: null }
}

/** One person at a time, also in two projects at once: nobody gets two new offers a day. Held until the end of the transaction. */
export async function lockViewer(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('automations.offer_lock')`select pg_advisory_xact_lock(hashtextextended(${`automation-offers:${tx.orgId}:${userId}`}, 0))`
}

export async function noteShown(tx: OrgTx, projectId: string, userId: string, shown: { offer: AutomationOfferId; number: number }, at: Date): Promise<void> {
  await tx.named('automations.offer_shown')`
    update automation_offer_views set shown = shown || ${{ [shown.offer]: shown.number } as never}::jsonb, offered_at = ${at}
    where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId}`
}
