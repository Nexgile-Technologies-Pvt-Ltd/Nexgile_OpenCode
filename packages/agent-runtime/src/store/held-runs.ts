/**
 * The cases that wait at a stop, or that ended there because their time was over, and what a person has said about each of them (`../stops/moves.ts`). A case is the
 * outermost run: when a step of it has started the run that waits, both are one line here.
 */
import { isBetween } from './goes-on.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { countOldTalks } from './moving-talks.ts'
import { SETTLED } from './run-left.ts'
import type { StopRow } from './stops.ts'

/** A stop that holds something: an open one, or one that was taken away for the release of today and still holds what began with an older one. */
export interface HoldingStop extends StopRow {
  /** Null: the stop is open and holds everything that it covers. */
  oldReleases: string[] | null
}

/** Every stop of which a run has to ask, the oldest first: one read of two small indexes. */
export async function listHoldingStops(tx: AreaTx): Promise<HoldingStop[]> {
  return all(await sqlOf(tx)<HoldingStop>`
    select id, covers, target, form, allows_reserve as "allowsReserve", reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason",
      until, planned_id as "plannedId", old_releases as "oldReleases"
    from stops where (ended_at is null and (area_id = ${tx.area} or area_id is null)) or (old_releases is not null and area_id = ${tx.area}) order by set_at, id`)
}

/** Of these stops, those that let one of these runs pass: somebody has let its case go first. */
export async function listPassedStops(tx: AreaTx, stopIds: readonly string[], runIds: readonly string[]): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`
    select distinct stop_id as id from held_runs where area_id = ${tx.area} and passes and release = 'same' and stop_id = any(${[...stopIds]}) and run_id = any(${[...runIds]})`).map(({ id }) => id)
}

/**
 * Taken away for the release of today. From now on the stop holds only what began before with a release that is not the active one of its package. Without such a run,
 * it is a stop that was taken away as any other.
 */
export async function keepForOldReleases(tx: AreaTx, stopId: string): Promise<string[]> {
  const [row] = await sqlOf(tx)<{ old: string[] | null }>`
    update stops s set old_releases = (
      select array_agg(distinct r.release_id) from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join active_releases a on a.area_id = r.area_id and a.package = r.package
      where r.area_id = ${tx.area} and r.ended_at is null and r.parent_run_id is null and not c.is_try and a.release_id <> r.release_id
    ) where s.area_id = ${tx.area} and s.id = ${stopId} and s.ended_at is not null returning old_releases as old`
  return row?.old ?? []
}

