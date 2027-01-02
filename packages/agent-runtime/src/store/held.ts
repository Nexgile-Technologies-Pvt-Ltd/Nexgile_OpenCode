/**
 * What the Runtime holds of a case, for whoever has to find the cases of a person (RTM-8, `../record/find.ts`). The columns are those that
 * `forget_case` empties (0009_record_deletion.sql and what came after it): a value that a deletion takes away is one that a search has to read.
 */
import type { Json } from '../contracts/json.ts'
import type { HiddenValueRow } from './hidden-values.ts'
import type { QuestionFile } from './inbox.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

/** A run with what its case is called. */
export interface RunOfCase {
  caseId: string
  /** The key of the case. */
  key: string
  package: string
  workflow: string
  /** Of a try of a draft. */
  isTry: boolean
  /** The personal data of the case was deleted, or its last record. */
  isForgotten: boolean
  runId: string
  subject: string | null
  createdAt: Date
  endedAt: Date | null
  /** The number of its last event. */
  events: number
  /** The record was deleted after its time. */
  recordDeleted: boolean
}

/**
 * The runs of the area, those of a case one after the other. `caseId`: of this case alone. That the case comes after the last one too is said by
 * itself: PostgreSQL does not see that it follows, and would go through all cases from the first for each page.
 */
export async function listRunsByCase(tx: AreaTx, page: { after?: { caseId: string; runId: string }; caseId?: string; limit?: number } = {}): Promise<RunOfCase[]> {
  const part = partOf(tx)
  const { caseId, runId } = page.after ?? { caseId: '', runId: '' }
  return all(
    await sqlOf(tx)<RunOfCase>`
      select c.id as "caseId", c.key, c.package, c.workflow, c.is_try as "isTry", c.data_key_destroyed_at is not null as "isForgotten",
        r.id as "runId", r.subject, r.created_at as "createdAt", r.ended_at as "endedAt", r.event_count as events, r.record_deleted_by is not null as "recordDeleted"
      from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.area_id = ${tx.area} and (r.case_id, r.id) > (${caseId}, ${runId}) and c.id >= ${caseId} ${page.caseId === undefined ? part`` : part`and r.case_id = ${page.caseId}`}
      order by r.case_id, r.id limit ${pageSize(page.limit, 1000, 200)}`,
  )
}

export async function countRuns(tx: AreaTx): Promise<number> {
  return one(await sqlOf(tx)<{ runs: number }>`select count(*)::float8 as runs from runs where area_id = ${tx.area}`)!.runs
}

/** How many runs of each state began since then. */
export async function countRunsSince(tx: AreaTx, since: Date): Promise<Record<string, number>> {
  const rows = all(await sqlOf(tx)<{ state: string; runs: number }>`select state, count(*)::float8 as runs from runs where area_id = ${tx.area} and created_at >= ${since} group by state order by state`)
  return Object.fromEntries(rows.map(({ state, runs }) => [state, runs]))
}

export type HeldIn = 'run' | 'step' | 'action' | 'approval' | 'question' | 'answer' | 'file' | 'read' | 'wait' | 'tag' | 'document'

export interface HeldValue {
  in: HeldIn
  /** The step, the call, or the id of the row. */
  name: string
  values: Json
  /** Large values, which lie in the object store with their run. */
  large: Array<{ digest: string; size: number }>
  /** For the next page. */
  place: string
}

