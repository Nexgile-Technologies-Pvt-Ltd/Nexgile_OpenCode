/** What an agent saw (KDL-4): the question and the digest of the answer. The answer itself lies encrypted in the object store. */
import type { SeenPage } from '../contracts/documents.ts'
import type { JsonObject } from '../contracts/json.ts'
import type { SeenThrough } from '../contracts/scope.ts'
import { all, type AreaTx, rowsOfEach, sqlOf } from './internal.ts'
import type { SenderDoubt } from './mail-sender.ts'
import { keepsAllAfterRestore } from './recovery.ts'
import { runFamilies, runFamily } from './run-family.ts'

export interface ObservationRow {
  id: string
  runId: string
  tool: SeenThrough
  input: JsonObject
  forPerson: string | null
  at: Date
  /** Of the record, when the system tells one. */
  version: string | null
  /** SHA-256 of the answer. */
  digest: string
  /** The encrypted bytes in the object store. */
  kept: { digest: string; size: number; keyId: string | null; until: Date }
  /** The bytes are gone: the time to keep them is over. */
  deletedAt: Date | null
  /** Null: it is no read of documents. */
  documents: SeenPage[] | null
  /** The step whose answer was held to what these pages say. */
  decidedIn: string | null
}

/** The same number again changes nothing. */
export async function addObservation(tx: AreaTx, seen: Omit<ObservationRow, 'deletedAt' | 'documents' | 'decidedIn'> & { documents?: SeenPage[] | null; mailSender?: SenderDoubt | null }): Promise<void> {
  await sqlOf(tx)`
    insert into observations (area_id, id, run_id, tool_kind, tool, input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, documents, mail_sender)
    values (${tx.area}, ${seen.id}, ${seen.runId}, ${seen.tool.kind}, ${seen.tool.id}, ${JSON.stringify(seen.input)}::text::jsonb, ${seen.forPerson}, ${seen.at}, ${seen.version}, ${seen.digest},
      ${seen.kept.digest}, ${seen.kept.size}, ${seen.kept.keyId}, ${seen.kept.until}, ${seen.documents ? JSON.stringify(seen.documents) : null}::text::jsonb, ${seen.mailSender ?? null})
    on conflict (area_id, id) do nothing`
}

interface RawObservation {
  id: string
  run_id: string
  tool_kind: SeenThrough['kind']
  tool: string
  input: string
  for_person: string | null
  at: Date
  version: string | null
  digest: string
  kept_digest: string
  kept_size: string
  key_id: string | null
  keep_until: Date
  deleted_at: Date | null
  documents: string | null
  decided_in: string | null
}

const toObservation = (row: RawObservation): ObservationRow => ({
  id: row.id,
  runId: row.run_id,
  tool: { kind: row.tool_kind, id: row.tool } as SeenThrough,
  input: JSON.parse(row.input) as JsonObject,
  forPerson: row.for_person,
  at: row.at,
  version: row.version,
  digest: row.digest,
  kept: { digest: row.kept_digest, size: Number(row.kept_size), keyId: row.key_id, until: row.keep_until },
  deletedAt: row.deleted_at,
  documents: row.documents === null ? null : (JSON.parse(row.documents) as SeenPage[]),
  decidedIn: row.decided_in,
})

/** Those of `ids` that this run has read, or a run that belongs together with it, the oldest first. What any other run has read is not here. */
export async function getObservations(tx: AreaTx, runId: string, ids: readonly string[]): Promise<ObservationRow[]> {
  if (ids.length === 0) return []
  const runs = await runsThatRead(tx, runId, ids)
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at, documents::text as documents, decided_in
    from (select distinct named from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) named) ids
      cross join lateral (select * from observations where area_id = ${tx.area} and id = named offset 0) one where run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) order by at, id`
  return rows.map(toObservation)
}

/** Those of them of which something is left: the record of the others was deleted, so nobody can ask any more whether they still hold. */
export async function listKeptObservations(tx: AreaTx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await sqlOf(tx)<{ id: string }>`
    select id from observations where area_id = ${tx.area} and digest <> '' and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  const kept = new Set(all(rows).map(({ id }) => id))
  return ids.filter((id) => kept.has(id))
}

/**
 * This run, and those that have read one of these observations and belong together with it: a workflow started another one, or both were
 * started by the same one, or one repeats the other, or they answer messages of the same conversation.
 */
export async function runsThatRead(tx: AreaTx, runId: string, observationIds: readonly string[]): Promise<string[]> {
  // the runs are found first, as a list: with an "or", or as a query in the "in", PostgreSQL reads every run of the area
  const rows = await sqlOf(tx)<{ run: string }>`
    with recursive up as (
      select id as run, id, parent_run_id, repeats_run_id, case_id, workflow from runs
      where area_id = ${tx.area} and id = any(array(
        select ${runId}::text
        union all select run_id from observations where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb)))))
      union all select up.run, r.id, r.parent_run_id, r.repeats_run_id, r.case_id, r.workflow from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ), first as (select run, case when workflow like 'chat:%' then 'case ' || case_id else id end as id from up where parent_run_id is null and repeats_run_id is null)
    select run from first where id = (select id from first where run = ${runId}) order by run`
  return rows.map(({ run }) => run)
}

