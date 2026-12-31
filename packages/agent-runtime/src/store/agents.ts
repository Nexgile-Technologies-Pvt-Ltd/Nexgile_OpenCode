/** What agents did in an area and what it cost, for the people who answer for them (CNS-4). It is counted from the record itself, so it is what the record says. */
import type { AttemptState } from '../contracts/index.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { StopRow } from './stops.ts'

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
