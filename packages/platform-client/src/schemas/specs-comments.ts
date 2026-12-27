/**
 * Threaded comments on spec documents (SPC-05).
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/comment-threads   specs.comments.listThreads    specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/comment-threads   specs.comments.createThread   specs.document.comment (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/comments      specs.comments.reply          specs.document.comment (201; Idempotency-Key)
 * PATCH  /api/v1/orgs/:orgId/comments/:commentId                     specs.comments.edit           the author, within 7 days
 * DELETE /api/v1/orgs/:orgId/comments/:commentId                     specs.comments.delete         the author, or specs.comment.moderate
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/resolve       specs.comments.resolve        the thread's author, or specs.comment.moderate
 *                                                                     (EDT-8: `{ rating: 'up' | 'down' }` on a thread an agent started)
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/reopen        specs.comments.reopen         the thread's author, or specs.comment.moderate
 * PUT    /api/v1/orgs/:orgId/comment-threads/:threadId/audience      specs.comments.setAudience    the thread's author, or specs.comment.moderate; members only
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/read          specs.comments.markRead       specs.document.read (204)
 *
 * A thread points at a range of the document (CRDT relative positions and the quoted text, so it follows concurrent
 * edits) or at the whole document. Comments are stored outside the document. A body is Markdown; a mention is written
 * `@[Display Name](user:<uuid>)` (`commentMention`) and must name a person who can read the document.
 *
 * `source` and `sourceRef` come from the authenticated caller, never from a request body.
 *
 * Guests (SGN-2) read the threads of the documents they were given, except those with `membersOnly`: for a guest these do
 * not exist, in no list, count, search or notification.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ATTACHMENT_LIMITS, AttachmentSummary } from './specs-attachments.ts'
import { ThreadQuestion } from './specs-source-question.ts'
import { SuggestionQuote, SuggestionRelativePosition, SuggestionSourceRef, SUGGESTION_SOURCES } from './specs-suggestions.ts'

export const COMMENT_SOURCES = SUGGESTION_SOURCES
export type CommentSource = (typeof COMMENT_SOURCES)[number]

export const COMMENT_THREAD_STATUSES = ['open', 'resolved'] as const
export type CommentThreadStatus = (typeof COMMENT_THREAD_STATUSES)[number]

/** EDT-8: what the person who resolves a thread an agent started says of it: useful (`up`) or not (`down`). */
export const COMMENT_AGENT_RATINGS = ['up', 'down'] as const
export type CommentAgentRating = (typeof COMMENT_AGENT_RATINGS)[number]

/** Limits of SPC-05 step 7. */
export const COMMENT_LIMITS = {
  /** Characters of one comment (as artifact comments, ART-40's `COMMENT_TEXT_MAX`). */
  bodyChars: 4000,
  commentsPerThread: 200,
  threadsPerDocument: 2000,
  /** Comments (new threads and replies) one person writes in a minute. */
  perMinute: 30,
  mentionsPerComment: 10,
  /** Days a comment can be edited by its author. */
  editDays: 7,
  /** Threads one list page holds (the Comments panel reads 500 at once). */
  pageMax: 500,
  quoteExact: 4000,
  quoteContext: 64,
} as const

/** A mention in a body: `@[Display Name](user:<uuid>)`. The name is what the writer saw; the id decides. */
export const COMMENT_MENTION = /@\[([^\]\n]{1,200})\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/g

/** How a mention of `userId` is written (a `]` in the name would end it early, so it is dropped). */
export function commentMention(userId: string, displayName: string): string {
  const name = displayName.replace(/[\]\n\r]/g, '').trim().slice(0, 200) || 'someone'
  return `@[${name}](user:${userId})`
}