/**
 * When this run, or one that belongs together with it, has changed something outside, or may have: the moment when the system had done it.
 * Where nobody knows whether it did, the moment of the call.
 */
export async function ownChanges(tx: AreaTx, runId: string): Promise<Date[]> {
  const rows = await sqlOf(tx)<{ at: Date }>`
    with recursive ${runFamily(tx, runId)}
    select coalesce(least(a.answered_at, a.ended_at), a.sent_at) as at from action_attempts a join family f on a.run_id = f.id
    where a.area_id = ${tx.area} and a.state in ('sent', 'done', 'unknown') order by at`
  return rows.map(({ at }) => at)
}

export async function listObservations(tx: AreaTx, runId: string): Promise<ObservationRow[]> {
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at, documents::text as documents, decided_in
    from observations where area_id = ${tx.area} and run_id = ${runId} order by at, id`
  return rows.map(toObservation)
}

/**
 * What was read in the name of a person who is not `reader`: by each of these runs, and by the runs that it is connected with, because a workflow started
 * another one and took its result. Null: whoever asks is no person.
 */
export async function readForOthers(tx: AreaTx, runIds: readonly string[], reader: string | null): Promise<Map<string, Array<{ id: string; runId: string; tool: SeenThrough }>>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<Pick<RawObservation, 'id' | 'run_id' | 'tool_kind' | 'tool'> & { of: string }>`
    with recursive ${runFamilies(tx, runIds)}, found as materialized (
      select f.seed, o.* from families f cross join lateral (
        select id, run_id, tool_kind, tool, at from observations
        where area_id = ${tx.area} and run_id = f.id and for_person is not null and for_person is distinct from ${reader}::text offset 0) o
    )
    select s.run as of, id, run_id, tool_kind, tool from found join seeds s using (seed) order by at, id`
  return rowsOfEach(rows.map((row) => ({ of: row.of, id: row.id, runId: row.run_id, tool: { kind: row.tool_kind, id: row.tool } as SeenThrough })))
}

/** The answer of a step was held to what the pages of these reads say. */
export async function markDecided(tx: AreaTx, runId: string, ids: readonly string[], step: string): Promise<void> {
  await sqlOf(tx)`
    update observations set decided_in = ${step} where area_id = ${tx.area} and decided_in is null and id = any(array(
      select one.id from (select distinct named from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) named) names
      cross join lateral (select id from observations where area_id = ${tx.area} and id = named and run_id = ${runId} and documents is not null and decided_in is null offset 0) one))`
}

/**
 * The model of this step has heard what was decided by these reads and has said something itself. For what it said, each of them becomes one
 * more row that is not decided. The read itself stays decided for whoever takes the values of the decision. Gives the numbers of the new rows,
 * `<read><mark>`, the same ones each time. They have no bytes of their own.
 */
export async function passOn(tx: AreaTx, runId: string, ids: readonly string[], mark: string): Promise<string[]> {
  if (ids.length === 0) return []
  const runs = await runsThatRead(tx, runId, ids)
  const rows = await sqlOf(tx)<{ id: string }>`
    with decided as (
      select one.*, one.id || ${mark}::text as passed_on from (select distinct named from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) named) ids
      cross join lateral (select * from observations where area_id = ${tx.area} and id = named offset 0) one
      where run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) and documents is not null and decided_in is not null
    ), added as (
      insert into observations (area_id, id, run_id, tool_kind, tool, input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at, documents)
      select area_id, passed_on, run_id, tool_kind, tool, input, for_person, at, version, digest, kept_digest, 0, null, keep_until, at, documents from decided
      on conflict (area_id, id) do nothing
    )
    select passed_on as id from decided order by at, id`
  return rows.map(({ id }) => id)
}

/** Observations whose time is over by `now` and whose bytes are still there, at most `limit`. Delete the bytes, then call `forgetObservation`. */
export async function overdueObservations(tx: AreaTx, now: Date, limit = 100): Promise<ObservationRow[]> {
  if (await keepsAllAfterRestore(tx)) return []
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at, documents::text as documents, decided_in
    from observations o where area_id = ${tx.area} and keep_until <= ${now} and deleted_at is null
      and not exists (select 1 from legal_holds h join runs r on r.area_id = h.area_id and r.case_id = h.target where h.area_id = ${tx.area} and h.kind = 'case' and h.ended_at is null and r.id = o.run_id)
    order by keep_until limit ${limit}`
  return rows.map(toObservation)
}

/** Notes that the bytes are gone. The digest stays: it still shows what a decision rested on. */
export async function forgetObservation(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update observations set deleted_at = ${at} where area_id = ${tx.area} and id = ${id} and deleted_at is null returning id`).length > 0
}
