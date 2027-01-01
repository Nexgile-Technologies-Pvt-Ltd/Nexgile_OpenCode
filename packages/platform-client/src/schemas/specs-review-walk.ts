/**
 * RVW-5: the open findings of a document, gone through one question at a time (docs/specs/comments.md#go-through-them-one-question-at-a-time;
 * service: `apps/platform-api/src/specs/review-walk`). Below `/orgs/:orgId/documents/:documentId/review-walk`, all of them with
 * `specs.document.suggest` and a role on the project:
 *
 * GET    /          specs.reviewWalk.get      the newest walk of the document, as the person who asks sees it
 * POST   /          specs.reviewWalk.start    goes on with it, or starts one; an agent writes the questions that are missing
 * POST   /answer    specs.reviewWalk.answer   one answer: an agent's, or the person's own words
 * POST   /skip      specs.reviewWalk.skip     the person has no answer now
 * POST   /ask       specs.reviewWalk.ask      somebody else is asked, in the thread of the finding
 *
 * A document has one walk, which everybody shares: a finding that one person answered comes to nobody else. What a person skipped is
 * skipped for that person only. The agent writes each question with two or three answers for all findings at once, when the walk starts;
 * a finding for which it wrote none is answered in own words. It never takes an answer.
 *
 * An answer becomes a suggestion for the passage of its finding, as `specs.offers.take` makes one, and is taken back with
 * `specs.offers.takeBack`. The other findings that it settles need no answer while the suggestion waits, and are resolved with it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMMENT_LIMITS } from './limits-and-names.ts'
import { ANSWER_CHANGES, ANSWER_LIMITS, AnswerNumber, CommentAnchor } from './specs-comments.ts'
import { TakenOffer } from './specs-offers.ts'
import { OFFER_SIDES } from './specs-suggestions.ts'

export const REVIEW_WALK_LIMITS = {
  /** Findings of one walk; the others come with the next one. */
  steps: 200,
  /** Characters of the person's own answer. */
  ownChars: 2000,
  whyChars: 300,
  ...ANSWER_LIMITS,
} as const

export const ReviewWalkAnswer = z.strictObject({
  title: z.string().min(1).max(REVIEW_WALK_LIMITS.titleChars),
  /** What speaks for it and against it, in a few words; empty when the agent named nothing. */
  pro: z.string().max(REVIEW_WALK_LIMITS.sideChars),
  con: z.string().max(REVIEW_WALK_LIMITS.sideChars),
  /** `there`: it changes the other place that the finding contradicts. */
  side: z.enum(OFFER_SIDES),
  /** SOU-2: `keep`: the text stays as it is, and the finding is resolved. */
  change: z.enum(ANSWER_CHANGES),
  text: z.string().max(COMMENT_LIMITS.offerChars),
  /** The other findings that need no answer any more with this one. */
  settles: z.array(Id).max(REVIEW_WALK_LIMITS.steps),
})
export type ReviewWalkAnswer = z.infer<typeof ReviewWalkAnswer>

export const ReviewWalkQuestion = z.strictObject({
  /** Which question it is: `answer` names it, so that an answer that was written again since is not taken. */
  madeAt: Timestamp,
  question: z.string().min(1).max(REVIEW_WALK_LIMITS.questionChars),
  why: z.string().max(REVIEW_WALK_LIMITS.whyChars),
  answers: z.array(ReviewWalkAnswer).max(REVIEW_WALK_LIMITS.answers),
  /** The answer that the agent would take, by its place in `answers`. */
  recommended: AnswerNumber.nullable(),
  /** The passage that the answers were written for; null for a finding on the whole document. */
  anchor: CommentAnchor.nullable(),
})
export type ReviewWalkQuestion = z.infer<typeof ReviewWalkQuestion>

/**
 * `open`: to be answered. `answered`: its change waits, or is accepted; without `suggestionId`, the answer is a comment. `settled`:
 * resolved without an answer of the walk. `dropped`: the answer of another finding settles it (`because`). `asked`: somebody was asked,
 * and has not answered. `skipped`: by the person who reads.
 */
export const REVIEW_STEP_STATES = ['open', 'answered', 'settled', 'dropped', 'asked', 'skipped'] as const
export type ReviewStepState = (typeof REVIEW_STEP_STATES)[number]

const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })

export const ReviewWalkStep = z.strictObject({
  threadId: Id,
  state: z.enum(REVIEW_STEP_STATES),
  /** Who answered or settled it. */
  by: Person.nullable(),
  /** The suggestion that the answer is. */
  suggestionId: Id.nullable(),
  /** The finding whose answer settles this one. */
  because: Id.nullable(),
  /** Who was asked; `hasAnswered` when that person wrote in the thread since. */
  asked: Person.extend({ hasAnswered: z.boolean() }).nullable(),
  /** Null: none was written, or the reader may not open the other place that it is about. */
  question: ReviewWalkQuestion.nullable(),
})
export type ReviewWalkStep = z.infer<typeof ReviewWalkStep>

