/**
 * Rechecks (#2215): an agent was wrong for a while, and people look again at the cases that are done already. A recheck has the runs that somebody chose,
 * and of each of them what a person said came of it. What they wrote about it is encrypted with the key of its case. docs/agents/rechecks.md
 */
import type { JsonObject } from '../contracts/index.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { mayBeSeen, type RunFinder, thatFit, withOwnPlan } from './run-facts.ts'

const listOf = (all: readonly string[]): string => JSON.stringify(all)

/** So many runs are in one at most. More than these nobody looks at one by one. */
export const MOST_IN_RECHECK = 10_000
/** So many of them are decided with one press. */
export const MOST_DECIDED = 100

/** `fine`: nothing is to be done. `repaired`: somebody has put it right. `stays`: it cannot be put right. */
export const RECHECK_OUTCOMES = ['fine', 'repaired', 'stays'] as const
export type RecheckOutcome = (typeof RECHECK_OUTCOMES)[number]
/** How a run of a recheck stands. `open`: nobody has said anything yet. `working`: that too, and the run itself goes on. */
export const RECHECK_RUN_STATES = ['open', 'working', ...RECHECK_OUTCOMES] as const
export type RecheckRunState = (typeof RECHECK_RUN_STATES)[number]

// --- Which runs ------------------------------------------------------------------------------------------------------------------------------

export interface RunsToRecheck {
  /** What a filter finds, or the runs that somebody ticked. The caller sees to what may be seen: `runsOf`. */
  finder: RunFinder
  runs?: readonly string[] | undefined
}
export interface FoundToRecheck {
  found: number
  /** So many of them can be looked at again. */
  able: number
  /** Of these, so many go on: they are looked at when they are over. */
  working: number
  /** Of these, so many are in another recheck that is still open. */
  elsewhere: number
  /** Nobody did real work in them, or their data is deleted. */
  leftOut: { test: number; deleted: number }
}

/** `but`: this recheck has them already. Asked as `not in`, they are read once: right after ten thousand were put in, PostgreSQL still takes them for one, and would read all of them again for each run. */
const looked = (tx: AreaTx, { finder, runs }: RunsToRecheck, but?: string) => {
  const part = partOf(tx)
  return part`
    select r.id, r.created_at, r.ended_at, case when r.is_test or c.is_try then 'test' when r.record_deleted_by is not null or r.values_deleted_at is not null or c.data_key_destroyed_at is not null then 'deleted' else 'able' end as why
    from run_facts f join runs r on r.area_id = f.area_id and r.id = f.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${runs === undefined ? part`` : part`and f.run_id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb)))`}
      ${but === undefined ? part`` : part`and f.run_id not in (select b.run_id from recheck_runs b where b.area_id = ${tx.area} and b.recheck_id = ${but}::text::uuid)`}`
}

/** What a recheck of these runs would have in it. `but`: only what this one does not have yet. */
export async function findToRecheck(tx: AreaTx, which: RunsToRecheck, but?: string): Promise<FoundToRecheck> {
  const [row] = await withOwnPlan(tx, which.finder, () => sqlOf(tx)<Omit<FoundToRecheck, 'leftOut'> & { test: number; deleted: number }>`
    with looked as materialized (${looked(tx, which, but)})
    select count(*)::int as found, count(*) filter (where why = 'able')::int as able, count(*) filter (where why = 'able' and ended_at is null)::int as working,
      count(*) filter (where why = 'test')::int as test, count(*) filter (where why = 'deleted')::int as deleted,
      count(*) filter (where why = 'able' and exists (select 1 from recheck_runs o join rechecks k on k.area_id = o.area_id and k.id = o.recheck_id where o.area_id = ${tx.area} and o.run_id = looked.id and k.ended_at is null))::int as elsewhere
    from looked`)
  const { test, deleted, ...rest } = row!
  return { ...rest, leftOut: { test, deleted } }
}

/** Puts them into it, the oldest first and behind the `there` that it has. Returns how many. */
async function putRuns(tx: AreaTx, id: string, which: RunsToRecheck, { there, most }: { there: number; most: number }): Promise<number> {
  const [row] = await withOwnPlan(tx, which.finder, () => sqlOf(tx)<{ n: number }>`
    with looked as materialized (${looked(tx, which, id)}),
    put as (
      insert into recheck_runs (area_id, recheck_id, run_id, place)
      select ${tx.area}, ${id}::text::uuid, l.id, ${there}::int + row_number() over (order by l.created_at, l.id) from looked l where l.why = 'able' order by l.created_at, l.id limit ${most}
      returning 1
    ) select count(*)::int as n from put`)
  return row!.n
}

// --- A recheck -------------------------------------------------------------------------------------------------------------------------------

