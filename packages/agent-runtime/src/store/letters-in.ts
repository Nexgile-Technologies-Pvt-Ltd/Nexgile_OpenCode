/**
 * Letters with which a run began, or that came for one later, so that the same letter is known again when it comes to another address (docs/agents/the-same-letter.md). Only digests stand here
 * (`../came-again/letters.ts`), for `LETTERS_KEPT_MS`.
 */
import type { RunConnections } from '../connection-choices/choose.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'
import type { RunState } from './runs.ts'

/** For so long a letter is known again. */
export const LETTERS_KEPT_MS = 30 * 86_400_000
/** A program that sends the same letter again and again makes no list of thousands. */
const MOST_LIKE = 50

export interface NewLetterIn {
  runId: string
  /** 0: the run began with it. Else the number of what came later (`countCameAgain`). */
  number: number
  caseId: string
  print: string
  beside: readonly string[]
  way: string
  writtenAt: Date
  at: Date
}

export interface LetterLike extends Omit<NewLetterIn, 'print'> {
  /** The run that has the case now, and its state. */
  now: { runId: string; state: RunState; connections: RunConnections | null }
  /** The key of the case, when a second start of the case gets its run now. Null: it does not any more, or its data is deleted. */
  key: string | null
}

/** Until the transaction ends, nobody else decides about the same letter: two programs can get it at the same moment, each from another mailbox. Always in the same order. */
export async function lockLetters(tx: AreaTx, prints: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    select pg_advisory_xact_lock(key) from (
      select distinct hashtextextended(${`letters_in/${tx.area}/`} || print, 0) as key from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print) order by key
    ) keys`
}

export async function addLetterIn(tx: AreaTx, { runId, number, caseId, print, beside, way, writtenAt, at }: NewLetterIn): Promise<void> {
  await sqlOf(tx)`
    insert into letters_in (area_id, run_id, number, case_id, print, beside, way, written_at, at)
    values (${tx.area}, ${runId}, ${number}, ${caseId}, ${print}, array(select jsonb_array_elements_text(${JSON.stringify(beside)}::text::jsonb)), ${way}, ${writtenAt}, ${at})`
}

/** Those with the same words of the same writer for the same workflow, the newest first. `prints`: with each key of the Runtime. */
export async function listLettersLike(tx: AreaTx, prints: readonly string[], { since, at }: { since: Date; at: Date }): Promise<LetterLike[]> {
  interface Raw extends Omit<LetterLike, 'now'> { now: string; state: RunState; connections: string | null }
  const rows = all(await sqlOf(tx)<Raw>`
    select l.run_id as "runId", l.number, l.case_id as "caseId", l.beside, l.way, l.written_at as "writtenAt", l.at, c.run_id as now, r.state, r.connections::text as connections,
      case when c.key_until > ${at} and c.data_key_destroyed_at is null then c.key end as key
    from letters_in l join cases c on c.area_id = l.area_id and c.id = l.case_id join runs r on r.area_id = c.area_id and r.id = c.run_id
    where l.area_id = ${tx.area} and l.print = any (array(select jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb))) and l.at > ${since}
    order by l.at desc, l.run_id desc, l.number desc limit ${MOST_LIKE}`)
  return rows.map(({ now, state, connections, ...row }) => ({ ...row, now: { runId: now, state, connections: connections === null ? null : (JSON.parse(connections) as RunConnections) } }))
}

/** With the personal data of its case, nobody knows a letter again. */
export async function forgetLettersIn(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from letters_in where area_id = ${tx.area} and run_id = any (array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}

export async function deleteOldLettersIn(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from letters_in where area_id = ${tx.area} and at < ${before}`
}
