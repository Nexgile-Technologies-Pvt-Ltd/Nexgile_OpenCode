/**
 * Runs beside each other (OBS-6): what those that a filter finds have in common, by release, workflow, agent, error, state or start, how long a call of
 * each tool and model takes, and the runs that worked the longest or cost the most. Every number is one of `run_facts`, of runs that the person may see.
 */
import type { Decimal } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { BAD_RUN_STATES, mayBeSeen, numbersFrom, type RunFinder, type RunUse, STEPS_OF_TIMES, thatFit, workedOf } from './run-facts.ts'
import { FINAL_RUN_STATES } from './runs.ts'

export const RUN_GROUPS = ['release', 'workflow', 'agent', 'error', 'state', 'start'] as const
export type RunGroupBy = (typeof RUN_GROUPS)[number]

export interface RunGroup {
  package: string
  /** The id of the release, the workflow or the agent, the code of the error, the state, or the kind of start. */
  name: string
  runs: number
  /** Failed, or not ready in time. */
  errors: number
  costUsd: Decimal
  /** Those that are over, and of which it is known how long they worked. */
  timed: number
  /** All of these together, in milliseconds. */
  workedMs: number
  /** As in `RunNumbers`. */
  half: number | null
  p95: number | null
  /** When the first and the last of them were made. */
  firstAt: Date
  lastAt: Date
}

/** The runs that fit, by what they have in common, the largest group first. Runs without an error are in no group of `error`; one with two agents is in two of `agent`. */
export async function groupsOfRuns(tx: AreaTx, finder: RunFinder, by: RunGroupBy): Promise<RunGroup[]> {
  const part = partOf(tx)
  const name = {
    release: part`f.release_id`, workflow: part`f.workflow`, error: part`f.error`, state: part`f.state`, start: part`f.started_by_kind`, agent: part`substr(use, 7)`,
  }[by]
  const isTimed = part`f.worked_ms is not null and f.state = any(string_to_array(${FINAL_RUN_STATES.join(',')}, ','))`
  const rows = await sqlOf(tx)<{ package: string; name: string; runs: string; errors: string; cost: string; worked: string; times: string | null; firstAt: Date; lastAt: Date }>`
    with known as (
      select string_to_array(${STEPS_OF_TIMES.map(({ from }) => from).join(',')}, ',')::bigint[] as froms, string_to_array(${[1, ...STEPS_OF_TIMES.map(({ step }) => step)].join(',')}, ',')::bigint[] as steps
    ), seen as (
      select f.package, ${name} as name, f.at, f.state = any(string_to_array(${BAD_RUN_STATES.join(',')}, ',')) as is_bad, f.cost_usd, case when ${isTimed} then f.worked_ms end as ms,
        (select steps from known)[width_bucket(f.worked_ms, (select froms from known)) + 1] as step
      from run_facts f ${by === 'agent' ? part`cross join unnest(f.uses) use` : part``}
      where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${by === 'agent' ? part`and use like 'agent:%'` : by === 'error' ? part`and f.error is not null` : part``}
    ), groups as (
      select package, name, is_bad, (ms + step - 1) / step * step as rough, count(*) as n, sum(cost_usd) as cost, sum(ms) as worked, min(at) as first_at, max(at) as last_at from seen group by 1, 2, 3, 4
    )
    select package, name, sum(n)::text as runs, coalesce(sum(n) filter (where is_bad), 0)::text as errors, trim_scale(sum(cost))::text as cost, coalesce(sum(worked), 0)::text as worked,
      json_agg(json_build_array(rough, n)) filter (where rough is not null)::text as times, min(first_at) as "firstAt", max(last_at) as "lastAt"
    from groups group by package, name order by sum(n) desc, package collate "C", name collate "C"`
  return rows.map(({ package: of, name: called, runs, errors, cost, worked, times, firstAt, lastAt }) => {
    const timesOf = new Map<number, number>()
    for (const [ms, n] of JSON.parse(times ?? '[]') as Array<[number, number]>) timesOf.set(ms, (timesOf.get(ms) ?? 0) + n)
    const { timed, half, p95 } = numbersFrom({ runs: 0, errors: 0, costUsd: '0', priced: 0, timesOf })
    return { package: of, name: called, runs: Number(runs), errors: Number(errors), costUsd: cost, timed, workedMs: Number(worked), half, p95, firstAt, lastAt }
  })
}

