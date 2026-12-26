/** RUL-5: the words and the rules of the pages for questions to an expert, apart from what draws them. */
import {
  AGENT_JOB_ERRORS,
  EXPERT_INTERVIEW_LIMITS,
  type ExpertInterview,
  type ExpertInterviewState,
  type ExpertQuestion,
  type ExpertStatement,
  type ExpertStatementProblem,
  type WriteExpertQuestionsBody,
} from '@nexgile/platform-client'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const STATE_WORDS: Readonly<Record<ExpertInterviewState, string>> = {
  preparing: 'specs.expertInterviews.states.preparing',
  draft: 'specs.expertInterviews.states.draft',
  sent: 'specs.expertInterviews.states.sent',
  stopped: 'specs.expertInterviews.states.stopped',
  done: 'specs.expertInterviews.states.done',
  failed: 'specs.expertInterviews.states.failed',
}

export const PROBLEM_WORDS: Readonly<Record<ExpertStatementProblem, string>> = {
  no_feature: 'specs.expertInterviews.outcome.noFeature',
  no_id: 'specs.expertInterviews.outcome.noId',
  full: 'specs.expertInterviews.outcome.full',
  overlap: 'specs.expertInterviews.outcome.overlap',
  reworded: 'specs.expertInterviews.outcome.reworded',
  refused: 'specs.expertInterviews.outcome.refused',
  left: 'specs.expertInterviews.outcome.left',
}

/** What a person answered: the answer they chose, and what they wrote besides. */
export const saidIn = (question: { answer: { option: string | null; text: string | null } | null } | undefined): string | null =>
  [question?.answer?.option, question?.answer?.text].filter(Boolean).join('\n') || null

/** The question as the reader reads it: every interview ends with the same one, in their language. */
export const questionWords = (q: Pick<ExpertQuestion, 'kind' | 'question'>, t: Translate): string => (q.kind === 'last' ? t('specs.expertInterviews.last') : q.question)

export function interviewProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.expertInterviews.errors.off' }
  if (codeOf(error) === 'conflict') {
    const reason = reasonOf(error)
    if (reason === 'open_interview') return { key: 'specs.expertInterviews.errors.openInterview' }
    if (reason === 'changed') return { key: 'specs.expertInterviews.errors.changed' }
    if (reason === 'state') return { key: 'specs.expertInterviews.errors.state' }
  }
  if (codeOf(error) === 'limit_reached') {
    const { limit, max } = detailsOf(error)
    if (limit === 'expert_interviews') return { key: 'specs.expertInterviews.errors.tooMany', values: { max: Number(max) } }
    if (limit === 'expert_questions') return { key: 'specs.expertInterviews.errors.personFull' }
  }
  if (invalidFields(error).some((f) => f.endsWith('expertId') || f.endsWith('personId') || f.endsWith('.to'))) return { key: 'specs.expertInterviews.errors.person' }
  if (invalidFields(error).some((f) => f.endsWith('documentId') || f.includes('documentIds'))) return { key: 'specs.expertInterviews.errors.feature' }
  // the agent cannot start now: no AI connection, a budget that is used up, another job
  if (NOT_NOW.has(codeOf(error) ?? '')) return agentProblem(error)
  return specsProblem(error)
}
const NOT_NOW: ReadonlySet<string> = new Set(['agent_not_ready', 'job_running', 'quota_exceeded'])

const FAILURES: Readonly<Record<string, string>> = {
  ...AGENT_JOB_ERRORS,
  agent_not_ready: 'specs.expertInterviews.errors.agentNotReady',
  quota_exceeded: 'specs.expertInterviews.errors.agentLimit',
  rate_limited: 'specs.expertInterviews.errors.agentLimit',
  limit_reached: 'specs.expertInterviews.errors.agentLimit',
}
/** Why the agent wrote no questions, or could not read answers: the code of its job, or of the refusal to start one. */
export const failureKey = (code: string | null): string => (code && Object.hasOwn(FAILURES, code) ? FAILURES[code]! : AGENT_JOB_ERRORS.turn_failed)

// ── answering ───────────────────────────────────────────────────────────────

