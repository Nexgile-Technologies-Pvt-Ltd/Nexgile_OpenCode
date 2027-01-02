/**
 * Letters with which a run began, or that came for one later, and who wrote them, so that another agent does not remind somebody of money whose own letter nobody has answered yet
 * (docs/agents/letters-that-wait.md). Only digests stand here (`../letters-that-wait/marks.ts`), for `LETTERS_KEPT_MS`. Whether one of them still waits says the run, and no row.
 */
import { all, type AreaTx, sqlOf } from './internal.ts'
import { runFamilies, runFamily } from './run-family.ts'
import { mayBeThere } from './run-left.ts'
import type { RunState } from './runs.ts'

/** Somebody who writes every hour makes no list of thousands. */
const MOST_FOUND = 50
/** What a run has sent since: the first ones of it say whether it has answered. */
const MOST_SENT = 40

export interface NewLetterWaiting {
  runId: string
  /** 0: the run began with it. Else the number of what came later (`countCameAgain`). */
  number: number
  marks: ReadonlyArray<{ mark: string; isWriter: boolean }>
  writtenAt: Date
  at: Date
}
export interface LetterWaiting extends Omit<NewLetterWaiting, 'marks'> {
  /** Which of the marks it has. `isWriter`: one of them is who has written it. */
  marks: string[]
  isWriter: boolean
  /** It belongs to the work of the run that asks: this run, one that has started it, or one that it has started. */
  isOwn: boolean
  /** The run that has it now: the one that repeats it, or itself. */
  now: { runId: string; workflow: string; state: RunState }
}

export async function addLetterWaiting(tx: AreaTx, { runId, number, marks, writtenAt, at }: NewLetterWaiting): Promise<void> {
  if (marks.length === 0) return
  await sqlOf(tx)`
    insert into letters_waiting (area_id, run_id, number, mark, is_writer, written_at, at)
    select ${tx.area}, ${runId}, ${number}, m.mark, bool_or(m."isWriter"), ${writtenAt}, ${at} from jsonb_to_recordset(${JSON.stringify(marks)}::text::jsonb) m (mark text, "isWriter" boolean) group by m.mark`
}

/**
 * Those with one of these marks that can still wait for an answer, the newest first: their run goes on, or it has failed, or they came when it was over and nobody has read them. Whether
 * the run has answered them meanwhile, `listSentSince` says. `of`: the run that asks.
 */
export async function listLettersWaiting(tx: AreaTx, marks: readonly string[], { of, since }: { of: string; since: Date }): Promise<LetterWaiting[]> {
  interface Raw extends Omit<LetterWaiting, 'now'> { now: string; workflow: string; state: RunState }
  const rows = all(await sqlOf(tx)<Raw>`
    with recursive ${runFamily(tx, of)}, found as materialized (
      select l.run_id, l.number, bool_or(l.is_writer) as is_writer, jsonb_agg(l.mark order by l.mark) as marks, max(l.written_at) as written_at, max(l.at) as at
      from letters_waiting l where l.area_id = ${tx.area} and l.mark = any (array(select jsonb_array_elements_text(${JSON.stringify(marks)}::text::jsonb))) and l.at > ${since}
      group by l.run_id, l.number order by max(l.at) desc, l.run_id desc, l.number desc limit ${MOST_FOUND}
    )
    select l.run_id as "runId", l.number, l.is_writer as "isWriter", l.marks, l.written_at as "writtenAt", l.at, l.run_id in (select id from family) as "isOwn", r.id as now, r.workflow, r.state
    from found l join runs own on own.area_id = ${tx.area} and own.id = l.run_id join cases c on c.area_id = ${tx.area} and c.id = own.case_id join runs last on last.area_id = ${tx.area} and last.id = c.run_id
      join runs r on r.area_id = ${tx.area} and r.id = case when last.repeats_run_id is null then own.id else last.id end
    where c.data_key_destroyed_at is null and (r.ended_at is null or r.state in ('failed', 'overdue') or (l.run_id = c.run_id and l.number > c.came_read and l.at > r.ended_at))
    order by l.at desc, l.run_id desc, l.number desc`)
  return rows.map(({ now, workflow, state, ...row }) => ({ ...row, now: { runId: now, workflow, state } }))
}

export interface SentSince {
  /** The letter: its run and its number. */
  runId: string
  number: number
  /** `action`: an attempt of the ledger. `approval`, `question`: somebody outside was asked. */
  kind: 'action' | 'approval' | 'question'
  id: string
}
/** What the work of each of these letters has sent since it came, the first ones first. */
export async function listSentSince(tx: AreaTx, letters: ReadonlyArray<Pick<LetterWaiting, 'runId' | 'number' | 'at'>>): Promise<SentSince[]> {
  if (letters.length === 0) return []
  return all(await sqlOf(tx)<SentSince>`
    with recursive ${runFamilies(tx, [...new Set(letters.map(({ runId }) => runId))])}, letters as (
      select * from jsonb_to_recordset(${JSON.stringify(letters.map(({ runId, number, at }) => ({ runId, number, at })))}::text::jsonb) l ("runId" text, number integer, at timestamptz)
    ), runs_of as materialized (select s.run, f.id from seeds s join families f on f.seed = s.seed)
    select l."runId", l.number, s.kind, s.id from letters l cross join lateral (
      select * from (
        select 'action' as kind, a.id, a.claimed_at as at from runs_of o join action_attempts a on a.area_id = ${tx.area} and a.run_id = o.id where o.run = l."runId" and a.claimed_at >= l.at and a.undoes is null and ${mayBeThere(tx)}
        union all select 'approval', p.id, p.created_at from runs_of o join approvals p on p.area_id = ${tx.area} and p.run_id = o.id where o.run = l."runId" and p.created_at >= l.at and exists (select 1 from outside_people e where e.area_id = ${tx.area} and e.approval_id = p.id)
        union all select 'question', q.id, q.created_at from runs_of o join questions q on q.area_id = ${tx.area} and q.run_id = o.id where o.run = l."runId" and q.created_at >= l.at and exists (select 1 from outside_people e where e.area_id = ${tx.area} and e.question_id = q.id)
      ) each order by at, id limit ${MOST_SENT}
    ) s order by l."runId", l.number, s.at, s.id`)
}

/** With the personal data of its case, nobody finds a letter by who wrote it. */
export async function forgetLettersWaiting(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from letters_waiting where area_id = ${tx.area} and run_id = any (array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}

export async function deleteOldLettersWaiting(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from letters_waiting where area_id = ${tx.area} and at < ${before}`
}
