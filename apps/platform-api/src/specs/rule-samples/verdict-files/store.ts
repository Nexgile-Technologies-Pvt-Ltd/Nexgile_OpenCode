/**
 * EAS-6: the rows of the tables that came back (migration `verdict_files`). Whoever changes one holds the row of its sample and then its own.
 * An answer of an expert without an account is known by the name of the expert (`expertKey`) among the answers to a rule.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleGrade, RuleGradeEffect, VerdictFileState, VerdictRowProblem, VerdictSure } from '@nexgile/platform-client'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import { uuidArray } from '../../work-items/rules.ts'
import type { SampleRow } from '../store.ts'
import type { PlacedRow } from './place.ts'

export type RowEffect = RuleGradeEffect | 'same' | 'taken_back'

export interface FileRecord {
  id: string
  projectId: string
  sampleId: string
  number: number
  name: string
  expert: string | null
  state: VerdictFileState
  doubled: number
  broughtBy: string | null
  broughtAt: Date
  takenBy: string | null
  takenAt: Date | null
  takenBackBy: string | null
  takenBackAt: Date | null
  busyUntil: Date | null
  sampleWas: { size: number; isOpen: boolean } | null
}

export interface RowRecord extends PlacedRow {
  id: string
  position: number
  decided: boolean
  leftOut: boolean
  gradeId: string | null
  checkId: string | null
  effect: RowEffect | null
  point: number | null
  madePoint: boolean
}

const FILE = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", sample_id as "sampleId", number, name, expert, state, doubled, brought_by as "broughtBy", brought_at as "broughtAt", taken_by as "takenBy", taken_at as "takenAt",
  taken_back_by as "takenBackBy", taken_back_at as "takenBackAt", busy_until as "busyUntil", sample_was as "sampleWas"`

export async function filesOf(tx: OrgTx, sampleId: string): Promise<FileRecord[]> {
  return tx.named('specs.verdict_files.list')<FileRecord>`select ${FILE(tx)} from rule_sample_files where org_id = ${tx.orgId} and sample_id = ${sampleId} order by number desc`
}

export async function readFileRow(tx: OrgTx, sampleId: string, id: string, opts: { lock?: boolean } = {}): Promise<FileRecord | null> {
  const [row] = await tx.named('specs.verdict_files.read')<FileRecord>`
    select ${FILE(tx)} from rule_sample_files where org_id = ${tx.orgId} and sample_id = ${sampleId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The same bytes that somebody brought before and did not take over yet. */
export async function unreadTwin(tx: OrgTx, sampleId: string, sha256: string, userId: string): Promise<string | null> {
  const [row] = await tx.named('specs.verdict_files.twin')<{ id: string }>`
    select id from rule_sample_files where org_id = ${tx.orgId} and sample_id = ${sampleId} and sha256 = ${sha256} and brought_by = ${userId} and state = 'read' order by number desc limit 1`
  return row?.id ?? null
}

export async function insertFile(tx: OrgTx, f: Pick<FileRecord, 'id' | 'projectId' | 'sampleId' | 'name' | 'expert' | 'doubled'> & { sha256: string; by: string; at: Date }): Promise<number> {
  const [row] = await tx.named('specs.verdict_files.insert')<{ number: number }>`
    insert into rule_sample_files (id, org_id, project_id, sample_id, number, name, sha256, expert, doubled, brought_by, brought_at, updated_at)
    select ${f.id}, ${tx.orgId}, ${f.projectId}, ${f.sampleId}, coalesce(max(number), 0) + 1, ${f.name}, ${f.sha256}, ${f.expert}, ${f.doubled}, ${f.by}, ${f.at}, ${f.at}
    from rule_sample_files where org_id = ${tx.orgId} and sample_id = ${f.sampleId} returning number`
  return row!.number
}

const AT_ONCE = 500

