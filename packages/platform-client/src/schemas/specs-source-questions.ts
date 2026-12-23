/**
 * TRC-5: questions about what a source of a requirement says, sent to the person who keeps the file.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question   specs.sourceQuestions.get        specs.document.comment (whom it would go to, and the open one)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question   specs.sourceQuestions.ask        specs.document.comment (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/source-questions          specs.sourceQuestions.list       specs.project.view, with a role on the project
 * POST   /api/v1/orgs/:orgId/comments/:commentId/source                         specs.sourceQuestions.takeReply  specs.document.edit (201; Idempotency-Key)
 *
 * A question is a comment thread on the requirement (specs-comments.ts) that mentions the person; the answer is a reply.
 * When the owner has no account here, or may not read the project, it goes to who looks after the document, and says why.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_OWNER_LABEL_MAX_CHARS } from './knowledge-owners.ts'
import { SpecCommentThread } from './specs-comments.ts'
import { SOURCE_QUESTION_REASONS } from './specs-source-question.ts'
import { REQUIREMENT_SOURCE_LIMITS, RequirementSource, SourceToCheck } from './specs-sources.ts'

export const SOURCE_QUESTION_LIMITS = {
  /** What a person asks; the mention of whom it goes to is added to it. */
  chars: 3000,
  page: 50,
  /** Working days after which the person asked is reminded, and the last time. */
  remindAfterDays: [5, 10],
} as const

const Person = z.strictObject({ userId: Id, name: z.string().max(200).nullable() })

/** Whom a question about the source would go to now, and why to them. */
export const SourceQuestionTo = z.strictObject({
  /** The reader themself when they look after the document. Null: nobody who does may comment there any more; the question stays on the page for whoever finds the answer. */
  to: Person.nullable(),
  reason: z.enum(SOURCE_QUESTION_REASONS),
  /** What is known of the owner when it does not go to them. */
  ownerName: z.string().max(KNOWLEDGE_OWNER_LABEL_MAX_CHARS).nullable(),
  /** The question about this source that waits for its answer: another one is refused (409 `question_open`). */
  open: z.strictObject({ threadId: Id, askedAt: Timestamp, askedByName: z.string().max(200).nullable() }).nullable(),
})
export type SourceQuestionTo = z.infer<typeof SourceQuestionTo>

export const AskSourceQuestionBody = z.strictObject({ question: z.string().trim().min(1).max(SOURCE_QUESTION_LIMITS.chars) })
export type AskSourceQuestionBody = z.infer<typeof AskSourceQuestionBody>

/** A question without an answer yet. */
export const WaitingSourceQuestion = z.strictObject({
  threadId: Id,
  /** The question's words. */
  question: z.string().max(SOURCE_QUESTION_LIMITS.chars),
  askedAt: Timestamp,
  /** Whole days since then. */
  days: z.number().int().min(0),
  askedBy: Person.nullable(),
  to: Person.nullable(),
  /** The reader is the one who was asked. */
  mine: z.boolean(),
  reason: z.enum(SOURCE_QUESTION_REASONS),
  ownerName: z.string().max(KNOWLEDGE_OWNER_LABEL_MAX_CHARS).nullable(),
  /** How many reminders were sent. */
  reminders: z.number().int().min(0).max(2),
  document: SourceToCheck.shape.document.omit({ ownerName: true, phase: true }),
  /** The place of the text. */
  anchor: z.string().max(REQUIREMENT_SOURCE_LIMITS.anchorChars),
  /** Its words when they were last read. */
  anchorText: z.string().max(1000),
  /** The source's file; null for one the reader may not open. */
  sourceName: z.string().max(REQUIREMENT_SOURCE_LIMITS.labelChars).nullable(),
})
export type WaitingSourceQuestion = z.infer<typeof WaitingSourceQuestion>

export const ListSourceQuestionsQuery = z.strictObject({
  /** Only what waits for the reader. */
  mine: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(SOURCE_QUESTION_LIMITS.page).default(SOURCE_QUESTION_LIMITS.page),
  cursor: z.string().min(1).max(512).optional(),
})
export type ListSourceQuestionsQuery = z.input<typeof ListSourceQuestionsQuery>

/** The oldest first. */
export const WaitingSourceQuestions = z.strictObject({
  items: z.array(WaitingSourceQuestion).max(SOURCE_QUESTION_LIMITS.page),
  /** Of the whole list, not of the page. */
  counts: z.strictObject({ all: z.number().int().min(0), mine: z.number().int().min(0) }),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type WaitingSourceQuestions = z.infer<typeof WaitingSourceQuestions>

const SourceParams = z.strictObject({ orgId: Id, documentId: Id, sourceId: Id })

export const SPECS_SOURCE_QUESTIONS_ROUTES = {
  'specs.sourceQuestions.get': defineRoute({
    id: 'specs.sourceQuestions.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question',
    params: SourceParams,
    response: SourceQuestionTo,
    auth: 'session',
    scope: 'org',
  }),
  'specs.sourceQuestions.ask': defineRoute({
    id: 'specs.sourceQuestions.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/question',
    params: SourceParams,
    body: AskSourceQuestionBody,
    response: SpecCommentThread,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.sourceQuestions.list': defineRoute({
    id: 'specs.sourceQuestions.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/source-questions',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ListSourceQuestionsQuery,
    response: WaitingSourceQuestions,
    auth: 'session',
    scope: 'org',
  }),
  /** A reply to such a question becomes a source of the requirement: what a person said, with who and when. */
  'specs.sourceQuestions.takeReply': defineRoute({
    id: 'specs.sourceQuestions.takeReply',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comments/:commentId/source',
    params: z.strictObject({ orgId: Id, commentId: Id }),
    response: RequirementSource,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