/** Nothing is open any more that began before the end of such a stop with an older release: it is over for good. */
export async function endOldStops(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    update stops s set old_releases = null where s.area_id = ${tx.area} and s.old_releases is not null
      and not exists (select 1 from runs r where r.area_id = s.area_id and r.ended_at is null and r.parent_run_id is null and r.release_id = any(s.old_releases) and r.created_at < s.ended_at)
      and not exists (select 1 from held_runs h join runs r on r.area_id = h.area_id and r.id = h.run_id where h.area_id = s.area_id and h.stop_id = s.id and (h.next_at is not null or ${isBetween(tx)}))`
}

/** A case that waits at a stop. */
export interface HeldCase {
  runId: string
  /** The run that waits, and the key of the step or of the part of it: the case itself, or a run that a step of it has started. */
  waits: { runId: string; step: string }
  since: Date
  createdAt: Date
  deadlineAt: Date | null
  releaseId: string
  version: string
  /** Another release is the active one of its package now. */
  isOld: boolean
  /** Of a conversation: it is a message of somebody, and no case that a person here looks after. */
  isTalk: boolean
  /** Its run has ended for a new one, which is not there yet, such as until there is budget again. */
  isBetween: boolean
}

/** The cases that wait at this stop now, the oldest first. */
export async function listHeldCases(tx: AreaTx, stopId: string, page: { after?: { at: Date; runId: string }; limit?: number; runs?: readonly string[] } = {}): Promise<HeldCase[]> {
  const { after } = page
  return all(await sqlOf(tx)<Omit<HeldCase, 'waits'> & { waitsIn: string; step: string }>`
    with recursive up as (
      select w.run_id as place, w.step, w.since, r.id, r.parent_run_id, 1 as level from stopped_runs w join runs r on r.area_id = w.area_id and r.id = w.run_id where w.area_id = ${tx.area} and w.stop_id = ${stopId} and w.told_at is null
      union all
      select u.place, u.step, u.since, p.id, p.parent_run_id, u.level + 1 from up u join runs p on p.area_id = ${tx.area} and p.id = u.parent_run_id where u.level < 100
    ), held as (
      (select distinct on (id) id, place, step, since from up where parent_run_id is null order by id, since, place, step)
      union all
      select r.id, r.id, '', r.ended_at from held_runs o join runs r on r.area_id = o.area_id and r.id = o.run_id where o.area_id = ${tx.area} and o.stop_id = ${stopId} and o.done_at is null and ${isBetween(tx)}
    )
    select r.id as "runId", h.place as "waitsIn", h.step, h.since, r.created_at as "createdAt", case when r.ended_at is null then r.deadline_at end as "deadlineAt", r.release_id as "releaseId", l.version, coalesce(a.release_id <> r.release_id, false) as "isOld",
      r.workflow like 'chat:%' as "isTalk", r.ended_at is not null as "isBetween"
    from held h join runs r on r.area_id = ${tx.area} and r.id = h.id join releases l on l.area_id = r.area_id and l.id = r.release_id left join active_releases a on a.area_id = r.area_id and a.package = r.package
    where (r.ended_at is null or h.step = '') and (${page.runs === undefined} or r.id = any(${[...(page.runs ?? [])]})) and (${after === undefined} or (r.created_at, r.id) > (${after?.at ?? null}::timestamptz, ${after?.runId ?? null}::text))
    order by r.created_at, r.id limit ${pageSize(page.limit, 10_001)}`).map(({ waitsIn, step, ...row }) => ({ ...row, waits: { runId: waitsIn, step } }))
}

/** A case whose time was over while it waited at a stop. Nobody has let it begin again. */
export interface LateCase {
  runId: string
  createdAt: Date
  endedAt: Date
  releaseId: string
  version: string
  /** Another release is the active one of its package now. */
  isOld: boolean
  /** The step at which it stood. Null: it had not come to one. */
  step: string | null
}

/** The workflows of which a case has come to this stop: what stands in line behind such a case waits for the stop too. From the records, because nothing else knows it of a case that is over. */
function metBefore(tx: AreaTx, stop: Pick<StopRow, 'id' | 'setAt'>) {
  return partOf(tx)`
    with recursive up as (
      select r.package, r.workflow, r.parent_run_id, 1 as level from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id
      where e.area_id = ${tx.area} and e.type = 'run.stopped' and e.at >= ${stop.setAt} and e.key = ${`run.stopped:${stop.id}`}
      union
      select p.package, p.workflow, p.parent_run_id, u.level + 1 from up u join runs p on p.area_id = ${tx.area} and p.id = u.parent_run_id where u.level < 100
    ) select package, workflow from up where parent_run_id is null`
}

/** How many stand in line behind those that wait at the stop, because their start lets in only some at once, and when the time of the first one is over. */
async function countLine(tx: AreaTx, stop: Pick<StopRow, 'id' | 'setAt'>): Promise<{ runs: number; firstEndsAt: Date | null }> {
  return one(await sqlOf(tx)<{ runs: number; firstEndsAt: Date | null }>`
    select count(*)::int as runs, min(r.deadline_at) as "firstEndsAt" from runs r
    where r.area_id = ${tx.area} and r.ended_at is null and r.state = 'queued' and r.parent_run_id is null and not r.is_test and (r.package, r.workflow) in (${metBefore(tx, stop)})`)!
}

/** The last one that ended first. Also what stood in line behind the stop until its time was over: it began, if at all, only to end at once. */
export async function listLateCases(tx: AreaTx, stop: Pick<StopRow, 'id' | 'setAt' | 'endedAt'>, page: { after?: { at: Date; runId: string }; limit?: number; runs?: readonly string[] } = {}): Promise<LateCase[]> {
  const { after } = page
  return all(await sqlOf(tx)<LateCase>`
    select r.id as "runId", r.created_at as "createdAt", r.ended_at as "endedAt", r.release_id as "releaseId", l.version, coalesce(a.release_id <> r.release_id, false) as "isOld", r.error ->> 'step' as step
    from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id left join active_releases a on a.area_id = r.area_id and a.package = r.package join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.area_id = ${tx.area} and r.state = 'overdue' and r.parent_run_id is null and r.ended_at >= ${stop.setAt} and not c.is_try and r.workflow not like 'chat:%'
      and (r.started_at < r.deadline_at or ${stop.endedAt === null} or r.created_at < ${stop.endedAt}::timestamptz)
      and (${page.runs === undefined} or r.id = any(${[...(page.runs ?? [])]})) and (${after === undefined} or (r.ended_at, r.id) < (${after?.at ?? null}::timestamptz, ${after?.runId ?? null}::text))
      and not exists (select 1 from runs x where x.area_id = r.area_id and x.repeats_run_id = r.id)
      and not exists (select 1 from run_events s where s.area_id = r.area_id and s.run_id = r.id and s.key = ${SETTLED})
      and case when r.started_at is null or r.started_at >= r.deadline_at then (r.package, r.workflow) in (${metBefore(tx, stop)}) else exists (
        with recursive down as (select r.id union all select i.id from runs i join down d on i.area_id = r.area_id and i.parent_run_id = d.id)
        select 1 from down d join run_events e on e.area_id = r.area_id and e.run_id = d.id and e.key = ${`run.stopped:${stop.id}`}
        where not exists (select 1 from run_events f where f.area_id = r.area_id and f.run_id = d.id and f.key = ${`run.continued:${stop.id}`})
      ) end
    order by r.ended_at desc, r.id desc limit ${pageSize(page.limit, 10_001)}`)
}

/** What was said about a case at a stop, and how far it is. */
export interface SaidOfCase {
  stopId: string
  runId: string
  /** `today`: it goes on with the release that new runs take. */
  release: 'same' | 'today'
  passes: boolean
  by: string
  reason: string
  askedAt: Date
  nextAt: Date | null
  doneAt: Date | null
  asRunId: string | null
  problem: string | null
  problemStep: string | null
}

/** Somebody has said how these cases go on. One that is on its way already stays as it is. Gives those that were written. */
export async function putHeldRuns(tx: AreaTx, stopId: string, runIds: readonly string[], said: Pick<SaidOfCase, 'release' | 'passes' | 'by' | 'reason'> & { at: Date }): Promise<string[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<{ id: string }>`
    insert into held_runs (area_id, stop_id, run_id, release, passes, by_id, reason, asked_at, next_at)
    select ${tx.area}, ${stopId}, r.id, ${said.release}, ${said.passes}, ${said.by}, ${said.reason}, ${said.at}, ${said.at} from runs r where r.area_id = ${tx.area} and r.id = any(${[...runIds]}) order by r.id
    on conflict (area_id, stop_id, run_id) do update set release = excluded.release, passes = excluded.passes, by_id = excluded.by_id, reason = excluded.reason, asked_at = excluded.asked_at, next_at = excluded.next_at,
      done_at = null, as_run_id = null, problem = null, problem_step = null
      where held_runs.next_at is null and not (held_runs.release = 'same' and held_runs.passes)
    returning run_id as id`).map(({ id }) => id)
}

/** What a program has to do about cases at stops now, the oldest first. */
export async function listHeldRunsDue(tx: AreaTx, now: Date, limit: number): Promise<SaidOfCase[]> {
  return all(await sqlOf(tx)<SaidOfCase>`
    select stop_id as "stopId", run_id as "runId", release, passes, by_id as by, reason, asked_at as "askedAt", next_at as "nextAt", done_at as "doneAt", as_run_id as "asRunId", problem, problem_step as "problemStep"
    from held_runs where area_id = ${tx.area} and next_at <= ${now} order by asked_at, run_id limit ${pageSize(limit)}`)
}

/** What was said about these cases at this stop. */
export async function getHeldRuns(tx: AreaTx, stopId: string, runIds: readonly string[]): Promise<SaidOfCase[]> {
  return all(await sqlOf(tx)<SaidOfCase>`
    select stop_id as "stopId", run_id as "runId", release, passes, by_id as by, reason, asked_at as "askedAt", next_at as "nextAt", done_at as "doneAt", as_run_id as "asRunId", problem, problem_step as "problemStep"
    from held_runs where area_id = ${tx.area} and stop_id = ${stopId} and run_id = any(${[...runIds]})`)
}

/** It goes on. False: another program was faster, or somebody has said something else meanwhile. */
export async function endHeldRun(tx: AreaTx, { stopId, runId, askedAt }: Pick<SaidOfCase, 'stopId' | 'runId' | 'askedAt'>, { at, asRunId }: { at: Date; asRunId: string | null }): Promise<boolean> {
  return (await sqlOf(tx)`
    update held_runs set done_at = ${at}, next_at = null, as_run_id = ${asRunId}, problem = null, problem_step = null
    where area_id = ${tx.area} and stop_id = ${stopId} and run_id = ${runId} and asked_at = ${askedAt} and next_at is not null returning run_id`).length > 0
}

/** The new run of a case that goes first meets the same stop, which lets it pass too. */
export async function letPass(tx: AreaTx, { stopId, by, reason }: Pick<SaidOfCase, 'stopId' | 'by' | 'reason'>, runId: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into held_runs (area_id, stop_id, run_id, release, passes, by_id, reason, asked_at, done_at) values (${tx.area}, ${stopId}, ${runId}, 'same', true, ${by}, ${reason}, ${at}, ${at}) on conflict do nothing`
}

