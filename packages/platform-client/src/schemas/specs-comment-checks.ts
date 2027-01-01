/**
 * RVW-6: "is this comment right?" (docs/specs/comments.md#ask-the-agent; service: `apps/platform-api/src/specs/comment-checks`):
 *
 * POST   /api/v1/orgs/:orgId/documents/:documentId/comment-threads/ask-agent   specs.commentChecks.ask   specs.document.comment (202)
 *
 * A person asks the agent about one open comment, or about all of them. One agent job reads the document, the comments and what it needs of
 * the project, and answers in each thread as a reply (`SpecComment.check`): the comment is right, it is not, or nobody can tell from what is
 * written, and why, with the places it read. When the comment is right, the answer can offer the change that settles it (`offer`), which a
 * person takes or leaves. The agent resolves nothing.
 *
 * While the agent looks, the thread says so (`SpecCommentThread.asked`), to everybody who reads it. A comment that it looks at already is not
 * asked about twice: the second person gets the answer to the first one's question.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { COMMENT_LIMITS } from './limits-and-names.ts'
import { SpecCommentThread } from './specs-comments.ts'

/**
 * Why a comment has no answer of the agent although its job ended well: it wrote none that can be used (`no_answer`), or none for this one of
 * several; what it wrote rests on something that not everybody who reads the comment may open (`not_for_all`); it holds what looks like a
 * credential (`secret`) or personal data that the organisation keeps out of comments (`personal_data`); or the thread is full (`full`).
 */
export const COMMENT_CHECK_PROBLEMS = ['no_answer', 'not_for_all', 'secret', 'personal_data', 'full'] as const
export type CommentCheckProblem = (typeof COMMENT_CHECK_PROBLEMS)[number]

/** `threadIds`: these comments. Without it, the open comments of the document that have no newer answer of the agent, as they stand in the text. */
export const AskAboutCommentsBody = z.strictObject({
  threadIds: z.array(Id).min(1).max(COMMENT_LIMITS.asksAtOnce).optional(),
})
export type AskAboutCommentsBody = z.input<typeof AskAboutCommentsBody>

export const AskedAboutComments = z.strictObject({
  /** The threads that the agent looks at now, each as it stands; also one that somebody asked about before. */
  items: z.array(SpecCommentThread).max(COMMENT_LIMITS.asksAtOnce),
  /** How many comments are left that could be asked about, because one job takes 20. */
  left: z.number().int().min(0),
})
export type AskedAboutComments = z.infer<typeof AskedAboutComments>

export const SPECS_COMMENT_CHECK_ROUTES = {
  'specs.commentChecks.ask': defineRoute({
    id: 'specs.commentChecks.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/ask-agent',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    auth: 'session',
    scope: 'org',
    body: AskAboutCommentsBody,
    response: AskedAboutComments,
    status: 202,
    idempotency: { refuse: 'a comment that the agent looks at already is not asked about again, so a repeated request answers what the first one did' },
  }),
} as const
