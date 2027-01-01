/**
 * What each agent did, and whether it answers (LIB-1): the numbers of its days, and what came of the question that its package has for it.
 * `src/studio-link` counts and tells, and `src/signs` asks. What reads the days of all areas is in `admin.ts`.
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

// ---------------------------------------------------------------------------------------------------------------------
// The numbers of the days

/** A call of a model that an agent made in a run. */
export interface AgentCall {
  at: Date
  package: string
  agent: string
  costUsd: string
}
/** The end of a run: the event that says so. */
export interface AgentRunEnd {
  at: Date
  package: string
  run: string
  /** Of the event in the record of the run. */
  number: number
  failed: boolean
}

/**
 * Adds events to the numbers of their days. Call it in the transaction that deletes their notes, so each counts once.
 *
 * Which agents worked in a run, its record says at its end. A person can let a failed run go on, and then it ends again: it counts once more
 * only for an agent that had not worked before its first end, and it fails only once.
 *
 * An agent of another package stands in the record of the run as `facts/librarian`. It counts for its own package, where its numbers are looked for.
 *
 * The agents come before their days, and the days of the agents before those of the packages (`addStudioCounts`): whoever pays for a question to an agent
 * holds the agent already (`holdDueSign`, `addSignCost`).
 */
export async function addAgentCounts(tx: AreaTx, { calls, ends }: { calls: readonly AgentCall[]; ends: readonly AgentRunEnd[] }): Promise<void> {
  if (calls.length === 0 && ends.length === 0) return
  const sql = sqlOf(tx)
  await sql`
    insert into studio_agents (area_id, package, agent, last_used_at)
    select ${tx.area}, case when strpos(x.agent, '/') > 0 then split_part(x.agent, '/', 1) else x.package end, split_part(x.agent, '/', -1), max(x.at) from (
      select at, package, agent from jsonb_to_recordset(${JSON.stringify(calls)}::text::jsonb) as c (at timestamptz, package text, agent text)
      union all
      select d.at, e.package, d.actor_id from jsonb_to_recordset(${JSON.stringify(ends)}::text::jsonb) as e (package text, run text, number int)
        join run_events d on d.area_id = ${tx.area} and d.run_id = e.run and d.number < e.number and d.actor_kind = 'agent' and d.actor_id is not null
    ) x group by 2, 3 order by 2, 3
    on conflict (area_id, package, agent) do update set last_used_at = greatest(studio_agents.last_used_at, excluded.last_used_at)`
  await sql`
    insert into studio_agent_days (area_id, day, package, agent, runs, failed, cost_usd)
    select a.id, (x.at at time zone a.time_zone)::date, case when strpos(x.agent, '/') > 0 then split_part(x.agent, '/', 1) else x.package end, split_part(x.agent, '/', -1), sum(x.runs), sum(x.failed), sum(x.cost) from (
      select at, package, agent, 0 as runs, 0 as failed, "costUsd" as cost from jsonb_to_recordset(${JSON.stringify(calls)}::text::jsonb) as c (at timestamptz, package text, agent text, "costUsd" numeric)
      union all
      select e.at, e.package, w.agent, case when w.first > coalesce(b.last, 0) then 1 else 0 end, case when e.failed and (b.failures = 0 or w.first > b.last) then 1 else 0 end, 0
      from jsonb_to_recordset(${JSON.stringify(ends)}::text::jsonb) as e (at timestamptz, package text, run text, number int, failed boolean)
      cross join lateral (
        select max(f.number) as last, count(*) filter (where f.details ->> 'result' = 'failed') as failures from run_events f
        where f.area_id = ${tx.area} and f.run_id = e.run and f.number < e.number and f.type = 'run.finished'
      ) b
      cross join lateral (
        select d.actor_id as agent, min(d.number) as first from run_events d
        where d.area_id = ${tx.area} and d.run_id = e.run and d.number < e.number and d.actor_kind = 'agent' and d.actor_id is not null group by d.actor_id
      ) w
    ) x join areas a on a.id = ${tx.area}
    where x.runs + x.failed > 0 or x.cost > 0
    group by 1, 2, 3, 4 order by 2, 3, 4
    on conflict (area_id, day, package, agent) do update set runs = studio_agent_days.runs + excluded.runs, failed = studio_agent_days.failed + excluded.failed,
      cost_usd = studio_agent_days.cost_usd + excluded.cost_usd, version = studio_agent_days.version + 1`
}