/** What the rows of a run hold of values and of what people wrote. What a deletion has emptied is left out. */
export async function listHeldValues(tx: AreaTx, runId: string, page: { after?: string; limit?: number } = {}): Promise<HeldValue[]> {
  const rows = await sqlOf(tx)<Omit<HeldValue, 'values' | 'large'> & { values: string; large: string }>`
    with asked as (
      select 'approval' as held, id, title, request, request_digest, request_size, null::jsonb as answer, null as answer_digest, null::bigint as answer_size, ended_reason from approvals where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'question', id, title, request, request_digest, request_size, answer, answer_digest, answer_size, ended_reason from questions where area_id = ${tx.area} and run_id = ${runId}
    ), held as (
      select 'run' as held, id as name, jsonb_build_array(input, output, error, passed_on) as vals, jsonb_build_array(jsonb_build_array(input_digest, input_size), jsonb_build_array(output_digest, output_size)) as large
        from runs where area_id = ${tx.area} and id = ${runId}
      union all
      select 'step', key || '#' || attempt, jsonb_build_array(input, output, error), jsonb_build_array(jsonb_build_array(input_digest, input_size), jsonb_build_array(output_digest, output_size))
        from run_steps where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'action', id, jsonb_build_array(input, output, error, proof, contradiction, note, notes, key_fields, receipt, otherwise), jsonb_build_array(jsonb_build_array(input_digest, input_size), jsonb_build_array(output_digest, output_size))
        from action_attempts where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'read', id, jsonb_build_array(input, documents), '[]' from observations where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'read', 'call ' || id, to_jsonb(begins), '[]' from schedule_calls where area_id = ${tx.area} and run_id = ${runId} and begins is not null
      union all
      select 'question', request_key || '#' || retries || '.' || round, asks::jsonb, '[]' from asked_back where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'wait', step, to_jsonb(key), '[]' from event_waits where area_id = ${tx.area} and run_id = ${runId}
      union all
      select held, id, jsonb_build_array(title, request, answer, ended_reason), jsonb_build_array(jsonb_build_array(request_digest, request_size), jsonb_build_array(answer_digest, answer_size)) from asked
      union all
      select 'answer', d.id, jsonb_build_array(d.reason, d.own_reason, d.wanted, d.saw), '[]'
        from asked a join decisions d on d.area_id = ${tx.area} and ((a.held = 'approval' and d.approval_id = a.id) or (a.held = 'question' and d.question_id = a.id))
      union all
      select 'answer', o.id, jsonb_build_array(o.given, o.party, o.answer), jsonb_build_array(jsonb_build_array(o.answer_digest, o.answer_size))
        from asked a join outside_people o on o.area_id = ${tx.area} and ((a.held = 'approval' and o.approval_id = a.id) or (a.held = 'question' and o.question_id = a.id))
        where o.given is not null or o.party is not null or o.answer is not null or o.answer_digest is not null
      union all
      select 'answer', id, jsonb_build_array(reason, note), '[]' from class_changes where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'answer', stop_id, to_jsonb(reason), '[]' from held_runs where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'file', f.id, to_jsonb(f.name), '[]' from asked a join question_files f on a.held = 'question' and f.area_id = ${tx.area} and f.question_id = a.id and f.state <> 'gone'
      union all
      select 'tag', (row_number() over (order by tag collate "C"))::text, to_jsonb(tag), '[]' from run_tags where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'document', base_id || ' ' || step, documents, '[]' from knowledge_from_runs where area_id = ${tx.area} and run_id = ${runId}
      union all
      select 'file', id, to_jsonb(name), '[]' from files where area_id = ${tx.area} and run_id = ${runId} and state <> 'gone'
    )
    select held as "in", name, vals::text as values, large::text as large, held || ' ' || name as place from held
    where held || ' ' || name > ${page.after ?? ''} order by place limit ${pageSize(page.limit, 1000, 100)}`
  return rows.map((row) => ({ ...row, values: JSON.parse(row.values) as Json, large: (JSON.parse(row.large) as Array<[string | null, number | null]>).flatMap(([digest, size]) => (digest && size !== null ? [{ digest, size }] : [])) }))
}

export interface HeldOfRun {
  id: string
  runId: string
  values: Json
}

/** What senders called their events and what these held, as long as it is there, and what people noted at an answer about two sources. Their tables have no index by the run, so all are read once. */
export async function listHeldEvents(tx: AreaTx, page: { after?: string; limit?: number } = {}): Promise<HeldOfRun[]> {
  const rows = await sqlOf(tx)<Omit<HeldOfRun, 'values'> & { values: string }>`
    select id, run_id as "runId", jsonb_build_array(key, body, error)::text as values from trigger_events
    where area_id = ${tx.area} and run_id is not null and id > ${page.after ?? ''} order by id limit ${pageSize(page.limit, 1000, 500)}`
  return rows.map((row) => ({ ...row, values: JSON.parse(row.values) as Json }))
}

export async function listHeldNotes(tx: AreaTx): Promise<HeldOfRun[]> {
  return all(await sqlOf(tx)<{ id: string; runId: string; values: string }>`select agent || ' ' || field as id, run_id as "runId", note as values from source_answers where area_id = ${tx.area} and note is not null and run_id is not null`)
}

/** Every value of a case that has a sign, still encrypted. */
export async function listHiddenValues(tx: AreaTx, caseId: string): Promise<HiddenValueRow[]> {
  return all(
    await sqlOf(tx)<HiddenValueRow>`
      select v.kind, v.number, s.tag, v.ciphertext, v.key_id as "keyId" from hidden_values v join case_signs s on s.area_id = v.area_id and s.case_id = v.case_id
      where v.area_id = ${tx.area} and v.case_id = ${caseId} and v.kind <> 'moved_by' order by v.kind, v.number`,
  )
}

/** The files that people gave with their answers in all runs of a case, the oldest first. The bytes lie under the run. */
export async function listFilesOfCase(tx: AreaTx, caseId: string): Promise<Array<QuestionFile & { runId: string }>> {
  return all(
    await sqlOf(tx)<QuestionFile & { runId: string }>`
      select f.id, f.question_id as "questionId", coalesce('outside:' || f.outside_id, f.person_id) as "personId", f.field, f.name, f.type, f.digest, f.size::float8 as size, f.told, f.added_at as "addedAt", q.run_id as "runId"
      from runs r join questions q on q.area_id = r.area_id and q.run_id = r.id join question_files f on f.area_id = q.area_id and f.question_id = q.id
      where r.area_id = ${tx.area} and r.case_id = ${caseId} and f.state <> 'gone' order by f.added_at, f.id`,
  )
}
