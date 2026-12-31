/**
 * Times that count neither way in the uptime of a hosted Runtime (RDY-8): while it stands still because of the customer, a short while when the customer changed its size, and what Nexgile announced three days before.
 * The first two are written in the transaction in which the Runtime changes its state (`real/store.ts`), so none can be missing.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioHostedState } from '@nexgile/platform-client'
import { floor, MINUTE } from './rule.ts'

/** So long the change of a size, and the start after a stop, may take before it counts. */
export const ASKED_MS = 5 * MINUTE
/** So long before planned work people hear of it. */
export const AHEAD_MS = 72 * 60 * MINUTE

const open = (tx: OrgTx, hostedId: string, kind: 'asked' | 'stopped', from: Date, until: Date | null) =>
  tx.named(`studio.hosted.window_${kind}`)`
    insert into studio_hosted_windows (org_id, id, hosted_id, kind, from_at, until_at, made_at) values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${hostedId}, ${kind}, ${from}, ${until}, ${from})
    on conflict (org_id, hosted_id) where until_at is null do nothing`

/** What was already worked out from then on is worked out anew. */
export const lookAgainFrom = (tx: OrgTx, hostedId: string, at: number) =>
  tx.named('studio.hosted.look_again_from')`update studio_hosted_watch set decided_until = least(decided_until, ${new Date(floor(at))}) where org_id = ${tx.orgId} and hosted_id = ${hostedId}`

/** The state of one that worked before changes at this moment. `isAsked`: because the customer wanted another size. */
export async function windowsOfState(tx: OrgTx, hostedId: string, from: StudioHostedState, to: StudioHostedState, at: Date, isAsked: boolean): Promise<void> {
  const isStill = (state: StudioHostedState) => state === 'stopped' || state === 'leaving' || state === 'ending' || state === 'ended'
  const soon = new Date(at.getTime() + ASKED_MS)
  if (isStill(to)) {
    if (isStill(from)) return
    await open(tx, hostedId, 'stopped', at, null)
  } else if (isStill(from)) {
    // from now on it is ours to start it
    await tx.named('studio.hosted.window_goes_on')`update studio_hosted_windows set until_at = ${soon} where org_id = ${tx.orgId} and hosted_id = ${hostedId} and until_at is null`
  } else if (to === 'changing' && isAsked) await open(tx, hostedId, 'asked', at, soon)
  if (to === 'ready') {
    await tx.named('studio.hosted.window_over')`
      update studio_hosted_windows set until_at = greatest(${at}::timestamptz, from_at + interval '1 millisecond') where org_id = ${tx.orgId} and hosted_id = ${hostedId} and kind in ('asked', 'stopped') and until_at > ${at}`
  }
  await lookAgainFrom(tx, hostedId, at.getTime())
}
