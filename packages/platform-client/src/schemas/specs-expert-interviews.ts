/**
 * RUL-5: a short interview with somebody who knows the work. The agent writes at most fifteen questions from the gaps in
 * what is known; an editor changes them and sends them to one person, who answers one at a time when they like; the agent
 * turns each answer into proposed rules, which the person reads before they count (docs/specs/expert-interviews.md).
 *
 * …/spec-projects/:projectId/expert-interviews, for who may edit the project's documents (specs.document.edit):
 * GET  /                                        specs.expertInterviews.list
 * POST /                                        specs.expertInterviews.start     has the agent write the questions (202)
 * GET  /:interviewId                            specs.expertInterviews.get
 * PUT  /:interviewId/questions                  specs.expertInterviews.write     the questions and the person, before it is sent
 * POST /:interviewId/state                      specs.expertInterviews.state     sends it, stops it, goes on with it
 * POST /:interviewId/read                       specs.expertInterviews.read      has the answers read that nobody read
 * POST /:interviewId/questions/:questionId/pass specs.expertInterviews.pass      asks somebody else who knows it
 * POST /:interviewId/statements/:statementId/place specs.expertInterviews.place  puts a sentence that found no place into a feature
 *
 * …/spec-projects/:projectId/expert-questions, one's own:
 * GET  /                                        specs.expertQuestions.mine       specs.project.view
 * PUT  /:questionId                             specs.expertQuestions.answer     specs.document.suggest
 * PUT  /statements/:statementId                 specs.expertQuestions.decide     specs.document.suggest
 *
 * One person has one open interview in a project (409 `conflict`, `details.reason` `open_interview`). 409 also for
 * questions somebody else changed meanwhile (`changed`), for one that is not in the state for it (`state`). 404 for a
 * question of somebody else. 403 `feature_disabled` while `specs.expert_interviews` or `specs.rule_checks` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'

/** `preparing`: the agent writes the questions; `draft`: they wait for the sender; `sent`: they wait for the person; `done`: nothing is left. */
export const EXPERT_INTERVIEW_STATES = ['preparing', 'draft', 'sent', 'stopped', 'done', 'failed'] as const
export type ExpertInterviewState = (typeof EXPERT_INTERVIEW_STATES)[number]
/** Where a question comes from: a gap of its kind, the code, the sender (`own`), an answer (`further`), or every interview's end (`last`). */
export const EXPERT_INTERVIEW_QUESTION_KINDS = ['point', 'comment', 'rule', 'number', 'area', 'code', 'own', 'further', 'last'] as const
export type ExpertInterviewQuestionKind = (typeof EXPERT_INTERVIEW_QUESTION_KINDS)[number]
export const EXPERT_QUESTION_STATES = ['waiting', 'answered', 'unknown'] as const
/** Why a sentence that the person confirmed is not in a document: it waits for the sender, or (`left`) the sender leaves it out. */
export const EXPERT_STATEMENT_PROBLEMS = ['no_feature', 'no_id', 'full', 'overlap', 'reworded', 'refused', 'left'] as const
export type ExpertStatementProblem = (typeof EXPERT_STATEMENT_PROBLEMS)[number]

export const EXPERT_INTERVIEW_LIMITS = {
  /** Questions an interview is sent with; the last one, "What did we not ask?", comes on top. */
  questions: 14,
  questionChars: 400,
  contextChars: 500,
  exampleChars: 400,
  options: 6,
  optionChars: 200,
  answerChars: 4_000,
  whoChars: 200,
  /** Features an interview can be limited to. */
  features: 100,
  /** Interviews of a project (422 `limit_reached`, `expert_interviews`). */
  perProject: 500,
  /** Questions of one interview with those that were added since: further ones, and ones another person passed on. */
  questionsInAll: 60,
  statements: 400,
  list: 100,
} as const
const L = EXPERT_INTERVIEW_LIMITS

