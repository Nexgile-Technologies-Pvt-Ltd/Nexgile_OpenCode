/** What models cost beside the runs of an area, by day and by what they were asked for (`../models/beside-runs.ts`). No text, no name and no run is in it. */
import type { Decimal } from '../contracts/json.ts'
import { all, type AreaTx, one, sqlOf } from './internal.ts'

/**
 * What asks a model outside of a run.
 *
 * - `checks`: whether a text is about a subject, or against a rule in words, also of a run
 * - `quality`: judges of runs that are over, and what the cases have in common
 * - `signs`: a question to an agent that nobody has asked for long
 * - `questions`: what somebody asks about a run
 * - `pages`: a page that a model reads
 * - `knowledge`: drafts of pages, facts in documents, and which knowledge base a question is about
 * - `memory`: entries that say the same or something else
 * - `guard`: texts that other programs send to be checked
 * - `findings`: what findings have in common, for Studio
 * - `tests`: whether a model answers, and as it should
 * - `search`: texts and questions that a model of a vendor turns into numbers, and what was found that one sorts
 * - `translations`: what waits for somebody, in their own language
 */
export const BESIDE_RUNS = ['checks', 'quality', 'signs', 'questions', 'pages', 'knowledge', 'memory', 'guard', 'findings', 'tests', 'search', 'translations'] as const
export type BesideRun = (typeof BESIDE_RUNS)[number]

export interface CostBeside {
  what: BesideRun
  calls: number
  /** Calls that used tokens and for whose model nobody had set a price. They are not in `costUsd`. */
  callsWithoutPrice: number
  tokensIn: number
  tokensOut: number
  /** US dollars, as decimal text. */
  costUsd: Decimal
}

const PARTS = 16

/** One call, or `calls` at the same moment, on the day of the area on which it was. With the first one of a day, what is from before `keepMonths` goes. */
export async function addCostBesideRuns(tx: AreaTx, { what, calls = 1, callsWithoutPrice, tokensIn, tokensOut, costUsd, at, keepMonths }: Omit<CostBeside, 'calls'> & { calls?: number; at: Date; keepMonths: number }): Promise<void> {
  await sqlOf(tx)`
    with today as (select (${at} at time zone a.time_zone)::date as day from areas a where a.id = ${tx.area}), added as (
      insert into costs_beside_runs as c (area_id, day, what, part, calls, calls_without_price, tokens_in, tokens_out, usd)
        select ${tx.area}, day, ${what}, ${Math.floor(Math.random() * PARTS)}, ${calls}, ${callsWithoutPrice}, ${tokensIn}, ${tokensOut}, ${costUsd}::numeric from today
        on conflict (area_id, day, what, part) do update set calls = c.calls + excluded.calls, calls_without_price = c.calls_without_price + excluded.calls_without_price,
          tokens_in = c.tokens_in + excluded.tokens_in, tokens_out = c.tokens_out + excluded.tokens_out, usd = c.usd + excluded.usd
        returning c.day, c.calls = ${calls} as is_new
    )
    delete from costs_beside_runs o using added where added.is_new and o.area_id = ${tx.area} and o.day < added.day - make_interval(months => ${keepMonths}::int)`
}

/** Of these days, both with it, the dearest first, and the first day of which anything is known. What was not asked is not there. */
export async function sumCostsBesideRuns(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<{ countedFrom: string | null; lines: CostBeside[] }> {
  const sql = sqlOf(tx)
  const first = one(await sql<{ day: string | null }>`select min(day)::text as day from costs_beside_runs where area_id = ${tx.area}`)
  const lines = all(await sql<CostBeside>`
    select what, sum(calls)::int as calls, sum(calls_without_price)::int as "callsWithoutPrice", sum(tokens_in)::float8 as "tokensIn", sum(tokens_out)::float8 as "tokensOut", trim_scale(sum(usd))::text as "costUsd"
    from costs_beside_runs where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date group by what order by sum(usd) desc, sum(calls) desc, what`)
  return { countedFrom: first!.day, lines }
}