export interface RecheckRow {
  id: string
  name: string
  why: string
  madeBy: string
  madeAt: Date
  chosen: JsonObject
  /** So many runs are in it. Those whose class this person may not see count here, and in no other number. */
  runs: number
  revision: number
  endedBy: string | null
  endedAt: Date | null
  /** Why runs were left open. */
  endedWhy: string | null
  counts: Record<RecheckRunState, number>
}
type RawRecheck = Omit<RecheckRow, 'chosen' | 'counts'> & Record<'chosen' | 'counts', string>
const stateOf = (tx: AreaTx) => partOf(tx)`coalesce(x.outcome, case when r.ended_at is null then 'working' else 'open' end)`
const COLUMNS = (tx: AreaTx) => partOf(tx)`
  k.id::text as id, k.name, k.why, k.made_by as "madeBy", k.made_at as "madeAt", k.chosen::text as chosen, k.runs, k.revision, k.ended_by as "endedBy", k.ended_at as "endedAt", k.ended_why as "endedWhy",
  (select coalesce(jsonb_object_agg(state, n), '{}') from (select ${stateOf(tx)} as state, count(*) as n from recheck_runs x join runs r on r.area_id = x.area_id and r.id = x.run_id where x.area_id = k.area_id and x.recheck_id = k.id group by 1) c)::text as counts`
const toRecheck = ({ chosen, counts, ...row }: RawRecheck): RecheckRow => ({
  ...row, chosen: JSON.parse(chosen) as JsonObject, counts: { open: 0, working: 0, fine: 0, repaired: 0, stays: 0, ...(JSON.parse(counts) as Partial<RecheckRow['counts']>) },
})
const isIt = (tx: AreaTx, id: string) => partOf(tx)`area_id = ${tx.area} and id = ${id}::text::uuid`

export interface NewRecheck extends Pick<RecheckRow, 'id' | 'name' | 'why' | 'madeBy' | 'madeAt' | 'chosen'> {
  which: RunsToRecheck
}
/** Begins a recheck, once: with the same number again nothing happens, and the answer is `there`. `none`: no run is left for it, and then there is no recheck. */
export async function addRecheck(tx: AreaTx, { id, name, why, madeBy, madeAt, chosen, which }: NewRecheck): Promise<'added' | 'there' | 'none' | 'too_many'> {
  const sql = sqlOf(tx)
  const added = await sql`
    insert into rechecks (area_id, id, name, why, made_by, made_at, chosen, runs) values (${tx.area}, ${id}::text::uuid, ${name}, ${why}, ${madeBy}, ${madeAt}, ${JSON.stringify(chosen)}::text::jsonb, 1)
    on conflict (area_id, id) do nothing returning 1`
  if (added.length === 0) return 'there'
  const runs = await putRuns(tx, id, which, { there: 0, most: MOST_IN_RECHECK + 1 })
  if (runs === 0 || runs > MOST_IN_RECHECK) return runs === 0 ? 'none' : 'too_many'
  await sql`update rechecks set runs = ${runs} where ${isIt(tx, id)}`
  return 'added'
}
/** Takes in what its filter finds now and did not find then. Null: it is over, or there is none. */
export async function addToRecheck(tx: AreaTx, id: string, which: RunsToRecheck): Promise<number | 'too_many' | null> {
  const sql = sqlOf(tx)
  const held = one(await sql<{ runs: number }>`select runs from rechecks where ${isIt(tx, id)} and ended_at is null for update`)
  if (!held) return null
  const more = await putRuns(tx, id, which, { there: held.runs, most: MOST_IN_RECHECK - held.runs + 1 })
  if (held.runs + more > MOST_IN_RECHECK) return 'too_many'
  if (more > 0) await sql`update rechecks set runs = runs + ${more}, revision = revision + 1 where ${isIt(tx, id)}`
  return more
}

export async function getRecheck(tx: AreaTx, id: string): Promise<RecheckRow | null> {
  const row = one(await sqlOf(tx)<RawRecheck>`select ${COLUMNS(tx)} from rechecks k where k.area_id = ${tx.area} and k.id = ${id}::text::uuid`)
  return row && toRecheck(row)
}
export interface RechecksAsked {
  state?: 'open' | 'ended' | undefined
  before?: { at: Date; id: string } | undefined
  limit?: number
}
/** The newest first. */
export async function listRechecks(tx: AreaTx, { state, before, limit }: RechecksAsked = {}): Promise<RecheckRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawRecheck>`
    select ${COLUMNS(tx)} from rechecks k where k.area_id = ${tx.area} ${state === undefined ? part`` : state === 'open' ? part`and k.ended_at is null` : part`and k.ended_at is not null`}
      ${before === undefined ? part`` : part`and (k.made_at, k.id) < (${before.at}, ${before.id}::text::uuid)`}
    order by k.made_at desc, k.id desc limit ${pageSize(limit)}`).map(toRecheck)
}