/** `writing`: the agent writes the questions. `failed`: it ended without them, or could not start (`problem`). */
export const REVIEW_WRITING_STATES = ['none', 'writing', 'done', 'failed'] as const

export const ReviewWalk = z.strictObject({
  /** Null: nobody went through the findings of this document yet. */
  id: Id.nullable(),
  startedAt: Timestamp.nullable(),
  startedBy: Person.nullable(),
  steps: z.array(ReviewWalkStep).max(REVIEW_WALK_LIMITS.steps),
  /** Open findings that are not in the walk: `start` takes them in. */
  others: z.number().int().min(0),
  writing: z.strictObject({
    state: z.enum(REVIEW_WRITING_STATES),
    jobId: Id.nullable(),
    startedAt: Timestamp.nullable(),
    /** Findings that the agent was not asked about yet, because one job takes 50: `start` has it go on. */
    left: z.number().int().min(0),
    /** Why there are none: the `errorCode` of the job, or the code of the refusal (`agent_not_ready`, `job_running`, `daily_cost_limit`, …) with its reason. */
    problem: z.strictObject({ code: z.string().max(60), reason: z.string().max(60).nullable() }).nullable(),
  }),
})
export type ReviewWalk = z.infer<typeof ReviewWalk>

export const StartReviewWalkBody = z.strictObject({
  /** What the person skipped comes again. */
  again: z.boolean().default(false),
  /**
   * What the agent writes: `missing`, the questions that it was not asked for yet, and those whose passage says something else now; `again`,
   * also those that it wrote none for; `none`: only go on.
   */
  write: z.enum(['missing', 'again', 'none']).default('missing'),
})
export type StartReviewWalkBody = z.input<typeof StartReviewWalkBody>

/**
 * One of the agent's answers, by the question that the person saw, or own words that go behind the passage or take its place. Own words
 * for a finding without a passage are a comment under it.
 */
export const AnswerReviewWalkBody = z
  .strictObject({
    threadId: Id,
    /** `n`: its place among the answers of the question that was made at `madeAt`. */
    answer: z.strictObject({ madeAt: Timestamp, n: AnswerNumber }).optional(),
    own: z.strictObject({ text: z.string().trim().min(1).max(REVIEW_WALK_LIMITS.ownChars), change: z.enum(['insert', 'replace']) }).optional(),
    /** Accepted at once, where the person may. */
    accept: z.boolean().default(false),
  })
  .refine((v) => (v.answer === undefined) !== (v.own === undefined), { message: 'must have either answer or own', path: ['answer'] })
export type AnswerReviewWalkBody = z.input<typeof AnswerReviewWalkBody>

/** `item`: null for an answer that is a comment. */
export const AnsweredReviewWalk = z.strictObject({ item: TakenOffer.nullable(), walk: ReviewWalk })
export type AnsweredReviewWalk = z.infer<typeof AnsweredReviewWalk>

export const SkipReviewWalkBody = z.strictObject({ threadId: Id })
export type SkipReviewWalkBody = z.input<typeof SkipReviewWalkBody>

export const AskReviewWalkBody = z.strictObject({ threadId: Id, userId: Id, note: z.string().trim().max(1000).optional() })
export type AskReviewWalkBody = z.input<typeof AskReviewWalkBody>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const PATH = '/api/v1/orgs/:orgId/documents/:documentId/review-walk'
const common = { params: DocumentParams, auth: 'session', scope: 'org' } as const

export const SPECS_REVIEW_WALK_ROUTES = {
  'specs.reviewWalk.get': defineRoute({ id: 'specs.reviewWalk.get', method: 'GET', path: PATH, ...common, response: ReviewWalk }),
  'specs.reviewWalk.start': defineRoute({ id: 'specs.reviewWalk.start', method: 'POST', path: PATH, ...common, body: StartReviewWalkBody, response: ReviewWalk }),
  'specs.reviewWalk.answer': defineRoute({ id: 'specs.reviewWalk.answer', method: 'POST', path: `${PATH}/answer`, ...common, body: AnswerReviewWalkBody, response: AnsweredReviewWalk }),
  'specs.reviewWalk.skip': defineRoute({ id: 'specs.reviewWalk.skip', method: 'POST', path: `${PATH}/skip`, ...common, body: SkipReviewWalkBody, response: ReviewWalk }),
  'specs.reviewWalk.ask': defineRoute({ id: 'specs.reviewWalk.ask', method: 'POST', path: `${PATH}/ask`, ...common, body: AskReviewWalkBody, response: ReviewWalk }),
} as const
