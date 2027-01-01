/** What came back from each call that a schedule makes by itself (STP-6, #2174). docs/agents/schedules.md */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { FINAL_RUN_STATES } from './runs.ts'

export interface ScheduleCallRow {
  id: string
  runId: string
  /** When it left. */
  at: Date
  tookMs: number
  /** Null: no answer came. */
  status: number | null
  /** A word for what is wrong. Null: the answer is the expected one. */
  problem: string | null
  /** The beginning of the answer, without the secrets in it. Null: it has no text, or a rule of the area shows nothing of it. */
  begins: string | null
  isCut: boolean
}

/** The schedule. Null: this run is of none that calls, or its data was deleted meanwhile. */
export async function addScheduleCall(tx: AreaTx, { id, runId, at, tookMs, status, problem, begins, isCut }: ScheduleCallRow): Promise<string | null> {
  const row = one(await sqlOf(tx)<{ trigger: string }>`
    insert into schedule_calls (area_id, id, trigger_id, run_id, at, took_ms, status, problem, begins, is_cut)
    select ${tx.area}, ${id}, s.trigger_id, r.id, ${at}, ${tookMs}, ${status}, ${problem?.slice(0, 60) ?? null}, ${begins}, ${isCut}
    from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where s.area_id = ${tx.area} and s.run_id = ${runId} and s.trigger_id is not null and l.is_call and r.record_deleted_by is null and r.values_deleted_at is null and c.data_key_destroyed_at is null
    returning trigger_id as trigger`)
  return row && row.trigger
}

/** Those of these runs, the oldest first. */
export async function listScheduleCalls(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, ScheduleCallRow[]>> {
  if (runIds.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<ScheduleCallRow>`
    select id, run_id as "runId", at, took_ms as "tookMs", status, problem, begins, is_cut as "isCut" from schedule_calls
    where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by at, id`)
  return Map.groupBy(rows, ({ runId }) => runId)
}

export async function deleteOldScheduleCalls(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from schedule_calls where area_id = ${tx.area} and at < ${before} returning id`).length
}

/** A schedule whose last calls went wrong, one after the other, or whose last one took too long. */
export interface CallsWrong {
  triggerId: string
  title: string
  /** `failed`: so many times in a row at the least. `slow`: the last call. */
  what: 'failed' | 'slow'
  /** Of `failed`: how many went wrong since the last one that went well. */
  times: number
  /** There are more before `from`. */
  isMore: boolean
  /** Of the last call: what is wrong with it. */
  problem: string | null
  status: number | null
  tookMs: number | null
  /** The first of them. */
  since: Date
}

/**
 * `usual`: after so many calls the operators hear of it, when the schedule says nothing. Each try is a call. One that is paused, or that the area has taken away, tells nothing. `from`: nobody
 * counts further back. An alert that waits for weeks still has to hear since when it lasts.
 */
export async function listCallsWrong(tx: AreaTx, { usual, package: name, from }: { usual: number; package: string; from: Date }): Promise<CallsWrong[]> {
  type Raw = Omit<CallsWrong, 'what'> & { failed: number; most: number; slowerMs: number | null; lastAt: Date | null }
  const ended = partOf(tx)`select jsonb_array_elements_text(${JSON.stringify(FINAL_RUN_STATES.filter((state) => state !== 'canceled'))}::text::jsonb)`
  const rows = all(await sqlOf(tx)<Raw>`
    select t.id as "triggerId", coalesce(t.by_area ->> 'title', t.id) as title, f.failed as times, f.since, f.problem, good.at is null and f.failed > 0 and exists (
        select 1 from starts s where s.area_id = t.area_id and s.trigger_id = t.id and s.begun_at is not null and s.begun_at < ${from}) as "isMore", l.status, l.took_ms as "tookMs", l.at as "lastAt",
      coalesce((t.by_area #>> '{call,tell,failed}')::int, ${usual}) as most, (t.by_area #>> '{call,tell,slowerThan}')::int * 1000 as "slowerMs"
    from triggers t
    cross join lateral (
      select r.state from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where s.area_id = t.area_id and s.trigger_id = t.id and s.begun_at is not null and r.state in (${ended}) order by s.begun_at desc, s.run_id desc limit 1
    ) last
    left join lateral (
      select s.begun_at as at, s.run_id as run from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where last.state <> 'done' and s.area_id = t.area_id and s.trigger_id = t.id and s.begun_at >= ${from} and r.state = 'done' order by s.begun_at desc, s.run_id desc limit 1
    ) good on true
    cross join lateral (
      select count(*)::int as failed, min(r.ended_at) as since, (array_agg(r.error ->> 'code' order by s.begun_at desc, s.run_id desc))[1] as problem
      from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where last.state <> 'done' and s.area_id = t.area_id and s.trigger_id = t.id and s.begun_at >= ${from} and (good.at is null or (s.begun_at, s.run_id) > (good.at, good.run)) and r.state in (${ended})
    ) f
    left join lateral (select status, took_ms, at from schedule_calls where area_id = t.area_id and trigger_id = t.id order by at desc, id desc limit 1) l on true
    where t.area_id = ${tx.area} and t.package = ${name} and t.kind = 'schedule' and t.gone_at is null and t.paused_at is null and t.by_area is not null
    order by t.id`)
  return rows.flatMap(({ failed: _, most, slowerMs, lastAt, ...row }): CallsWrong[] => [
    ...(most > 0 && row.times >= most ? [{ ...row, what: 'failed' as const }] : []),
    ...(slowerMs !== null && row.tookMs !== null && row.tookMs > slowerMs ? [{ ...row, what: 'slow' as const, times: 1, isMore: false, problem: null, since: lastAt! }] : []),
  ])
}