/** Gives it another name or another reason, as long as it is open and nobody else has changed it. */
export async function changeRecheck(tx: AreaTx, id: string, { revision, name, why }: { revision: number; name: string; why: string }): Promise<boolean> {
  return (await sqlOf(tx)`update rechecks set name = ${name}, why = ${why}, revision = revision + 1 where ${isIt(tx, id)} and ended_at is null and revision = ${revision} returning 1`).length > 0
}
/** Ends it. Whoever decides about a run of it in this moment is done before, or too late. False: it is over already, or there is none. */
export async function endRecheck(tx: AreaTx, id: string, { by, at, why }: { by: string; at: Date; why: string | null }): Promise<boolean> {
  const sql = sqlOf(tx)
  if ((await sql`update rechecks set ended_by = ${by}, ended_at = ${at}, ended_why = ${why}, revision = revision + 1 where ${isIt(tx, id)} and ended_at is null returning 1`).length === 0) return false
  await sql`update recheck_runs set held_by = null, held_until = null where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and held_by is not null`
  return true
}
/** Opens one again that was ended. */
export async function openRecheckAgain(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`update rechecks set ended_by = null, ended_at = null, ended_why = null, revision = revision + 1 where ${isIt(tx, id)} and ended_at is not null returning 1`).length > 0
}

// --- Its runs --------------------------------------------------------------------------------------------------------------------------------

export interface RecheckRunRow {
  recheck: string
  run: string
  caseId: string
  /** Of the release with which it worked. */
  version: string
  place: number
  state: RecheckRunState
  note: Uint8Array | null
  decidedBy: string | null
  decidedAt: Date | null
  /** Who has it before them at this moment. */
  heldBy: string | null
  /** The newest run that repeats this one, and how that stands. */
  repeat: { run: string; state: string } | null
}
type RawRun = Omit<RecheckRunRow, 'repeat'> & { repeat: string | null }
export interface RecheckRunsAsked {
  states?: readonly RecheckRunState[] | undefined
  /** What this person has said. */
  by?: string | undefined
  runs?: readonly string[] | undefined
  after?: number | undefined
  limit?: number | undefined
  at: Date
}
const RUN_COLUMNS = (tx: AreaTx, at: Date) => partOf(tx)`
  x.recheck_id::text as recheck, x.run_id as run, r.case_id as "caseId", (select l.version from releases l where l.area_id = r.area_id and l.id = r.release_id) as version, x.place, ${stateOf(tx)} as state, x.note, x.decided_by as "decidedBy", x.decided_at as "decidedAt", case when x.held_until > ${at} then x.held_by end as "heldBy",
  (select jsonb_build_object('run', n.id, 'state', n.state) from runs n where n.area_id = x.area_id and n.repeats_run_id = x.run_id order by n.created_at desc, n.id desc limit 1)::text as repeat`
const toRun = ({ repeat, ...row }: RawRun): RecheckRunRow => ({ ...row, repeat: repeat === null ? null : (JSON.parse(repeat) as RecheckRunRow['repeat']) })

/** The runs of a recheck, the oldest first. */
export async function listRecheckRuns(tx: AreaTx, id: string, { states, by, runs, after = 0, limit, at }: RecheckRunsAsked): Promise<RecheckRunRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawRun>`
    select ${RUN_COLUMNS(tx, at)} from recheck_runs x join runs r on r.area_id = x.area_id and r.id = x.run_id where x.area_id = ${tx.area} and x.recheck_id = ${id}::text::uuid and x.place > ${after}
      ${states === undefined ? part`` : part`and ${stateOf(tx)} = any(array(select jsonb_array_elements_text(${listOf(states)}::text::jsonb)))`} ${by === undefined ? part`` : part`and x.decided_by = ${by}`}
      ${runs === undefined ? part`` : part`and x.run_id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb)))`}
    order by x.place limit ${pageSize(limit, MOST_IN_RECHECK + 1)}`).map(toRun)
}
/** In which rechecks this run is, the newest first. */
export async function listRechecksOfRun(tx: AreaTx, run: string, at: Date): Promise<Array<RecheckRunRow & { name: string; isOver: boolean }>> {
  return (await sqlOf(tx)<RawRun & { name: string; isOver: boolean }>`
    select ${RUN_COLUMNS(tx, at)}, k.name, k.ended_at is not null as "isOver" from recheck_runs x join runs r on r.area_id = x.area_id and r.id = x.run_id join rechecks k on k.area_id = x.area_id and k.id = x.recheck_id
    where x.area_id = ${tx.area} and x.run_id = ${run} order by k.made_at desc, k.id desc limit 20`).map(({ name, isOver, ...row }) => ({ ...toRun(row), name, isOver }))
}
/** How much each person has looked at, the most first. */
export async function listRecheckPeople(tx: AreaTx, id: string, at: Date): Promise<Array<{ person: string; decided: number; holds: string | null }>> {
  return all(await sqlOf(tx)<{ person: string; decided: number; holds: string | null }>`
    select person, sum(decided)::int as decided, max(holds) as holds from (
      select decided_by as person, count(*)::int as decided, null as holds from recheck_runs where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and decided_by is not null group by decided_by
      union all select held_by, 0, run_id from recheck_runs where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and held_until > ${at}
    ) p group by person order by decided desc, person`)
}