const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Feature = z.strictObject({ id: Id, name: z.string().max(200), title: z.string().max(4_000) })
const Rule = z.strictObject({ id: Id, ref: z.string().max(80).nullable(), text: z.string().max(FEATURE_RULE_LIMITS.ruleChars) })

const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replace(/\s+/g, ' ').trim())
    .refine((s) => !/\p{Cc}/u.test(s), { message: 'must not contain control characters' })
const Question = oneLine(L.questionChars).refine((s) => s !== '', { message: 'must not be empty' })
const Options = z.array(oneLine(L.optionChars).refine((s) => s !== '', { message: 'must not be empty' })).max(L.options)

export const ExpertQuestion = z.strictObject({
  id: Id,
  kind: z.enum(EXPERT_INTERVIEW_QUESTION_KINDS),
  /** For `last` in English: pages show it in the reader's language. */
  question: z.string().max(L.questionChars),
  context: z.string().max(L.contextChars),
  example: z.string().max(L.exampleChars),
  options: z.array(z.string().max(L.optionChars)).max(L.options),
  state: z.enum(EXPERT_QUESTION_STATES),
  /** The question whose answer this one is about. */
  follows: Id.nullable(),
  feature: Feature.nullable(),
  rule: Rule.nullable(),
  answer: z.strictObject({ option: z.string().max(L.optionChars).nullable(), text: z.string().max(L.answerChars), at: Timestamp }).nullable(),
  /** Who knows it, as the person said: words like "Purchasing", or somebody of the project. */
  who: z.strictObject({ words: z.string().max(L.whoChars).nullable(), person: Person.nullable() }).nullable(),
})
export type ExpertQuestion = z.infer<typeof ExpertQuestion>

export const ExpertStatement = z.strictObject({
  id: Id,
  questionId: Id,
  /** A rule that is new, other words for a rule, a yes to a rule, or why a rule is as it is. */
  what: z.enum(['new', 'change', 'same', 'reason']),
  /** `proposed`: the person has not read it yet. */
  state: z.enum(['proposed', 'confirmed', 'refused']),
  text: z.string().max(FEATURE_RULE_LIMITS.ruleChars),
  feature: Feature.nullable(),
  /** The rule it is about, in its words of now. */
  rule: Rule.nullable(),
  /** The code says what the rule says: another wording is not a correction but a contradiction (an open point). */
  readInCode: z.boolean(),
  /** Words that nobody said, when they are many. */
  added: z.array(z.string().max(100)).max(12),
  /** What became of it once it was confirmed. */
  outcome: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('suggestion'), id: Id, status: z.enum(['pending', 'accepted', 'rejected', 'outdated', 'withdrawn']) }),
      z.strictObject({ kind: z.literal('point'), number: z.number().int().min(1) }),
      /** The rule is confirmed, or has its reason, in the person's name. */
      z.strictObject({ kind: z.literal('written') }),
      /** The person's yes counts, and the rule as it reads now is not confirmed: its check needs somebody else too, or people disagree. */
      z.strictObject({ kind: z.literal('counted') }),
      z.strictObject({ kind: z.literal('waiting'), problem: z.enum(EXPERT_STATEMENT_PROBLEMS) }),
    ])
    .nullable(),
})
export type ExpertStatement = z.infer<typeof ExpertStatement>

const Head = {
  id: Id,
  state: z.enum(EXPERT_INTERVIEW_STATES),
  /** Null: their account was deleted. */
  expert: Person.nullable(),
  /** Whether they can answer: they may suggest in the project. */
  expertActive: z.boolean(),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
  sentAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
}

export const ExpertInterviewSummary = z.strictObject({
  ...Head,
  counts: z.strictObject({
    questions: Count,
    waiting: Count,
    statements: Count,
    /** What does not go on by itself: a question somebody else knows, a sentence without a place, answers nobody read. */
    attention: Count,
  }),
})
export type ExpertInterviewSummary = z.infer<typeof ExpertInterviewSummary>
export const ExpertInterviewList = z.strictObject({ items: z.array(ExpertInterviewSummary).max(L.list), more: z.boolean() })
export type ExpertInterviewList = z.infer<typeof ExpertInterviewList>

