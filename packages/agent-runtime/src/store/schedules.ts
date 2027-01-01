/** What an area says about its schedules, and what became of each of their starts (FLW-1, #2062). docs/agents/schedules.md */
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import { FINAL_RUN_STATES, type RunError, type RunState } from './runs.ts'
import { seriesBetweenTries } from './series.ts'
import { type RawTrigger, toTrigger, triggerColumns, type TriggerRow } from './triggers.ts'

/**
 * Every start of a workflow that the clock makes, also those that no active release has any more, as long as the area says something about them. Held until the
 * transaction ends. A run that begins meanwhile may name one: it does so before it writes for the area, and whoever changes schedules holds the area first.
 */
export async function holdSchedules(tx: AreaTx, by: { id: string } | { package: string } | 'all'): Promise<TriggerRow[]> {
  const { id = null, package: name = null } = by === 'all' ? {} : (by as { id?: string; package?: string })
  const rows = await sqlOf(tx)<RawTrigger>`
    select ${triggerColumns(tx)} from triggers t
    where t.area_id = ${tx.area} and t.kind = 'schedule' and (${id}::text is null or t.id = ${id}) and (${name}::text is null or t.package = ${name}) and (t.gone_at is null or t.by_area is not null or t.id = ${id})
    order by t.id for no key update`
  return rows.map(toTrigger)
}

/** Those of the page: of the active releases, and those of the area whose workflow is gone. */
export async function listSchedules(tx: AreaTx, id?: string): Promise<TriggerRow[]> {
  const rows = await sqlOf(tx)<RawTrigger>`
    select ${triggerColumns(tx)} from triggers t
    where t.area_id = ${tx.area} and t.kind = 'schedule' and (t.gone_at is null or t.by_area is not null) and (${id ?? null}::text is null or t.id = ${id ?? null}) order by t.id`
  return rows.map(toTrigger)
}

/** The ids of those that the area says something about. */
export async function listAreaScheduleIds(tx: AreaTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`select id from triggers where area_id = ${tx.area} and kind = 'schedule' and by_area is not null`
  return rows.map(({ id }) => id)
}

/** Whether an active release has this workflow: each one has a start. */
export async function isWorkflowThere(tx: AreaTx, by: { package: string; workflow: string }): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ is: boolean }>`
    select exists (select 1 from triggers where area_id = ${tx.area} and package = ${by.package} and workflow = ${by.workflow} and gone_at is null and starts_with(id, package || '.' || workflow || '._') is false) as is`
  return row!.is
}

/** What the area says about a schedule, with the time that follows from it. Makes the row when there is none, for one of the area and for a release that comes later. */
export async function putAreaSchedule(tx: AreaTx, schedule: Pick<TriggerRow, 'id' | 'package' | 'workflow' | 'byArea' | 'nextAt' | 'goneAt' | 'callRelease'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into triggers (area_id, id, package, workflow, kind, settings, by_area, next_at, gone_at, release_id, created_at)
    values (${tx.area}, ${schedule.id}, ${schedule.package}, ${schedule.workflow}, 'schedule', '{}', ${schedule.byArea && JSON.stringify(schedule.byArea)}::text::jsonb, ${schedule.nextAt}, ${schedule.goneAt}, ${schedule.callRelease}, ${schedule.at})
    on conflict (area_id, id) do update set by_area = excluded.by_area, next_at = excluded.next_at, gone_at = excluded.gone_at, release_id = excluded.release_id`
}

/** `by`: a person or `key:<id>`. False: it is paused already, or there is none. */
export async function pauseSchedule(tx: AreaTx, triggerId: string, { by, at }: { by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update triggers set paused_at = ${at}, paused_by = ${by} where area_id = ${tx.area} and id = ${triggerId} and paused_at is null returning id`).length > 0
}

export async function goOnWithSchedule(tx: AreaTx, triggerId: string, nextAt: Date | null): Promise<boolean> {
  return (await sqlOf(tx)`update triggers set paused_at = null, paused_by = null, next_at = ${nextAt} where area_id = ${tx.area} and id = ${triggerId} and paused_at is not null returning id`).length > 0
}

// --- What became of each start ----------------------------------------------------------------------------------------------------------------

/** `joined`: the case had a run already. `left_out`: the last run was still at work. `missed`: nobody was there to start it in time. */
export type ScheduleOutcome = 'started' | 'joined' | 'left_out' | 'missed' | 'refused'

export interface ScheduleStartRow {
  id: string
  plannedAt: Date
  /** When it was decided. */
  at: Date
  outcome: ScheduleOutcome
  /** A word: `running` and `waits` of `left_out`, `late` and `too_many` of `missed`, and the reason of a refusal. */
  why: string | null
  /** Of `missed`: how many in a row. `plannedAt` is the last of them. */
  times: number
  runId: string | null
  /** Whoever pressed it. Null: the clock. */
  by: string | null
}