/** What the runs that fit used, with how long one call of it takes: in each run the calls take so long on average, and of these times the one that 5, 50 and 95 of 100 runs do not go over. */
export interface UsedInRuns extends RunUse {
  package: string
  runs: number
  low: number
  half: number
  high: number
}

/** The one that took the longest first. */
export async function usesOfRuns(tx: AreaTx, finder: RunFinder): Promise<UsedInRuns[]> {
  const rows = await sqlOf(tx)<Record<'runs' | 'times' | 'errors' | 'refused' | 'tookMs', string> & { package: string; kind: UsedInRuns['kind']; name: string; costUsd: string; spread: string }>`
    select f.package, u.kind, u.name, count(*)::text as runs, sum(u.times)::text as times, sum(u.errors)::text as errors, sum(u.refused)::text as refused, sum(u.took_ms)::text as "tookMs", trim_scale(sum(u.cost_usd))::text as "costUsd",
      array_to_json(percentile_disc(array[0.05, 0.5, 0.95]) within group (order by round(u.took_ms::numeric / u.times)))::text as spread
    from run_facts f join run_uses u on u.area_id = f.area_id and u.run_id = f.run_id
    where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} and u.times > 0 group by f.package, u.kind, u.name order by sum(u.took_ms) desc, f.package collate "C", u.kind collate "C", u.name collate "C"`
  return rows.map(({ runs, times, errors, refused, tookMs, spread, ...row }) => {
    const [low, half, high] = JSON.parse(spread) as [number, number, number]
    return { ...row, runs: Number(runs), times: Number(times), errors: Number(errors), refused: Number(refused), tookMs: Number(tookMs), low, half, high }
  })
}

/** The ids of the runs that fit and worked the longest, or cost the most. */
export async function topRuns(tx: AreaTx, finder: RunFinder, by: 'slowest' | 'dearest', limit: number): Promise<string[]> {
  const part = partOf(tx)
  const size = by === 'slowest' ? workedOf(tx) : part`f.cost_usd`
  const rows = await sqlOf(tx)<{ id: string }>`
    select f.run_id as id from run_facts f where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} and ${size} is not null order by ${size} desc, f.at desc, f.run_id desc limit ${limit}`
  return rows.map(({ id }) => id)
}

export interface StepOfRun {
  /** Its key in the run: the id of the step, with the place in a list behind it. */
  step: string
  kind: string
  /** From its beginning until its end, with what it waited for. Null: it goes on, or nobody knows. */
  ms: number | null
  /** Null: it goes on. */
  result: 'done' | 'failed' | 'skipped' | 'canceled' | null
  /** The code of its problem. */
  problem: string | null
}

/** The steps of a run that took the longest, and those that failed, in the order in which they began. Never a word of what they did. Empty when the record is deleted. */
export async function stepsOfRun(tx: AreaTx, runId: string, most: number): Promise<{ steps: StepOfRun[]; all: number }> {
  const rows = all(await sqlOf(tx)<{ step: string; kind: string; ms: string | null; result: StepOfRun['result']; problem: string | null; all: number }>`
    with begun as (
      select distinct on (details ->> 'step') details ->> 'step' as step, details ->> 'kind' as kind, at, number from run_events
      where area_id = ${tx.area} and run_id = ${runId} and type = 'step.started' order by details ->> 'step', number desc
    ), ended as (
      select distinct on (details ->> 'step') details ->> 'step' as step, details ->> 'result' as result, details -> 'problem' ->> 'code' as problem, at, number from run_events
      where area_id = ${tx.area} and run_id = ${runId} and type = 'step.finished' order by details ->> 'step', number desc
    ), steps as (
      select b.step, b.kind, e.result, e.problem, round(extract(epoch from e.at - b.at) * 1000)::bigint as ms, b.number from begun b left join ended e on e.step = b.step and e.number > b.number
    ), chosen as (
      select *, (count(*) over ())::int as all, row_number() over (order by result is not distinct from 'failed' desc, ms desc nulls first, number) as place from steps
    ) select step, coalesce(kind, '') as kind, ms::text as ms, result, problem, "all" from chosen where place <= ${most} order by number`)
  return { steps: rows.map(({ step, kind, ms, result, problem }) => ({ step, kind, ms: ms === null ? null : Number(ms), result, problem })), all: one(rows)?.all ?? 0 }
}
