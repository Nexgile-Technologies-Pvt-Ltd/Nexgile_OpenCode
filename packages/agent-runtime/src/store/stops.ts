/**
 * The stop switches (RTM-10), and the runs that wait at them. A stop of the whole Runtime is set in `admin.ts` and seen in every area.
 */
import type { Json } from '../contracts/json.ts'
import type { Stop } from '../contracts/stops.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'

export interface StopRow {
  id: string
  covers: Stop['covers']
  /** The id of the run, agent, workflow, release, tool, connection or model; empty for the area and the whole Runtime. */
  target: string
  form: Stop['form']
  /** Of a model or a connection: the reserve model may answer in its place. */
  allowsReserve: boolean
  reason: string
  /** The id of a person, or `key:<id>` of an access key, or `server:<name>` of whoever used the command on the server. */
  setBy: string
  setAt: Date
  remindedAt: Date | null
  endedBy: string | null
  endedAt: Date | null
  endReason: string | null
  /** When it ends by itself. Null: a person takes it away. */
  until: Date | null
  /** The plan that it comes from. It can be gone. */
  plannedId: string | null
}

export type NewStop = { id: string; form: Stop['form']; allowsReserve?: boolean; reason: string; by: string; at: Date; until?: Date | null; /** Which plan, and the beginning that it said. */ planned?: { id: string; from: Date } } & ({ covers: Exclude<Stop['covers'], 'area' | 'runtime'>; target: string } | { covers: 'area' })

/** Whoever sets a stop in this area at the same moment waits for the end of this transaction, so that a double click is one stop. */
export async function lockStops(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`stops:${tx.area}`}, 0))`
}

/** False: of this time of the plan there was one already, whether it holds or not. */
export async function addStop(tx: AreaTx, stop: NewStop): Promise<boolean> {
  const { planned } = stop
  const rows = await sqlOf(tx)`
    insert into stops (id, area_id, covers, target, form, allows_reserve, reason, set_by, set_at, until, planned_id, planned_from)
    values (${stop.id}, ${tx.area}, ${stop.covers}, ${stop.covers === 'area' ? '' : stop.target}, ${stop.form}, ${stop.allowsReserve ?? false}, ${stop.reason}, ${stop.by}, ${stop.at}, ${stop.until ?? null},
      ${planned?.id ?? null}, ${planned?.from ?? null})
    on conflict (area_id, planned_id, planned_from) where planned_id is not null do nothing returning id`
  return rows.length > 0
}

/** Every stop that holds now for this area, those of the whole Runtime too, the oldest first. The question before each action: one read of an index. */
export async function listOpenStops(tx: AreaTx): Promise<StopRow[]> {
  return all(await sqlOf(tx)<StopRow>`
    select id, covers, target, form, allows_reserve as "allowsReserve", reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason", until, planned_id as "plannedId"
    from stops where ended_at is null and (area_id = ${tx.area} or area_id is null) order by set_at, id`)
}

/** A stop of the area or of the whole Runtime, whether it holds or not. */
export async function getStop(tx: AreaTx, stopId: string): Promise<StopRow | null> {
  return one(await sqlOf(tx)<StopRow>`
    select id, covers, target, form, allows_reserve as "allowsReserve", reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason", until, planned_id as "plannedId"
    from stops where id = ${stopId} and (area_id = ${tx.area} or area_id is null)`)
}

/** The stops of one release since then that are over, the one that ended last first. */
export async function listEndedStopsOfRelease(tx: AreaTx, releaseId: string, since: Date): Promise<StopRow[]> {
  return all(await sqlOf(tx)<StopRow>`
    select id, covers, target, form, allows_reserve as "allowsReserve", reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason", until, planned_id as "plannedId"
    from stops where area_id = ${tx.area} and covers = 'release' and target = ${releaseId} and set_at >= ${since} and ended_at is not null order by ended_at desc, id desc`)
}

/** Ends one stop of the area. Another one that covers the same stays. */
export async function endStop(tx: AreaTx, stopId: string, end: { by: string; reason: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update stops set ended_by = ${end.by}, end_reason = ${end.reason}, ended_at = ${end.at} where area_id = ${tx.area} and id = ${stopId} and ended_at is null returning id`).length > 0
}

/** Another end, or null for none. False: it is over. */
export async function putStopUntil(tx: AreaTx, stopId: string, until: Date | null): Promise<boolean> {
  return (await sqlOf(tx)`update stops set until = ${until} where area_id = ${tx.area} and id = ${stopId} and ended_at is null returning id`).length > 0
}

