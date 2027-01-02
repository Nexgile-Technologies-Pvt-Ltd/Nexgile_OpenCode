/**
 * What went out without a yes, for an approval that adds it up (docs/agents/approvals.md#a-large-amount-in-small-parts). Each line belongs to an attempt and ends
 * with it: what failed or was taken back is not counted, so nothing has to be put right when the state of an attempt changes.
 */
import { type AreaTx, sqlOf } from './internal.ts'

export interface PartRow {
  attemptId: string
  belongs: string
  /** Empty: it counts something else than money. */
  currency: string
  amount: string
  at: Date
}

/** What of the same kind went out before, and when the first of them did. */
export interface PartsSum {
  sum: string
  count: number
  since: Date | null
}

/** Until the transaction ends, nobody else adds to the same sum: of two at the same moment, the second one sees the first. */
export async function lockParts(tx: AreaTx, what: string): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`amounts_in_parts/${tx.area}/${what}`}, 0))`
}

export async function addAmountInParts(tx: AreaTx, { attemptId, belongs, currency, amount, at }: PartRow): Promise<void> {
  await sqlOf(tx)`insert into amounts_in_parts (area_id, attempt_id, belongs, currency, amount, at) values (${tx.area}, ${attemptId}, ${belongs}, ${currency}, ${amount}::numeric, ${at})`
}

/** `belongs`: the digest of each key of the Runtime, because a line of before has that of an older one. */
export async function sumOfParts(tx: AreaTx, { belongs, currency, since, own }: { belongs: readonly string[]; currency: string; since: Date; own: { runId: string; requestKey: string } | null }): Promise<PartsSum> {
  const [row] = await sqlOf(tx)<{ sum: string; count: number; since: Date | null }>`
    select trim_scale(coalesce(sum(p.amount * times.n), 0))::text as sum, count(*)::int as count, min(p.at) as since
    from amounts_in_parts p join action_attempts a on a.area_id = p.area_id and a.id = p.attempt_id
      -- what the system did twice counts twice, and what it shows not at all counts as nothing
      cross join lateral (select coalesce((a.contradiction ->> 'times')::int, 1) as n) times
    where p.area_id = ${tx.area} and p.belongs = any (array(select jsonb_array_elements_text(${JSON.stringify(belongs)}::text::jsonb))) and p.currency = ${currency} and p.at > ${since}
      and times.n > 0 and (a.state <> 'failed' or a.contradiction is not null)
      and (a.run_id, a.request_key) is distinct from (${own?.runId ?? null}::text, ${own?.requestKey ?? null}::text)
      and not exists (select 1 from action_attempts u where u.area_id = a.area_id and u.undoes = a.id and u.state = 'done')`
  return row!
}

export async function deleteOldAmountsInParts(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from amounts_in_parts where area_id = ${tx.area} and at < ${before}`
}
