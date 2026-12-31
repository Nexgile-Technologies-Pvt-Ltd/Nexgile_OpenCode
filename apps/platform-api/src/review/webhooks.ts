/**
 * The automatic review's subscriber of the Git event bus (PRQ-1; worker role, where the `github.webhook` job runs). A pull request that is opened, gets
 * commits or stops being a draft, and "Re-run" of our check, each enqueue `review.pull_request`; one that is closed or a draft again ends its review.
 * `/nexgile fix` under a comment beside a line enqueues `review.fix_command`, which finds out whether it stands under a finding.
 * Ids and the commit only; whether it is reviewed is that job's to decide. The delivery's number is part of its key, so a delivery sent again adds nothing.
 */
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { pullRequestHeadsOf } from '../drift/webhooks.ts'
import type { ReviewEnv } from './env.ts'
import { enqueueFixCommand, fixCommandOf } from './fix-command.ts'
import { REVIEW_CHECK_NAME } from './host.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { reviewRepository } from './store.ts'

export const REVIEW_SUBSCRIBER = 'prq-1.review'
const OVER = { closed: 'closed', converted_to_draft: 'draft' } as const

/** The work for one delivery (exported for tests): how many jobs it enqueued. */
export async function handleReviewDelivery(env: Pick<ReviewEnv, 'db' | 'enabled'>, e: GitEvent): Promise<number> {
  const { orgId, repositoryId } = e
  if (e.provider !== 'github' || !repositoryId || !env.enabled(orgId)) return 0
  if (e.event === 'pull_request_review_comment') return handleComment(env, orgId, repositoryId, e)
  const over = e.event === 'pull_request' && e.action && Object.hasOwn(OVER, e.action) ? OVER[e.action as keyof typeof OVER] : null
  const number = (e.payload as { pull_request?: { number?: unknown } } | null)?.pull_request?.number
  const heads = over ? [] : await pullRequestHeadsOf(e, (id) => rowOf(env, orgId, repositoryId, id), REVIEW_CHECK_NAME)
  if (heads.length === 0 && !(over && typeof number === 'number')) return 0
  const repository = await env.db.withOrg(orgId, (tx) => reviewRepository(tx, repositoryId), { name: 'review.repository' })
  if (!repository?.isOn) return 0
  const { deliveryId } = e
  // PRQ-2: where drafts are reviewed too, one that becomes a draft again goes on
  if (over === 'draft' && repository.drafts) return 0
  if (over) {
    await enqueuePullRequestJob(env, orgId, { repositoryId, prNumber: number as number, headSha: null, deliveryId, trigger: 'host', requestedBy: null, over })
    return 1
  }
  for (const h of heads) await enqueuePullRequestJob(env, orgId, { repositoryId, prNumber: h.prNumber, headSha: h.headSha, deliveryId, trigger: h.trigger === 'rerequested' ? 'again' : 'host', requestedBy: null })
  return heads.length
}

/** A new answer under a comment beside a line, by a person, that begins with our command. */
async function handleComment(env: Pick<ReviewEnv, 'db'>, orgId: string, repositoryId: string, e: GitEvent): Promise<number> {
  if (e.action !== 'created') return 0
  const { comment, pull_request: pr } = (e.payload ?? {}) as { comment?: { id?: unknown; body?: unknown; in_reply_to_id?: unknown; user?: { type?: unknown } }; pull_request?: { number?: unknown } }
  if (typeof comment?.id !== 'number' || typeof comment.in_reply_to_id !== 'number' || comment.user?.type !== 'User' || typeof pr?.number !== 'number') return 0
  if (!fixCommandOf(comment.body)) return 0
  await enqueueFixCommand(env, orgId, { repositoryId, prNumber: pr.number, commentId: comment.id })
  return 1
}

/** The review whose number our check carries: GitHub does not name the pull request of a fork in a check. */
async function rowOf(env: Pick<ReviewEnv, 'db'>, orgId: string, repositoryId: string, id: string): Promise<{ prNumber: number; headSha: string } | null> {
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('review.rerequested')<{ prNumber: number; headSha: string }>`select pr_number as "prNumber", head_sha as "headSha" from pull_request_reviews where org_id = ${tx.orgId} and id = ${id} and repository_id = ${repositoryId}`,
    { name: 'review.rerequested' },
  )
  return rows[0] ?? null
}

/** Subscribes to the bus (worker role). Returns the function that removes the subscription. */
export function subscribeReviewDeliveries(bus: GitEventBus, env: () => ReviewEnv): () => void {
  return bus.subscribe(REVIEW_SUBSCRIBER, { events: ['pull_request', 'check_run', 'pull_request_review_comment'] }, async (e) => {
    await handleReviewDelivery(env(), e)
  })
}