export async function insertRows(tx: OrgTx, file: Pick<FileRecord, 'id' | 'projectId'>, rows: readonly PlacedRow[]): Promise<void> {
  const all = rows.map((r, i) => ({ ...r, id: Bun.randomUUIDv7(), position: i + 1 }))
  for (let i = 0; i < all.length; i += AT_ONCE) {
    await tx.named('specs.verdict_files.rows_insert')`
      insert into rule_sample_file_rows (id, org_id, project_id, file_id, position, sheet, row_number, sample_rule_id, expert, said, words, answer, right_text, sure, remark, problem)
      select w.id, ${tx.orgId}, ${file.projectId}, ${file.id}, w.position, w.sheet, w.row, w."sampleRuleId", w.expert, w.said, w.words, w.answer, w.right, w.sure, w.remark, w.problem
      from jsonb_to_recordset((${{ v: all.slice(i, i + AT_ONCE) }}::jsonb) -> 'v')
        as w(id uuid, position int, sheet text, row int, "sampleRuleId" uuid, expert text, said text, words text, answer text, "right" text, sure text, remark text, problem text)`
  }
}

const ROW = (tx: OrgTx) => tx.fragment`
  id, position, sheet, row_number as row, sample_rule_id as "sampleRuleId", expert, said, words, answer, right_text as "right", sure, remark, problem, decided, left_out as "leftOut",
  grade_id as "gradeId", check_id as "checkId", effect, point, made_point as "madePoint"`

export async function rowsOf(tx: OrgTx, fileId: string): Promise<RowRecord[]> {
  return tx.named('specs.verdict_files.rows')<RowRecord>`select ${ROW(tx)} from rule_sample_file_rows where org_id = ${tx.orgId} and file_id = ${fileId} order by position`
}

