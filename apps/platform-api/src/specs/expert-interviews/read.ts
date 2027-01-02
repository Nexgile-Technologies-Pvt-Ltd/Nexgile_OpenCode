/** RUL-5: interviews as the pages read them: the list and one interview for who asks, and what waits for the person who is asked. */
import type { OrgTx } from '@nexgile/db'
import { EXPERT_INTERVIEW_LIMITS, FEATURE_RULE_LIMITS, isFinalAgentJobStatus, type ExpertInterview, type ExpertInterviewList, type ExpertInterviewSummary, type ExpertQuestion, type ExpertStatement, type MyExpertQuestions } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readJob } from '../agent-jobs/store.ts'
import { findLiveProject, projectPeople, type ProjectPerson } from '../authz.ts'
import { mayAnswer } from '../rule-checks/store.ts'
import { isUnread } from './answers-kind.ts'
import { EXPERT_ANSWERS_KIND, listInterviews, openInterviewOf, questionsOf, readInterview, statementsOf, uuids, type InterviewRow, type QuestionRow, type StatementRow } from './store.ts'

const L = EXPERT_INTERVIEW_LIMITS
const person = (id: string | null, name: string | null) => (id === null ? null : { id, name })
const iso = (d: Date | null) => d?.toISOString() ?? null

/** The features and rules that questions and sentences are about, as they are now. */
interface Named {
  features: Map<string, { id: string; name: string; title: string }>
  rules: Map<string, { id: string; ref: string | null; text: string; read: boolean; confirmed: boolean }>
}

async function namesOf(tx: OrgTx, documentIds: readonly string[], ruleIds: readonly string[]): Promise<Named> {
  const features = documentIds.length === 0 ? [] : await tx.named('specs.expert_interviews.feature_names')<{ id: string; name: string; title: string }>`
    select id, coalesce(name, '') as name, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(tx, documentIds)}) and deleted_at is null`
  const rules = ruleIds.length === 0 ? [] : await tx.named('specs.expert_interviews.rule_texts')<{ id: string; ref: string | null; text: string; read: boolean; confirmed: boolean }>`
    select r.id, r.ref, left(r.text, ${FEATURE_RULE_LIMITS.ruleChars}::int) as text, coalesce(r.confirmed_key = r.text_key, false) as confirmed,
           exists (select 1 from requirement_sources s where s.org_id = r.org_id and s.document_id = r.document_id and s.anchor = r.ref and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null and coalesce(s.wording_key, r.text_key) = r.text_key) as read
    from feature_rules r where r.org_id = ${tx.orgId} and r.id = any(${uuids(tx, ruleIds)})`
  return { features: new Map(features.map((f) => [f.id, f])), rules: new Map(rules.map((r) => [r.id, r])) }
}

const namesFor = (tx: OrgTx, questions: readonly QuestionRow[], statements: readonly StatementRow[], featureIds: readonly string[] = []) =>
  namesOf(tx, [...new Set([...featureIds, ...questions.flatMap((q) => q.documentId ?? []), ...statements.flatMap((s) => s.documentId ?? [])])], [...new Set([...questions.flatMap((q) => q.ruleId ?? []), ...statements.flatMap((s) => s.ruleId ?? [])])])

const about = (names: Named, at: Pick<QuestionRow, 'documentId' | 'ruleId'>) => {
  const rule = at.ruleId === null ? undefined : names.rules.get(at.ruleId)
  return { feature: (at.documentId && names.features.get(at.documentId)) || null, rule: rule ? { id: rule.id, ref: rule.ref, text: rule.text } : null }
}

const questionJson = (q: QuestionRow, names: Named): ExpertQuestion => ({
  id: q.id,
  kind: q.kind,
  question: q.question,
  context: q.context,
  example: q.example,
  options: q.options,
  state: q.state,
  follows: q.followsId,
  ...about(names, q),
  answer: q.answeredAt !== null && q.answer !== null ? { option: q.optionChosen, text: q.answer, at: q.answeredAt.toISOString() } : null,
  who: q.whoWords === null && q.whoId === null ? null : { words: q.whoWords, person: person(q.whoId, q.whoName) },
})

function outcomeOf(s: StatementRow, names: Named): ExpertStatement['outcome'] {
  if (s.state !== 'confirmed') return null
  if (s.problem) return { kind: 'waiting', problem: s.problem }
  if (s.suggestionId && s.suggestionStatus) return { kind: 'suggestion', id: s.suggestionId, status: s.suggestionStatus }
  if (s.openPoint !== null) return { kind: 'point', number: s.openPoint }
  if (!s.writtenAt) return null
  // a yes is one voice: the rule's check may need another one, or somebody said that the rule is not right
  return s.what === 'same' && s.ruleId !== null && names.rules.get(s.ruleId)?.confirmed === false ? { kind: 'counted' } : { kind: 'written' }
}