/** It cannot go on so: a person has to say something else. With `nextAt`, a program tries it again then. */
export async function failHeldRun(tx: AreaTx, { stopId, runId, askedAt }: Pick<SaidOfCase, 'stopId' | 'runId' | 'askedAt'>, { problem, step, nextAt }: { problem: string; step: string | null; nextAt: Date | null }): Promise<void> {
  await sqlOf(tx)`
    update held_runs set problem = ${problem}, problem_step = ${step}, next_at = ${nextAt}
    where area_id = ${tx.area} and stop_id = ${stopId} and run_id = ${runId} and asked_at = ${askedAt} and next_at is not null`
}

/** The places at which a case waits at this stop, also in runs that its steps have started. */
export async function listPlacesOfCase(tx: AreaTx, stopId: string, runId: string): Promise<Array<{ runId: string; step: string; stopId: string }>> {
  return all(await sqlOf(tx)<{ runId: string; step: string; stopId: string }>`
    with recursive down as (select ${runId}::text as id union all select i.id from runs i join down d on i.area_id = ${tx.area} and i.parent_run_id = d.id)
    select w.run_id as "runId", w.step, w.stop_id as "stopId" from stopped_runs w join down d on w.area_id = ${tx.area} and w.run_id = d.id where w.stop_id = ${stopId} and w.told_at is null order by w.run_id, w.step`)
}

