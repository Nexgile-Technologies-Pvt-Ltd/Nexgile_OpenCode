/** What agents did in an area and what it cost, for the people who answer for them (CNS-4). It is counted from the record itself, so it is what the record says. */
import type { AttemptState } from '../contracts/index.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { StopRow } from './stops.ts'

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

/** What the calls of models cost, those of tests too. A call counts on the day on which it was written down, with the price of that moment. */
export async function sumCosts(tx: AreaTx, { from, to, timeZone, agent }: CostQuestion): Promise<Costs> {
  type Row = Omit<Cost, 'tokensIn' | 'tokensOut'> & { tokensIn: string; tokensOut: string; set: number; day: string | null; package: string | null; agent: string | null; workflow: string | null; connection: string | null; model: string | null }
  const rows = all(await sqlOf(tx)<Row>`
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
  const costOf = ({ costUsd, calls, callsWithoutPrice, runs, tokensIn, tokensOut }: Row): Cost => ({ costUsd, calls, callsWithoutPrice, runs, tokensIn: Number(tokensIn), tokensOut: Number(tokensOut) })
  // a bit is 1 when the column is not part of the group
  const of = (set: number): Row[] => rows.filter((row) => row.set === set)
  return {
    total: costOf(of(0b1111)[0]!),
    days: of(0b0111).map((row) => ({ day: row.day!, ...costOf(row) })),
    // a step that asks a model without an agent has its cost in that of the workflow
    agents: of(0b1011).filter(({ agent: id }) => id !== null).map((row) => ({ package: row.package!, agent: row.agent!, ...costOf(row) })),
    workflows: of(0b1101).map((row) => ({ package: row.package!, workflow: row.workflow!, ...costOf(row) })),
    models: of(0b1110).map((row) => ({ connection: row.connection, model: row.model, ...costOf(row) })),
  }
}

/** How many runs of each workflow are open. */
export async function countOpenRunsOfWorkflows(tx: AreaTx): Promise<Array<{ package: string; workflow: string; open: number }>> {
  return all(await sqlOf(tx)<{ package: string; workflow: string; open: number }>`
    select package, workflow, count(*)::int as open from runs where area_id = ${tx.area} and ended_at is null group by package, workflow order by package, workflow`)
}

/** Actions of each agent of which nobody can say whether they happened. */
export async function countUnknownOfAgents(tx: AreaTx): Promise<Array<{ package: string; agent: string; unknown: number }>> {
  return all(await sqlOf(tx)<{ package: string; agent: string; unknown: number }>`
    select r.package, a.note #>> '{by,id}' as agent, count(*)::int as unknown from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id
    where a.area_id = ${tx.area} and a.state = 'unknown' and a.note #>> '{by,kind}' = 'agent' group by r.package, a.note #>> '{by,id}'`)
}

export interface AgentAction {
  attemptId: string
  runId: string
  workflow: string
  action: string
  state: AttemptState
  at: Date
  endedAt: Date | null
  /** Of a failed or an unknown one. */
  problem: string | null
}

/** The last actions of an agent since `since`, the newest first. Those of a case whose personal data was deleted name no agent any more. */
export async function listAgentActions(tx: AreaTx, agent: { package: string; id: string }, page: { since: Date; limit?: number }): Promise<AgentAction[]> {
  return all(await sqlOf(tx)<AgentAction>`
    select a.id as "attemptId", a.run_id as "runId", r.workflow, a.action, a.state, a.claimed_at as at, a.ended_at as "endedAt", a.error ->> 'code' as problem
    from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id
    where a.area_id = ${tx.area} and a.note #>> '{by,id}' = ${agent.id} and a.note #>> '{by,kind}' = 'agent' and r.package = ${agent.package} and a.claimed_at >= ${page.since}
    order by a.claimed_at desc, a.id desc limit ${pageSize(page.limit)}`)
}

/** What is used in these windows now, by the name of each limit with whose it is. */
export async function listUsedLimits(tx: AreaTx, windows: readonly string[]): Promise<Array<{ limit: string; currency: string; used: string }>> {
  return all(await sqlOf(tx)<{ limit: string; currency: string; used: string }>`
    select limit_id as "limit", currency, trim_scale(reserved + spent)::text as used from limit_counters
    where area_id = ${tx.area} and "window" in (select jsonb_array_elements_text(${JSON.stringify(windows)}::text::jsonb)) order by limit_id`)
}

/** What became of the actions that were at a business system in the moment of a stop. `running`: they are still there. */
export interface ActionsAtStop {
  running: number
  done: number
  failed: number
  unknown: number
}

/** No action is at work for longer: a system that does not answer for a day is unknown long before. */
const LONGEST_ACTION = '1 day'

/** Null for a stop of a model: no action goes there. */
export async function countActionsAtStop(tx: AreaTx, { covers, target, setAt }: Pick<StopRow, 'covers' | 'target' | 'setAt'>): Promise<ActionsAtStop | null> {
  if (covers === 'model') return null
  return one(await sqlOf(tx)<ActionsAtStop>`
    select (count(*) filter (where a.state = 'sent'))::int as running, (count(*) filter (where a.state = 'done'))::int as done,
      (count(*) filter (where a.state = 'failed'))::int as failed, (count(*) filter (where a.state = 'unknown'))::int as unknown
    from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id
    where a.area_id = ${tx.area} and a.claimed_at > ${setAt}::timestamptz - ${LONGEST_ACTION}::text::interval and a.claimed_at <= ${setAt}
      and a.sent_at <= ${setAt} and (a.state = 'sent' or a.changed_at > ${setAt})
      and case ${covers}
        when 'agent' then a.note #>> '{by,kind}' = 'agent' and (a.note #>> '{by,id}' = ${target} or a.note #>> '{by,calledBy}' = ${target} or a.note -> 'askedBy' ? ${target}
          or exists (
            with recursive around as (
              select r.id, r.parent_run_id, r.asked_by, 1 as level
              union all
              select p.id, p.parent_run_id, p.asked_by, i.level + 1 from runs p join around i on p.area_id = a.area_id and p.id = i.parent_run_id where i.level < 100
            )
            select 1 from around where asked_by ? ${target}))
        when 'tool' then a.action = ${target}
        when 'connection' then exists (select 1 from jsonb_each_text(a.note -> 'accounts') c where ${target} in (c.key, c.value))
        when 'area' then true
        when 'runtime' then true
        else exists (
          with recursive around as (
            select r.id, r.workflow, r.release_id, r.parent_run_id, 1 as level
            union all
            select p.id, p.workflow, p.release_id, p.parent_run_id, i.level + 1 from runs p join around i on p.area_id = a.area_id and p.id = i.parent_run_id where i.level < 100
          )
          select 1 from around where case ${covers} when 'run' then id = ${target} when 'workflow' then workflow = ${target} else release_id = ${target} end)
      end`)
}
