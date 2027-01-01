/**
 * The open door (ADK-7): the runs that agents of other kits work on. `src/open-door` has the rules; here are only the queries.
 * Such a run has no steps of the engine. It is the place where the calls of one case are checked, counted and recorded.
 */
import type { RunConnections } from '../connection-choices/choose.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import { addRun, takeCase } from './runs.ts'

/** What the key of an outside agent is for: one agent of one package, and the workflow whose cases it works on. */
export interface DoorGrant {
  package: string
  agent: string
  workflow: string
}

export interface DoorRunRow {
  runId: string
  caseId: string
  releaseId: string
  releaseDigest: string
  /** False: the agent named no case, and the run is one call. */
  namedCase: boolean
  deadlineAt: Date | null
  isOpen: boolean
  /** Its record has its beginning. */
  isBegun: boolean
}

/** A long time: the key of a case belongs to its run until that is closed. */
const HELD_UNTIL = new Date('9999-01-01T00:00:00Z')

export interface NewDoorRun extends DoorGrant {
  /** What the agent calls its case, or null: this call is a case of its own. */
  key: string | null
  runId: string
  /** The id of the case when the key is new. */
  caseId: string
  releaseId: string
  /** The access key that the agent showed. */
  accessKey: string
  /** `NewRun.connections`, for a case that is new. */
  connections?: RunConnections | null
  at: Date
  deadlineAt: Date | null
}

/**
 * The open run of this agent for the case, or a new one. `taken`: the key belongs to a run that is not this agent's, such as a run
 * that the Runtime itself works on. Of several calls at the same moment one makes the run, and the others get it.
 *
 * `hasKey: false`: the run does not name this access key yet. The caller adds it with `noteDoorKey` in a transaction of its own, before it does
 * anything for the call: this one holds the case, and whoever works on the run holds the run first and then its case.
 */
export async function openDoorRun(tx: AreaTx, run: NewDoorRun): Promise<{ run: DoorRunRow; isNew: boolean; hasKey: boolean } | 'taken'> {
  const key = run.key ?? `call ${run.runId}`
  const take = () => takeCase(tx, { package: run.package, workflow: run.workflow, key, caseId: run.caseId, runId: run.runId, until: run.key === null ? run.at : HELD_UNTIL, at: run.at })
  let taken = await take()
  if (!taken.isTaken) {
    const held = await doorRun(tx, { package: run.package, agent: run.agent }, taken.runId)
    if (held?.isOpen) return { run: held, isNew: false, hasKey: await hasDoorKey(tx, held.runId, run.accessKey) }
    if (!held) return 'taken'
    // its run was ended from outside, for example by an operator: the case goes on with a new run
    await letGoOfDoorCase(tx, held.runId, run.at)
    taken = await take()
    if (!taken.isTaken) return 'taken'
  }
  await addRun(tx, { id: run.runId, caseId: taken.caseId, releaseId: run.releaseId, package: run.package, workflow: run.workflow, state: 'queued', startedBy: { kind: 'api', id: run.accessKey }, input: { inline: {} }, connections: run.connections, at: run.at, ...(run.deadlineAt && { deadlineAt: run.deadlineAt }) })
  await sqlOf(tx)`update runs set door_agent = ${run.agent}, door_case = ${run.key !== null}, door_keys = jsonb_build_array(${run.accessKey}::text) where area_id = ${tx.area} and id = ${run.runId}`
  return { run: (await doorRun(tx, { package: run.package, agent: run.agent }, run.runId))!, isNew: true, hasKey: true }
}

/** Whether the run names this access key, as `noteDoorKey` writes it. */
async function hasDoorKey(tx: AreaTx, runId: string, accessKey: string): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ has: boolean }>`
    select started_by = ${accessKey} or coalesce(door_keys, '[]'::jsonb) @> jsonb_build_array(${accessKey}::text) as has from runs where area_id = ${tx.area} and id = ${runId}`
  return row!.has
}

