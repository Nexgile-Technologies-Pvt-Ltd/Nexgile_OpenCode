/**
 * SWI-2 (#2272): how often something that was sent to an organisation was not taken, and why (`connection_refusals`): an email, a message of
 * a chat. Whoever sent it hears no reason, so without this nobody would know why nothing arrives. A word of ours and a number for each day,
 * never who sent it or what it said.
 */
import type { TryPlace } from '@nexgile/platform-client'
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'

/** Longer than the numbers of the page reach back. */
export const REFUSALS_DAYS = 30

/** Counts one. What it is said of is refused in any case, so a failure here is a line in the log and nothing else. */
export async function noteRefusal(db: Pick<Db, 'withOrg'>, log: Pick<Logger, 'warn'>, orgId: string, place: TryPlace, reason: string, now: number): Promise<void> {
  const at = new Date(now)
  await db
    .withOrg(
      orgId,
      async (tx) => {
        await tx.named('specs.connection_tries.refused')`
          insert into connection_refusals (org_id, place, day, reason, n, last_at) values (${orgId}, ${place}, (${at}::timestamptz at time zone 'UTC')::date, ${reason}, 1, ${at})
          on conflict (org_id, place, day, reason) do update set n = connection_refusals.n + 1, last_at = greatest(connection_refusals.last_at, excluded.last_at)`
        await tx.named('specs.connection_tries.forget_refusals')`
          delete from connection_refusals where org_id = ${orgId} and place = ${place} and day < (${at}::timestamptz at time zone 'UTC')::date - ${REFUSALS_DAYS}::int`
      },
      { name: 'specs.connection_tries.refused' },
    )
    .catch((err: unknown) => log.warn('A refusal could not be counted', { event: 'knowledge.refusal_not_counted', org_id: orgId, place, err }))
}

export interface Refused {
  reason: string
  n: number
}
/** The refusals of the days since then, the newest first. The first day counts whole. */
export const refusalsSince = (tx: OrgTx, place: TryPlace, since: Date): Promise<Refused[]> =>
  tx.named('specs.connection_tries.refusals')<Refused>`
    select reason, sum(n)::int as n from connection_refusals where org_id = ${tx.orgId} and place = ${place} and last_at >= ${since} group by reason order by max(last_at) desc, reason`
