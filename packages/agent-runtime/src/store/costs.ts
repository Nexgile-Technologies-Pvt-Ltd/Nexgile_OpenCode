/**
 * What the calls of models cost, for the pages of the Console (CNS-4). It is what the record of the runs says. Reading a day with 100,000 runs in
 * the record takes 8 seconds, and people open such a page again and again: where the area counts what it uses (migration 0125), the numbers come
 * from there, and only runs that were at work on both sides of a midnight are read in the record.
 */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface Cost {
  /** US dollars, as decimal text. */
  costUsd: string
  /** Calls of models. */
  calls: number
  /** Calls that used tokens and for whose model nobody had set a price. They are not in `costUsd`. */
  callsWithoutPrice: number
  /** Runs with at least one of these calls. */
  runs: number
  /** Tokens that went in, those from a cache too, and that came out. */
  tokensIn: number
  tokensOut: number
}

export interface Costs {
  total: Cost
  /** Only days with calls, the first one first. `2027-03-28` in the time zone that was asked for. */
  days: Array<Cost & { day: string }>
  agents: Array<Cost & { package: string; agent: string }>
  workflows: Array<Cost & { package: string; workflow: string }>
  /** `connection` is the one of the area. Null for calls that found no model. */
  models: Array<Cost & { connection: string | null; model: string | null }>
}

export interface CostQuestion {
  /** The first and the last day, both with it. */
  from: string
  to: string
  timeZone: string
  /** Only this agent. */
  agent?: { package: string; id: string }
}

interface CostRow extends Omit<Cost, 'tokensIn' | 'tokensOut'> {
  tokensIn: string
  tokensOut: string
  /** Of `grouping`: a bit is 1 when the column is not part of the group. */
  set: number
  day: string | null
  package: string | null
  agent: string | null
  workflow: string | null
  connection: string | null
  model: string | null
}

function costsOf(rows: readonly CostRow[]): Costs {
  const costOf = ({ costUsd, calls, callsWithoutPrice, runs, tokensIn, tokensOut }: CostRow): Cost => ({ costUsd, calls, callsWithoutPrice, runs, tokensIn: Number(tokensIn), tokensOut: Number(tokensOut) })
  const of = (set: number): CostRow[] => rows.filter((row) => row.set === set)
  return {
    total: costOf(of(0b1111)[0]!),
    days: of(0b0111).map((row) => ({ day: row.day!, ...costOf(row) })),
    // a step that asks a model without an agent has its cost in that of the workflow
    agents: of(0b1011).filter(({ agent: id }) => id !== null).map((row) => ({ package: row.package!, agent: row.agent!, ...costOf(row) })),
    workflows: of(0b1101).map((row) => ({ package: row.package!, workflow: row.workflow!, ...costOf(row) })),
    models: of(0b1110).map((row) => ({ connection: row.connection, model: row.model, ...costOf(row) })),
  }
}

/** What the calls of models cost, those of tests too. A call counts on the day on which it was written down, with the price of that moment. */
export async function sumCosts(tx: AreaTx, question: CostQuestion): Promise<Costs> {
  const { from, timeZone, agent } = question
  if (agent) return sumCostsOfRecord(tx, question)
  const counted = one(await sqlOf(tx)<{ all: boolean }>`
    select time_zone = ${timeZone} and (left_before is null or left_before <= ${from}::text::date::timestamp at time zone ${timeZone}) as all from usage_areas where area_id = ${tx.area}`)
  return counted?.all ? sumCountedCosts(tx, question) : sumCostsOfRecord(tx, question)
}

/** The same out of each call in the record: for an area that does not count, and to look whether it has counted right. */
export async function sumCostsOfRecord(tx: AreaTx, { from, to, timeZone, agent }: CostQuestion): Promise<Costs> {
  return costsOf(await sqlOf(tx)<CostRow>`
    with calls as (
      select e.run_id, to_char(e.at at time zone ${timeZone}, 'YYYY-MM-DD') as day, r.package, r.workflow, case when e.actor_kind = 'agent' then e.actor_id end as agent,
        e.details #>> '{model,connection}' as connection, e.details #>> '{model,model}' as model, (e.details ->> 'costUsd')::numeric as usd,
        (e.details #>> '{usage,input}')::bigint + (e.details #>> '{usage,cacheRead}')::bigint + (e.details #>> '{usage,cacheWrite}')::bigint as tokens_in, (e.details #>> '{usage,output}')::bigint as tokens_out
      from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id
      where e.area_id = ${tx.area} and e.type = 'model.called'
        and e.at >= ${from}::text::date::timestamp at time zone ${timeZone} and e.at < (${to}::text::date + 1)::timestamp at time zone ${timeZone}
        and (${agent?.id ?? null}::text is null or (e.actor_kind = 'agent' and e.actor_id = ${agent?.id ?? null} and r.package = ${agent?.package ?? null}))
    )
    select grouping(day, agent, workflow, model)::int as set, day, package, agent, workflow, connection, model,
      trim_scale(coalesce(sum(usd), 0))::text as "costUsd", count(*)::int as calls, (count(*) filter (where usd is null and tokens_out is not null))::int as "callsWithoutPrice",
      count(distinct run_id)::int as runs, coalesce(sum(tokens_in), 0)::text as "tokensIn", coalesce(sum(tokens_out), 0)::text as "tokensOut"
    from calls group by grouping sets ((), (day), (package, agent), (package, workflow), (connection, model))
    order by set, day, sum(usd) desc nulls last, package, agent, workflow, connection, model`)
}

