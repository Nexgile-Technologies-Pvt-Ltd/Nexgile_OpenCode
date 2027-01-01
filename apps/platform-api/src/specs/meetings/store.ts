/**
 * KNW-4: the rows of what a meeting decided (migration 0498): one reading of a file for a project, and its points. SOU-4 (migration 0633): a
 * criterion that a decision needs is a point below it (`decisionId`), and what nobody said is a question about it.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode, AgentJobStatus, MeetingPointKind, MeetingPointProblem, MeetingPointState, MeetingQuestionState } from '@nexgile/platform-client'
import type { MeetingPassage } from '@nexgile/spec-model/meeting-points'
import { textArray } from '../requirement-sources.ts'
import { uuidArray } from '../work-items/rules.ts'

export const MEETING_POINTS_KIND = 'meeting_points'
export const MEETING_CASES_KIND = 'meeting_cases'
export const MEETING_POINTS_FLAG = 'specs.meeting_points'

export interface ReadingRow {
  id: string
  projectId: string
  fileId: string
  fileVersion: number
  /** Of what was said, without the names of who said it. */
  wordsHash: string
  parts: number
  partsRead: number
  untilSecond: number | null
  ofSecond: number | null
  isCut: boolean
  leftOut: number
  jobId: string | null
  refusal: { code: string; reason: string | null } | null
  startedBy: string | null
  startedByName: string | null
  startedAt: Date
}

export type FoundPlace = Pick<PointRow, 'kind' | 'documentId' | 'at' | 'title' | 'folder' | 'was'>

export interface PointRow {
  id: string
  projectId: string
  readingId: string
  fileId: string
  part: number
  position: number
  kind: MeetingPointKind
  documentId: string | null
  at: string | null
  title: string | null
  folder: string[]
  /** Where the agent put it, once a person chose another place; null while it is there. */
  found: FoundPlace | null
  was: string | null
  text: string
  short: string
  notBefore: string | null
  phaseId: string | null
  who: string | null
  quote: string
  heading: string | null
  second: number | null
  speaker: string | null
  ticked: boolean
  state: MeetingPointState
  droppedSecond: number | null
  resultType: 'suggestion' | 'comment' | 'page' | 'work_item' | 'phase' | null
  resultId: string | null
  problem: MeetingPointProblem | null
  doneBy: string | null
  doneByName: string | null
  doneAt: Date | null
  askedUserId: string | null
  askedName: string | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date | null
  /** SOU-4: the decision that needs this criterion; null for what the meeting decided itself. */
  decisionId: string | null
  /** The case of the project's list that it answers. */
  caseId: string | null
  /** The question whose answer it is: nobody said it in the meeting. */
  questionId: string | null
  /** Why something new belongs there. */
  why: string | null
  /** Of a decision: the agent job that goes through its cases, when it answered, and why none could start. */
  casesJobId: string | null
  casesAt: Date | null
  casesProblem: { code: string; reason: string | null } | null
}

/** What was said without who said it: a name that somebody corrects makes no other meeting of it. */
export function wordsHash(passages: readonly MeetingPassage[]): string {
  const hash = createHash('sha256')
  for (const { headings, text } of passages) {
    for (const h of headings) hash.update(`${/^\d{2,}:\d{2}:\d{2}(?= |$)/.exec(h.text)?.[0] ?? h.text}\n`)
    hash.update(`${text.replace(/^\*\*.{1,200}?\*\* (?=\(\d{2,}:\d{2}:\d{2}\): )/gm, '')}\n\n`)
  }
  return hash.digest('hex')
}

