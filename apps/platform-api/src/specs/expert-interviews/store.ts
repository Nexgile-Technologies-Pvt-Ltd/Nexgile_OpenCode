/**
 * RUL-5: the rows of interviews with people who know the work (`expert_interviews`, `expert_questions`,
 * `expert_statements`; docs/specs/expert-interviews.md). Whoever changes an interview or anything of it holds the
 * interview's row, so that an answer, a reading that ends and a press of the sender come one after the other.
 */
import type { OrgTx } from '@nexgile/db'
import type { ExpertInterviewQuestionKind, ExpertInterviewState, ExpertStatementProblem } from '@nexgile/platform-client'
import { LAST_EXPERT_QUESTION, type ExpertStatementKind } from '@nexgile/spec-model/expert-interview'
import type { FeatureRuleSection } from '@nexgile/spec-model/feature-rules'
import { textArray } from '../../modules/oauth/clients.ts'

export const EXPERT_INTERVIEWS_FLAG = 'specs.expert_interviews'
export const EXPERT_QUESTIONS_KIND = 'expert_questions'
export const EXPERT_ANSWERS_KIND = 'expert_answers'
/** Room between two questions, for one that is asked about an answer. */
export const STEP = 10
/** Of the last question: after every other. */
export const LAST_POSITION = 100_000

export const uuids = (tx: OrgTx, ids: readonly string[]) => tx.fragment`array(select value::uuid from jsonb_array_elements_text((${{ v: [...ids] }}::jsonb) -> 'v'))`

