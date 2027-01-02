/**
 * What has to leave the record after a run, because the terms of a system do not allow to keep it (0194_results_leave.sql). A row stands for each
 * answer that is still there, and for what is left to do after it. `../record/leaving.ts` does the work.
 */
import type { Json, RunState } from '../contracts/index.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { ValueColumns } from './values.ts'

/** `answer`: of a system. `output`: its copies in the result of the run. `bytes`: objects that nobody needs any more. */
export type Leaving = 'answer' | 'output' | 'bytes'

export interface LeavingRow {
  runId: string
  what: Leaving
  /** Of `action.done` in the record of the run, and 0 for what is not about one answer. */
  number: number
  /** When it is looked at. */
  lookAt: Date
  about: Json
}

/** Runs with something to look at now, those that wait longest first. */
export async function listLeaving(tx: AreaTx, now: Date, limit?: number): Promise<string[]> {
  const rows = await sqlOf(tx)<{ runId: string }>`
    select run_id as "runId" from (select run_id, min(look_at) as first from leaving_results where area_id = ${tx.area} and look_at <= ${now} group by run_id) due
    order by first, run_id limit ${pageSize(limit, 1000, 100)}`
  return rows.map(({ runId }) => runId)
}

export interface RunOfWork {
  id: string
  caseId: string
  releaseDigest: string
  state: RunState
  createdAt: Date
  endedAt: Date | null
  /** A run of another one, whose result nobody outside gets. */
  isInner: boolean
  isHeld: boolean
  /** Its values or its record were deleted, so nothing is left that could leave. */
  isGone: boolean
}

/**
 * The runs that can have what this one has read: those above it, those that it has started, and those that repeat one of them and took over its steps.
 * The transaction holds what has to leave them, so that two programs do not do it at the same time.
 */
export async function takeWorkOf(tx: AreaTx, runId: string): Promise<{ runs: RunOfWork[]; leaving: LeavingRow[] }> {
  const sql = sqlOf(tx)
  const runs = all(await sql<RunOfWork>`
    with recursive up as (
      select id, parent_run_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id, r.repeats_run_id from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ), work as (
      select id from up where parent_run_id is null and repeats_run_id is null
      union all select r.id from work w cross join lateral (
        select id from runs where area_id = ${tx.area} and parent_run_id = w.id
        union all select id from runs where area_id = ${tx.area} and repeats_run_id = w.id and parent_run_id is null) r
    )
    select r.id, r.case_id as "caseId", l.digest as "releaseDigest", r.state, r.created_at as "createdAt", r.ended_at as "endedAt", r.parent_run_id is not null as "isInner", case_is_held(r.area_id, r.case_id) as "isHeld",
      r.record_deleted_by is not null or r.values_deleted_at is not null or c.data_key_destroyed_at is not null as "isGone"
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.id = any(array(select id from work)) order by r.id`)
  const leaving = await sql<Omit<LeavingRow, 'about'> & { about: string }>`
    select run_id as "runId", what, number, look_at as "lookAt", about::text as about from leaving_results
    where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs.map(({ id }) => id))}::text::jsonb))) order by run_id, what, number for update`
  return { runs, leaving: leaving.map((row) => ({ ...row, about: JSON.parse(row.about) as Json })) }
}

const namesOf = (rows: ReadonlyArray<Pick<LeavingRow, 'runId' | 'what' | 'number'>>): string => JSON.stringify(rows.map(({ runId, what, number }) => ({ run: runId, what, number })))

/** Looks at these again then. */
export async function lookLater(tx: AreaTx, rows: ReadonlyArray<Pick<LeavingRow, 'runId' | 'what' | 'number'>>, at: Date): Promise<void> {
  await sqlOf(tx)`
    update leaving_results l set look_at = ${at} from jsonb_to_recordset(${namesOf(rows)}::text::jsonb) as these (run text, what text, number int)
    where l.area_id = ${tx.area} and l.run_id = these.run and l.what = these.what and l.number = these.number`
}

export async function addLeaving(tx: AreaTx, { runId, what, number, about }: Omit<LeavingRow, 'lookAt'>, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into leaving_results (area_id, run_id, what, number, look_at, about) values (${tx.area}, ${runId}, ${what}, ${number}, ${at}, ${JSON.stringify(about)}::text::jsonb)
    on conflict (area_id, run_id, what, number) do update set look_at = excluded.look_at, about = excluded.about`
}

/** It is gone. */
export async function endLeaving(tx: AreaTx, rows: ReadonlyArray<Pick<LeavingRow, 'runId' | 'what' | 'number'>>): Promise<void> {
  await sqlOf(tx)`
    delete from leaving_results l using jsonb_to_recordset(${namesOf(rows)}::text::jsonb) as these (run text, what text, number int)
    where l.area_id = ${tx.area} and l.run_id = these.run and l.what = these.what and l.number = these.number`
}

/** These runs have nothing left that could leave: a deletion took all of it. */
export async function forgetLeaving(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from leaving_results where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}

export interface LeavingValues {
  /** The numbers of the events whose personal fields go, by run. */
  events: Readonly<Record<string, readonly number[]>>
  /** What stands in steps from now on. */
  steps: ReadonlyArray<{ run: string; key: string; attempt: number; input?: ValueColumns; output?: ValueColumns }>
  /** What stands in runs from now on. */
  values: ReadonlyArray<{ run: string; input?: ValueColumns; output?: ValueColumns }>
}

/** Takes these values out of runs that belong together. The names of the objects that nobody needs any more. Null: one of the runs is not over, or has to stay for a legal case. */
export async function letResultsLeave(tx: AreaTx, runIds: readonly string[], { events, steps, values }: LeavingValues): Promise<string[] | null> {
  // the actions before their runs, as in the ledger
  await sqlOf(tx)`select id from action_attempts where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)) order by id for update`
  const row = one(await sqlOf(tx)<{ gone: string | null }>`
    select to_jsonb(let_results_leave(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)), ${JSON.stringify(events)}::text::jsonb, ${JSON.stringify(steps)}::text::jsonb, ${JSON.stringify(values)}::text::jsonb))::text as gone`)
  return row!.gone === null ? null : (JSON.parse(row!.gone) as string[])
}

/** The question of these reads goes too, where it held something from an answer that left. */
export async function emptyQuestions(tx: AreaTx, observationIds: readonly string[]): Promise<void> {
  if (observationIds.length === 0) return
  await sqlOf(tx)`update observations set input = '{}' where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb)))`
}

/** Of these events of a run, those whose values left the record in this way. Of the others without values, the personal data was deleted. */
export async function eventsThatLeft(tx: AreaTx, runId: string, numbers: readonly number[]): Promise<Set<number>> {
  if (numbers.length === 0) return new Set()
  // the numbers of very many events lie in the object store: then the event itself says that there are some, and nothing else has taken values from it
  const rows = await sqlOf(tx)<{ number: number }>`
    select n::int as number from jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb) n
    where exists (select 1 from run_events e where e.area_id = ${tx.area} and e.run_id = ${runId} and e.type = 'results.left' and (e.details is null or e.details -> 'events' @> to_jsonb(n::int)))`
  return new Set(rows.map(({ number }) => number))
}

/** The steps of these runs whose result left the record, or a part of it: `<run> <key>`. */
export async function stepsThatLeft(tx: AreaTx, runIds: readonly string[]): Promise<Set<string>> {
  const rows = await sqlOf(tx)<{ run: string; key: string }>`
    select distinct run_id as run, key from run_steps where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and output_left_at is not null`
  return new Set(rows.map(({ run, key }) => `${run} ${key}`))
}