const statementJson = (s: StatementRow, names: Named): ExpertStatement => ({
  id: s.id,
  questionId: s.questionId,
  what: s.what,
  state: s.state,
  text: s.text,
  ...about(names, s),
  readInCode: s.ruleId !== null && names.rules.get(s.ruleId)?.read === true,
  added: s.added,
  outcome: outcomeOf(s, names),
})

const headJson = (i: InterviewRow, people: ReadonlyMap<string, ProjectPerson>) => ({
  id: i.id,
  state: i.state,
  expert: person(i.expertId, i.expertName),
  expertActive: i.expertId !== null && mayAnswer(people.get(i.expertId)),
  createdBy: person(i.createdBy, i.createdByName),
  createdAt: i.createdAt.toISOString(),
  sentAt: iso(i.sentAt),
  endedAt: iso(i.endedAt),
})

async function peopleOf(tx: OrgTx, projectId: string): Promise<Map<string, ProjectPerson>> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  return projectPeople(tx, project)
}

/** Whether an agent reads the interview's answers now. */
async function isReading(tx: OrgTx, interview: Pick<InterviewRow, 'jobId'>): Promise<boolean> {
  const job = interview.jobId ? await readJob(tx, interview.jobId) : null
  return job?.kind === EXPERT_ANSWERS_KIND && !isFinalAgentJobStatus(job.status)
}

/** What does not go on by itself: a question that somebody else knows, a sentence without a place, answers nobody read. */
const attentionOf = (i: InterviewRow, questions: readonly QuestionRow[], statements: readonly StatementRow[]): number =>
  questions.filter((q) => q.state === 'unknown' && !q.passed && (q.whoWords !== null || q.whoId !== null)).length +
  statements.filter((s) => s.state === 'confirmed' && s.problem !== null && s.problem !== 'left').length +
  (i.state === 'sent' && i.errorCode !== null ? questions.filter(isUnread).length : 0)

export async function interviewsJson(tx: OrgTx, projectId: string): Promise<ExpertInterviewList> {
  const people = await peopleOf(tx, projectId)
  const rows = await listInterviews(tx, projectId, L.list + 1)
  const listed = rows.slice(0, L.list)
  const ids = listed.map((i) => i.id)
  const questions = Map.groupBy(await questionsOf(tx, ids), (q) => q.interviewId)
  const statements = Map.groupBy(await statementsOf(tx, ids), (s) => s.interviewId)
  return {
    items: listed.map((i): ExpertInterviewSummary => {
      const [qs, ss] = [questions.get(i.id) ?? [], statements.get(i.id) ?? []]
      return { ...headJson(i, people), counts: { questions: qs.length, waiting: qs.filter((q) => q.state === 'waiting').length, statements: ss.length, attention: attentionOf(i, qs, ss) } }
    }),
    more: rows.length > L.list,
  }
}

export async function interviewJson(tx: OrgTx, projectId: string, id: string): Promise<ExpertInterview> {
  const people = await peopleOf(tx, projectId)
  const interview = await readInterview(tx, projectId, id)
  if (!interview) throw new ApiError('not_found')
  const questions = await questionsOf(tx, [id])
  const statements = await statementsOf(tx, [id])
  const names = await namesFor(tx, questions, statements, interview.featureIds)
  const reading = await isReading(tx, interview)
  return {
    ...headJson(interview, people),
    updatedAt: interview.updatedAt.toISOString(),
    features: interview.featureIds.flatMap((f) => names.features.get(f) ?? []),
    gaps: { found: interview.gaps, answered: Math.min(interview.gapsAnswered, interview.gaps) },
    error: interview.errorCode,
    reading,
    unread: questions.filter(isUnread).length,
    leftOut: interview.leftOut,
    questions: questions.slice(0, L.questionsInAll).map((q) => ({ ...questionJson(q, names), passedTo: person(q.passedToId, q.passedToName) })),
    statements: statements.slice(0, L.statements).map((s) => statementJson(s, names)),
  }
}

/** What one person is asked in a project now. */
export async function mineJson(tx: OrgTx, projectId: string, userId: string): Promise<MyExpertQuestions> {
  const interview = await openInterviewOf(tx, projectId, userId)
  if (interview?.state !== 'sent') return { from: null, questions: [], statements: [], answered: [], reading: false }
  const questions = await questionsOf(tx, [interview.id])
  const all = await statementsOf(tx, [interview.id])
  const statements = all.filter((s) => s.state === 'proposed')
  const settled = new Set(all.flatMap((s) => (s.state === 'confirmed' ? [s.questionId] : [])))
  const names = await namesFor(tx, questions, statements)
  return {
    from: { person: person(interview.createdBy, interview.createdByName), at: interview.sentAt!.toISOString() },
    questions: questions.filter((q) => q.state === 'waiting').map((q) => questionJson(q, names)),
    statements: statements.map((s) => statementJson(s, names)),
    answered: questions.filter((q) => q.state !== 'waiting').sort((a, b) => b.answeredAt!.getTime() - a.answeredAt!.getTime()).map((q) => ({ ...questionJson(q, names), mayChange: !q.passed && !settled.has(q.id) })),
    reading: await isReading(tx, interview),
  }
}
