/** A run that failed and the runs that try it again (STP-5, #2173): which tries there were, and what comes next. docs/agents/tries.md */
import type { JsonObject } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { FINAL_RUN_STATES, type RunError, type RunState } from './runs.ts'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'

/** `runs`: the last try works, or nobody has looked at its end yet. `waits`: the next one begins at `nextAt`. `asks`: a person has to go on. `over`: none comes any more. */
export type SeriesState = 'runs' | 'waits' | 'done' | 'over' | 'asks' | 'stopped'
/** `clock`: by itself. `now`: a person did not want to wait. `by_hand`: a person has repeated the run, and nothing goes on by itself after it. */
export type TryHow = 'clock' | 'now' | 'by_hand'

export interface SeriesRow {
  /** The first run. */
  id: string
  triggerId: string
  plannedAt: Date
  setting: JsonObject
  notAfter: Date | null
  state: SeriesState
  why: string | null
  /** Of the last try: 1 for the first run. */
  number: number
  runId: string
  nextAt: Date | null
  /** A person, or `key:<id>`. */
  by: string | null
  changedAt: Date
}

export interface TryEnd {
  failedAs: string | null
  code: string | null
  step: string | null
  system: string | null
  endedAt: Date
}
export interface NewTry {
  number: number
  runId: string
  plannedAt: Date
  beganAt: Date
  how: TryHow
  by: string | null
}
export interface TryRow extends NewTry, Omit<TryEnd, 'endedAt'> {
  endedAt: Date | null
  /** Of its run, now. */
  state: RunState
  startedAt: Date | null
  /** How it ended, also before anybody has looked at it. */
  error: RunError | null
  workflow: string
  releaseDigest: string
}
export interface SeriesToSee extends SeriesRow {
  tries: TryRow[]
}

type RawSeries = Omit<SeriesRow, 'setting'> & { setting: string }
const columns = (tx: AreaTx): SqlFragment => partOf(tx)`
  s.id, s.trigger_id as "triggerId", s.planned_at as "plannedAt", s.setting::text as setting, s.not_after as "notAfter", s.state, s.why, s.number, s.run_id as "runId", s.next_at as "nextAt", s.by, s.changed_at as "changedAt"`
const toSeries = <Row extends RawSeries>(row: Row) => ({ ...row, setting: JSON.parse(row.setting) as JsonObject })
const finalStates = (tx: AreaTx): SqlFragment => partOf(tx)`(select jsonb_array_elements_text(${JSON.stringify(FINAL_RUN_STATES)}::text::jsonb))`

