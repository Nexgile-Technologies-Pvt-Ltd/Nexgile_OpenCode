/**
 * `review.pull_request` (PRQ-1): one pull request at one commit, from an event of the code host (a new pull request, new commits, a draft that
 * is ready), from "Re-run" of our check there, or from a person in Nexgile. Payload: ids and the commit, never a text.
 *
 * It decides whether there is a review, and writes its row with two jobs: `review.show` (the check on the host) and `review.run` (run.ts).
 * There is none when the switch or the repository is off, for a draft or a closed pull request, for a commit that is not the newest, and for a
 * pull request from a fork unless an owner or admin allowed those. One row for a pull request and commit, decided under a lock: whatever the host
 * sends again adds nothing. A newer commit ends the reviews of the older ones, and so does a pull request that is closed or a draft again.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import type { ReviewEnv } from './env.ts'
import { finishReview } from './finish.ts'
import { HostTrouble } from './host.ts'
import { hostOf } from './hosts.ts'
import { enqueueRun, enqueueShow, lockPullRequest, reviewOf, reviewRepository, type ReviewTrigger } from './store.ts'

export const PULL_REQUEST_JOB = 'review.pull_request'
const MAX_ATTEMPTS = 6
/** The host may still answer with the commit of before when its event is here already. */
const LAG_MS = 10_000

export interface PullRequestJobPayload {
  repositoryId: string
  prNumber: number
  /** Null: the newest one (a person asked). */
  headSha: string | null
  /** Tells two askings apart: the event's number, or one of ours. */
  deliveryId: string
  trigger: ReviewTrigger
  /** The person who asked in Nexgile. */
  requestedBy: string | null
  /** The pull request is closed or a draft again: what runs for it ends. */
  over?: 'closed' | 'draft'
}

export type PullRequestOutcome = 'disabled' | 'no_app' | 'off' | 'not_found' | 'access_lost' | 'closed' | 'draft' | 'outdated' | 'fork' | 'exists' | 'queued' | 'restarted'

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function pullRequestJobOf(orgId: string, payload: PullRequestJobPayload) {
  return { kind: PULL_REQUEST_JOB, orgId, payload: { ...payload }, dedupeKey: `review:${payload.repositoryId}:${payload.prNumber}:${payload.over ?? payload.headSha ?? 'newest'}:${payload.deliveryId}`.slice(0, 300), maxAttempts: MAX_ATTEMPTS }
}

export async function enqueuePullRequestJob(env: { db: Db }, orgId: string, payload: PullRequestJobPayload, tx?: OrgTx): Promise<void> {
  await createJobQueue(env.db).enqueue(pullRequestJobOf(orgId, payload), tx)
}

export function parsePullRequestJob(p: Record<string, unknown>): PullRequestJobPayload | null {
  const { repositoryId, prNumber, headSha, deliveryId, trigger, requestedBy, over } = p
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof deliveryId !== 'string' || deliveryId === '') return null
  if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) return null
  if (headSha !== null && (typeof headSha !== 'string' || !SHA.test(headSha))) return null
  return {
    repositoryId, prNumber, headSha, deliveryId, trigger: trigger === 'again' || trigger === 'person' ? trigger : 'host',
    requestedBy: typeof requestedBy === 'string' && UUID.test(requestedBy) ? requestedBy : null, ...(over === 'closed' || over === 'draft' ? { over } : {}),
  }
}