// ---------------------------------------------------------------------------------------------------------------------
// The signs of life

/** What a question has cost: milliseconds since 1970, and billionths of a dollar. */
export type QuestionCost = [at: number, billionths: number]

export interface AgentSign {
  package: string
  agent: string
  lastUsedAt: Date | null
  askedAt: Date | null
  answers: boolean | null
  since: Date | null
  tookMs: number | null
  problem: string | null
  nextAt: Date | null
}

export async function listAgentSigns(tx: AreaTx): Promise<AgentSign[]> {
  return all(await sqlOf(tx)<AgentSign>`
    select package, agent, last_used_at as "lastUsedAt", asked_at as "askedAt", answers, since, took_ms as "tookMs", problem, next_at as "nextAt"
    from studio_agents where area_id = ${tx.area} order by package, agent`)
}

/** Holds the row of an agent until the end of the transaction, and says what its questions cost lately. Null: it is not due any more, because another program has asked. */
export async function holdDueSign(tx: AreaTx, of: { package: string; agent: string; now: Date }): Promise<QuestionCost[] | null> {
  const sql = sqlOf(tx)
  await sql`insert into studio_agents (area_id, package, agent) values (${tx.area}, ${of.package}, ${of.agent}) on conflict (area_id, package, agent) do nothing`
  const row = one(await sql<{ costs: string }>`
    select costs::text as costs from studio_agents where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and (next_at is null or next_at <= ${of.now}) for update`)
  return row && (JSON.parse(row.costs) as QuestionCost[])
}

/** When the agent can be asked again, and what its questions cost lately. With `problem` it is not asked now, for this reason. */
export async function putNextSign(tx: AreaTx, of: { package: string; agent: string }, next: { at: Date; costs: readonly QuestionCost[]; problem?: string | null }): Promise<void> {
  await sqlOf(tx)`
    update studio_agents set next_at = ${next.at}, costs = ${JSON.stringify(next.costs)}::text::jsonb, problem = case when ${next.problem !== undefined} then ${next.problem ?? null} else problem end
    where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent}`
}

/** What came of a question. Returns whether the agent answered before, null when it was not asked before. */
export async function putAgentSign(tx: AreaTx, of: { package: string; agent: string }, sign: { at: Date; answers: boolean; tookMs: number; problem: string | null }): Promise<boolean | null> {
  const row = one(await sqlOf(tx)<{ before: boolean | null }>`
    with old as (select answers from studio_agents where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} for update)
    update studio_agents s set asked_at = ${sign.at}, answers = ${sign.answers}, since = case when s.answers = ${sign.answers} then s.since else ${sign.at} end, took_ms = ${sign.tookMs}, problem = ${sign.problem}
    from old where s.area_id = ${tx.area} and s.package = ${of.package} and s.agent = ${of.agent} returning old.answers as before`)
  return row?.before ?? null
}

/** What a question cost, beside the calls of the runs: it is no work, and it is paid all the same. */
export async function addSignCost(tx: AreaTx, of: { package: string; agent: string; at: Date; costUsd: string }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    insert into studio_agent_days (area_id, day, package, agent, cost_usd) select id, (${of.at}::timestamptz at time zone time_zone)::date, ${of.package}, ${of.agent}, ${of.costUsd}::numeric from areas where id = ${tx.area}
    on conflict (area_id, day, package, agent) do update set cost_usd = studio_agent_days.cost_usd + excluded.cost_usd, version = studio_agent_days.version + 1`
  await sql`
    insert into studio_days (area_id, day, package, cost_usd) select id, (${of.at}::timestamptz at time zone time_zone)::date, ${of.package}, ${of.costUsd}::numeric from areas where id = ${tx.area}
    on conflict (area_id, day, package) do update set cost_usd = studio_days.cost_usd + excluded.cost_usd, version = studio_days.version + 1`
}