/** The question that is asked now: the one the person is at while it waits, else the first that was not put off. */
export function questionNow(waiting: readonly ExpertQuestion[], at: string | null, later: readonly string[]): ExpertQuestion | null {
  const current = waiting.find((q) => q.id === at)
  if (current && !later.includes(current.id)) return current
  const [first] = waiting.filter((q) => !later.includes(q.id))
  if (first) return first
  // everything was put off: in the order in which it was
  return later.flatMap((id) => waiting.find((q) => q.id === id) ?? [])[0] ?? null
}

/** What somebody has typed and not sent, by question: it is still there after another page was looked at. */
const typed = new Map<string, Typed>()
export interface Typed {
  option: string | null
  text: string
}
export const typedFor = (questionId: string): Typed => typed.get(questionId) ?? { option: null, text: '' }
export function keepTyped(questionId: string, now: Typed | null): void {
  if (now === null || (now.option === null && now.text.trim() === '')) typed.delete(questionId)
  else typed.set(questionId, now)
}

// ── the questions before they are sent ──────────────────────────────────────

/** A question in the editor's form. `key`: its id, or a made-up one for one that is new. */
export interface DraftQuestion {
  key: string
  id: string | null
  question: string
  context: string
  example: string
  /** One answer to choose from a line. */
  options: string
  /** What it is about, for the editor to see. */
  about: string | null
}

const aboutOf = (q: Pick<ExpertQuestion, 'feature' | 'rule'>): string | null => (q.rule ? `${q.rule.ref ? `${q.rule.ref}: ` : ''}${q.rule.text}` : (q.feature?.title ?? null))

export const draftOf = (interview: Pick<ExpertInterview, 'questions'>): DraftQuestion[] =>
  interview.questions.filter((q) => q.kind !== 'last').map((q) => ({ key: q.id, id: q.id, question: q.question, context: q.context, example: q.example, options: q.options.join('\n'), about: aboutOf(q) }))

export const newQuestion = (key: string): DraftQuestion => ({ key, id: null, question: '', context: '', example: '', options: '', about: null })

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
export const optionsOf = (lines: string): string[] => [...new Set(lines.split('\n').map(oneLine).filter(Boolean))]

export type DraftProblem = 'empty' | 'long' | 'options' | 'oneOption'
const L = EXPERT_INTERVIEW_LIMITS
export function draftProblem(q: DraftQuestion): DraftProblem | null {
  if (oneLine(q.question) === '') return 'empty'
  if (oneLine(q.question).length > L.questionChars || oneLine(q.context).length > L.contextChars || oneLine(q.example).length > L.exampleChars) return 'long'
  const options = optionsOf(q.options)
  if (options.length > L.options || options.some((o) => o.length > L.optionChars)) return 'options'
  return options.length === 1 ? 'oneOption' : null
}

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  if (item === undefined || to < 0 || to > next.length) return [...list]
  next.splice(to, 0, item)
  return next
}

export const bodyOf = (updatedAt: string, expertId: string, questions: readonly DraftQuestion[]): WriteExpertQuestionsBody => ({
  updatedAt,
  expertId,
  questions: questions.map((q) => ({ ...(q.id ? { id: q.id } : {}), question: oneLine(q.question), context: oneLine(q.context), example: oneLine(q.example), options: optionsOf(q.options) })),
})

export const sameDraft = (a: readonly DraftQuestion[], b: readonly DraftQuestion[]): boolean => JSON.stringify(bodyOf('', '', a).questions) === JSON.stringify(bodyOf('', '', b).questions)

// ── what became of the answers ──────────────────────────────────────────────

/** One that the person does not answer any more: it can go to somebody else too. Never one of questions nobody was sent, which the server refuses. */
export const mayPass = (i: Pick<ExpertInterview, 'state' | 'expertActive' | 'sentAt'>, q: ExpertInterview['questions'][number]): boolean =>
  q.passedTo === null && i.sentAt !== null && (q.state === 'unknown' || (q.state === 'waiting' && i.state !== 'draft' && (i.state === 'stopped' || !i.expertActive)))
/** A sentence the person confirmed that is in no document and that nobody left out. */
export const needsPlace = (s: ExpertStatement): boolean => s.outcome?.kind === 'waiting' && s.outcome.problem !== 'left'

/** What is said after "Stop": without a question there is nothing to go on with. */
export const stoppedWords = (i: { questions: readonly unknown[] }): string => (i.questions.length > 0 ? 'specs.expertInterviews.page.wasStopped' : 'specs.expertInterviews.page.wasStoppedEarly')
