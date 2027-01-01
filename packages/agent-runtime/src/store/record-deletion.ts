/**
 * How long records stay, and the deletion of the personal data of a case (RTM-8). The program has no right to delete an
 * event: the two functions of the database that do it check by themselves what may go (0009_record_deletion.sql, and
 * 0032_record_guard.sql for the records whose time is over).
 */
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { RecordListRun } from './record-lists.ts'
import { forgetMemoryOf } from './agent-memory.ts'
import { forgetTalks } from './a2a-talks.ts'
import { forgetAskedTasks } from './a2a-tasks.ts'
import { forgetAsked } from './asked-back.ts'
import { forgetEventMessages } from './event-addresses.ts'
import { forgetConnectionWaits } from './connection-tests.ts'
import { forgetPageWaits } from './page-waits.ts'
import { forgetTurns } from './conversations.ts'
import { holdWorkOfCase } from './inbox.ts'
import { isCaseHeld } from './area-files.ts'
import { deleteSetRuns, forgetSetRuns } from './case-sets.ts'
import { deleteCaseTests, forgetCaseTests } from './case-tests.ts'
import { deleteClassWords, forgetClassWords } from './classes.ts'
import { keepsAllAfterRestore } from './recovery.ts'
import { eraseDocumentsOfCase } from './knowledge-bases.ts'
import { forgetStepsInBases } from './knowledge-from-runs.ts'
import { deleteWrongCases } from './wrong.ts'
import { forgetScores } from './quality.ts'
import { forgetLeaving } from './leaving.ts'
import { forgetPagePieces } from './page-pieces.ts'
import { forgetReadPages } from './read-pages.ts'
import { forgetComputers } from './computers.ts'
import { forgetWorkbenches } from './workbenches.ts'
import { forgetFileLinks } from './file-links.ts'
import { forgetScheduleCalls } from './schedule-calls.ts'
import { forgetRunFiles } from './run-files.ts'
import { forgetKeptChanges, forgetKeptOfTry } from './kept-values.ts'
import { forgetNotes } from './source-answers.ts'
import { endTeams } from './teams.ts'

/** Holds the row of the area until the transaction ends, so that nobody adds an event to its record meanwhile. */
export async function holdArea(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select 1 from areas where id = ${tx.area} for no key update`
}

/**
 * For how many days the record of the area says that records stay, and what was stored before `before` is older than that. By the clock
 * of the database, and by `at`, the clock of the program, when that one is behind: so the database takes each run that `takeOldRuns` gives.
 * Null: they stay for ever, or a shorter time does not hold yet.
 */
export async function getRecordTime(tx: AreaTx, at: Date): Promise<{ days: number; before: Date } | null> {
  return one(
    await sqlOf(tx)<{ days: number; before: Date }>`
      select days, date_trunc('milliseconds', least(${at}::timestamptz, now()) - days * interval '24 hours') as before from record_days(${tx.area}) as days where days is not null`,
  )
}

/**
 * Runs whose record may go: all of it was stored before `before`, and its last event is on a signed list. The oldest first. The transaction holds them with their
 * cases and the conversations of those. It waits for nobody: what another one holds at this moment is left out, and the next look finds it.
 */
export async function takeOldRuns(tx: AreaTx, before: Date, limit?: number): Promise<RecordListRun[]> {
  if (await keepsAllAfterRestore(tx)) return []
  const sql = sqlOf(tx)
  const runs = all(
    await sql<RecordListRun>`
      select r.id as "runId", r.event_count as number, coalesce(r.event_digest, '') as digest from runs r
      where r.area_id = ${tx.area} and r.ended_at < ${before} and r.record_deleted_by is null and r.listed_count >= r.event_count
        and not exists (select 1 from action_attempts a where a.area_id = r.area_id and a.run_id = r.id and a.ended_at is null)
        and record_may_go(r.area_id, r.id, ${before})
      order by r.ended_at, r.id limit ${pageSize(limit, 1000, 1000)} for update of r skip locked`,
  )
  if (runs.length === 0) return runs
  // others have the conversation before its runs, and can have a case when they come to name one of its runs
  const free = all(
    await sql<{ id: string }>`
      with mine as materialized (select id, case_id from runs where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runs.map(({ runId }) => runId))}::text::jsonb))),
        held as materialized (select id from cases where area_id = ${tx.area} and id in (select case_id from mine) for update skip locked),
        talks as materialized (select case_id from conversations where area_id = ${tx.area} and case_id in (select case_id from mine) for update skip locked)
      select m.id from mine m where m.case_id in (select id from held)
        and (m.case_id in (select case_id from talks) or not exists (select 1 from conversations c where c.area_id = ${tx.area} and c.case_id = m.case_id))`,
  )
  const ids = new Set(free.map(({ id }) => id))
  return runs.filter(({ runId }) => ids.has(runId))
}

/** Deletes the records of these runs. The database refuses it before the time that the area says. */
export async function deleteRunRecords(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`select delete_run_records(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
  await endTeams(tx, runIds)
  await forgetHeaders(tx, runIds)
  await forgetEventMessages(tx, runIds)
  await forgetAsked(tx, runIds)
  await forgetTalks(tx, runIds)
  await forgetAskedTasks(tx, runIds)
  await forgetConnectionWaits(tx, runIds)
  await forgetPageWaits(tx, runIds)
  await forgetNotes(tx, runIds)
  await forgetLeaving(tx, runIds)
  await forgetReadPages(tx, runIds)
  await forgetPagePieces(tx, runIds)
  await forgetFileLinks(tx, runIds)
  await forgetScheduleCalls(tx, runIds)
  await forgetRunFiles(tx, runIds)
  await forgetComputers(tx, runIds)
  await forgetWorkbenches(tx, runIds)
  await forgetTurns(tx, runIds)
  await forgetScores(tx, runIds)
  await deleteCaseTests(tx, runIds)
  await deleteSetRuns(tx, runIds)
  await deleteClassWords(tx, runIds)
  await deleteWrongCases(tx, runIds)
  await forgetKeptChanges(tx, runIds)
  await forgetStepsInBases(tx, runIds)
}

