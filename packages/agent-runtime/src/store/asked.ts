/** Who asked whom in a run (TMS-1): its agents, their helpers and the runs that it started, counted from the record itself. */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { all, partOf, sqlOf, type AreaTx } from './internal.ts'

/** One place in a run: the run itself, an agent in one of its steps, or a helper of this agent. All times that it was asked there are one row. */
export interface AskedRow {
  /** The runs from the run itself to the one in which it happened. `by`: the place in the one before whose agent asked for it, of a run in which an agent of another package answers. */
  runs: Array<{ package: string; workflow: string; by: string | null }>
  /** `assess` for the agent of this step, `assess/payments` for its helper `payments`. Null for the run itself. */
  place: string | null
  /** Null for a run, and for an agent that has not done anything yet. */
  agent: string | null
  /** How often it was asked, or how many runs there were. */
  times: number
  done: number
  failed: number
  /** Broken off, because the run around it was over. */
  canceled: number
  open: number
  /** Calls of models by this agent itself. Of a run: by its steps that ask a model without an agent. */
  calls: number
  /** Those that used tokens and for whose model nobody had set a price. They are not in `costUsd`. */
  callsWithoutPrice: number
  /** US dollars, as decimal text. */
  costUsd: string
}

/**
 * The run and everything inside of it, in the order in which it began. Empty when there is no such run. The key of a step says where it
 * stands: `assess/2/attempt-2/payments/3` is the third call of `payments` by the agent of `assess`, for the second item of a loop and in
 * the second attempt. A helper can be named `attempt-2` too, and then a number follows. Of a step that plans its own work, `offer` is the
 * agent that plans and puts together, and `offer/workers` is all workers together.
 */
export async function listAsked(tx: AreaTx, runId: string): Promise<AskedRow[]> {
  const part = partOf(tx)
  /** The key of a step without the numbers in it. */
  const placeOf = (key: SqlFragment): SqlFragment => part`regexp_replace(${key}, '/([0-9]+|(attempt|back|plan|together)-[0-9]+(?!/[0-9]))(?=/|$)', '', 'g')`
  const rows = await sqlOf(tx)<Omit<AskedRow, 'runs'> & { runs: string }>`
    with recursive inside as (
      select id, jsonb_build_array(jsonb_build_object('package', package, 'workflow', workflow, 'by', null)) as runs, state, ended_at, created_at from runs where area_id = ${tx.area} and id = ${runId}
      union all
      select r.id, i.runs || jsonb_build_object('package', r.package, 'workflow', r.workflow, 'by', case when r.asked_by is not null then ${placeOf(part`r.parent_step`)} end), r.state, r.ended_at, r.created_at from inside i join runs r on r.area_id = ${tx.area} and r.parent_run_id = i.id
    ), told as (
      select i.runs, i.id as run_id, i.ended_at, e.number, e.at, e.type,
        -- a long list of observations lies in the object store, and the step with it: the key of the event names it too
        coalesce(e.details ->> 'step', substring(e.key from '^step[.]finished:(.*):[0-9]+$')) as step,
        e.type = 'model.called' and e.actor_kind = 'workflow' as is_own,
        case when e.type = 'helper.asked' then e.details ->> 'helper' when e.type = 'model.called' then e.actor_id end as agent,
        case when e.type in ('step.started', 'helper.asked', 'job.asked') then 'open' when e.type = 'step.finished' then coalesce(e.details ->> 'result', '') end as state,
        e.type in ('step.started', 'helper.asked', 'job.asked') as is_asked,
        e.type = 'model.called' as is_call, (e.details ->> 'costUsd')::numeric as usd, e.details #>> '{usage,output}' is not null as has_used
      from inside i join run_events e on e.area_id = ${tx.area} and e.run_id = i.id
      where e.type in ('helper.asked', 'job.asked', 'model.called', 'step.finished') or (e.type = 'step.started' and e.details ->> 'kind' in ('agent', 'improve', 'plan', 'computer', 'workbench'))
    ), own as (
      -- a step that asks a model without an agent, such as one that decides between classes: the workflow asks it itself
      select run_id, count(*) as calls, count(*) filter (where usd is null and has_used) as unpriced, coalesce(sum(usd), 0) as usd from told where is_own group by run_id
    ), asked as (
      select runs, run_id, step, max(agent) as agent, min(at) as at, bool_or(is_asked) as is_asked,
        (array_agg(state order by number desc) filter (where state is not null))[1] as state, bool_or(ended_at is not null) as is_over,
        count(*) filter (where is_call) as calls, count(*) filter (where is_call and usd is null and has_used) as unpriced, coalesce(sum(usd), 0) as usd
      from told where not is_own group by runs, run_id, step having bool_or(is_asked or is_call)
    ), ended as (
      select a.*, case
        when state = '' then (select s.state from run_steps s where s.area_id = ${tx.area} and s.run_id = a.run_id and s.key = a.step order by s.attempt desc limit 1)
        when state = 'open' and is_over then 'canceled' else state end as result
      from asked a
    ), rows as (
      select runs, null as place, null as agent, count(*) as times, count(*) filter (where state = 'done') as done, count(*) filter (where state in ('failed', 'overdue')) as failed,
        count(*) filter (where state = 'canceled') as canceled, count(*) filter (where ended_at is null) as open, coalesce(sum(o.calls), 0) as calls, coalesce(sum(o.unpriced), 0) as unpriced, coalesce(sum(o.usd), 0) as usd, min(created_at) as at
      from inside i left join own o on o.run_id = i.id group by runs
      union all
      select runs, ${placeOf(part`step`)}, max(agent), count(*) filter (where is_asked), count(*) filter (where is_asked and result = 'done'),
        count(*) filter (where is_asked and result = 'failed'), count(*) filter (where is_asked and result = 'canceled'), count(*) filter (where is_asked and result = 'open'), sum(calls), sum(unpriced), sum(usd), min(at)
      from ended group by 1, 2
    )
    select runs::text as runs, place, agent, times::int, done::int, failed::int, canceled::int, open::int, calls::int, unpriced::int as "callsWithoutPrice", trim_scale(usd)::text as "costUsd"
    from rows order by at, jsonb_array_length(runs), place nulls first`
  return all(rows).map((row) => ({ ...row, runs: JSON.parse(row.runs) as AskedRow['runs'] }))
}