/** One reading of a file is changed at a time. */
export async function lockReading(tx: OrgTx, projectId: string, fileId: string): Promise<void> {
  await tx.named('specs.meetings.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_meeting_readings:${projectId}:${fileId}`}, 0))`
}

/** Nothing of a reading changes until the transaction ends. Before the file itself is held: whoever writes a point or makes something of it holds that first. */
export async function holdReading(tx: OrgTx, projectId: string, fileId: string): Promise<void> {
  await lockReading(tx, projectId, fileId)
  await tx.named('specs.meetings.hold_points')`select id from spec_meeting_points where org_id = ${tx.orgId} and file_id = ${fileId} order by id for update`
}

const READING = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.file_id as "fileId", r.file_version as "fileVersion", r.words_hash as "wordsHash", r.parts::int as parts, r.parts_read::int as "partsRead",
  r.until_second as "untilSecond", r.of_second as "ofSecond", r.is_cut as "isCut", r.left_out as "leftOut", r.job_id as "jobId", r.refusal,
  r.started_by as "startedBy", left(u.display_name, 200) as "startedByName", r.started_at as "startedAt"`

export async function readingOf(tx: OrgTx, projectId: string, fileId: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.file_id = ${fileId}`
  return row ?? null
}

export async function readingById(tx: OrgTx, id: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading_by_id')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.id = ${id}`
  return row ?? null
}

/** The reading that this agent job is the last one of. */
export async function readingOfJob(tx: OrgTx, jobId: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading_of_job')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.job_id = ${jobId}`
  return row ?? null
}

export type NewReading = Pick<ReadingRow, 'id' | 'projectId' | 'fileId' | 'fileVersion' | 'wordsHash' | 'parts' | 'ofSecond' | 'isCut'> & { startedBy: string; startedAt: Date }

/** A reading from the beginning, in the place of the one there was. */
export async function insertReading(tx: OrgTx, r: NewReading): Promise<void> {
  await tx.named('specs.meetings.insert_reading')`
    insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, of_second, is_cut, started_by, started_at, updated_at)
    values (${r.id}, ${tx.orgId}, ${r.projectId}, ${r.fileId}, ${r.fileVersion}, ${r.wordsHash}, ${r.parts}, ${r.ofSecond}, ${r.isCut}, ${r.startedBy}, ${r.startedAt}, ${r.startedAt})
    on conflict (org_id, project_id, file_id) do update set file_version = excluded.file_version, words_hash = excluded.words_hash, parts = excluded.parts, parts_read = 0, until_second = null,
      of_second = excluded.of_second, is_cut = excluded.is_cut, left_out = 0, job_id = null, refusal = null, started_by = excluded.started_by, started_at = excluded.started_at, updated_at = excluded.updated_at`
}