export async function remindStop(tx: AreaTx, stopId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update stops set reminded_at = ${at} where area_id = ${tx.area} and id = ${stopId} and ended_at is null and reminded_at is null returning id`).length > 0
}

// ---------------------------------------------------------------------------------------------------------------------
// Runs that a stop covers

/** A run, the one whose step started it, and so on outwards. A stop of an outer one covers the inner ones. */
export async function listRunsAround(tx: AreaTx, runId: string): Promise<Array<{ runId: string; workflow: string; releaseId: string; askedBy: string[]; createdAt: Date }>> {
  return all(await sqlOf(tx)<{ runId: string; workflow: string; releaseId: string; askedBy: string[]; createdAt: Date }>`
    with recursive around as (
      select id, workflow, release_id, parent_run_id, asked_by, created_at, 1 as level from runs where area_id = ${tx.area} and id = ${runId}
      union all
      select r.id, r.workflow, r.release_id, r.parent_run_id, r.asked_by, r.created_at, a.level + 1 from runs r join around a on r.area_id = ${tx.area} and r.id = a.parent_run_id where a.level < 100
    )
    select id as "runId", workflow, release_id as "releaseId", coalesce(asked_by, '[]'::jsonb) as "askedBy", created_at as "createdAt" from around order by level`)
}

export interface CoveredRun {
  runId: string
  parentRunId: string | null
}

/**
 * Open runs that a stop covers: those of the run, the workflow, the release or the area, and for an agent those that have come to it and wait. Without the
 * inner runs of one that is here too, because they end with it. `after` is the last one of the page before.
 */
export async function listCoveredRuns(tx: AreaTx, stop: Pick<StopRow, 'id' | 'covers' | 'target'>, page: { after?: string; limit?: number } = {}): Promise<CoveredRun[]> {
  const { covers, target } = stop
  return all(await sqlOf(tx)<CoveredRun>`
    select id as "runId", parent_run_id as "parentRunId" from runs r
    where area_id = ${tx.area} and ended_at is null and id > ${page.after ?? ''}
      and case ${covers}
        when 'run' then id = ${target}
        when 'workflow' then workflow = ${target}
        when 'release' then release_id = ${target}
        when 'area' then true
        when 'runtime' then true
        else exists (select 1 from stopped_runs w where w.area_id = r.area_id and w.run_id = r.id and w.stop_id = ${stop.id})
      end
      and not exists (select 1 from runs p where p.area_id = r.area_id and p.id = r.parent_run_id and p.ended_at is null
        and (${covers} in ('area', 'runtime') or (${covers} = 'workflow' and p.workflow = ${target}) or (${covers} = 'release' and p.release_id = ${target})))
    order by id limit ${pageSize(page.limit)}`)
}

/** How many open runs a stop covers, and how many wait at it. */
export async function countStoppedRuns(tx: AreaTx, stop: Pick<StopRow, 'id' | 'covers' | 'target'>): Promise<{ open: number | null; waiting: number }> {
  const { covers, target } = stop
  const [row] = await sqlOf(tx)<{ open: number | null; waiting: number }>`
    select case when ${covers} in ('run', 'workflow', 'release', 'area', 'runtime') then
        (select count(*)::int from runs where area_id = ${tx.area} and ended_at is null
          and case ${covers} when 'run' then id = ${target} when 'workflow' then workflow = ${target} when 'release' then release_id = ${target} else true end)
      end as open,
      (select count(distinct run_id)::int from stopped_runs where area_id = ${tx.area} and stop_id = ${stop.id}) as waiting`
  return row!
}

export interface StoppedPlace {
  runId: string
  /** The key of the step, or of the part of it, that wants to begin. */
  step: string
  stopId: string
}

/** A run waits at a stop. Again at the same place: the other stop counts. */
export async function putStoppedRun(tx: AreaTx, wait: StoppedPlace & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into stopped_runs (area_id, run_id, step, stop_id, since) values (${tx.area}, ${wait.runId}, ${wait.step}, ${wait.stopId}, ${wait.at})
    on conflict (area_id, run_id, step) do update set stop_id = excluded.stop_id, told_at = null, since = excluded.since where stopped_runs.stop_id <> excluded.stop_id`
}

/** The stop at which a run waits at this place, or null. */
export async function getStoppedRun(tx: AreaTx, runId: string, step: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ stopId: string }>`select stop_id as "stopId" from stopped_runs where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`)?.stopId ?? null
}

/** The run waits no longer: not in this step nor in a part of it, or without `step` nowhere. */
export async function deleteStoppedRuns(tx: AreaTx, runId: string, step?: string): Promise<void> {
  await sqlOf(tx)`
    delete from stopped_runs where area_id = ${tx.area} and run_id = ${runId}
      and (${step ?? null}::text is null or step = ${step ?? null} or starts_with(step, ${step ?? ''} || '/'))`
}