/** What the start of these runs brought for the systems that they call: such a header can name a customer. */
async function forgetHeaders(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`update runs set passed_on = null where area_id = ${tx.area} and passed_on is not null and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** Notes in the runs which event of the area says that their records were deleted. */
export async function markRecordsDeleted(tx: AreaTx, runIds: readonly string[], areaEvent: number): Promise<void> {
  await sqlOf(tx)`
    update runs set record_deleted_by = ${areaEvent} where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** The runs whose records were deleted with this event of the area. */
export async function listRunsDeletedBy(tx: AreaTx, areaEvent: number): Promise<RecordListRun[]> {
  return all(
    await sqlOf(tx)<RecordListRun>`
      select id as "runId", event_count as number, coalesce(event_digest, '') as digest from runs where area_id = ${tx.area} and record_deleted_by = ${areaEvent} order by id`,
  )
}

/**
 * Deletes the key and every value of a case. Its runs; `open` when one of them is not over; `held` when it has to stay for a legal case; null when there is no such case.
 * What it has put into knowledge bases stays, and nothing there leads to the case any more. With `erase` (now) it goes too: `erased` says how much.
 */
export async function forgetCase(tx: AreaTx, caseId: string, { erase = null, at = null }: { erase?: Date | null; at?: Date | null } = {}): Promise<{ runs: string[]; wasForgotten: boolean; erased: Array<{ base: string; texts: number }> } | 'open' | 'held' | null> {
  const sql = sqlOf(tx)
  const before = one(await sql<{ was: boolean; key: string }>`select data_key_destroyed_at is not null as was, key from cases where area_id = ${tx.area} and id = ${caseId}`)
  if (!before) return null
  if (!(await holdWorkOfCase(tx, caseId))) return (await isCaseHeld(tx, caseId)) ? 'held' : 'open'
  const [row] = await sql<{ runs: string | null }>`select to_json(forget_case(${caseId}))::text as runs`
  // what went to a worker and came back from it stays there for an hour
  if (row!.runs !== null) await sql`delete from worker_calls where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${row!.runs}::text::jsonb))`
  if (row!.runs === null) return (await isCaseHeld(tx, caseId)) ? 'held' : 'open'
  const runs = JSON.parse(row!.runs) as string[]
  await forgetHeaders(tx, runs)
  await forgetEventMessages(tx, runs)
  await forgetAsked(tx, runs)
  await forgetTalks(tx, runs)
  await forgetAskedTasks(tx, runs)
  await forgetConnectionWaits(tx, runs)
  await forgetPageWaits(tx, runs)
  await forgetNotes(tx, runs)
  await forgetLeaving(tx, runs)
  await forgetReadPages(tx, runs)
  await forgetPagePieces(tx, runs)
  await forgetFileLinks(tx, runs)
  await forgetScheduleCalls(tx, runs)
  await forgetRunFiles(tx, runs)
  await forgetComputers(tx, runs)
  await forgetWorkbenches(tx, runs)
  await forgetTurns(tx, runs)
  await forgetScores(tx, runs)
  await forgetCaseTests(tx, runs)
  await forgetSetRuns(tx, runs)
  await forgetClassWords(tx, runs)
  await forgetMemoryOf(tx, caseId, runs, { caseKey: before.key, at })
  await forgetKeptChanges(tx, runs)
  await forgetKeptOfTry(tx, caseId)
  const erased = erase === null ? [] : await eraseDocumentsOfCase(tx, caseId, erase)
  await forgetStepsInBases(tx, runs)
  return { runs, wasForgotten: before.was, erased }
}

/**
 * Deletes the values of some runs of a case that goes on, such as the oldest messages of a conversation. The key of the case stays for the others.
 * Gives those of them that are of this case. Null: one of them is not over, or the case has to stay for a legal case, and nothing was deleted. The caller holds the conversation.
 */
export async function forgetRuns(tx: AreaTx, caseId: string, runIds: readonly string[], at: Date | null = null): Promise<string[] | null> {
  const sql = sqlOf(tx)
  // before their runs, as everybody who settles one
  await sql`select id from action_attempts where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)) order by id for update`
  const [row] = await sql<{ runs: string | null }>`select to_jsonb(forget_runs(${caseId}, array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))))::text as runs`
  const runs = row!.runs === null ? null : (JSON.parse(row!.runs) as string[])
  if (!runs) return null
  await sql`delete from worker_calls where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))`
  await forgetHeaders(tx, runs)
  await forgetEventMessages(tx, runs)
  await forgetAsked(tx, runs)
  await forgetTalks(tx, runs)
  await forgetAskedTasks(tx, runs)
  await forgetConnectionWaits(tx, runs)
  await forgetPageWaits(tx, runs)
  await forgetNotes(tx, runs)
  await forgetLeaving(tx, runs)
  await forgetReadPages(tx, runs)
  await forgetPagePieces(tx, runs)
  await forgetFileLinks(tx, runs)
  await forgetScheduleCalls(tx, runs)
  await forgetRunFiles(tx, runs)
  await forgetComputers(tx, runs)
  await forgetWorkbenches(tx, runs)
  await forgetTurns(tx, runs)
  await forgetScores(tx, runs)
  await forgetCaseTests(tx, runs)
  await forgetSetRuns(tx, runs)
  await forgetClassWords(tx, runs)
  await forgetMemoryOf(tx, caseId, runs, { at })
  await forgetStepsInBases(tx, runs)
  return runs
}

/** Whether the record of this run, its values or the personal data of its case were deleted. Then it never goes on: what it would write, nobody deletes. */
export async function isRunDeleted(tx: AreaTx, runId: string): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ is: boolean }>`
    select r.record_deleted_by is not null or c.data_key_destroyed_at is not null or r.values_deleted_at is not null as is from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.area_id = ${tx.area} and r.id = ${runId}`
  return row?.is ?? false
}