/**
 * Gives a person the next run that is open, is over, and that nobody else has before them, and keeps it for them until `until`. What they had before is free again.
 * `after`: the one that they leave for later, so the next one comes behind it, and after the last one it begins at the top. `run`: this one, and no other.
 * Null: there is none, or somebody else has this one.
 */
export async function takeRecheckRun(tx: AreaTx, id: string, { by, at, until, after, run }: { by: string; at: Date; until: Date; after?: string | undefined; run?: string | undefined }): Promise<string | null> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  // as every change of its runs: not while somebody ends it
  if ((await sql`select 1 from rechecks where ${isIt(tx, id)} and ended_at is null for key share`).length === 0) return null
  const next = one(await sql<{ run: string }>`
    select x.run_id as run from recheck_runs x join runs r on r.area_id = x.area_id and r.id = x.run_id
    where x.area_id = ${tx.area} and x.recheck_id = ${id}::text::uuid and x.outcome is null and r.ended_at is not null and (x.held_until is null or x.held_until <= ${at} or x.held_by = ${by})
      ${run === undefined ? part`` : part`and x.run_id = ${run}`} ${after === undefined ? part`` : part`and x.run_id <> ${after}`}
    order by ${after === undefined ? part`(x.held_by = ${by} and x.held_until > ${at}) is true desc` : part`x.place > coalesce((select place from recheck_runs a where a.area_id = ${tx.area} and a.recheck_id = ${id}::text::uuid and a.run_id = ${after}), 0) desc`}, x.place
    limit 1 for update of x skip locked`)
  await sql`update recheck_runs set held_by = null, held_until = null where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and held_by = ${by} and run_id is distinct from ${next?.run ?? null}`
  if (!next) return null
  await sql`update recheck_runs set held_by = ${by}, held_until = ${until} where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and run_id = ${next.run}`
  return next.run
}

export interface Decided {
  /** What somebody says now. Null: it is open again. */
  outcome: RecheckOutcome | null
  /** What stood there when they said it. Null: it was open. */
  was: RecheckOutcome | null
  by: string
  at: Date
}
/** Holds these runs and their places in the recheck, so that nobody deletes them meanwhile or says something else about them. False: it is over, or there is none. */
export async function holdRecheckRuns(tx: AreaTx, id: string, runs: readonly string[]): Promise<Array<{ run: string; caseId: string; isOver: boolean; isDeleted: boolean; outcome: RecheckOutcome | null; decidedBy: string | null }> | false> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 from rechecks where ${isIt(tx, id)} and ended_at is null for key share`).length === 0) return false
  // the runs before what belongs to them, as whoever deletes the data of a case holds them
  await sql`select id from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb))) order by id for no key update`
  return all(await sql<{ run: string; caseId: string; isOver: boolean; isDeleted: boolean; outcome: RecheckOutcome | null; decidedBy: string | null }>`
    select x.run_id as run, r.case_id as "caseId", r.ended_at is not null as "isOver", (r.record_deleted_by is not null or r.values_deleted_at is not null or c.data_key_destroyed_at is not null) as "isDeleted", x.outcome, x.decided_by as "decidedBy"
    from recheck_runs x join runs r on r.area_id = x.area_id and r.id = x.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where x.area_id = ${tx.area} and x.recheck_id = ${id}::text::uuid and x.run_id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb))) order by x.place for update of x`)
}
/** Writes down what somebody has said of one of them, after `holdRecheckRuns` in the same transaction. */
export async function putRecheckOutcome(tx: AreaTx, id: string, run: string, { outcome, note, by, at }: Omit<Decided, 'was'> & { note: Uint8Array | null }): Promise<void> {
  await sqlOf(tx)`
    update recheck_runs set outcome = ${outcome}, note = ${note}, decided_by = ${outcome === null ? null : by}, decided_at = ${outcome === null ? null : at}, held_by = null, held_until = null
    where area_id = ${tx.area} and recheck_id = ${id}::text::uuid and run_id = ${run}`
}
