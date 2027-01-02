/** What the calls of an area cost by the account that pays for them, in the days of its bill (`../models/by-account.ts`). No text, no person and no run is in it. */
import type { Decimal } from '../contracts/json.ts'
import { all, type AreaTx, one, sqlOf } from './internal.ts'

/** Of one model on one day of the bill. */
export interface CostOfAccount {
  /** `2027-01-31`, where the maker of the model ends its days. */
  day: string
  connection: string
  /** Which kind of connection it was: another one can have the same name later. */
  kind: string
  model: string
  calls: number
  /** Nobody had set a price for the model. They are not in `costUsd`. */
  callsWithoutPrice: number
  /** The maker said no numbers, so the highest possible ones count. */
  callsEstimated: number
  /** They went out, and no number came back. They are not in `calls`, and the bill can have them. */
  callsUnsure: number
  /** Read for the first time. */
  tokensIn: number
  /** Read from the cache of the maker. */
  tokensCached: number
  /** Written into it. */
  tokensKept: number
  tokensOut: number
  searches: number
  pictures: number
  /** US dollars, as decimal text. */
  costUsd: Decimal
}

/** With the first line of a day, what is from before `keepMonths` goes. */
export async function addCostsByAccount(tx: AreaTx, lines: readonly CostOfAccount[], keepMonths: number): Promise<void> {
  if (lines.length === 0) return
  // two copies of the program take the rows in the same order, so that neither waits for the other one
  const sorted = lines.toSorted((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
  await sqlOf(tx)`
    with l as (select * from jsonb_to_recordset(${JSON.stringify(sorted)}::text::jsonb) as l(
        day date, connection text, kind text, model text, calls bigint, "callsWithoutPrice" bigint, "callsEstimated" bigint, "callsUnsure" bigint,
        "tokensIn" bigint, "tokensCached" bigint, "tokensKept" bigint, "tokensOut" bigint, searches bigint, pictures bigint, "costUsd" numeric)), added as (
      insert into costs_by_account as c (area_id, day, connection, kind, model, calls, calls_without_price, calls_estimated, calls_unsure, tokens_in, tokens_cached, tokens_kept, tokens_out, searches, pictures, usd)
        select ${tx.area}, day, connection, kind, model, calls, "callsWithoutPrice", "callsEstimated", "callsUnsure", "tokensIn", "tokensCached", "tokensKept", "tokensOut", searches, pictures, "costUsd" from l
        on conflict (area_id, day, connection, kind, model) do update set calls = c.calls + excluded.calls, calls_without_price = c.calls_without_price + excluded.calls_without_price,
          calls_estimated = c.calls_estimated + excluded.calls_estimated, calls_unsure = c.calls_unsure + excluded.calls_unsure, tokens_in = c.tokens_in + excluded.tokens_in,
          tokens_cached = c.tokens_cached + excluded.tokens_cached, tokens_kept = c.tokens_kept + excluded.tokens_kept, tokens_out = c.tokens_out + excluded.tokens_out,
          searches = c.searches + excluded.searches, pictures = c.pictures + excluded.pictures, usd = c.usd + excluded.usd
        returning c.day
    )
    delete from costs_by_account o using (select max(day) as day from added) n where o.area_id = ${tx.area} and o.day < date_trunc('month', n.day - make_interval(months => ${keepMonths}::int))::date`
}

const keyOf = ({ day, connection, kind, model }: CostOfAccount): string => JSON.stringify([day, connection, kind, model])

/** Of these days, both with them: one line for each model and day, in this order. `countedFrom`: the first day of which anything is known. */
export async function costsByAccount(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<{ countedFrom: string | null; lines: CostOfAccount[] }> {
  const sql = sqlOf(tx)
  const first = one(await sql<{ day: string | null }>`select min(day)::text as day from costs_by_account where area_id = ${tx.area}`)
  const lines = all(await sql<CostOfAccount>`
    select day::text as day, connection, kind, model, calls::float8 as calls, calls_without_price::float8 as "callsWithoutPrice", calls_estimated::float8 as "callsEstimated", calls_unsure::float8 as "callsUnsure",
      tokens_in::float8 as "tokensIn", tokens_cached::float8 as "tokensCached", tokens_kept::float8 as "tokensKept", tokens_out::float8 as "tokensOut", searches::float8 as searches, pictures::float8 as pictures,
      trim_scale(usd)::text as "costUsd"
    from costs_by_account where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date order by connection collate "C", kind, model collate "C", day`)
  return { countedFrom: first!.day, lines }
}
