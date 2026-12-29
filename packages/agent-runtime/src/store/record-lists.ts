/** The ends of the records and the signed lists of them (RTM-8). What a list says and how it is signed is in `../record/lists.ts`. */
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface RunRecordEnd {
  runId: string
  caseId: string
  /** The number and the digest of the last event, as the run says it. */
  number: number
  digest: string | null
  /** The highest number that an event of the run really has, or 0. */
  highest: number
  /** How many of the events are on a signed list. */
  listed: number
  /** The record was deleted after its time: the number of the event of the area that says so. */
  deletedBy: number | null
}

/** From `from` on, and before `to`. */
export interface RecordTime {
  from: Date
  to: Date
}

/** The ends of the records of all runs of the area, of one run, of one case, of those that began in a time, or of those with events that are on no list yet, by their ids. */
export async function listRunRecordEnds(tx: AreaTx, page: { after?: string; limit?: number; runId?: string; caseId?: string; began?: RecordTime; onlyUnlisted?: boolean } = {}): Promise<RunRecordEnd[]> {
  const part = partOf(tx)
  const which = page.runId !== undefined
    ? part`and r.id = ${page.runId}`
    : page.caseId !== undefined
    ? part`and r.case_id = ${page.caseId}`
    : page.began !== undefined
    ? part`and r.created_at >= ${page.began.from} and r.created_at < ${page.began.to}`
    : page.onlyUnlisted
      // Only their ids first, out of the small index that has no others. PostgreSQL does not always know how few they are, and asked for the
      // rows at once it goes through all runs that ever were. A record that was deleted was on a list to its end
      ? part`and r.id = any(array(select id from runs where area_id = ${tx.area} and id > ${page.after ?? ''} and to_list order by id limit ${pageSize(page.limit, 5000, 500)}))`
      : part``
  // one statement: the run and its events are seen at the same moment
  return all(
    await sqlOf(tx)<RunRecordEnd>`
      select r.id as "runId", r.case_id as "caseId", r.event_count as number, r.event_digest as digest, r.listed_count as listed, r.record_deleted_by as "deletedBy",
        coalesce((select max(e.number) from run_events e where e.area_id = r.area_id and e.run_id = r.id), 0) as highest
      from runs r where r.area_id = ${tx.area} and r.id > ${page.after ?? ''} ${which}
      order by r.id limit ${pageSize(page.limit, 5000, 500)}`,
  )
}

/** The end of the record of the area itself. Null: there is no such area. */
export async function getAreaRecordEnd(tx: AreaTx): Promise<{ number: number; digest: string | null; highest: number } | null> {
  return one(
    await sqlOf(tx)<{ number: number; digest: string | null; highest: number }>`
      select event_count as number, event_digest as digest, coalesce((select max(e.number) from area_events e where e.area_id = areas.id), 0) as highest from areas where id = ${tx.area}`,
  )
}

export interface RecordListRun {
  runId: string
  number: number
  digest: string
}

export interface RecordListRow {
  number: number
  at: Date
  runCount: number
  areaEventNumber: number
  areaEventDigest: string | null
  previousDigest: string | null
  digest: string
  keyId: string
  signature: Uint8Array
}

/** Adds a list with its runs, and notes in each run what is on it. False: another program made the list with this number. */
export async function addRecordList(tx: AreaTx, list: RecordListRow, runs: readonly RecordListRun[]): Promise<boolean> {
  const sql = sqlOf(tx)
  // first this row: a second program waits here, and holds no run while it does
  const rows = await sql`
    insert into record_lists (area_id, number, at, run_count, area_event_number, area_event_digest, previous_digest, digest, key_id, signature)
    values (${tx.area}, ${list.number}, ${list.at}, ${list.runCount}, ${list.areaEventNumber}, ${list.areaEventDigest}, ${list.previousDigest}, ${list.digest}, ${list.keyId}, ${list.signature})
    on conflict (area_id, number) do nothing returning number`
  if (rows.length === 0) return false
  const named = JSON.stringify(runs)
  await sql`
    insert into record_list_runs (area_id, run_id, list_number, event_number, event_digest)
    select ${tx.area}, x."runId", ${list.number}, x.number, x.digest from jsonb_to_recordset(${named}::text::jsonb) as x ("runId" text, number int, digest text)`
  // a run that somebody writes to at this moment is left out: the next list names it once more, and nobody waits
  await sql`
    update runs r set listed_count = x.number from (
      select h.id, y.number from jsonb_to_recordset(${named}::text::jsonb) as y ("runId" text, number int)
      join runs h on h.area_id = ${tx.area} and h.id = y."runId" for no key update of h skip locked) x
    where r.area_id = ${tx.area} and r.id = x.id and r.listed_count < x.number`
  return true
}

/** The lists after the number `after`, in their order. `time`: those that were signed then, and the later ones that have a run which began then. */
export async function listRecordLists(tx: AreaTx, page: { after?: number; limit?: number; time?: RecordTime } = {}): Promise<RecordListRow[]> {
  const { time } = page
  const which = !time ? partOf(tx)`` : partOf(tx)`and at >= ${time.from} and (at < ${time.to} or exists (
    select from record_list_runs l join runs r on r.area_id = l.area_id and r.id = l.run_id
    where l.area_id = record_lists.area_id and l.list_number = record_lists.number and r.created_at >= ${time.from} and r.created_at < ${time.to}))`
  return all(
    await sqlOf(tx)<RecordListRow>`
      select number, at, run_count as "runCount", area_event_number as "areaEventNumber", area_event_digest as "areaEventDigest", previous_digest as "previousDigest", digest, key_id as "keyId", signature
      from record_lists where area_id = ${tx.area} and number > ${page.after ?? 0} ${which} order by number limit ${pageSize(page.limit, 1000)}`,
  )
}