/**
 * A run is counted with its first call of a month, and on each day with its first call of that day (`usage_days`). So over some days it can be missing,
 * when it began before them, or be there twice, when it went on into the next month. Such runs are few: those that were at work at the first midnight
 * or at the beginning of a month in between. `wrong` says for each of them by how much it was counted wrong.
 */
async function sumCountedCosts(tx: AreaTx, { from, to, timeZone }: CostQuestion): Promise<Costs> {
  return costsOf(await sqlOf(tx)<CostRow>`
    with midnights as (
      select one::date::timestamp at time zone ${timeZone} as at from (
        select ${from}::text::date::timestamp as one
        union select generate_series(date_trunc('month', ${from}::text::date::timestamp) + interval '1 month', ${to}::text::date::timestamp, interval '1 month')) each_day
    ), over_midnight as (
      -- one that took less than an hour began in the hour before. The others have an index of their own
      select distinct r.id, r.package, r.workflow from midnights m cross join lateral (
        select id, package, workflow from runs where area_id = ${tx.area} and ended_at is null and created_at < m.at
        union all select id, package, workflow from runs where area_id = ${tx.area} and ended_at - created_at > interval '1 hour' and ended_at >= m.at and created_at < m.at
        union all select id, package, workflow from runs where area_id = ${tx.area} and ended_at - created_at <= interval '1 hour' and ended_at >= m.at and created_at < m.at and created_at >= m.at - interval '1 hour'
      ) r
    ), their_calls as (
      select o.id, o.package, o.workflow, e.day, date_trunc('month', e.day::timestamp) as month, e.agent, e.connection, e.model
      from over_midnight o left join usage_runs u on u.area_id = ${tx.area} and u.run_id = o.id cross join lateral (
        select (at at time zone ${timeZone})::date as day, coalesce(case when actor_kind = 'agent' then actor_id end, '') as agent, coalesce(details #>> '{model,connection}', '') as connection, coalesce(details #>> '{model,model}', '') as model
        from run_events where area_id = ${tx.area} and run_id = o.id and type = 'model.called'
          and at >= date_trunc('month', ${from}::text::date::timestamp) at time zone ${timeZone} and at < (${to}::text::date + 1)::timestamp at time zone ${timeZone} offset 0) e
      -- one that waits since yesterday has asked no model today. What is known of a run goes with its month
      where u.run_id is null or u.last_day >= ${from}::text::date
    ), wrong as (
      select set, name, sub, sum(runs)::int as runs from (
        select id, set, name, sub, (max(last) >= ${from}::text::date)::int - count(*) filter (where first >= ${from}::text::date) as runs from (
          select c.id, k.set, k.name, k.sub, c.month, min(c.day) as first, max(c.day) as last
          from their_calls c cross join lateral (values (15, '', ''), (11, c.package, c.agent), (13, c.package, c.workflow), (14, c.connection, c.model)) k (set, name, sub) group by 1, 2, 3, 4, 5) by_month
        group by 1, 2, 3, 4) by_run
      group by 1, 2, 3
    ), days as (
      select d.day, l.package, l.workflow, l.agent, l.connection, l.model, sum(d.usd) as usd, sum(d.calls) as calls, sum(d.calls_without_price) as without_price, sum(d.tokens_in) as tokens_in, sum(d.tokens_out) as tokens_out,
        sum(d.runs) as runs, sum(d.day_runs) as day_runs, sum(d.agent_runs) as agent_runs, sum(d.model_runs) as model_runs
      from usage_days d join usage_lines l on l.area_id = d.area_id and l.id = d.line
      where d.area_id = ${tx.area} and d.day between ${from}::text::date and ${to}::text::date and d.calls > 0 group by 1, 2, 3, 4, 5, 6
    ), sums as (
      select grouping(day, agent, workflow, model)::int as set, to_char(day, 'YYYY-MM-DD') as day, package, agent, workflow, connection, model, coalesce(sum(usd), 0) as usd, coalesce(sum(calls), 0) as calls,
        coalesce(sum(without_price), 0) as without_price, coalesce(sum(tokens_in), 0) as tokens_in, coalesce(sum(tokens_out), 0) as tokens_out,
        coalesce(case grouping(day, agent, workflow, model) when 7 then sum(day_runs) when 11 then sum(agent_runs) when 14 then sum(model_runs) else sum(runs) end, 0) as runs
      from days group by grouping sets ((), (day), (package, agent), (package, workflow), (connection, model))
    )
    select s.set, s.day, s.package, nullif(s.agent, '') as agent, s.workflow, nullif(s.connection, '') as connection, nullif(s.model, '') as model, trim_scale(s.usd)::text as "costUsd", s.calls::int as calls,
      s.without_price::int as "callsWithoutPrice", (s.runs + coalesce(w.runs, 0))::int as runs, s.tokens_in::text as "tokensIn", s.tokens_out::text as "tokensOut"
    from sums s left join wrong w on w.set = s.set and w.name = case s.set when 15 then '' when 14 then s.connection else s.package end and w.sub = case s.set when 15 then '' when 14 then s.model when 13 then s.workflow else s.agent end
    order by s.set, s.day, s.usd desc nulls last, s.package, 4, s.workflow, 6, 7`)
}