/**
 * This access key asked in the run. Each key is kept once, in the order in which they came. A run from before the list was kept gets
 * the key that began it first.
 *
 * - Repeat: a key that is there changes nothing, and no row is written.
 */
export async function noteDoorKey(tx: AreaTx, runId: string, accessKey: string): Promise<void> {
  await sqlOf(tx)`
    update runs set door_keys = coalesce(door_keys, jsonb_build_array(started_by)) || jsonb_build_array(${accessKey}::text)
    where area_id = ${tx.area} and id = ${runId} and door_agent is not null and started_by <> ${accessKey} and not coalesce(door_keys, '[]'::jsonb) @> jsonb_build_array(${accessKey}::text)`
}

/** A run of this agent, open or not. Null: there is none with this id, or it is somebody else's. */
export async function doorRun(tx: AreaTx, agent: Pick<DoorGrant, 'package' | 'agent'>, runId: string): Promise<DoorRunRow | null> {
  return one(
    await sqlOf(tx)<DoorRunRow>`
      select r.id as "runId", r.case_id as "caseId", r.release_id as "releaseId", l.digest as "releaseDigest", r.door_case as "namedCase", r.deadline_at as "deadlineAt", r.ended_at is null as "isOpen", r.event_count > 0 as "isBegun" from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where r.area_id = ${tx.area} and r.id = ${runId} and r.package = ${agent.package} and r.door_agent = ${agent.agent}`,
  )
}

/** A run of any outside agent, for the parts of the program that end such runs. */
export async function doorRunById(tx: AreaTx, runId: string): Promise<DoorRunRow | null> {
  return one(
    await sqlOf(tx)<DoorRunRow>`
      select r.id as "runId", r.case_id as "caseId", r.release_id as "releaseId", l.digest as "releaseDigest", r.door_case as "namedCase", r.deadline_at as "deadlineAt", r.ended_at is null as "isOpen", r.event_count > 0 as "isBegun"
      from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.area_id = ${tx.area} and r.id = ${runId} and r.door_agent is not null`,
  )
}

/** The open run that holds the case with this key for the agent. */
export async function doorRunOfCase(tx: AreaTx, grant: DoorGrant, key: string): Promise<DoorRunRow | null> {
  return one(
    await sqlOf(tx)<DoorRunRow>`
      select r.id as "runId", r.case_id as "caseId", r.release_id as "releaseId", l.digest as "releaseDigest", r.door_case as "namedCase", r.deadline_at as "deadlineAt", r.ended_at is null as "isOpen", r.event_count > 0 as "isBegun" from cases c join runs r on r.area_id = c.area_id and r.id = c.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id
      where c.area_id = ${tx.area} and c.package = ${grant.package} and c.workflow = ${grant.workflow} and c.key = ${key} and r.door_agent = ${grant.agent} and r.ended_at is null`,
  )
}

/**
 * Which of these names a request of the run for an action has: one that was done or tried, or that waits for a person. `offset 0` keeps
 * PostgreSQL from reading all requests of the run at once, to look for the few names among them.
 */
export async function doorRequest(tx: AreaTx, runId: string, names: readonly string[]): Promise<string | null> {
  const found = one(
    await sqlOf(tx)<{ name: string }>`
      with names as (select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) as name)
      select name from names
      where exists (select 1 from action_attempts where area_id = ${tx.area} and run_id = ${runId} and request_key = name offset 0)
        or exists (select 1 from approvals where area_id = ${tx.area} and run_id = ${runId} and request_key = name offset 0)
      limit 1`,
  )
  return found?.name ?? null
}