/** With its first run, in the transaction that writes this one down. */
export async function addSeries(tx: AreaTx, { id, triggerId, plannedAt, setting, notAfter, at }: Pick<SeriesRow, 'id' | 'triggerId' | 'plannedAt' | 'setting' | 'notAfter'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into run_series (area_id, id, trigger_id, planned_at, setting, not_after, run_id, changed_at)
    values (${tx.area}, ${id}, ${triggerId}, ${plannedAt}, ${JSON.stringify(setting)}::text::jsonb, ${notAfter}, ${id}, ${at})`
  await addTry(tx, id, { number: 1, runId: id, plannedAt, beganAt: at, how: 'clock', by: null })
}

export async function addTry(tx: AreaTx, seriesId: string, { number, runId, plannedAt, beganAt, how, by }: NewTry): Promise<void> {
  await sqlOf(tx)`insert into run_tries (area_id, series_id, number, run_id, planned_at, began_at, how, by) values (${tx.area}, ${seriesId}, ${number}, ${runId}, ${plannedAt}, ${beganAt}, ${how}, ${by})`
}

/** How a try ended, for people and for the message of the end. */
export async function endTry(tx: AreaTx, seriesId: string, number: number, { failedAs, code, step, system, endedAt }: TryEnd): Promise<void> {
  await sqlOf(tx)`
    update run_tries set failed_as = ${failedAs}, code = ${code?.slice(0, 100) ?? null}, step = ${step}, system = ${system}, ended_at = ${endedAt} where area_id = ${tx.area} and series_id = ${seriesId} and number = ${number}`
}

/** What becomes of it now. */
export async function moveSeries(tx: AreaTx, id: string, { state, why = null, nextAt = null, by = null, at, next }: { state: SeriesState; why?: string | null; nextAt?: Date | null; by?: string | null; at: Date; next?: { number: number; runId: string } }): Promise<void> {
  await sqlOf(tx)`
    update run_series set state = ${state}, why = ${why}, next_at = ${nextAt}, by = ${by}, changed_at = ${at}, number = coalesce(${next?.number ?? null}::int, number), run_id = coalesce(${next?.runId ?? null}::text, run_id)
    where area_id = ${tx.area} and id = ${id}`
}

/** Whoever has it decides alone what comes next, until the end of the transaction. */
export async function holdSeries(tx: AreaTx, id: string): Promise<SeriesRow | null> {
  const row = one(await sqlOf(tx)<RawSeries>`select ${columns(tx)} from run_series s where s.area_id = ${tx.area} and s.id = ${id} for update`)
  return row && toSeries(row)
}

/** The series to which this run belongs, as its first run or as one of the tries. */
export async function findSeriesOf(tx: AreaTx, runId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`select series_id as id from run_tries where area_id = ${tx.area} and run_id = ${runId}`)?.id ?? null
}

/** Those whose last try has ended, and those whose next one is due: the ones that wait longest come first. */
export async function listSeriesToMove(tx: AreaTx, now: Date, limit: number): Promise<{ ended: string[]; due: string[] }> {
  const sql = sqlOf(tx)
  const ended = await sql<{ id: string }>`
    select s.id from run_series s join runs r on r.area_id = s.area_id and r.id = s.run_id where s.area_id = ${tx.area} and s.state = 'runs' and r.ended_at is not null order by r.ended_at, s.id limit ${pageSize(limit)}`
  const due = await sql<{ id: string }>`select id from run_series where area_id = ${tx.area} and state = 'waits' and next_at <= ${now} order by next_at, id limit ${pageSize(limit)}`
  return { ended: ended.map(({ id }) => id), due: due.map(({ id }) => id) }
}

/** The series of a start, the newest first, those of these first runs, or those that go on by themselves now (`open`). */
export async function listSeries(tx: AreaTx, which: { ids: readonly string[] } | { open: { triggerId: string }; limit?: number }): Promise<SeriesToSee[]> {
  if ('ids' in which && which.ids.length === 0) return []
  const part = partOf(tx)
  type Raw = RawSeries & { tries: string }
  type RawTry = Omit<TryRow, 'plannedAt' | 'beganAt' | 'endedAt' | 'startedAt'> & Record<'plannedAt' | 'beganAt', string> & Record<'endedAt' | 'startedAt', string | null>
  const rows = await sqlOf(tx)<Raw>`
    select ${columns(tx)}, (
      select json_agg(json_build_object('number', t.number, 'runId', t.run_id, 'plannedAt', t.planned_at, 'beganAt', t.began_at, 'how', t.how, 'by', t.by, 'failedAs', t.failed_as, 'code', t.code, 'step', t.step, 'system', t.system,
        'endedAt', r.ended_at, 'startedAt', r.started_at, 'state', r.state, 'error', r.error,
        'workflow', r.workflow, 'releaseDigest', l.digest) order by t.number)
      from run_tries t join runs r on r.area_id = t.area_id and r.id = t.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id where t.area_id = s.area_id and t.series_id = s.id)::text as tries
    from run_series s where s.area_id = ${tx.area} and ${'ids' in which
      ? part`s.id = any(array(select jsonb_array_elements_text(${JSON.stringify(which.ids)}::text::jsonb)))`
      : part`s.trigger_id = ${which.open.triggerId} and s.state in ('runs', 'waits') and s.number + (s.state = 'waits')::int > 1`}
    order by s.planned_at desc, s.id desc limit ${'ids' in which ? null : pageSize(which.limit)}`
  const time = (value: string | null): Date | null => (value === null ? null : new Date(value))
  return rows.map(({ tries, ...row }) => ({
    ...toSeries(row), tries: (JSON.parse(tries) as RawTry[]).map((one) => ({ ...one, plannedAt: new Date(one.plannedAt), beganAt: new Date(one.beganAt), endedAt: time(one.endedAt), startedAt: time(one.startedAt) })),
  }))
}

/** A step that failed by itself, with the workflow and the release that have it. `step` null: the run failed at none. */
export interface FailedPlace {
  state: RunState
  code: string | null
  step: string | null
  workflow: string
  releaseDigest: string
}

/** Where a run failed: in itself, or in the runs that a step of it has started, and so on down to what failed by itself. */
export interface RunFailure {
  /** The step of the outermost run. */
  step: string | null
  /** At least one. More when several items of a list failed. */
  places: FailedPlace[]
}

type FailedRun = FailedPlace & { id: string }
/** What failed inside of a step stands in its own run, or in the items of its list. */
const OF_A_RUN: ReadonlySet<string | null> = new Set(['run_failed', 'run_overdue'])
const OF_ITEMS = 'items_failed'
/** Of a long list these say enough. */
const MOST_ITEMS = 100
const MOST_LEVELS = 20

export async function getRunFailure(tx: AreaTx, runId: string): Promise<RunFailure | null> {
  const run = await failedRun(tx, partOf(tx)`r.id = ${runId}`)
  return run && { step: run.step, places: (await placesOf(tx, run, 1)).map(({ id: _, ...place }) => place) }
}

const failedRun = async (tx: AreaTx, which: SqlFragment): Promise<FailedRun | null> =>
  one(await sqlOf(tx)<FailedRun>`
    select r.id, r.state, r.error ->> 'code' as code, r.error ->> 'step' as step, r.workflow, l.digest as "releaseDigest"
    from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.area_id = ${tx.area} and ${which} order by r.ended_at desc nulls last, r.id desc limit 1`) ?? null

async function placesOf(tx: AreaTx, at: FailedRun, level: number): Promise<FailedRun[]> {
  if (at.step === null || level > MOST_LEVELS) return [at]
  if (OF_A_RUN.has(at.code)) {
    const inner = await failedRun(tx, partOf(tx)`r.parent_run_id = ${at.id} and r.parent_step = ${at.step} and r.state in ('failed', 'overdue')`)
    return inner ? placesOf(tx, inner, level + 1) : [at]
  }
  if (at.code !== OF_ITEMS) return [at]
  const places: FailedRun[] = []
  for (const item of await failedItems(tx, at.id, at.step)) places.push(...(await placesOf(tx, { ...at, ...item }, level + 1)))
  return places.length === 0 ? [at] : places
}

/** Each item that failed, with the step at which it did. A list that is too long to stand in the row says it by its steps, also by one that was allowed to fail. */
async function failedItems(tx: AreaTx, runId: string, step: string): Promise<Array<Pick<FailedPlace, 'step' | 'code'>>> {
  return all(await sqlOf(tx)<{ step: string; code: string | null }>`
    with list as (select output, started_at from run_steps where area_id = ${tx.area} and run_id = ${runId} and key = ${step} order by attempt desc limit 1),
    told as (
      select i.item ->> 'step' as step, i.item -> 'problem' ->> 'code' as code, i.at from list cross join lateral jsonb_array_elements(case jsonb_typeof(list.output) when 'array' then list.output else '[]' end) with ordinality i (item, at)
      where i.item ->> 'result' = 'failed'
    ), those as (
      select step, code, at from told
      union all select s.key, s.error ->> 'code', 0 from run_steps s cross join list where not exists (select 1 from told) and s.area_id = ${tx.area} and s.run_id = ${runId} and s.state = 'failed' and s.key <> ${step}
        and s.started_at >= list.started_at and s.error ->> 'code' <> ${OF_ITEMS} and not exists (select 1 from run_steps n where n.area_id = s.area_id and n.run_id = s.run_id and n.key = s.key and n.attempt > s.attempt)
    ) select step, code from those where step is not null order by at, step limit ${MOST_ITEMS}`)
}

/** What these runs have changed outside, each piece of work once, as it stands since its last call. What was taken back counts no more. */
export async function countDoneOutside(tx: AreaTx, runIds: readonly string[]): Promise<{ done: number; unknown: number; open: number }> {
  const [row] = await sqlOf(tx)<{ done: number; unknown: number; open: number }>`
    with those as (
      select a.id, a.action, a.key, a.state, a.undoes, a.claimed_at from action_attempts a where a.area_id = ${tx.area} and a.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
    ), last as (
      select distinct on (action, key, undoes) id, state, undoes from those order by action, key, undoes, claimed_at desc, id desc
    ) select (count(*) filter (where l.state = 'done' and l.undoes is null and not exists (select 1 from action_attempts u where u.area_id = ${tx.area} and u.undoes = l.id and u.state = 'done')))::int as done,
      (count(*) filter (where l.state = 'unknown'))::int as unknown, (count(*) filter (where l.state in ('claimed', 'sent')))::int as open from last l`
  return row!
}

/** What somebody has to hear of: series that went well at no try, and each try that failed where the operators want that. */
export interface TriesToTell extends Pick<SeriesRow, 'plannedAt' | 'state' | 'why' | 'nextAt'> {
  /** The first run. */
  run: string
  /** Of one that is tried again: which try it is. Null: it is about all of them. */
  of: number | null
  title: string
  isSchedule: boolean
  tries: Array<Pick<TryRow, 'number' | 'failedAs' | 'step' | 'system'> & { at: Date }>
  at: Date
}

export async function listTriesToTell(tx: AreaTx, since: Date): Promise<TriesToTell[]> {
  type Raw = Omit<TriesToTell, 'tries'> & { tries: string }
  const rows = all(await sqlOf(tx)<Raw>`
    with those as (
      select s.id, null::int as of, s.changed_at as at from run_series s where s.area_id = ${tx.area} and s.state in ('over', 'asks') and s.why <> 'by_hand' and s.changed_at > ${since}
        -- a schedule that calls a web address every few minutes says it once, whatever the number of its calls (listCallsWrong)
        and not starts_with(s.trigger_id, 'call._')
      union all
      select s.id, t.number, t.ended_at from run_series s join run_tries t on t.area_id = s.area_id and t.series_id = s.id
      where s.area_id = ${tx.area} and s.setting ->> 'tellsEach' = 'true' and t.failed_as is not null and t.failed_as <> 'canceled' and t.ended_at > ${since} and (t.number < s.number or s.state = 'waits')
    )
    select s.id as run, o.of, s.planned_at as "plannedAt", s.state, s.why, case when o.of = s.number then s.next_at end as "nextAt", r.started_by_kind = 'schedule' as "isSchedule", o.at,
      coalesce(g.by_area ->> 'title', g.settings ->> 'title', s.setting ->> 'called', r.package || '.' || r.workflow) as title, (
        select json_agg(json_build_object('number', t.number, 'at', coalesce(w.started_at, t.began_at), 'failedAs', t.failed_as, 'step', t.step, 'system', t.system) order by t.number)
        from run_tries t join runs w on w.area_id = t.area_id and w.id = t.run_id where t.area_id = s.area_id and t.series_id = s.id and (o.of is null or t.number = o.of))::text as tries
    from those o join run_series s on s.area_id = ${tx.area} and s.id = o.id join runs r on r.area_id = s.area_id and r.id = s.id join triggers g on g.area_id = s.area_id and g.id = s.trigger_id
    order by o.at, s.id, o.of limit 200`)
  return rows.map((row) => ({ ...row, tries: (JSON.parse(row.tries) as Array<TriesToTell['tries'][number] & { at: string }>).map((one) => ({ ...one, at: new Date(one.at) })) }))
}

/** Those that were over before, with their tries. The runs stay. */
export async function deleteOldSeries(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from run_series where area_id = ${tx.area} and state not in ('runs', 'waits') and changed_at < ${before} returning id`).length
}

/** For a query with the trigger of a start: its series that are not over, and whose last try works no more. Their place in the line stays theirs until the next try begins. */
export const seriesBetweenTries = (tx: AreaTx, triggerId: string): SqlFragment => partOf(tx)`(
  select count(*)::int from run_series q join runs z on z.area_id = q.area_id and z.id = q.run_id
  where q.area_id = ${tx.area} and q.trigger_id = ${triggerId} and q.state in ('runs', 'waits') and z.state in ${finalStates(tx)})`

/** For a query over runs `r`: it failed, and that counts for no alert, because it is tried again, or was. Not when the operators want to hear of each try. */
export const isTriedAgain = (tx: AreaTx): SqlFragment => partOf(tx)`exists (
  select 1 from run_tries t join run_series q on q.area_id = t.area_id and q.id = t.series_id
  where t.area_id = r.area_id and t.run_id = r.id and q.setting ->> 'tellsEach' is distinct from 'true' and (q.run_id <> r.id or q.state in ('runs', 'waits')))`