export const ExpertInterview = z.strictObject({
  ...Head,
  updatedAt: Timestamp,
  /** The features it is limited to; none: the whole project. */
  features: z.array(Feature).max(L.features),
  /** Gaps the agent was given, and how many of them a file answers. */
  gaps: z.strictObject({ found: Count, answered: Count }),
  /** Why the agent wrote no questions (`failed`), or could not read answers. */
  error: z.string().max(100).nullable(),
  /** An agent reads answers now. */
  reading: z.boolean(),
  /** Answers no agent has read. */
  unread: Count,
  /** Sentences of the agent that were left out: they rested on nothing the person said. */
  leftOut: Count,
  questions: z.array(ExpertQuestion.extend({ passedTo: Person.nullable() })).max(L.questionsInAll),
  statements: z.array(ExpertStatement).max(L.statements),
})
export type ExpertInterview = z.infer<typeof ExpertInterview>

export const StartExpertInterviewBody = z.strictObject({
  expertId: Id,
  /** None: every feature. */
  documentIds: z.array(Id).max(L.features).default([]),
})
export type StartExpertInterviewBody = z.input<typeof StartExpertInterviewBody>

export const WriteExpertQuestionsBody = z.strictObject({
  /** The interview's `updatedAt` as the person saw it. */
  updatedAt: Timestamp,
  expertId: Id,
  /** In their order, without the last one. One without an id is new. */
  questions: z
    .array(z.strictObject({ id: Id.optional(), question: Question, context: oneLine(L.contextChars).default(''), example: oneLine(L.exampleChars).default(''), options: Options.default([]) }))
    .max(L.questions),
})
export type WriteExpertQuestionsBody = z.input<typeof WriteExpertQuestionsBody>

export const ExpertInterviewStateBody = z.strictObject({ to: z.enum(['sent', 'stopped']) })
export type ExpertInterviewStateBody = z.infer<typeof ExpertInterviewStateBody>
export const PassExpertQuestionBody = z.strictObject({ personId: Id })
/** `documentId`: the feature a new rule goes to; `leave`: it stays out; neither: tried again where it belongs. */
export const PlaceExpertStatementBody = z.strictObject({ documentId: Id.optional(), leave: z.boolean().default(false) }).refine((b) => !b.leave || b.documentId === undefined, { message: 'is not taken with leave', path: ['documentId'] })
export type PlaceExpertStatementBody = z.input<typeof PlaceExpertStatementBody>

/** What the reader is asked in this project. */
export const MyExpertQuestions = z.strictObject({
  /** Who asks, and since when; null when nobody does. */
  from: z.strictObject({ person: Person.nullable(), at: Timestamp }).nullable(),
  /** Those that wait, in their order. */
  questions: z.array(ExpertQuestion).max(L.questionsInAll),
  /** What the agent made of the answers, and waits for the reader's yes. */
  statements: z.array(ExpertStatement).max(L.statements),
  /** What they said, the newest first. `mayChange`: nothing of it was confirmed, and nobody else is asked. */
  answered: z.array(ExpertQuestion.extend({ mayChange: z.boolean() })).max(L.questionsInAll),
  /** An agent reads answers now: sentences and at most one further question for each may still come. */
  reading: z.boolean(),
})
export type MyExpertQuestions = z.infer<typeof MyExpertQuestions>

const Said = z
  .string()
  .max(L.answerChars)
  .transform((s) => s.trim())
  .refine((s) => !/[^\P{Cc}\n\r\t]/u.test(s), { message: 'must not contain control characters' })