/** How many verdicts of each file count, by the file. */
export async function countTaken(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, number>> {
  if (fileIds.length === 0) return new Map()
  return new Map(
    (await tx.named('specs.verdict_files.taken')<{ id: string; n: number }>`
      select r.file_id as id, count(*)::int as n from rule_sample_file_rows r join rule_sample_files f on f.org_id = r.org_id and f.id = r.file_id and f.state = 'taken'
      where r.org_id = ${tx.orgId} and r.file_id = any(${uuidArray(fileIds)}::uuid[]) and r.grade_id is not null group by 1`).map((r) => [r.id, r.n]),
  )
}

export async function writeExpert(tx: OrgTx, fileId: string, expert: string, at: Date): Promise<void> {
  await tx.named('specs.verdict_files.expert')`update rule_sample_files set expert = ${expert}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${fileId}`
}

export async function writeDecisions(tx: OrgTx, rows: ReadonlyArray<Pick<RowRecord, 'id' | 'answer' | 'decided' | 'leftOut'>>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.verdict_files.decide')`
    update rule_sample_file_rows r set answer = w.answer, decided = w.decided, left_out = w."leftOut"
    from jsonb_to_recordset((${{ v: rows.map(({ id, answer, decided, leftOut }) => ({ id, answer, decided, leftOut })) }}::jsonb) -> 'v') as w(id uuid, answer text, decided boolean, "leftOut" boolean)
    where r.org_id = ${tx.orgId} and r.id = w.id`
}

export async function deleteFile(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('specs.verdict_files.delete')`delete from rule_sample_files where org_id = ${tx.orgId} and id = ${fileId}`
}

// ── taking over, and back ───────────────────────────────────────────────────

/** These rows say what the same person had said already. */
export async function writeSame(tx: OrgTx, rowIds: readonly string[]): Promise<void> {
  if (rowIds.length === 0) return
  await tx.named('specs.verdict_files.same')`update rule_sample_file_rows set effect = 'same' where org_id = ${tx.orgId} and id = any(${uuidArray(rowIds)}::uuid[])`
}

export async function writeTaken(tx: OrgTx, file: Pick<FileRecord, 'id'>, by: string, sample: Pick<SampleRow, 'size' | 'endedBecause'>, busyUntil: Date, at: Date): Promise<void> {
  await tx.named('specs.verdict_files.take')`
    update rule_sample_files set state = 'taken', taken_by = ${by}, taken_at = ${at}, busy_until = ${busyUntil}, sample_was = ${{ size: sample.size, isOpen: sample.endedBecause === null }}::jsonb, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${file.id}`
}

export async function writeTakenBack(tx: OrgTx, file: Pick<FileRecord, 'id'>, by: string, busyUntil: Date, at: Date): Promise<void> {
  await tx.named('specs.verdict_files.take_back')`
    update rule_sample_files set state = 'taken_back', taken_back_by = ${by}, taken_back_at = ${at}, busy_until = ${busyUntil}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${file.id}`
  // what never came to its rule has nothing to take back there
  await tx.named('specs.verdict_files.take_back_rows')`
    update rule_sample_file_rows set effect = 'taken_back' where org_id = ${tx.orgId} and file_id = ${file.id} and grade_id is not null and check_id is null`
}

/** Nobody else writes what the verdicts do for so long; null: whoever comes may. Whether it was free. */
export async function holdFile(tx: OrgTx, fileId: string, until: Date | null, now: Date): Promise<boolean> {
  const rows = await tx.named('specs.verdict_files.hold')`
    update rule_sample_files set busy_until = ${until} where org_id = ${tx.orgId} and id = ${fileId} and (${until === null} or busy_until is null or busy_until <= ${now}) returning id`
  return rows.length > 0
}
/** Whether the file is still held until this very moment, so by the same server, and nobody else gets it while this transaction writes. */
export async function isHeldUntil(tx: OrgTx, fileId: string, until: Date): Promise<boolean> {
  return (await tx.named('specs.verdict_files.still_held')`select 1 from rule_sample_files where org_id = ${tx.orgId} and id = ${fileId} and busy_until = ${until} for share`).length > 0
}
export async function holdOn(tx: OrgTx, fileId: string, until: Date): Promise<void> {
  await tx.named('specs.verdict_files.hold_on')`update rule_sample_files set busy_until = ${until} where org_id = ${tx.orgId} and id = ${fileId}`
}

export interface NewOutsideGrade {
  id: string
  /** The row of the file. */
  rowId: string
  sampleRuleId: string
  expert: string
  nth: number
  answer: RuleGrade
  right: string | null
  sure: VerdictSure | null
  remark: string | null
  /** The check of the rule that the same expert has. */
  checkId: string | null
}

/**
 * The answers to a sample, one after the other in the order of `writeChecksOfGrades`: of two files of the same experts one is still written at its
 * rules while the other one takes the place of its answers.
 */
async function lockGrades(tx: OrgTx, sampleId: string): Promise<void> {
  await tx.named('specs.verdict_files.lock_grades')`select 1 from rule_sample_grades where org_id = ${tx.orgId} and sample_id = ${sampleId} order by id for no key update`
}

/** Keeps the answers of a file; those that the same people gave before stay, and do not count any more. */
export async function writeOutsideGrades(tx: OrgTx, file: Pick<FileRecord, 'id' | 'projectId' | 'sampleId'>, grades: readonly NewOutsideGrade[], isLate: boolean, at: Date): Promise<void> {
  await lockGrades(tx, file.sampleId)
  for (let i = 0; i < grades.length; i += AT_ONCE) {
    const rows = { v: grades.slice(i, i + AT_ONCE).map((g) => ({ ...g, key: expertKey(g.expert) })) }
    await tx.named('specs.verdict_files.grades_replace')`
      update rule_sample_grades g set replaced_at = ${at} from jsonb_to_recordset((${rows}::jsonb) -> 'v') as w("sampleRuleId" uuid, key text)
      where g.org_id = ${tx.orgId} and g.sample_rule_id = w."sampleRuleId" and g.expert_key = w.key and g.replaced_at is null`
    await tx.named('specs.verdict_files.grades')`
      insert into rule_sample_grades (id, org_id, project_id, sample_id, sample_rule_id, user_id, nth, answer, right_text, check_id, graded_at, expert_name, expert_key, file_id, sure, remark, late)
      select w.id, ${tx.orgId}, ${file.projectId}, ${file.sampleId}, w."sampleRuleId", null, w.nth, w.answer, w.right, w."checkId", ${at}, w.expert, w.key, ${file.id}, w.sure, w.remark, ${isLate}
      from jsonb_to_recordset((${rows}::jsonb) -> 'v') as w(id uuid, "sampleRuleId" uuid, nth int, answer text, "right" text, "checkId" uuid, expert text, key text, sure text, remark text)`
    await tx.named('specs.verdict_files.rows_graded')`
      update rule_sample_file_rows r set grade_id = w.id from jsonb_to_recordset((${rows}::jsonb) -> 'v') as w(id uuid, "rowId" uuid) where r.org_id = ${tx.orgId} and r.id = w."rowId"`
  }
}

/**
 * The answers of a file do not count any more. Of who gave another one before in a file that still counts, that one does again. Answers whether
 * anything changed.
 */
export async function takeGradesBack(tx: OrgTx, file: Pick<FileRecord, 'id' | 'sampleId'>, at: Date): Promise<boolean> {
  await lockGrades(tx, file.sampleId)
  const gone = await tx.named('specs.verdict_files.grades_back')<{ sampleRuleId: string; key: string }>`
    update rule_sample_grades set replaced_at = ${at} where org_id = ${tx.orgId} and file_id = ${file.id} and replaced_at is null returning sample_rule_id as "sampleRuleId", expert_key as key`
  if (gone.length === 0) return false
  await tx.named('specs.verdict_files.grades_again')`
    update rule_sample_grades g set replaced_at = null
    where g.org_id = ${tx.orgId} and g.id in (
      select distinct on (b.sample_rule_id, b.expert_key) b.id from rule_sample_grades b
        join rule_sample_files f on f.org_id = b.org_id and f.id = b.file_id and f.state = 'taken' and f.id <> ${file.id}
        join jsonb_to_recordset((${{ v: gone }}::jsonb) -> 'v') as w("sampleRuleId" uuid, key text) on w."sampleRuleId" = b.sample_rule_id and w.key = b.expert_key
      where b.org_id = ${tx.orgId} and b.sample_id = ${file.sampleId} order by b.sample_rule_id, b.expert_key, b.graded_at desc, b.id desc)`
  return true
}

/** Answers that came after the end of a sample count once it is graded again. The caller holds them (`takeGradesBack`). */
export async function countLateGrades(tx: OrgTx, sampleId: string): Promise<void> {
  await tx.named('specs.verdict_files.late_counts')`update rule_sample_grades set late = false where org_id = ${tx.orgId} and sample_id = ${sampleId} and late`
}

/** A row whose verdict is to be written at its rule, or taken away there. */
export interface RowToWrite {
  id: string
  gradeId: string
  sampleRuleId: string
  ruleId: string | null
  documentId: string | null
  textKey: string
  text: string
  ref: string | null
  sheet: string | null
  row: number
  expert: string
  answer: RuleGrade
  right: string | null
  remark: string | null
  checkId: string | null
  effect: RowEffect | null
  point: number | null
  madePoint: boolean
}

const TO_WRITE = (tx: OrgTx) => tx.fragment`
  select r.id, r.grade_id as "gradeId", s.id as "sampleRuleId", s.rule_id as "ruleId", s.document_id as "documentId", s.text_key as "textKey", s.rule_text as text, s.ref, r.sheet, r.row_number as row,
         g.expert_name as expert, g.answer, g.right_text as "right", g.remark, r.check_id as "checkId", r.effect, r.point, r.made_point as "madePoint"
  from rule_sample_file_rows r
  join rule_sample_grades g on g.org_id = r.org_id and g.id = r.grade_id
  join rule_sample_rules s on s.org_id = r.org_id and s.id = r.sample_rule_id`

/** Those of a file that was taken over and that did nothing yet, by their documents. */
export async function rowsToWrite(tx: OrgTx, fileId: string): Promise<RowToWrite[]> {
  return tx.named('specs.verdict_files.to_write')<RowToWrite>`${TO_WRITE(tx)} where r.org_id = ${tx.orgId} and r.file_id = ${fileId} and r.effect is null order by s.document_id, r.position`
}
/** Those of a file that was taken back and that are still at their rules. */
export async function rowsToTakeBack(tx: OrgTx, fileId: string): Promise<RowToWrite[]> {
  return tx.named('specs.verdict_files.to_take_back')<RowToWrite>`
    ${TO_WRITE(tx)} where r.org_id = ${tx.orgId} and r.file_id = ${fileId} and r.check_id is not null and r.effect is distinct from 'taken_back' order by s.document_id, r.position`
}
export async function countToWrite(tx: OrgTx, file: Pick<FileRecord, 'id' | 'state'>): Promise<number> {
  const isBack = file.state === 'taken_back'
  const [row] = await tx.named('specs.verdict_files.waiting')<{ n: number }>`
    select count(*)::int as n from rule_sample_file_rows where org_id = ${tx.orgId} and file_id = ${file.id} and grade_id is not null
      and case when ${isBack} then check_id is not null and effect is distinct from 'taken_back' else effect is null end`
  return row!.n
}

/** The newest verdict that this check has from another file that counts. */
export async function verdictBefore(tx: OrgTx, checkId: string, fileId: string): Promise<(RowToWrite & { fileName: string }) | null> {
  // most rules have none: only what is there is looked up in full
  const [last] = await tx.named('specs.verdict_files.before')<{ id: string; fileName: string }>`
    select x.id, f.name as "fileName" from rule_sample_file_rows x join rule_sample_files f on f.org_id = x.org_id and f.id = x.file_id
    where x.org_id = ${tx.orgId} and x.check_id = ${checkId} and x.file_id <> ${fileId} and f.state = 'taken' and x.effect <> 'taken_back' and (x.effect <> 'none' or x.answer = 'unknown')
    order by f.taken_at desc, f.id desc limit 1`
  if (!last) return null
  const [row] = await tx.named('specs.verdict_files.before_row')<RowToWrite>`${TO_WRITE(tx)} where r.org_id = ${tx.orgId} and r.id = ${last.id}`
  return row ? { ...row, fileName: last.fileName } : null
}

export interface RowDone {
  id: string
  effect: RowEffect
  checkId: string | null
  point: number | null
  madePoint: boolean
}
export async function writeDone(tx: OrgTx, rows: readonly RowDone[]): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.verdict_files.done')`
    update rule_sample_file_rows r set effect = w.effect, check_id = w."checkId", point = w.point, made_point = w."madePoint"
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, effect text, "checkId" uuid, point int, "madePoint" boolean) where r.org_id = ${tx.orgId} and r.id = w.id`
}
/** The checks that the answers of one feature became, all at once. */
export async function writeChecksOfGrades(tx: OrgTx, grades: ReadonlyArray<{ id: string; checkId: string | null }>): Promise<void> {
  await tx.named('specs.verdict_files.grade_checks')`
    with held as (select id from rule_sample_grades where org_id = ${tx.orgId} and id = any(${uuidArray(grades.map((g) => g.id))}::uuid[]) order by id for no key update)
    update rule_sample_grades g set check_id = w."checkId" from held, jsonb_to_recordset((${{ v: grades }}::jsonb) -> 'v') as w(id uuid, "checkId" uuid)
    where g.org_id = ${tx.orgId} and g.id = held.id and w.id = held.id`
}
/** The check that a verdict became, before it says anything there: a program that is killed in between finds it again. */
export async function writeCheckOfRow(tx: OrgTx, row: Pick<RowToWrite, 'id' | 'gradeId'>, checkId: string): Promise<void> {
  await tx.named('specs.verdict_files.check')`update rule_sample_file_rows set check_id = ${checkId} where org_id = ${tx.orgId} and id = ${row.id}`
  await tx.named('specs.verdict_files.grade_check')`update rule_sample_grades set check_id = ${checkId} where org_id = ${tx.orgId} and id = ${row.gradeId}`
}
