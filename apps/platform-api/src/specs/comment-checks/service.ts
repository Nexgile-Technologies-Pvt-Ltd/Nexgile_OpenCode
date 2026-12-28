/**
 * RVW-6: a person asks the agent whether comments on a document are right (docs/specs/comments.md#ask-the-agent).
 *
 * - One agent job (kind.ts) looks at all of them, 20 at most; without a choice at those that have no newer answer of the agent, as they
 *   stand in the text.
 * - A comment that the agent looks at already is not asked about again: the threads are held while that is decided, so of two people who
 *   press at the same time the second gets the answer to the first one's question.
 * - What refuses the job (no AI connection, a limit) is the answer to the press, and nothing is written.
 */
import { COMMENT_LIMITS, type AskAboutCommentsBody } from '@nexgile/platform-client'
import { COMMENT_CHECKS_MAX } from '@nexgile/spec-model/comment-checks'
import { ApiError } from '../../http/errors.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { threadViews, type ThreadView } from '../comments.ts'
import { positionsOf } from '../review-walk/passages.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { CommentChecksEnv } from './env.ts'
import { COMMENT_CHECKS_KIND } from './kind.ts'
import { askableThreads, writeAsked, type AskableThread } from './store.ts'

export interface AskedAbout {
  projectId: string
  items: ThreadView[]
  left: number
}

const isFull = (t: AskableThread) => t.comments >= COMMENT_LIMITS.commentsPerThread

/** The threads of the document that were named: 404 for one that is not there, 409 for one that is resolved, 422 for one that takes no answer. */
function checkNamed(ids: readonly string[], found: readonly AskableThread[]): void {
  const threads = new Map(found.map((t) => [t.id, t]))
  for (const id of ids) {
    const thread = threads.get(id)
    if (!thread) throw new ApiError('not_found')
    if (thread.status === 'resolved') throw new ApiError('conflict', 'This comment is resolved.', { details: { reason: 'comment_resolved', threadId: id } })
    if (isFull(thread) && !thread.isAsked) throw new ApiError('limit_reached', 'This thread has as many comments as it may.', { details: { limit: 'comments_per_thread', max: COMMENT_LIMITS.commentsPerThread } })
  }
}

export async function askAgent(env: CommentChecksEnv, asked: { actor: SpecsChangeActor; orgId: string; documentId: string }, input: AskAboutCommentsBody): Promise<AskedAbout> {
  const { actor, orgId, documentId } = asked
  const about = (name: string) => ({ userId: actor.userId, name: `specs.comment_checks.${name}` })
  const ids = input.threadIds ? [...new Set(input.threadIds)] : null
  // all of them: as they stand in the text, which is read outside of the transaction
  const places = ids ? null : await positionsOf(env.readLive, orgId, documentId, await env.db.withOrg(orgId, (tx) => askableThreads(tx, documentId, {}), about('find_all')))
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [doc] = await tx.named('specs.comment_checks.project')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${orgId} and id = ${documentId} and deleted_at is null`
      if (!doc) throw new ApiError('not_found')
      const found = await askableThreads(tx, documentId, { ids, isHeld: true })
      if (ids) checkNamed(ids, found)
      const at = (t: AskableThread) => places?.get(t.id) ?? Number.POSITIVE_INFINITY
      const free = ids ? found.filter((t) => !t.isAsked) : found.filter((t) => !t.isAsked && !t.isAnswered && !isFull(t)).toSorted((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))
      const chosen = free.slice(0, COMMENT_CHECKS_MAX).map((t) => t.id)
      if (chosen.length > 0) {
        const job = await createAgentJobWith(env.jobs(), tx, {
          projectId: doc.projectId,
          kind: COMMENT_CHECKS_KIND,
          documentId,
          commentChecks: chosen,
          requestedBy: actor.userId,
          source: 'person',
          ...(actor.meta ? { meta: actor.meta } : {}),
        })
        await writeAsked(tx, chosen, { by: actor.userId, at: new Date(env.now()), jobId: job.id })
      }
      return { projectId: doc.projectId, items: await threadViews(tx, actor.userId, documentId, ids ?? chosen), left: free.length - chosen.length }
    },
    about('ask'),
  )
}