export const AnswerExpertQuestionBody = z.discriminatedUnion('answer', [
  z
    .strictObject({ answer: z.literal('said'), option: z.string().max(L.optionChars).nullable().default(null), text: Said.default('') })
    .refine((b) => b.option !== null || b.text !== '', { message: 'must not be empty', path: ['text'] }),
  /** `who`: who may know it, as the person says it. The full name of somebody in the project names that person. */
  z.strictObject({ answer: z.literal('unknown'), who: oneLine(L.whoChars).default('') }),
])
export type AnswerExpertQuestionBody = z.input<typeof AnswerExpertQuestionBody>

export const DecideExpertStatementBody = z.discriminatedUnion('answer', [
  /** `text`: in the person's own words, when they changed it. */
  z.strictObject({ answer: z.literal('right'), text: oneLine(FEATURE_RULE_LIMITS.ruleChars).refine((s) => s !== '', { message: 'must not be empty' }).optional() }),
  z.strictObject({ answer: z.literal('wrong') }),
])
export type DecideExpertStatementBody = z.input<typeof DecideExpertStatementBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const InterviewParams = ProjectParams.extend({ interviewId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/expert-interviews' as const
const MINE = '/api/v1/orgs/:orgId/spec-projects/:projectId/expert-questions' as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_EXPERT_INTERVIEWS_ROUTES = {
  'specs.expertInterviews.list': defineRoute({ id: 'specs.expertInterviews.list', method: 'GET', path: BASE, params: ProjectParams, response: ExpertInterviewList, ...session }),
  'specs.expertInterviews.start': defineRoute({ id: 'specs.expertInterviews.start', method: 'POST', path: BASE, params: ProjectParams, body: StartExpertInterviewBody, response: ExpertInterview, status: 202, idempotency: 'supported', ...session }),
  'specs.expertInterviews.get': defineRoute({ id: 'specs.expertInterviews.get', method: 'GET', path: `${BASE}/:interviewId`, params: InterviewParams, response: ExpertInterview, ...session }),
  'specs.expertInterviews.write': defineRoute({ id: 'specs.expertInterviews.write', method: 'PUT', path: `${BASE}/:interviewId/questions`, params: InterviewParams, body: WriteExpertQuestionsBody, response: ExpertInterview, ...session }),
  'specs.expertInterviews.state': defineRoute({ id: 'specs.expertInterviews.state', method: 'POST', path: `${BASE}/:interviewId/state`, params: InterviewParams, body: ExpertInterviewStateBody, response: ExpertInterview, ...session }),
  'specs.expertInterviews.read': defineRoute({ id: 'specs.expertInterviews.read', method: 'POST', path: `${BASE}/:interviewId/read`, params: InterviewParams, response: ExpertInterview, ...session }),
  'specs.expertInterviews.pass': defineRoute({ id: 'specs.expertInterviews.pass', method: 'POST', path: `${BASE}/:interviewId/questions/:questionId/pass`, params: InterviewParams.extend({ questionId: Id }), body: PassExpertQuestionBody, response: ExpertInterview, ...session }),
  'specs.expertInterviews.place': defineRoute({ id: 'specs.expertInterviews.place', method: 'POST', path: `${BASE}/:interviewId/statements/:statementId/place`, params: InterviewParams.extend({ statementId: Id }), body: PlaceExpertStatementBody, response: ExpertInterview, ...session }),
  'specs.expertQuestions.mine': defineRoute({ id: 'specs.expertQuestions.mine', method: 'GET', path: MINE, params: ProjectParams, response: MyExpertQuestions, ...session }),
  'specs.expertQuestions.answer': defineRoute({ id: 'specs.expertQuestions.answer', method: 'PUT', path: `${MINE}/:questionId`, params: ProjectParams.extend({ questionId: Id }), body: AnswerExpertQuestionBody, response: MyExpertQuestions, ...session }),
  'specs.expertQuestions.decide': defineRoute({ id: 'specs.expertQuestions.decide', method: 'PUT', path: `${MINE}/statements/:statementId`, params: ProjectParams.extend({ statementId: Id }), body: DecideExpertStatementBody, response: MyExpertQuestions, ...session }),
} as const