export async function updateReading(tx: OrgTx, r: Pick<ReadingRow, 'id' | 'partsRead' | 'untilSecond' | 'leftOut' | 'jobId' | 'refusal'>, at: Date): Promise<void> {
  await tx.named('specs.meetings.update_reading')`
    update spec_meeting_readings set parts_read = ${r.partsRead}, until_second = ${r.untilSecond}, left_out = ${r.leftOut}, job_id = ${r.jobId}::uuid, refusal = ${r.refusal as Record<string, unknown> | null}::jsonb, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

export interface ReadingJob {
  id: string
  status: AgentJobStatus
  errorCode: AgentJobErrorCode | null
  finishedAt: Date | null
}

export async function jobOf(tx: OrgTx, reading: Pick<ReadingRow, 'jobId'>): Promise<ReadingJob | null> {
  if (reading.jobId === null) return null
  const [row] = await tx.named('specs.meetings.job')<ReadingJob>`select id, status, error_code as "errorCode", finished_at as "finishedAt" from agent_jobs where org_id = ${tx.orgId} and id = ${reading.jobId}`
  return row ?? null
}

// ── points ──────────────────────────────────────────────────────────────────

const POINT = (tx: OrgTx) => tx.fragment`
  p.id, p.project_id as "projectId", p.reading_id as "readingId", p.file_id as "fileId", p.part::int as part, p.position, p.kind, p.document_id as "documentId", p.at, p.title, p.folder, p.found, p.was, p.text, p.short,
  p.not_before as "notBefore", p.phase_id as "phaseId", p.who, p.quote, p.heading, p.second, p.speaker, p.ticked, p.state, p.dropped_second as "droppedSecond",
  p.result_type as "resultType", p.result_id as "resultId", p.problem, p.done_by as "doneBy", left(d.display_name, 200) as "doneByName", p.done_at as "doneAt",
  p.asked_user_id as "askedUserId", left(a.display_name, 200) as "askedName", p.asked_by as "askedBy", left(b.display_name, 200) as "askedByName", p.asked_at as "askedAt",
  p.decision_id as "decisionId", p.case_id as "caseId", p.question_id as "questionId", p.why, p.cases_job_id as "casesJobId", p.cases_at as "casesAt", p.cases_problem as "casesProblem"`
const WITH_PEOPLE = (tx: OrgTx) => tx.fragment`spec_meeting_points p left join users d on d.id = p.done_by left join users a on a.id = p.asked_user_id left join users b on b.id = p.asked_by`

/** What the meeting decided, what is to do and what was only said, in its order. The criteria that a decision needs besides are in {@link criteriaOf}. */
export const pointsOf = (tx: OrgTx, readingId: string): Promise<PointRow[]> =>
  tx.named('specs.meetings.points')<PointRow>`select ${POINT(tx)} from ${WITH_PEOPLE(tx)} where p.org_id = ${tx.orgId} and p.reading_id = ${readingId} and p.decision_id is null order by p.position, p.id`

/**
 * The same, held until the transaction ends, for whoever changes or deletes several of them: a point that somebody takes over in this moment is
 * read as it is afterwards. A row that was read before would be written back whole ({@link updatePoint}), and what stands on its page already would
 * be a card again, which the next press takes over a second time.
 */
export async function heldPointsOf(tx: OrgTx, readingId: string): Promise<PointRow[]> {
  await tx.named('specs.meetings.hold_decisions')`select id from spec_meeting_points where org_id = ${tx.orgId} and reading_id = ${readingId} and decision_id is null order by position, id for update`
  return pointsOf(tx, readingId)
}

/** SOU-4: every criterion that the decisions of a reading need, in the order of each. */
export const criteriaOf = (tx: OrgTx, readingId: string): Promise<PointRow[]> =>
  tx.named('specs.meetings.criteria')<PointRow>`select ${POINT(tx)} from ${WITH_PEOPLE(tx)} where p.org_id = ${tx.orgId} and p.reading_id = ${readingId} and p.decision_id is not null order by p.position, p.id`

/** The point, held until the transaction ends: two presses at once make one suggestion. */
export async function holdPoint(tx: OrgTx, projectId: string, fileId: string, id: string): Promise<PointRow | null> {
  const [row] = await tx.named('specs.meetings.hold_point')<PointRow>`
    select ${POINT(tx)} from ${WITH_PEOPLE(tx)} where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.file_id = ${fileId} and p.id = ${id} for update of p`
  return row ?? null
}

/** The decision that a criterion belongs to; null for a decision, and for a point that is gone. */
export async function decisionIdOf(tx: OrgTx, id: string): Promise<string | null> {
  const [row] = await tx.named('specs.meetings.decision_of')<{ id: string | null }>`select decision_id as id from spec_meeting_points where org_id = ${tx.orgId} and id = ${id}`
  return row?.id ?? null
}

export type NewPoint = Omit<PointRow, 'found' | 'droppedSecond' | 'resultType' | 'resultId' | 'problem' | 'doneBy' | 'doneByName' | 'doneAt' | 'askedUserId' | 'askedName' | 'askedBy' | 'askedByName' | 'askedAt' | 'state' | 'ticked' | keyof OfCases> & Partial<OfCases>
type OfCases = Pick<PointRow, 'decisionId' | 'caseId' | 'questionId' | 'why' | 'casesJobId' | 'casesAt' | 'casesProblem'>

export async function insertPoint(tx: OrgTx, p: NewPoint): Promise<void> {
  await tx.named('specs.meetings.insert_point')`
    insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, at, title, folder, was, text, short, not_before, phase_id, who, quote, heading, second, speaker, decision_id, case_id, question_id, why)
    values (${p.id}, ${tx.orgId}, ${p.projectId}, ${p.readingId}, ${p.fileId}, ${p.part}, ${p.position}, ${p.kind}, ${p.documentId}::uuid, ${p.at}, ${p.title}, ${textArray(p.folder)}::text[], ${p.was}, ${p.text}, ${p.short},
      ${p.notBefore}, ${p.phaseId}::uuid, ${p.who}, ${p.quote}, ${p.heading}, ${p.second}, ${p.speaker}, ${p.decisionId ?? null}::uuid, ${p.caseId ?? null}, ${p.questionId ?? null}::uuid, ${p.why ?? null})`
}

/** What became of a point, its place and its tick; its words stay as they were found. */
export type PointChange = Partial<Pick<PointRow, 'kind' | 'documentId' | 'at' | 'title' | 'folder' | 'found' | 'was' | 'ticked' | 'state' | 'droppedSecond' | 'resultType' | 'resultId' | 'problem' | 'doneBy' | 'doneAt' | 'askedUserId' | 'askedBy' | 'askedAt' | 'casesJobId' | 'casesAt' | 'casesProblem'>>

export async function updatePoint(tx: OrgTx, point: PointRow, change: PointChange): Promise<void> {
  const p = { ...point, ...change }
  await tx.named('specs.meetings.update_point')`
    update spec_meeting_points set kind = ${p.kind}, document_id = ${p.documentId}::uuid, at = ${p.at}, title = ${p.title}, folder = ${textArray(p.folder)}::text[], found = ${p.found as Record<string, unknown> | null}::jsonb, was = ${p.was}, ticked = ${p.ticked}, state = ${p.state},
      dropped_second = ${p.droppedSecond}, result_type = ${p.resultType}, result_id = ${p.resultId}::uuid, problem = ${p.problem}, done_by = ${p.doneBy}::uuid, done_at = ${p.doneAt},
      asked_user_id = ${p.askedUserId}::uuid, asked_by = ${p.askedBy}::uuid, asked_at = ${p.askedAt},
      cases_job_id = ${p.casesJobId}::uuid, cases_at = ${p.casesAt}, cases_problem = ${p.casesProblem as Record<string, unknown> | null}::jsonb
    where org_id = ${tx.orgId} and id = ${p.id}`
}

export async function deletePoints(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.meetings.delete_points')`delete from spec_meeting_points where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}

