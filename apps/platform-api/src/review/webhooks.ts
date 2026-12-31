/**
 * The automatic review's subscriber of the Git event bus (PRQ-1; worker role, where the jobs of the webhooks run). A pull request that is opened, gets
 * commits or stops being a draft, and "Re-run" of our check, each enqueue `review.pull_request`; one that is closed or a draft again ends its review.
 * `/nexgile fix` under a comment beside a line enqueues `review.fix_command`, which finds out whether it stands under a finding.
 * Ids and the commit only; whether it is reviewed is that job's to decide. The delivery's number is part of its key, so a delivery sent again adds nothing.
 *
 * PRQ-3: GitLab says what changed, as GitHub does. Azure DevOps and Bitbucket do not (a vote is an update too): a commit that has its review, or that was
 * there before anybody looked at the repository, begins none. Each of these events also says that a webhook tells of the repository, so that nobody needs to look (look.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { AZURE_COMMENT_EVENT } from '../modules/git/azure-devops/events.ts'
import { BITBUCKET_COMMENT_EVENTS } from '../modules/git/bitbucket/events.ts'
import { askingNoteOf, GITLAB_NOTE_EVENT } from '../modules/git/gitlab-note.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf } from '../modules/git/host-pull-requests.ts'
import { objectOf, type HostEvent } from '../modules/git/ref-updates.ts'
import { mergeRequestHeadOf, pullRequestHeadsOf } from '../drift/webhooks.ts'
import type { ReviewEnv } from './env.ts'
import { enqueueFixCommand, fixCommandOf } from './fix-command.ts'
import { REVIEW_CHECK_NAME } from './host.ts'
import { azureCommentId } from './hosts/azure-devops.ts'
import { headsOf, noteHeard, seenBefore } from './look.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { reviewRepository } from './store.ts'

export const REVIEW_SUBSCRIBER = 'prq-1.review'
const GITLAB_EVENT = 'Merge Request Hook'
const EVENTS = ['pull_request', 'check_run', 'pull_request_review_comment', GITLAB_EVENT, GITLAB_NOTE_EVENT, ...HOST_PULL_REQUEST_EVENTS, AZURE_COMMENT_EVENT, ...BITBUCKET_COMMENT_EVENTS] as const
const OVER = { closed: 'closed', converted_to_draft: 'draft' } as const

type Env = Pick<ReviewEnv, 'db' | 'enabled' | 'now'>

/** The work for one delivery (exported for tests): how many jobs it enqueued. */
export async function handleReviewDelivery(env: Env, e: GitEvent): Promise<number> {
  const { orgId, repositoryId } = e
  if (!repositoryId || !env.enabled(orgId)) return 0
  if (e.provider !== 'github') return handleConnected(env, orgId, repositoryId, e)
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

/** What an event of GitLab, Azure DevOps or Bitbucket says of a pull request. `headSha` null: the host does not know the commit yet. */
interface Said {
  number: number
  over: 'closed' | 'draft' | null
  headSha: string | null
  /** The event says itself that there is a new commit, or that a draft is ready. */
  isNew: boolean
}

function mergeRequestOf(e: GitEvent): Said | null {
  const body = objectOf(e.payload)
  const [about, changes] = [objectOf(body?.object_attributes), objectOf(body?.changes)]
  const number = about?.iid
  if (!about || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return null
  const draft = objectOf(changes?.draft) ?? objectOf(changes?.work_in_progress)
  const over = about.state === 'closed' || about.state === 'merged' ? 'closed' : draft?.current === true && draft.previous === false ? 'draft' : null
  const head = over ? null : mergeRequestHeadOf(e)
  return { number, over, headSha: head?.headSha ?? null, isNew: head !== null }
}

async function handleConnected(env: Env, orgId: string, repositoryId: string, e: GitEvent): Promise<number> {
  const comment = commentOf(e)
  const said = e.event === GITLAB_EVENT ? mergeRequestOf(e) : saidOf(e)
  if (!comment && !said) return 0
  const repository = await env.db.withOrg(orgId, (tx) => reviewRepository(tx, repositoryId), { name: 'review.repository' })
  if (!repository?.isOn) return 0
  if (comment) {
    if (!fixCommandOf(comment.asks)) return 0
    await enqueueFixCommand(env, orgId, { repositoryId, prNumber: comment.number, commentId: comment.id })
    return 1
  }
  await noteHeard(env, orgId, repositoryId)
  const { number: prNumber, over, headSha, isNew } = said!
  const job = { repositoryId, prNumber, deliveryId: e.deliveryId, trigger: 'host' as const, requestedBy: null }
  if (over) {
    if (over === 'draft' && repository.drafts) return 0
    await enqueuePullRequestJob(env, orgId, { ...job, headSha: null, over })
    return 1
  }
  if (e.provider === 'gitlab') {
    if (!isNew) return 0
  } else if (headSha !== null && (await env.db.withOrg(orgId, (tx) => isKnownHead(tx, repositoryId, prNumber, headSha), { name: 'review.known_head' }))) return 0
  await enqueuePullRequestJob(env, orgId, { ...job, headSha })
  return 1
}

/** Whether this commit of the pull request has its review, or was there before anybody looked at the repository. */
async function isKnownHead(tx: OrgTx, repositoryId: string, prNumber: number, headSha: string): Promise<boolean> {
  const row = (await headsOf(tx, repositoryId, [prNumber])).find((r) => r.headSha === headSha)
  return row ? row.isDone : seenBefore(tx, repositoryId, prNumber, headSha)
}

/** Azure DevOps and Bitbucket. */
function saidOf(e: GitEvent): Said | null {
  if (!(HOST_PULL_REQUEST_EVENTS as readonly string[]).includes(e.event)) return null
  const pr = hostPullRequestOf(e)
  return pr && { number: pr.number, over: pr.state === 'open' ? null : 'closed', headSha: pr.headSha, isNew: false }
}

/** A comment that asks something of us, with the number that it has in the review. */
function commentOf(e: GitEvent): { number: number; id: number; asks: string } | null {
  if (e.provider === 'gitlab') {
    const note = askingNoteOf(e.event, e.payload)
    return note && { number: note.mergeRequest, id: note.id, asks: note.asks }
  }
  const { pullRequest, comment } = (e.payload ?? {}) as Partial<HostEvent>
  if (!pullRequest || !comment) return null
  if (e.provider === 'azure_devops' && comment.thread === undefined) return null
  return { number: pullRequest.number, id: comment.thread === undefined ? comment.id : azureCommentId(comment.thread, comment.id), asks: comment.asks }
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
  return bus.subscribe(REVIEW_SUBSCRIBER, { events: [...EVENTS] }, async (e) => {
    await handleReviewDelivery(env(), e)
  })
}