/** False: another program has written down already what became of this time. */
export async function addScheduleStart(tx: AreaTx, triggerId: string, start: ScheduleStartRow): Promise<boolean> {
  const { id, plannedAt, at, outcome, why, times, runId, by } = start
  return (await sqlOf(tx)`
    insert into schedule_starts (area_id, id, trigger_id, planned_at, at, outcome, why, times, run_id, by) values (${tx.area}, ${id}, ${triggerId}, ${plannedAt}, ${at}, ${outcome}, ${why}, ${times}, ${runId}, ${by})
    on conflict (area_id, trigger_id, planned_at) where by is null do nothing returning id`).length > 0
}

/** The run that the clock started for this time, when it did. */
export async function getScheduleStart(tx: AreaTx, triggerId: string, plannedAt: Date): Promise<Pick<ScheduleStartRow, 'outcome' | 'runId'> | null> {
  return one(await sqlOf(tx)<Pick<ScheduleStartRow, 'outcome' | 'runId'>>`
    select outcome, run_id as "runId" from schedule_starts where area_id = ${tx.area} and trigger_id = ${triggerId} and planned_at = ${plannedAt} and by is null`)
}

/** What a schedule has at work: whether one of its last runs is not over or will be tried again, and how many wait in its line. Those that people started by its button count too. */
export async function workOfSchedule(tx: AreaTx, triggerId: string): Promise<{ isRunning: boolean; waiting: number }> {
  const [row] = await sqlOf(tx)<{ isRunning: boolean; waiting: number }>`
    select exists (
        select 1 from (select run_id from starts where area_id = ${tx.area} and trigger_id = ${triggerId} and begun_at is not null order by begun_at desc limit 100) s
        join runs r on r.area_id = ${tx.area} and r.id = s.run_id where r.state <> all(array(select jsonb_array_elements_text(${JSON.stringify(FINAL_RUN_STATES)}::text::jsonb)))) or ${seriesBetweenTries(tx, triggerId)} > 0 as "isRunning",
      (select count(*)::int from starts where area_id = ${tx.area} and trigger_id = ${triggerId} and begun_at is null and given_at is null) as waiting`
  return row!
}

/** With the run that came of it, as it stands now. */
export interface ScheduleStartToSee extends ScheduleStartRow {
  run: { state: RunState; createdAt: Date; startedAt: Date | null; endedAt: Date | null; error: RunError | null; /** So many runs it has started itself, such as one for each entry of a list. */ made: number } | null
}

type RawStart = ScheduleStartRow & { state: RunState | null; createdAt: Date | null; startedAt: Date | null; endedAt: Date | null; error: string | null; made: number }
const toSee = ({ state, createdAt, startedAt, endedAt, error, made, ...start }: RawStart): ScheduleStartToSee => ({ ...start, run: state && { state, createdAt: createdAt!, startedAt, endedAt, error: error === null ? null : (JSON.parse(error) as RunError), made } })

/** The newest first, from the one after `after` on. */
export async function listScheduleStarts(tx: AreaTx, triggerId: string, { after, limit }: { after?: { plannedAt: Date; id: string }; limit?: number }): Promise<ScheduleStartToSee[]> {
  return (await sqlOf(tx)<RawStart>`
    select s.id, s.planned_at as "plannedAt", s.at, s.outcome, s.why, s.times, s.run_id as "runId", s.by, r.state, r.created_at as "createdAt", r.started_at as "startedAt", r.ended_at as "endedAt", r.error::text as error,
      (select count(distinct x.key)::int from run_steps x where x.area_id = r.area_id and x.run_id = r.id and x.kind = 'workflow') as made
    from schedule_starts s left join runs r on r.area_id = s.area_id and r.id = s.run_id
    where s.area_id = ${tx.area} and s.trigger_id = ${triggerId} and (${after?.plannedAt ?? null}::timestamptz is null or (s.planned_at, s.id) < (${after?.plannedAt ?? null}, ${after?.id ?? null}))
    order by s.planned_at desc, s.id desc limit ${pageSize(limit, 201)}`).map(toSee)
}

/** What became last of each schedule. */
export async function lastScheduleStarts(tx: AreaTx, triggerIds: readonly string[]): Promise<Map<string, ScheduleStartToSee>> {
  if (triggerIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<RawStart & { triggerId: string }>`
    select t.id as "triggerId", s.id, s.planned_at as "plannedAt", s.at, s.outcome, s.why, s.times, s.run_id as "runId", s.by, r.state, r.created_at as "createdAt", r.started_at as "startedAt", r.ended_at as "endedAt", r.error::text as error,
      (select count(distinct x.key)::int from run_steps x where x.area_id = r.area_id and x.run_id = r.id and x.kind = 'workflow') as made
    from jsonb_array_elements_text(${JSON.stringify(triggerIds)}::text::jsonb) as t (id)
    cross join lateral (select * from schedule_starts where area_id = ${tx.area} and trigger_id = t.id order by planned_at desc, id desc limit 1) s
    left join runs r on r.area_id = s.area_id and r.id = s.run_id`
  return new Map(all(rows).map(({ triggerId, ...row }) => [triggerId, toSee(row)]))
}

export async function deleteOldScheduleStarts(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from schedule_starts where area_id = ${tx.area} and at < ${before} returning id`).length
}
