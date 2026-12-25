/** What an agent saw (KDL-4): the question and the digest of the answer. The answer itself lies encrypted in the object store. */
import type { JsonObject } from '../contracts/json.ts'
import type { ToolRef } from '../contracts/scope.ts'
import { sqlOf, type AreaTx } from './internal.ts'

export interface ObservationRow {
  id: string
  runId: string
  tool: ToolRef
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
}

export async function addObservation(tx: AreaTx, seen: Omit<ObservationRow, 'deletedAt'>): Promise<void> {
  await sqlOf(tx)`
    insert into observations (area_id, id, run_id, tool_kind, tool, input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until)
    values (${tx.area}, ${seen.id}, ${seen.runId}, ${seen.tool.kind}, ${seen.tool.id}, ${JSON.stringify(seen.input)}::text::jsonb, ${seen.forPerson}, ${seen.at}, ${seen.version}, ${seen.digest},
      ${seen.kept.digest}, ${seen.kept.size}, ${seen.kept.keyId}, ${seen.kept.until})`
}

interface RawObservation {
  id: string
  run_id: string
  tool_kind: ToolRef['kind']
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
}

const toObservation = (row: RawObservation): ObservationRow => ({
  id: row.id,
  runId: row.run_id,
  tool: { kind: row.tool_kind, id: row.tool },
  input: JSON.parse(row.input) as JsonObject,
  forPerson: row.for_person,
  at: row.at,
  version: row.version,
  digest: row.digest,
  kept: { digest: row.kept_digest, size: Number(row.kept_size), keyId: row.key_id, until: row.keep_until },
  deletedAt: row.deleted_at,
})

/** Those of `ids` that this run has read, or a run that belongs together with it, the oldest first. What any other run has read is not here. */
export async function getObservations(tx: AreaTx, runId: string, ids: readonly string[]): Promise<ObservationRow[]> {
  if (ids.length === 0) return []
  const runs = await runsThatRead(tx, runId, ids)
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at
    from observations where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb)))
      and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) order by at, id`
  return rows.map(toObservation)
}

/**
 * This run, and those that have read one of these observations and belong together with it: a workflow started another one, or both were
 * started by the same one.
 */
export async function runsThatRead(tx: AreaTx, runId: string, observationIds: readonly string[]): Promise<string[]> {
  const rows = await sqlOf(tx)<{ run: string }>`
    with recursive up as (
      select id as run, id, parent_run_id from runs
      where area_id = ${tx.area} and (id = ${runId} or id in (
        select run_id from observations where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb)))))
      union all select up.run, r.id, r.parent_run_id from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    ), first as (select run, id from up where parent_run_id is null)
    select run from first where id = (select id from first where run = ${runId}) order by run`
  return rows.map(({ run }) => run)
}

export async function listObservations(tx: AreaTx, runId: string): Promise<ObservationRow[]> {
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at
    from observations where area_id = ${tx.area} and run_id = ${runId} order by at, id`
  return rows.map(toObservation)
}

/**
 * What was read in the name of a person who is not `reader`: by this run, and by the runs that it is connected with, because a workflow started
 * another one and took its result. Null: whoever asks is no person.
 */
export async function readForOthers(tx: AreaTx, runId: string, reader: string | null): Promise<Array<{ id: string; runId: string; tool: ToolRef }>> {
  const rows = await sqlOf(tx)<Pick<RawObservation, 'id' | 'run_id' | 'tool_kind' | 'tool'>>`
    with recursive up as (
      select id, parent_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    ), family as (
      select id from up where parent_run_id is null
      union all select r.id from runs r join family f on r.parent_run_id = f.id where r.area_id = ${tx.area}
    )
    select o.id, o.run_id, o.tool_kind, o.tool from observations o join family f on o.run_id = f.id
    where o.area_id = ${tx.area} and o.for_person is not null and o.for_person is distinct from ${reader}::text order by o.at, o.id`
  return rows.map((row) => ({ id: row.id, runId: row.run_id, tool: { kind: row.tool_kind, id: row.tool } }))
}

/** Observations whose time is over by `now` and whose bytes are still there, at most `limit`. Delete the bytes, then call `forgetObservation`. */
export async function overdueObservations(tx: AreaTx, now: Date, limit = 100): Promise<ObservationRow[]> {
  const rows = await sqlOf(tx)<RawObservation>`
    select id, run_id, tool_kind, tool, input::text as input, for_person, at, version, digest, kept_digest, kept_size, key_id, keep_until, deleted_at
    from observations where area_id = ${tx.area} and keep_until <= ${now} and deleted_at is null order by keep_until limit ${limit}`
  return rows.map(toObservation)
}

/** Notes that the bytes are gone. The digest stays: it still shows what a decision rested on. */
export async function forgetObservation(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update observations set deleted_at = ${at} where area_id = ${tx.area} and id = ${id} and deleted_at is null returning id`).length > 0
}