export interface InterviewRow {
  id: string
  projectId: string
  expertId: string | null
  expertName: string | null
  createdBy: string | null
  createdByName: string | null
  state: ExpertInterviewState
  featureIds: string[]
  jobId: string | null
  errorCode: string | null
  gaps: number
  gapsAnswered: number
  leftOut: number
  sentAt: Date | null
  endedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const INTERVIEW = (tx: OrgTx) => tx.fragment`
  i.id, i.project_id as "projectId", i.expert_user_id as "expertId", left(e.display_name, 200) as "expertName", i.created_by as "createdBy", left(c.display_name, 200) as "createdByName",
  i.state, i.feature_ids as "featureIds", i.job_id as "jobId", i.error_code as "errorCode", i.gaps, i.gaps_answered as "gapsAnswered", i.left_out as "leftOut",
  i.sent_at as "sentAt", i.ended_at as "endedAt", i.created_at as "createdAt", i.updated_at as "updatedAt"`
const PEOPLE = (tx: OrgTx) => tx.fragment`left join users e on e.id = i.expert_user_id left join users c on c.id = i.created_by`

export async function readInterview(tx: OrgTx, projectId: string, id: string): Promise<InterviewRow | null> {
  const rows = await tx.named('specs.expert_interviews.read')<InterviewRow>`
    select ${INTERVIEW(tx)} from expert_interviews i ${PEOPLE(tx)} where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.id = ${id}`
  return rows[0] ?? null
}

/** The interview, held until the transaction ends. */
export async function lockInterview(tx: OrgTx, projectId: string, id: string): Promise<InterviewRow | null> {
  await tx.named('specs.expert_interviews.lock')`select 1 from expert_interviews where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} for no key update`
  return readInterview(tx, projectId, id)
}

export async function listInterviews(tx: OrgTx, projectId: string, limit: number): Promise<InterviewRow[]> {
  return tx.named('specs.expert_interviews.list')<InterviewRow>`
    select ${INTERVIEW(tx)} from expert_interviews i ${PEOPLE(tx)} where i.org_id = ${tx.orgId} and i.project_id = ${projectId} order by i.created_at desc, i.id desc limit ${limit}`
}

export async function countInterviews(tx: OrgTx, projectId: string): Promise<number> {
  const rows = await tx.named('specs.expert_interviews.count')<{ n: number }>`select count(*)::int as n from expert_interviews where org_id = ${tx.orgId} and project_id = ${projectId}`
  return rows[0]!.n
}

/** The interview that a person has in a project, unless it ended. */
export async function openInterviewOf(tx: OrgTx, projectId: string, expertId: string): Promise<InterviewRow | null> {
  const rows = await tx.named('specs.expert_interviews.open')<InterviewRow>`
    select ${INTERVIEW(tx)} from expert_interviews i ${PEOPLE(tx)}
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.expert_user_id = ${expertId} and i.state in ('preparing', 'draft', 'sent')`
  return rows[0] ?? null
}

/** Whom a job writes questions or reads answers for. */
export async function interviewOfJob(tx: OrgTx, jobId: string): Promise<{ id: string; projectId: string } | null> {
  const rows = await tx.named('specs.expert_interviews.of_job')<{ id: string; projectId: string }>`select id, project_id as "projectId" from expert_interviews where org_id = ${tx.orgId} and job_id = ${jobId}`
  return rows[0] ?? null
}

export interface InterviewChange {
  state?: ExpertInterviewState
  expertId?: string
  jobId?: string
  errorCode?: string | null
  gaps?: number
  gapsAnswered?: number
  /** Sentences that were left out, on top of those before. */
  leftOut?: number
}

export async function changeInterview(tx: OrgTx, i: Pick<InterviewRow, 'id'>, c: InterviewChange, now: Date): Promise<void> {
  const ended = c.state === 'done' || c.state === 'failed' || c.state === 'stopped'
  await tx.named('specs.expert_interviews.change')`
    update expert_interviews set
      state = coalesce(${c.state ?? null}, state), expert_user_id = coalesce(${c.expertId ?? null}::uuid, expert_user_id), job_id = coalesce(${c.jobId ?? null}::uuid, job_id),
      error_code = case when ${c.errorCode !== undefined} then ${c.errorCode ?? null} else error_code end,
      gaps = coalesce(${c.gaps ?? null}::int, gaps), gaps_answered = coalesce(${c.gapsAnswered ?? null}::int, gaps_answered), left_out = left_out + ${c.leftOut ?? 0},
      sent_at = case when ${c.state === 'sent'} then coalesce(sent_at, ${now}) else sent_at end,
      ended_at = case when ${c.state === undefined} then ended_at when ${ended} then ${now}::timestamptz end,
      updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${i.id}`
}

export async function insertInterview(tx: OrgTx, i: { id: string; projectId: string; expertId: string; createdBy: string; state: 'preparing' | 'sent'; featureIds: readonly string[] }, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.insert')`
    insert into expert_interviews (id, org_id, project_id, expert_user_id, created_by, state, feature_ids, sent_at, created_at, updated_at)
    values (${i.id}, ${tx.orgId}, ${i.projectId}, ${i.expertId}, ${i.createdBy}, ${i.state}, ${textArray([...i.featureIds])}::uuid[], ${i.state === 'sent' ? now : null}, ${now}, ${now})`
}

// ── questions ───────────────────────────────────────────────────────────────

export interface QuestionRow {
  id: string
  interviewId: string
  position: number
  kind: ExpertInterviewQuestionKind
  question: string
  context: string
  example: string
  options: string[]
  documentId: string | null
  ruleId: string | null
  openPointId: string | null
  followsId: string | null
  state: 'waiting' | 'answered' | 'unknown'
  optionChosen: string | null
  answer: string | null
  whoWords: string | null
  whoId: string | null
  whoName: string | null
  answeredAt: Date | null
  readAt: Date | null
  /** Who was asked in the person's place. */
  passedToId: string | null
  passedToName: string | null
  passed: boolean
}

const QUESTION = (tx: OrgTx) => tx.fragment`
  select q.id, q.interview_id as "interviewId", q.position, q.kind, q.question, q.context, q.example, q.options, q.document_id as "documentId", q.rule_id as "ruleId", q.open_point_id as "openPointId",
         q.follows_id as "followsId", q.state, q.option_chosen as "optionChosen", q.answer, q.who_words as "whoWords", q.who_user_id as "whoId", left(w.display_name, 200) as "whoName",
         q.answered_at as "answeredAt", q.read_at as "readAt", q.passed_id is not null as passed, pu.id as "passedToId", left(pu.display_name, 200) as "passedToName"
  from expert_questions q left join users w on w.id = q.who_user_id
    left join expert_questions p on p.org_id = q.org_id and p.id = q.passed_id left join expert_interviews pi on pi.org_id = p.org_id and pi.id = p.interview_id left join users pu on pu.id = pi.expert_user_id`

export async function questionsOf(tx: OrgTx, interviewIds: readonly string[]): Promise<QuestionRow[]> {
  if (interviewIds.length === 0) return []
  return tx.named('specs.expert_interviews.questions')<QuestionRow>`${QUESTION(tx)} where q.org_id = ${tx.orgId} and q.interview_id = any(${uuids(tx, interviewIds)}) order by q.interview_id, q.position, q.created_at, q.id`
}

/** Where a question belongs; null when there is none in the project. */
export async function interviewOfQuestion(tx: OrgTx, projectId: string, questionId: string): Promise<string | null> {
  const rows = await tx.named('specs.expert_interviews.of_question')<{ id: string }>`select interview_id as id from expert_questions where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${questionId}`
  return rows[0]?.id ?? null
}

export interface NewQuestion {
  id?: string
  position: number
  kind: ExpertInterviewQuestionKind
  question: string
  context?: string
  example?: string
  options?: readonly string[]
  documentId?: string | null
  ruleId?: string | null
  openPointId?: string | null
  followsId?: string | null
}

export async function insertQuestions(tx: OrgTx, i: Pick<InterviewRow, 'id' | 'projectId'>, questions: readonly NewQuestion[], now: Date): Promise<string[]> {
  const ids: string[] = []
  for (const q of questions) {
    const id = q.id ?? Bun.randomUUIDv7()
    ids.push(id)
    // what a question is about may be gone since the agent read of it
    await tx.named('specs.expert_interviews.ask')`
      insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question, context, example, options, document_id, rule_id, open_point_id, follows_id, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${i.projectId}, ${i.id}, ${q.position}, ${q.kind}, ${q.question}, ${q.context ?? ''}, ${q.example ?? ''}, ${textArray([...(q.options ?? [])])}::text[],
              (select id from spec_documents where org_id = ${tx.orgId} and id = ${q.documentId ?? null}::uuid and deleted_at is null),
              (select id from feature_rules where org_id = ${tx.orgId} and id = ${q.ruleId ?? null}::uuid),
              (select id from open_points where org_id = ${tx.orgId} and id = ${q.openPointId ?? null}::uuid), ${q.followsId ?? null}::uuid, ${now}, ${now})`
  }
  return ids
}

/** What every interview ends with. */
export const lastQuestion = (position: number): NewQuestion => ({ position, kind: 'last', question: LAST_EXPERT_QUESTION })

export interface Said {
  state: 'answered' | 'unknown'
  option: string | null
  answer: string | null
  whoWords: string | null
  whoId: string | null
}

/** Whom "ask Ben Beck" means: the one person of the project whose full name is in the words, who is not `but`. */
export function personNamed(words: string | null, people: Iterable<{ id: string; name: string | null }>, but: string | null): string | null {
  const said = words?.normalize('NFKC').toLowerCase() ?? ''
  const named = [...people].filter((p) => p.id !== but && p.name !== null && p.name.trim() !== '' && said.includes(p.name.normalize('NFKC').trim().toLowerCase()))
  return named.length === 1 ? named[0]!.id : null
}

/** The words and the place of a question that nobody was sent yet. */
export async function changeQuestion(tx: OrgTx, questionId: string, q: Required<Pick<NewQuestion, 'position' | 'question' | 'context' | 'example' | 'options'>>, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.change_question')`
    update expert_questions set position = ${q.position}, question = ${q.question}, context = ${q.context}, example = ${q.example}, options = ${textArray([...q.options])}::text[], updated_at = ${now} where org_id = ${tx.orgId} and id = ${questionId}`
}

export async function dropQuestions(tx: OrgTx, questionIds: readonly string[]): Promise<void> {
  if (questionIds.length > 0) await tx.named('specs.expert_interviews.drop')`delete from expert_questions where org_id = ${tx.orgId} and id = any(${uuids(tx, questionIds)})`
}

/** Somebody else is asked in the person's place: one that still waited does not wait for this person any more. */
export async function passTo(tx: OrgTx, questionId: string, madeId: string, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.passed')`
    update expert_questions set passed_id = ${madeId}, state = 'unknown', answered_at = coalesce(answered_at, ${now}), read_at = coalesce(read_at, ${now}), updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${questionId}`
}

/** Keeps the answer. What the agent made of an earlier one, and nobody confirmed, goes with it: its sentences, and its further question while nobody answered that. */
export async function writeAnswer(tx: OrgTx, questionId: string, a: Said, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.answer')`
    update expert_questions set state = ${a.state}, option_chosen = ${a.option}, answer = ${a.answer}, who_words = ${a.whoWords}, who_user_id = ${a.whoId}::uuid, answered_at = ${now}, updated_at = ${now},
      read_at = ${a.state === 'unknown' ? now : null}
    where org_id = ${tx.orgId} and id = ${questionId}`
  await tx.named('specs.expert_interviews.forget')`delete from expert_statements where org_id = ${tx.orgId} and question_id = ${questionId} and state = 'proposed'`
  // it asks about words the person took back; the new answer may get a question of its own
  await tx.named('specs.expert_interviews.forget_further')`delete from expert_questions where org_id = ${tx.orgId} and follows_id = ${questionId} and state = 'waiting'`
}

/** An agent has read the answer. `knows` false: the person said that they do not know, and maybe who does. */
export async function writeRead(tx: OrgTx, questionId: string, r: { knows: boolean; who: string | null; whoId: string | null }, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.mark_read')`
    update expert_questions set read_at = ${now}, state = case when ${r.knows} then state else 'unknown' end, who_words = coalesce(${r.who}, who_words), who_user_id = coalesce(${r.whoId}::uuid, who_user_id), updated_at = ${now} where org_id = ${tx.orgId} and id = ${questionId}`
}

// ── sentences ───────────────────────────────────────────────────────────────

export interface StatementRow {
  id: string
  interviewId: string
  questionId: string
  projectId: string
  position: number
  what: ExpertStatementKind
  documentId: string | null
  ruleId: string | null
  section: FeatureRuleSection
  text: string
  added: string[]
  state: 'proposed' | 'confirmed' | 'refused'
  decidedAt: Date | null
  suggestionId: string | null
  suggestionStatus: 'pending' | 'accepted' | 'rejected' | 'outdated' | 'withdrawn' | null
  openPoint: number | null
  writtenAt: Date | null
  problem: ExpertStatementProblem | null
  landedAt: Date | null
}

const STATEMENT = (tx: OrgTx) => tx.fragment`
  select s.id, s.interview_id as "interviewId", s.question_id as "questionId", s.project_id as "projectId", s.position, s.what, d.id as "documentId", s.rule_id as "ruleId", s.section, s.text, s.added, s.state,
         s.decided_at as "decidedAt", s.suggestion_id as "suggestionId", g.status as "suggestionStatus", p.number as "openPoint", s.written_at as "writtenAt", s.problem, s.landed_at as "landedAt"
  from expert_statements s left join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
    left join spec_suggestions g on g.org_id = s.org_id and g.id = s.suggestion_id left join open_points p on p.org_id = s.org_id and p.id = s.open_point_id`

export async function statementsOf(tx: OrgTx, interviewIds: readonly string[]): Promise<StatementRow[]> {
  if (interviewIds.length === 0) return []
  return tx.named('specs.expert_interviews.statements')<StatementRow>`${STATEMENT(tx)} where s.org_id = ${tx.orgId} and s.interview_id = any(${uuids(tx, interviewIds)}) order by s.interview_id, s.position, s.id`
}

export async function readStatement(tx: OrgTx, projectId: string, id: string): Promise<StatementRow | null> {
  const rows = await tx.named('specs.expert_interviews.statement')<StatementRow>`${STATEMENT(tx)} where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${id}`
  return rows[0] ?? null
}

export type NewStatement = Pick<StatementRow, 'questionId' | 'position' | 'what' | 'documentId' | 'ruleId' | 'section' | 'text' | 'added'>

export async function insertStatements(tx: OrgTx, i: Pick<InterviewRow, 'id' | 'projectId'>, statements: readonly NewStatement[], now: Date): Promise<void> {
  for (const s of statements) {
    await tx.named('specs.expert_interviews.state')`
      insert into expert_statements (id, org_id, project_id, interview_id, question_id, position, what, document_id, rule_id, section, text, added, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${i.projectId}, ${i.id}, ${s.questionId}, ${s.position}, ${s.what},
              (select id from spec_documents where org_id = ${tx.orgId} and id = ${s.documentId}::uuid and deleted_at is null), (select id from feature_rules where org_id = ${tx.orgId} and id = ${s.ruleId}::uuid),
              ${s.section}, ${s.text}, ${textArray([...s.added])}::text[], ${now}, ${now})`
  }
}

/** The person read a sentence. One that is right waits (`refused`) until it is written that something became of it. */
export async function writeDecision(tx: OrgTx, statementId: string, d: { right: boolean; what: ExpertStatementKind; text: string; added: readonly string[] }, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.decide')`
    update expert_statements set state = ${d.right ? 'confirmed' : 'refused'}, decided_at = ${now}, what = ${d.what}, text = ${d.text}, added = ${textArray([...d.added])}::text[], problem = ${d.right ? 'refused' : null}, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${statementId}`
}

/** What became of a sentence that the person confirmed. `point`: the number of an open point. */
export type Outcome = { suggestionId: string } | { point: number } | { written: true } | { problem: ExpertStatementProblem }

/** `documentId`: the feature it went to. */
export async function writeOutcome(tx: OrgTx, s: Pick<StatementRow, 'id' | 'projectId'>, o: Outcome, documentId: string | null, now: Date): Promise<void> {
  await tx.named('specs.expert_interviews.outcome')`
    update expert_statements set suggestion_id = ${'suggestionId' in o ? o.suggestionId : null}::uuid,
      open_point_id = (select id from open_points where org_id = ${tx.orgId} and project_id = ${s.projectId} and number = ${'point' in o ? o.point : null}::int),
      written_at = ${'written' in o ? now : null}, problem = ${'problem' in o ? o.problem : null}, landed_at = null, document_id = coalesce(${documentId}::uuid, document_id), updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${s.id}`
}