/** The key of the case is free again: the next call with it begins a new run of the same case. */
export async function letGoOfDoorCase(tx: AreaTx, runId: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update cases c set key_until = ${at} from runs r
    where r.area_id = ${tx.area} and r.id = ${runId} and c.area_id = r.area_id and c.id = r.case_id and c.run_id = r.id and c.key_until > ${at}`
}

/**
 * What the reads of a run saw, the newest first: of each question that was asked the last answer, and of these at most `limit`. An answer whose
 * time to be kept is over is there too. Its digest stays, and tells whether something has changed since.
 */
export async function listSeenByRun(tx: AreaTx, runId: string, limit: number): Promise<string[]> {
  const lookAt = (most: number | null) => sqlOf(tx)<{ id: string; looked: number }>`
    with looked as materialized (
      select id, tool, input, at from observations where area_id = ${tx.area} and run_id = ${runId} and tool_kind = 'read' order by at desc, id desc limit ${most}::int
    )
    select id, (select count(*)::int from looked) as looked from (select distinct on (tool, input) id, at from looked order by tool, input, at desc, id desc) last_answers
    order by at desc, id desc limit ${limit}`
  // an agent can have read 100,000 times in one case, and its newest reads are nearly always enough
  const newest = await lookAt(5 * limit)
  const isEnough = newest.length === limit || (newest[0]?.looked ?? 0) < 5 * limit
  return (isEnough ? newest : await lookAt(null)).map(({ id }) => id)
}

/** The open runs of outside agents whose time is over, the oldest first. */
export async function listOverdueDoorRuns(tx: AreaTx, now: Date, limit = 100): Promise<Array<{ runId: string; agent: string }>> {
  return all(
    await sqlOf(tx)<{ runId: string; agent: string }>`
      select id as "runId", door_agent as agent from runs where area_id = ${tx.area} and door_agent is not null and ended_at is null and deadline_at <= ${now} order by deadline_at limit ${limit}`,
  )
}

/**
 * Who made the keys with which the agent of a run asked: the key that began it and every key that came later (`noteDoorKey`). None of
 * them may approve what the run asks for. Empty: it is no run of an outside agent.
 */
export async function makersOfDoorRun(tx: AreaTx, runId: string): Promise<string[]> {
  return all(
    await sqlOf(tx)<{ by: string }>`
      select distinct k.created_by as by from runs r
        cross join lateral (select r.started_by as id union select jsonb_array_elements_text(coalesce(r.door_keys, '[]'::jsonb))) used
        join access_keys k on k.area_id = r.area_id and k.id = used.id
      where r.area_id = ${tx.area} and r.id = ${runId} and r.door_agent is not null and r.started_by_kind = 'api' order by 1`,
  ).map(({ by }) => by)
}

/** Which of these runs belong to an agent of another kit. `namedCase` false: the agent named no case, and the run is one call. */
export async function listDoorOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Array<{ runId: string; agent: string; namedCase: boolean }>> {
  if (runIds.length === 0) return []
  return all(
    await sqlOf(tx)<{ runId: string; agent: string; namedCase: boolean }>`
      select id as "runId", door_agent as agent, door_case as "namedCase" from runs
      where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and door_agent is not null`,
  )
}

export interface DoorUse {
  package: string
  agent: string
  /** Access keys of it that open the door now. */
  keys: number
  /** Runs that it began since `since`. A call without a case is a run of its own. */
  runs: number
  /** Of these, the calls that named no case. */
  runsWithoutCase: number
}

/** The agents of other kits of the area: who has a key now, and what came through the door since `since`. */
export async function countDoorUse(tx: AreaTx, { now, since }: { now: Date; since: Date }): Promise<DoorUse[]> {
  return all(
    await sqlOf(tx)<DoorUse>`
      select package, agent, sum(keys)::int as keys, sum(runs)::int as runs, sum(bare)::int as "runsWithoutCase" from (
        select agent ->> 'package' as package, agent ->> 'agent' as agent, 1 as keys, 0 as runs, 0 as bare from access_keys
        where area_id = ${tx.area} and role = 'agent' and revoked_at is null and ends_at > ${now}
        union all
        select package, door_agent, 0, 1, case when door_case then 0 else 1 end from runs
        where area_id = ${tx.area} and door_agent is not null and created_at >= ${since}
      ) both_kinds group by package, agent order by package, agent`,
  )
}