/** No step of this run has come to its end, and nothing was asked of a system. */
export async function hasDoneNothing(tx: AreaTx, runId: string): Promise<boolean> {
  return one(await sqlOf(tx)<{ id: string }>`
    select r.id from runs r where r.area_id = ${tx.area} and r.id = ${runId} and r.repeats_run_id is null
      and not exists (select 1 from run_steps s where s.area_id = r.area_id and s.run_id = r.id and s.state in ('done', 'skipped'))
      and not exists (select 1 from action_attempts a where a.area_id = r.area_id and a.run_id = r.id)`) !== null
}

/** The step with which a run has ended that was not done. Null: it had come to none. */
export async function lastStepOf(tx: AreaTx, runId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ key: string }>`
    select key from run_steps where area_id = ${tx.area} and run_id = ${runId} and state in ('canceled', 'failed') and kind not in ('choose', 'parallel', 'each', 'repeat') order by ended_at desc nulls last, started_at desc limit 1`)?.key ?? null
}

/** How many wait, how many of them began with an older release, how many stand in line behind them, when the time of the first one is over, and how many ended so already. */
export async function countHeldCases(tx: AreaTx, stop: Pick<StopRow, 'id' | 'covers' | 'target' | 'setAt' | 'endedAt'>): Promise<{ waiting: number; old: number; line: number; talks: number; oldTalks: number; talkPackages: string[]; firstEndsAt: Date | null; late: number }> {
  const [held, late] = [await listHeldCases(tx, stop.id, { limit: 10_001 }), await listLateCases(tx, stop, { limit: 10_001 })]
  const cases = held.filter(({ isTalk }) => !isTalk)
  // behind nobody there is no line: what is queued then begins in a moment
  const line = cases.length === 0 ? { runs: 0, firstEndsAt: null } : await countLine(tx, stop)
  const ends = [line, ...cases.map(({ deadlineAt }) => ({ firstEndsAt: deadlineAt }))].flatMap(({ firstEndsAt }) => firstEndsAt ?? []).toSorted((a, b) => a.getTime() - b.getTime())
  return { waiting: cases.length, old: cases.filter(({ isOld }) => isOld).length, line: line.runs, talks: held.length - cases.length, ...(stop.endedAt === null ? await countOldTalks(tx, stop) : { oldTalks: 0, talkPackages: [] }), firstEndsAt: ends[0] ?? null, late: late.length }
}

/** The operators are told of the cases that end soon. False: another program was faster, or they heard it a short while ago. */
export async function noteWarnedOfEnds(tx: AreaTx, stopId: string, at: Date, before: Date): Promise<boolean> {
  return one(await sqlOf(tx)<{ id: string }>`update stops set warned_at = ${at} where area_id = ${tx.area} and id = ${stopId} and (warned_at is null or warned_at <= ${before}) returning id`) !== null
}