export async function handlePullRequest(env: ReviewEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  const outcome = await decide(env, ctx, orgId, input)
  if (outcome !== 'queued' && outcome !== 'restarted') {
    env.logger.info('A pull request was not reviewed', { event: 'review.not_started', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  }
  return outcome
}

async function decide(env: ReviewEnv, ctx: Pick<JobContext, 'attempt'>, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  const { repositoryId, prNumber } = input
  const over = (reason: 'closed' | 'draft') =>
    env.db.withOrg(orgId, async (tx) => {
      await lockPullRequest(tx, repositoryId, prNumber)
      await endOpen(env, tx, repositoryId, prNumber, null, reason)
      return reason
    }, { name: 'review.pull_request_over' })
  if (input.over) return over(input.over)
  if (!env.enabled(orgId)) return 'disabled'
  const repository = await env.db.withOrg(orgId, (tx) => reviewRepository(tx, repositoryId), { name: 'review.repository' })
  if (!repository?.isOn || repository.isRemoved) return 'off'
  const host = hostOf(env, orgId, repository)
  if (!host) return 'no_app'
  let pr
  try {
    pr = await host.readPullRequest(prNumber)
  } catch (err) {
    if (err instanceof HostTrouble && err.kind === 'lost') return 'access_lost'
    if (err instanceof HostTrouble && err.kind === 'wait') throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
    throw err
  }
  if (!pr) return 'not_found'
  if (pr.state !== 'open') return over('closed')
  if (pr.draft && input.trigger === 'host') return over('draft')
  if (input.headSha !== null && pr.headSha !== input.headSha) {
    if (ctx.attempt === 1) throw new RetryJobAt(new Date(env.now() + LAG_MS), 'the code host names another commit')
    return 'outdated'
  }
  if (pr.fork && !repository.forks) return 'fork'
  const { headSha, baseRef } = pr

  return env.db.withOrg(
    orgId,
    async (tx): Promise<PullRequestOutcome> => {
      await lockPullRequest(tx, repositoryId, prNumber)
      // read again under the lock: an admin may have switched it off a moment ago
      const now = await reviewRepository(tx, repositoryId)
      if (!now?.isOn || now.isRemoved) return 'off'
      await endOpen(env, tx, repositoryId, prNumber, headSha, 'newer_commit')
      const row = await reviewOf(tx, repositoryId, prNumber, headSha)
      if (row && (row.finishedAt === null || (input.trigger === 'host' && row.reason !== 'newer_commit' && row.status !== 'canceled'))) return 'exists'
      const at = new Date(env.now())
      const id = row?.id ?? Bun.randomUUIDv7()
      if (row) {
        // what it cost before still counts: the day's limit sees the whole of it as long as the review is open
        await tx.named('review.restart')`
          update pull_request_reviews set trigger = ${input.trigger}, requested_by = ${input.requestedBy}, base_ref = ${baseRef.slice(0, 255)}, status = 'queued', step = 'look', reason = null, tries = 0, asked = least(asked + 1, 1000), taken_over = 0,
            holder = null, held_until = null, waits_until = null, work = null, check_run_id = null, host_error = null, max_cost_usd = cost_usd + ${env.limits.maxCostUsd}, created_at = ${at}, started_at = null, updated_at = ${at}, finished_at = null, reported_at = null
          where org_id = ${tx.orgId} and id = ${id}`
      } else {
        await tx.named('review.insert')`
          insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, trigger, requested_by, status, max_cost_usd, created_at, updated_at)
          values (${id}, ${tx.orgId}, ${repositoryId}, ${prNumber}, ${headSha}, ${baseRef.slice(0, 255)}, ${now.isPrivate}, ${input.trigger}, ${input.requestedBy}, 'queued', ${env.limits.maxCostUsd}, ${at}, ${at})`
      }
      const tag = `${input.trigger}:${input.deliveryId}`.slice(0, 200)
      await enqueueShow(tx, id, `queued:${tag}`)
      await enqueueRun(tx, id, tag)
      env.logger.info('A review waits to begin', { event: 'review.queued', org_id: orgId, review_id: id, repository_id: repositoryId, pr_number: prNumber, trigger: input.trigger })
      return row ? 'restarted' : 'queued'
    },
    { name: 'review.decide' },
  )
}

/** Ends the open reviews of the pull request but the one of `except`. */
async function endOpen(env: ReviewEnv, tx: OrgTx, repositoryId: string, prNumber: number, except: string | null, reason: 'closed' | 'draft' | 'newer_commit'): Promise<void> {
  const open = await tx.named('review.open_of_pull_request')<{ id: string }>`
    select id from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and finished_at is null and head_sha is distinct from ${except}::text for update`
  for (const { id } of open) await finishReview(env, tx, id, { status: 'canceled', reason })
}

export function registerPullRequestJob(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(PULL_REQUEST_JOB, {
    maxAttempts: MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 12, headSha: 'a'.repeat(40), deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958', trigger: 'host', requestedBy: null },
    async handler(payload, ctx) {
      const env = envOf()
      const input = parsePullRequestJob(payload)
      if (env && input && ctx.orgId) await handlePullRequest(env, ctx, ctx.orgId, input)
    },
  })
}