/** The ids a body mentions, each once, in the order they first appear. */
export function commentMentions(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(COMMENT_MENTION)) {
    const id = (m[2] as string).toLowerCase()
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/** Where a thread points: a range (relative positions and the quote) or the whole document. */
export const CommentAnchor = z.union([
  z.strictObject({
    type: z.literal('range'),
    start: SuggestionRelativePosition,
    end: SuggestionRelativePosition,
    quote: z.strictObject({ exact: z.string().max(COMMENT_LIMITS.quoteExact), prefix: z.string().max(COMMENT_LIMITS.quoteContext), suffix: z.string().max(COMMENT_LIMITS.quoteContext) }),
  }),
  z.strictObject({ type: z.literal('document') }),
])
export type CommentAnchor = z.infer<typeof CommentAnchor>

/**
 * The anchor of a new thread: a range the editor took from the selection (`anchorAt`: relative positions and the
 * quote), a quote alone (agents and MCP clients: the unique occurrence of `prefix + exact + suffix` in the current
 * text, 409 `anchor_ambiguous` or `anchor_not_found` otherwise), or the whole document.
 */
export const CommentAnchorInput = z.union([
  z.strictObject({ type: z.literal('range'), start: SuggestionRelativePosition, end: SuggestionRelativePosition, quote: SuggestionQuote }),
  z.strictObject({ type: z.literal('quote'), quote: SuggestionQuote }),
  z.strictObject({ type: z.literal('document') }),
])
export type CommentAnchorInput = z.input<typeof CommentAnchorInput>

/** A comment body: Markdown, 1 to 4,000 characters. */
export const CommentBody = z.string().trim().min(1).max(COMMENT_LIMITS.bodyChars)

export const SpecComment = z.strictObject({
  id: Id,
  threadId: Id,
  /** The person, or the person the source acts for; null once that person's account is deleted ("Deleted user"). */
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  source: z.enum(COMMENT_SOURCES),
  sourceRef: SuggestionSourceRef,
  /** Empty once deleted. */
  body: z.string().max(COMMENT_LIMITS.bodyChars),
  mentions: z.array(Id).max(COMMENT_LIMITS.mentionsPerComment),
  editedAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  /** Its ready attachments, oldest first (SPC-17; none once the comment is deleted). */
  attachments: z.array(AttachmentSummary).max(ATTACHMENT_LIMITS.perComment),
})
export type SpecComment = z.infer<typeof SpecComment>

export const SpecCommentThread = z.strictObject({
  id: Id,
  projectId: Id,
  documentId: Id,
  anchor: CommentAnchor,
  status: z.enum(COMMENT_THREAD_STATUSES),
  /** When the anchored text was found gone ("The text this comment was on was removed"). */
  orphanedAt: Timestamp.nullable(),
  resolvedBy: Id.nullable(),
  resolvedByName: z.string().max(200).nullable(),
  resolvedAt: Timestamp.nullable(),
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * EDT-8: an agent wrote its first comment (source `agent`, or `automation` for an agent run or chat turn an
   * automation started): resolving it takes a rating.
   */
  byAgent: z.boolean(),
  /** EDT-8: the rating its resolver gave (null: none, or skipped), who gave it and when; it stays when reopened. */
  agentRating: z.enum(COMMENT_AGENT_RATINGS).nullable(),
  ratedBy: Id.nullable(),
  ratedByName: z.string().max(200).nullable(),
  ratedAt: Timestamp.nullable(),
  /** Only members of the organisation read it: no guest who may open the document does. Absent: everybody who reads the document. */
  membersOnly: z.literal(true).optional(),
  /** Someone else wrote in it since the caller last opened it. */
  unread: z.boolean(),
  /** TRC-5: it asks about a source of a requirement. Absent for any other thread. */
  question: ThreadQuestion.optional(),
  /** In the order they arrived. */
  comments: z.array(SpecComment).max(COMMENT_LIMITS.commentsPerThread),
})
export type SpecCommentThread = z.infer<typeof SpecCommentThread>

export const SpecCommentThreadList = z.strictObject({
  items: z.array(SpecCommentThread).max(COMMENT_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type SpecCommentThreadList = z.infer<typeof SpecCommentThreadList>

export const ListCommentThreadsQuery = z.strictObject({
  status: z.enum(['open', 'resolved', 'all']).default('open'),
  limit: z.coerce.number().int().min(1).max(COMMENT_LIMITS.pageMax).default(COMMENT_LIMITS.pageMax),
  cursor: z.string().min(1).max(512).optional(),
})

/**
 * `membersOnly`: whether guests are kept from reading the thread (403 for a guest). Without it, what a person writes in the app is
 * for everybody who reads the document, and what an agent or another program writes is for members only while a guest may open the
 * document, unless it mentions one.
 */
export const CreateCommentThreadBody = z.strictObject({ anchor: CommentAnchorInput, body: CommentBody, membersOnly: z.boolean().optional() })
export type CreateCommentThreadBody = z.input<typeof CreateCommentThreadBody>

/** A reply; a resolved thread is reopened only with `reopen: true`. */
export const ReplyCommentBody = z.strictObject({ body: CommentBody, reopen: z.boolean().optional() })
export type ReplyCommentBody = z.input<typeof ReplyCommentBody>

/**
 * EDT-8: resolving a thread an agent started may rate it (400 `validation_failed` with `details.reason`
 * `not_agent_thread` on any other); without a rating the thread keeps the one it had.
 */
export const ResolveCommentThreadBody = z.strictObject({ rating: z.enum(COMMENT_AGENT_RATINGS).optional() })
export type ResolveCommentThreadBody = z.input<typeof ResolveCommentThreadBody>

/** Who reads a thread. A thread a guest wrote in stays theirs to read (409 `conflict`, `details.reason` `guest_in_thread`). */
export const CommentAudienceBody = z.strictObject({ membersOnly: z.boolean() })
export type CommentAudienceBody = z.input<typeof CommentAudienceBody>

export const EditCommentBody = z.strictObject({ body: CommentBody })
export type EditCommentBody = z.input<typeof EditCommentBody>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ThreadParams = z.strictObject({ orgId: Id, threadId: Id })
const CommentParams = z.strictObject({ orgId: Id, commentId: Id })

export const SPECS_COMMENTS_ROUTES = {
  'specs.comments.listThreads': defineRoute({
    id: 'specs.comments.listThreads',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads',
    params: DocumentParams,
    query: ListCommentThreadsQuery,
    response: SpecCommentThreadList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.createThread': defineRoute({
    id: 'specs.comments.createThread',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads',
    params: DocumentParams,
    body: CreateCommentThreadBody,
    response: SpecCommentThread,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.comments.reply': defineRoute({
    id: 'specs.comments.reply',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/comments',
    params: ThreadParams,
    body: ReplyCommentBody,
    response: SpecCommentThread,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.comments.edit': defineRoute({
    id: 'specs.comments.edit',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/comments/:commentId',
    params: CommentParams,
    body: EditCommentBody,
    response: SpecComment,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.delete': defineRoute({
    id: 'specs.comments.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/comments/:commentId',
    params: CommentParams,
    response: SpecComment,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.resolve': defineRoute({
    id: 'specs.comments.resolve',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/resolve',
    params: ThreadParams,
    body: ResolveCommentThreadBody.optional(),
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.reopen': defineRoute({
    id: 'specs.comments.reopen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/reopen',
    params: ThreadParams,
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.setAudience': defineRoute({
    id: 'specs.comments.setAudience',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/audience',
    params: ThreadParams,
    body: CommentAudienceBody,
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.markRead': defineRoute({
    id: 'specs.comments.markRead',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/read',
    params: ThreadParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