/** Runs that wait at a stop that is over, and have not heard it. Without those of a stop that still holds what began with an older release: `../stops/moves.ts` looks at each of them. */
export async function listUntoldRuns(tx: AreaTx, page: { after?: StoppedPlace; limit?: number } = {}): Promise<StoppedPlace[]> {
  const { runId = '', step = '' } = page.after ?? {}
  return all(await sqlOf(tx)<StoppedPlace>`
    select w.run_id as "runId", w.step, w.stop_id as "stopId" from stopped_runs w join stops s on s.id = w.stop_id
    where w.area_id = ${tx.area} and w.told_at is null and s.ended_at is not null and s.old_releases is null and (w.run_id, w.step) > (${runId}, ${step})
    order by w.run_id, w.step limit ${pageSize(page.limit)}`)
}

export async function markToldRun(tx: AreaTx, { runId, step, stopId }: StoppedPlace, at: Date): Promise<void> {
  await sqlOf(tx)`update stopped_runs set told_at = ${at} where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and stop_id = ${stopId} and told_at is null`
}

/**
 * Stops that hold although nothing is left that they could stop: the one run is over, or every run of a release that was taken back, or
 * the release is deleted. A release that is trusted gets new runs, so its stop stays.
 */
export async function listIdleStops(tx: AreaTx): Promise<Array<Pick<StopRow, 'id' | 'covers' | 'target'>>> {
  return all(await sqlOf(tx)<Pick<StopRow, 'id' | 'covers' | 'target'>>`
    select id, covers, target from stops s
    where area_id = ${tx.area} and ended_at is null and case covers
      when 'run' then exists (select 1 from runs r where r.area_id = s.area_id and r.id = s.target and r.ended_at is not null)
      when 'release' then not exists (select 1 from releases v where v.area_id = s.area_id and v.id = s.target and v.state <> 'revoked')
        and not exists (select 1 from runs r where r.area_id = s.area_id and r.release_id = s.target and r.ended_at is null)
      else false
    end
    order by set_at, id`)
}

// ---------------------------------------------------------------------------------------------------------------------
// Pauses that are planned

export interface PlannedPauseRow {
  id: string
  covers: 'workflow' | 'agent' | 'tool' | 'connection' | 'model' | 'area'
  /** As `StopRow.target`. */
  target: string
  allowsReserve: boolean
  reason: string
  /** When it holds, as the part that plans it has written it. */
  times: Json
  /** The one of the area when `nextAt` was worked out. */
  timeZone: string
  /** When it begins or ends next. */
  nextAt: Date
  setBy: string
  setAt: Date
}

type RawPlannedPause = Omit<PlannedPauseRow, 'times'> & { times: string }
const plannedPause = ({ times, ...row }: RawPlannedPause): PlannedPauseRow => ({ ...row, times: JSON.parse(times) as Json })

export async function addPlannedPause(tx: AreaTx, plan: PlannedPauseRow): Promise<void> {
  await sqlOf(tx)`
    insert into planned_pauses (area_id, id, covers, target, allows_reserve, reason, times, time_zone, next_at, set_by, set_at)
    values (${tx.area}, ${plan.id}, ${plan.covers}, ${plan.target}, ${plan.allowsReserve}, ${plan.reason}, ${saveableJson(plan.times)}::text::jsonb, ${plan.timeZone}, ${plan.nextAt}, ${plan.setBy}, ${plan.setAt})`
}

/** The one that begins or ends first comes first. */
export async function listPlannedPauses(tx: AreaTx): Promise<PlannedPauseRow[]> {
  return all(await sqlOf(tx)<RawPlannedPause>`
    select id, covers, target, allows_reserve as "allowsReserve", reason, times::text as times, time_zone as "timeZone", next_at as "nextAt", set_by as "setBy", set_at as "setAt"
    from planned_pauses where area_id = ${tx.area} order by next_at, id`).map(plannedPause)
}

/** When to look at it next, by the clock of this time zone. */
export async function movePlannedPause(tx: AreaTx, id: string, { timeZone, nextAt }: Pick<PlannedPauseRow, 'timeZone' | 'nextAt'>): Promise<void> {
  await sqlOf(tx)`update planned_pauses set time_zone = ${timeZone}, next_at = ${nextAt} where area_id = ${tx.area} and id = ${id}`
}

export async function deletePlannedPause(tx: AreaTx, id: string): Promise<PlannedPauseRow | null> {
  const row = one(await sqlOf(tx)<RawPlannedPause>`
    delete from planned_pauses where area_id = ${tx.area} and id = ${id}
    returning id, covers, target, allows_reserve as "allowsReserve", reason, times::text as times, time_zone as "timeZone", next_at as "nextAt", set_by as "setBy", set_at as "setAt"`)
  return row && plannedPause(row)
}
