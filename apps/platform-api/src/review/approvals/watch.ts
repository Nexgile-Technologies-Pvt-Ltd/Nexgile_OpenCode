/**
 * What the approvals by a rule hear from the event bus (PRQ-9; worker role, where the jobs of the webhooks run): whatever may change what a rule says of a pull request
 * queues one look at it (job.ts), where a rule watches the repository or something of ours stands there. Only numbers are taken from an event; everything else is asked for.
 *
 * GitLab, Azure DevOps and Bitbucket send us nothing about their pipelines and builds: there `review.approval_sweep` looks. The end of our own review queues its look itself (finish.ts).
 */
import { BITBUCKET_CLOUD_EVENTS, BITBUCKET_PUSH_EVENTS, BITBUCKET_SERVER_EVENTS } from '../../modules/git/bitbucket/events.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../../modules/git/host-pull-requests.ts'
import { objectOf } from '../../modules/git/ref-updates.ts'
import { pullRequestNumbersOf } from '../../modules/runners/watches.ts'
import type { ReviewEnv } from '../env.ts'
import { REVIEW_CHECK_NAME } from '../host.ts'
import { enqueueApproval, openWithHead } from './store.ts'

export const APPROVAL_SUBSCRIBER = 'prq-9.approvals'
const GITLAB_EVENT = 'Merge Request Hook'
const BITBUCKET_EVENTS = [...BITBUCKET_CLOUD_EVENTS, ...BITBUCKET_SERVER_EVENTS].filter((e) => !(BITBUCKET_PUSH_EVENTS as readonly string[]).includes(e))
const EVENTS: readonly string[] = [...new Set(['pull_request', 'pull_request_review', 'check_run', 'check_suite', 'status', GITLAB_EVENT, ...HOST_PULL_REQUEST_EVENTS, ...BITBUCKET_EVENTS])]
/** What changes nothing that a rule asks for. */
const NOTHING_NEW = new Set(['labeled', 'unlabeled', 'assigned', 'unassigned', 'review_requested', 'review_request_removed', 'milestoned', 'demilestoned', 'locked', 'unlocked', 'auto_merge_enabled', 'auto_merge_disabled', 'enqueued', 'dequeued'])
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/

interface Heard {
  numbers: readonly number[]
  /** A check of this commit is over: whose pull request it is stands in our records. */
  headSha: string | null
  /** Somebody approved. When it was our own account and no rule did, it is taken back, also where no rule watches. */
  isApproval: boolean
}

/** Exported for tests. Null: nothing that a rule asks for has changed. */
export function heardOf(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): Heard | null {
  const body = objectOf(e.payload)
  if (!body) return null
  const at = (sha: unknown): Heard => ({ numbers: pullRequestNumbersOf(e.event, body), headSha: typeof sha === 'string' && SHA.test(sha) ? sha : null, isApproval: false })
  switch (e.event) {
    case 'check_run': {
      const run = objectOf(body.check_run)
      return run?.status !== 'completed' || run.name === REVIEW_CHECK_NAME ? null : at(run.head_sha)
    }
    case 'check_suite': {
      const suite = objectOf(body.check_suite)
      return suite?.status !== 'completed' ? null : at(suite.head_sha)
    }
    case 'status':
      return body.state === 'pending' ? null : at(body.sha)
    case 'pull_request':
      return e.action && NOTHING_NEW.has(e.action) ? null : at(null)
    case 'pull_request_review': {
      const review = objectOf(body.review)
      return { ...at(null), isApproval: String(review?.state).toLowerCase() === 'approved' && objectOf(review?.user)?.type === 'Bot' }
    }
    case GITLAB_EVENT:
      return { ...at(null), isApproval: e.action === 'approved' || e.action === 'approval' }
    default: {
      const number = objectOf(body.pullRequest)?.number
      return typeof number === 'number' && Number.isSafeInteger(number) && number > 0 ? { numbers: [number], headSha: null, isApproval: e.event.endsWith(':approved') } : null
    }
  }
}

/** The work for one delivery (exported for tests): how many looks it queued. */
export async function handleApprovalDelivery(env: Pick<ReviewEnv, 'db' | 'approves' | 'now'>, e: GitEvent): Promise<number> {
  const { orgId, repositoryId } = e
  // with the switch off the sweep takes back what stands
  if (!repositoryId || !env.approves(orgId)) return 0
  const heard = heardOf(e)
  if (!heard) return 0
  return env.db.withOrg(
    orgId,
    async (tx) => {
      // the checks of a pull request from a fork, and commit statuses, name none
      const numbers = new Set([...heard.numbers, ...(heard.headSha === null ? [] : await openWithHead(tx, repositoryId, heard.headSha))])
      let queued = 0
      for (const n of numbers) if (await enqueueApproval(tx, repositoryId, n, env.now(), heard.isApproval ? { always: true } : {})) queued++
      return queued
    },
    { name: 'review.approval_event' },
  )
}

/** Subscribes to the bus (worker role). Returns the function that removes the subscription. */
export function subscribeApprovalDeliveries(bus: GitEventBus, env: () => ReviewEnv): () => void {
  return bus.subscribe(APPROVAL_SUBSCRIBER, { events: [...EVENTS] }, async (e) => {
    await handleApprovalDelivery(env(), e)
  })
}