/**
 * The first list that is not as it was made: it is gone (`missing`), the list after it names another one (`replaced`), or it has more or
 * fewer runs than it was signed with (`runs`). Null: none. A list that a restore has lost is not missing. One query over all lists; the digests
 * are not made again.
 */
export async function findBrokenList(tx: AreaTx): Promise<{ number: number; how: 'missing' | 'replaced' | 'runs'; signed: number; there: number } | null> {
  return one(
    await sqlOf(tx)<{ number: number; how: 'missing' | 'replaced' | 'runs'; signed: number; there: number }>`
      with there as (
        select list_number, count(*)::int as runs from record_list_runs where area_id = ${tx.area} group by list_number
      ), lists as (
        select l.number, l.run_count as signed, coalesce(there.runs, 0) as there, l.previous_digest,
          coalesce(lag(l.number) over (order by l.number), 0) as before, lag(l.digest) over (order by l.number) as digest_before
        from record_lists l left join there on there.list_number = l.number where l.area_id = ${tx.area}
      ), lost as (
        select lists_from as "from", lists_to as "to" from recoveries where area_id = ${tx.area} and lists_from is not null
      )
      select case when gap.first is not null then gap.first when previous_digest is distinct from digest_before then before else number end as number,
        case when gap.first is not null then 'missing' when previous_digest is distinct from digest_before then 'replaced' else 'runs' end as how, signed, there
      from lists cross join lateral (
        select min(n) as first from (select before + 1 as n union select "to" + 1 from lost) numbers where n > before and n < number and not exists (select 1 from lost where n between "from" and "to")
      ) gap
      where gap.first is not null or previous_digest is distinct from digest_before or signed <> there order by lists.number limit 1`,
  )
}

/** The newest list, or null. */
export async function lastRecordList(tx: AreaTx): Promise<RecordListRow | null> {
  return one(
    await sqlOf(tx)<RecordListRow>`
      select number, at, run_count as "runCount", area_event_number as "areaEventNumber", area_event_digest as "areaEventDigest", previous_digest as "previousDigest", digest, key_id as "keyId", signature
      from record_lists where area_id = ${tx.area} order by number desc limit 1`,
  )
}

export async function getRecordList(tx: AreaTx, number: number): Promise<RecordListRow | null> {
  return one(
    await sqlOf(tx)<RecordListRow>`
      select number, at, run_count as "runCount", area_event_number as "areaEventNumber", area_event_digest as "areaEventDigest", previous_digest as "previousDigest", digest, key_id as "keyId", signature
      from record_lists where area_id = ${tx.area} and number = ${number}`,
  )
}

/** The runs of a list, in the order of their ids. */
export async function listRunsOfList(tx: AreaTx, number: number): Promise<RecordListRun[]> {
  return all(
    await sqlOf(tx)<RecordListRun>`
      select run_id as "runId", event_number as number, event_digest as digest from record_list_runs where area_id = ${tx.area} and list_number = ${number} order by run_id collate "C"`,
  )
}

/** The newest list that a run is on, and what it says about the run. */
export async function lastListOfRun(tx: AreaTx, runId: string): Promise<(RecordListRun & { list: number }) | null> {
  return one(
    await sqlOf(tx)<RecordListRun & { list: number }>`
      select run_id as "runId", event_number as number, event_digest as digest, list_number as list from record_list_runs
      where area_id = ${tx.area} and run_id = ${runId} order by list_number desc limit 1`,
  )
}

/**
 * The same for many runs at once, by their ids. The plan is made for each call: the first lists of an area are made while the table is
 * nearly empty, and the plan of that moment, which a connection keeps, reads the whole table for each run.
 */
export async function lastListsOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, RecordListRun & { list: number }>> {
  const sql = sqlOf(tx)
  await sql`select set_config('plan_cache_mode', 'force_custom_plan', true)`
  const rows = await sql<RecordListRun & { list: number }>`
    select l.run_id as "runId", l.event_number as number, l.event_digest as digest, l.list_number as list
    from jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb) as asked (id) cross join lateral (
      select run_id, event_number, event_digest, list_number from record_list_runs where area_id = ${tx.area} and run_id = asked.id order by list_number desc limit 1
    ) l`
  return new Map(all(rows).map((row) => [row.runId, row]))
}

/** Runs that are on a list and not in the area any more. There are none, unless somebody took them away. */
export async function listLostRuns(tx: AreaTx, limit?: number): Promise<RecordListRun[]> {
  return all(
    await sqlOf(tx)<RecordListRun>`
      select distinct on (l.run_id) l.run_id as "runId", l.event_number as number, l.event_digest as digest from record_list_runs l
      where l.area_id = ${tx.area} and not exists (select 1 from runs r where r.area_id = l.area_id and r.id = l.run_id)
      order by l.run_id, l.list_number desc limit ${pageSize(limit)}`,
  )
}