// ── SOU-4: what nobody said ─────────────────────────────────────────────────

export interface QuestionRow {
  id: string
  projectId: string
  readingId: string
  fileId: string
  decisionId: string
  position: number
  caseId: string | null
  /** Where the criterion of its answer goes; null: beside the statement of its decision. */
  documentId: string | null
  at: string | null
  text: string
  /** Each possible answer with the criterion that it makes. */
  answers: Array<{ answer: string; text: string }>
  /** The criterion of another answer, with `{answer}` where it goes. */
  own: string | null
  state: MeetingQuestionState
  /** The answer as it was given. */
  words: string | null
  answeredBy: string | null
  answeredByName: string | null
  answeredAt: Date | null
  /** The questions to people (SCP-6) that it is in; null again once those were deleted. */
  setId: string | null
}

const QUESTION = (tx: OrgTx) => tx.fragment`
  q.id, q.project_id as "projectId", q.reading_id as "readingId", q.file_id as "fileId", q.decision_id as "decisionId", q.position, q.case_id as "caseId", q.document_id as "documentId", q.at, q.text, q.answers, q.own,
  q.state, q.words, q.answered_by as "answeredBy", left(u.display_name, 200) as "answeredByName", q.answered_at as "answeredAt", q.set_id as "setId" from spec_meeting_questions q left join users u on u.id = q.answered_by`

export const questionsOf = (tx: OrgTx, readingId: string): Promise<QuestionRow[]> =>
  tx.named('specs.meetings.questions')<QuestionRow>`select ${QUESTION(tx)} where q.org_id = ${tx.orgId} and q.reading_id = ${readingId} order by q.position, q.id`