/** Deletes the keys of cases without data, which can hold a name, once they hold back no second start any more. */
export async function deleteOldCaseKeys(tx: AreaTx, at: Date): Promise<void> {
  await sqlOf(tx)`update cases set key = 'deleted ' || id where area_id = ${tx.area} and data_key_destroyed_at is not null and key_until <= ${at} and key <> 'deleted ' || id`
}

/** `engine`: only what the engine keeps of it goes. The run and its values stay. */
export type CleanUp = 'engine' | 'values' | 'record'

/** The engine forgets these runs as soon as they are over. None of them can be tried again then. */
export async function letEngineForget(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  if (runIds.length === 0) return
  await sqlOf(tx)`update runs set cleanup_due = 'engine' where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and cleanup_due is null`
}

/** Runs that still have bytes in the object store, or rows in the engine, which have to go. By their ids, after the run `after`. */
export async function listCleanUps(tx: AreaTx, page: { after?: string; limit?: number } = {}): Promise<Array<{ runId: string; what: CleanUp }>> {
  return all(
    await sqlOf(tx)<{ runId: string; what: CleanUp }>`
      select id as "runId", cleanup_due as what from runs where area_id = ${tx.area} and cleanup_due is not null and id > ${page.after ?? ''} order by id limit ${pageSize(page.limit)}`,
  )
}

/** False: since then, more of the run has to go. */
export async function endCleanUp(tx: AreaTx, runId: string, what: CleanUp): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`update runs set cleanup_due = null where area_id = ${tx.area} and id = ${runId} and cleanup_due = ${what} returning id`
  if (rows.length > 0 && what === 'record') {
    await sql`delete from trigger_events where area_id = ${tx.area} and run_id = ${runId}`
    await sql`delete from worker_calls where area_id = ${tx.area} and run_id = ${runId}`
  }
  return rows.length > 0
}