/** The question, held until the transaction ends. */
export async function holdQuestion(tx: OrgTx, projectId: string, fileId: string, id: string): Promise<QuestionRow | null> {
  const [row] = await tx.named('specs.meetings.hold_question')<QuestionRow>`
    select ${QUESTION(tx)} where q.org_id = ${tx.orgId} and q.project_id = ${projectId} and q.file_id = ${fileId} and q.id = ${id} for update of q`
  return row ?? null
}

export type NewQuestion = Omit<QuestionRow, 'state' | 'words' | 'answeredBy' | 'answeredByName' | 'answeredAt' | 'setId'>

export async function insertQuestion(tx: OrgTx, q: NewQuestion): Promise<void> {
  await tx.named('specs.meetings.insert_question')`
    insert into spec_meeting_questions (id, org_id, project_id, reading_id, file_id, decision_id, position, case_id, document_id, at, text, answers, own)
    values (${q.id}, ${tx.orgId}, ${q.projectId}, ${q.readingId}, ${q.fileId}, ${q.decisionId}, ${q.position}, ${q.caseId}, ${q.documentId}::uuid, ${q.at}, ${q.text}, (${{ v: q.answers }}::jsonb) -> 'v', ${q.own})`
}

export async function updateQuestion(tx: OrgTx, question: QuestionRow, change: Partial<Pick<QuestionRow, 'state' | 'words' | 'answeredBy' | 'answeredAt' | 'setId'>>): Promise<void> {
  const q = { ...question, ...change }
  await tx.named('specs.meetings.update_question')`
    update spec_meeting_questions set state = ${q.state}, words = ${q.words}, answered_by = ${q.answeredBy}::uuid, answered_at = ${q.answeredAt}, set_id = ${q.setId}::uuid where org_id = ${tx.orgId} and id = ${q.id}`
}

/** Questions of these decisions that nobody did anything with yet; the job that asks anew gives others. */
export async function deleteOpenQuestions(tx: OrgTx, decisionIds: readonly string[]): Promise<void> {
  if (decisionIds.length === 0) return
  await tx.named('specs.meetings.delete_questions')`delete from spec_meeting_questions where org_id = ${tx.orgId} and decision_id = any(${uuidArray(decisionIds)}::uuid[]) and state = 'open'`
}

/** What people did about one decision goes over to the row that has its place: the same decision, read once more. */
export async function moveAnswers(tx: OrgTx, from: string, to: string): Promise<void> {
  await tx.named('specs.meetings.move_questions')`update spec_meeting_questions set decision_id = ${to} where org_id = ${tx.orgId} and decision_id = ${from} and state <> 'open'`
  await tx.named('specs.meetings.move_answers')`update spec_meeting_points set decision_id = ${to} where org_id = ${tx.orgId} and decision_id = ${from} and (question_id is not null or state in ('done', 'asked'))`
}

/** Of these decisions, those that somebody answered a question of, or took a criterion of: they stay when the meeting is read again. */
export async function withAnswers(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.meetings.with_answers')<{ id: string }>`
    select decision_id as id from spec_meeting_questions where org_id = ${tx.orgId} and decision_id = any(${uuidArray(ids)}::uuid[]) and state <> 'open'
    union select decision_id from spec_meeting_points where org_id = ${tx.orgId} and decision_id = any(${uuidArray(ids)}::uuid[]) and state in ('done', 'asked')`
  return new Set(rows.map((r) => r.id))
}

/** The agent jobs that go through the cases of these points. */
export async function casesJobsOf(tx: OrgTx, points: readonly PointRow[]): Promise<Map<string, ReadingJob>> {
  const ids = [...new Set(points.flatMap((p) => (p.casesJobId !== null && p.casesAt === null ? [p.casesJobId] : [])))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.meetings.cases_jobs')<ReadingJob>`select id, status, error_code as "errorCode", finished_at as "finishedAt" from agent_jobs where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}
