/**
 * `review.pull_request` (PRQ-1): one pull request at one commit, from an event of the code host (a new pull request, new commits, a draft that
 * is ready), from "Re-run" of our check there, or from a person in Nexgile. Payload: ids and the commit, never a text.
 *
 * It decides whether there is a review, and writes its row with two jobs: `review.show` (the check on the host) and `review.run` (run.ts).
 * There is none when the switch or the repository is off, for a draft or a closed pull request, and for a commit that is not the newest. The settings of the
 * repository (PRQ-2) leave out more: branches, of which nobody hears anything, and accounts, forks and strangers, for which the check says why nobody reads them: a
 * branch that asks for the check would else wait for ever. A person who asks gets every review but that of a fork, which only an owner or admin allows.
 *
 * One row for a pull request and commit, decided under a lock: whatever the host sends again adds nothing. A newer commit ends the reviews of the older
 * ones, and so does a pull request that is closed or a draft again, when its host says so too (`overNow`).
 */
import { createJobQueue, isDbUnavailable, type Db, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import { takeAnswers } from './answers.ts'
import type { ReviewEnv } from './env.ts'
import { finishReview } from './finish.ts'
import { mayBeOfStranger } from '../drift/strangers.ts'
import { HostTrouble, type PullRequestData, type ReviewHost } from './host.ts'
import { hostOf } from './hosts.ts'
import { isAccountOf, isBranchOf } from './patterns.ts'
import { MAKE_UP_REASONS } from './reasons.ts'
import { enqueueRun, enqueueShow, findingsOf, lockPullRequest, newestReview, reviewOf, reviewRepository, type ReviewRepositoryRow, type ReviewTrigger } from './store.ts'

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
  /** PRQ-2: a review that a limit, or a missing AI connection, left out is made up. One that came to its end is not done again. */
  makeUp?: true
}

export type PullRequestOutcome = 'disabled' | 'no_app' | 'off' | 'not_found' | 'access_lost' | 'closed' | 'draft' | 'outdated' | 'branch' | 'author' | 'fork' | 'stranger' | 'fork_unreadable' | 'exists' | 'queued' | 'restarted'

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function pullRequestJobOf(orgId: string, payload: PullRequestJobPayload) {
  return { kind: PULL_REQUEST_JOB, orgId, payload: { ...payload }, dedupeKey: `review:${payload.repositoryId}:${payload.prNumber}:${payload.over ?? payload.headSha ?? 'newest'}:${payload.deliveryId}`.slice(0, 300), maxAttempts: MAX_ATTEMPTS }
}

export async function enqueuePullRequestJob(env: { db: Db }, orgId: string, payload: PullRequestJobPayload, tx?: OrgTx): Promise<void> {
  await createJobQueue(env.db).enqueue(pullRequestJobOf(orgId, payload), tx)
}

export function parsePullRequestJob(p: Record<string, unknown>): PullRequestJobPayload | null {
  const { repositoryId, prNumber, headSha, deliveryId, trigger, requestedBy, over, makeUp } = p
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof deliveryId !== 'string' || deliveryId === '') return null
  if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) return null
  if (headSha !== null && (typeof headSha !== 'string' || !SHA.test(headSha))) return null
  return {
    repositoryId, prNumber, headSha, deliveryId, trigger: trigger === 'again' || trigger === 'person' ? trigger : 'host',
    requestedBy: typeof requestedBy === 'string' && UUID.test(requestedBy) ? requestedBy : null, ...(over === 'closed' || over === 'draft' ? { over } : {}), ...(makeUp === true ? { makeUp } : {}),
  }
}

export async function handlePullRequest(env: ReviewEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  const outcome = await decide(env, ctx, orgId, input)
  if (outcome !== 'queued' && outcome !== 'restarted') {
    env.logger.info('A pull request was not reviewed', { event: 'review.not_started', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  }
  return outcome
}

/** What the settings of the repository say about a pull request: null, or why it is left out. */
export function leftOut(
  s: Pick<ReviewRepositoryRow, 'forks' | 'branches' | 'authors' | 'authorsNot'>,
  pr: Pick<PullRequestData, 'fork' | 'baseRef' | 'author'> & { isOfStranger?: boolean },
  trigger: ReviewTrigger,
): 'branch' | 'author' | 'fork' | 'stranger' | null {
  // who asks for one on the code host may be anybody who can write there, and a review of a stranger's code is for owners and admins to allow
  if (trigger === 'host' && !isBranchOf(s.branches, pr.baseRef)) return 'branch'
  if (pr.fork && !s.forks) return 'fork'
  // here the code is our own, so somebody who may write there can ask for it
  if (trigger === 'host' && pr.isOfStranger && !s.forks) return 'stranger'
  const author = pr.author ?? null
  if (trigger === 'host' && (isAccountOf(s.authorsNot, author) || (s.authors.some((a) => a.trim() !== '') && !isAccountOf(s.authors, author)))) return 'author'
  return null
}
const LEFT_OUT_REASON = { author: 'author_left_out', fork: 'fork_left_out', stranger: 'stranger_left_out', fork_unreadable: 'fork_unreadable' } as const

async function decide(env: ReviewEnv, ctx: Pick<JobContext, 'attempt'>, orgId: string, input: PullRequestJobPayload): Promise<PullRequestOutcome> {
  const { repositoryId, prNumber } = input
  const over = (reason: 'closed' | 'draft') =>
    env.db.withOrg(orgId, async (tx) => {
      await lockPullRequest(tx, repositoryId, prNumber)
      await endOpen(env, tx, repositoryId, prNumber, null, reason)
      return reason
    }, { name: 'review.pull_request_over' })
  const orgIsOn = env.enabled(orgId)
  const repository = orgIsOn ? await env.db.withOrg(orgId, (tx) => reviewRepository(tx, repositoryId), { name: 'review.repository' }) : null
  const host = repository?.isOn && !repository.isRemoved ? hostOf(env, orgId, repository) : null
  const ended = input.over ? (host ? await overNow(env, ctx, host, prNumber, input.over) : input.over) : null
  if (ended) await over(ended)
  if (ended === 'draft') return 'draft'
  if (!orgIsOn) return 'disabled'
  if (!repository?.isOn || repository.isRemoved) return 'off'
  if (!host) return 'no_app'
  if (ended) {
    await lastAnswers(env, orgId, repositoryId, prNumber, host)
    return 'closed'
  }
  let pr
  let isOfStranger = false
  try {
    pr = await host.readPullRequest(prNumber)
    if (pr?.state === 'open' && mayBeOfStranger(pr, repository.isPrivate)) isOfStranger = (await host.mayWrite({ login: pr.author, accountId: '' })) === false
  } catch (err) {
    if (err instanceof HostTrouble && err.kind === 'lost') return 'access_lost'
    if (err instanceof HostTrouble && err.kind === 'wait') throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
    throw err
  }
  if (!pr) return 'not_found'
  if (pr.state !== 'open') return over('closed')
  if (pr.draft && input.trigger === 'host' && !repository.drafts) return over('draft')
  if (input.headSha !== null && pr.headSha !== input.headSha) {
    if (ctx.attempt === 1) throw new RetryJobAt(new Date(env.now() + LAG_MS), 'the code host names another commit')
    return 'outdated'
  }
  const { headSha, baseRef } = pr
  // what the author of such a one answers teaches the reviews nothing (learning.ts)
  const isOutside = pr.fork || isOfStranger

  return env.db.withOrg(
    orgId,
    async (tx): Promise<PullRequestOutcome> => {
      await lockPullRequest(tx, repositoryId, prNumber)
      await tx.named('review.is_open')`update pull_request_reviews set is_over = false where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and is_over`
      // read again under the lock: an admin may have switched it off a moment ago
      const now = await reviewRepository(tx, repositoryId)
      if (!now?.isOn || now.isRemoved) return 'off'
      await endOpen(env, tx, repositoryId, prNumber, headSha, 'newer_commit')
      const row = await reviewOf(tx, repositoryId, prNumber, headSha)
      const said = leftOut(now, { ...pr, isOfStranger }, input.trigger)
      // a host that keeps the commits of a fork to itself: no setting changes that
      const why = said !== 'branch' && host.checkoutOf(pr) === null ? 'fork_unreadable' : said
      const at = new Date(env.now())
      const id = row?.id ?? Bun.randomUUIDv7()
      if (why !== null) {
        if (row || why === 'branch') return why
        await tx.named('review.insert_left_out')`
          insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, from_fork, trigger, requested_by, status, max_cost_usd, created_at, updated_at)
          values (${id}, ${tx.orgId}, ${repositoryId}, ${prNumber}, ${headSha}, ${baseRef.slice(0, 255)}, ${now.isPrivate}, ${isOutside}, ${input.trigger}, ${input.requestedBy}, 'queued', ${env.limits.maxCostUsd}, ${at}, ${at})`
        await finishReview(env, tx, id, { status: 'skipped', reason: LEFT_OUT_REASON[why] })
        return why
      }
      if (row && (row.finishedAt === null || (input.trigger === 'host' && !mayBeginAgain(row, input.makeUp === true)))) return 'exists'
      if (row) {
        // what it cost before still counts: the day's limit sees the whole of it as long as the review is open
        await tx.named('review.restart')`
          update pull_request_reviews set trigger = ${input.trigger}, requested_by = ${input.requestedBy}, base_ref = ${baseRef.slice(0, 255)}, from_fork = ${isOutside}, status = 'queued', step = 'look', reason = null, tries = 0, asked = least(asked + 1, 1000), taken_over = 0,
            holder = null, held_until = null, waits_until = null, work = null, check_run_id = null, host_error = null, max_cost_usd = cost_usd + ${env.limits.maxCostUsd}, limited_by = null, rules = null, created_at = ${at}, started_at = null, updated_at = ${at}, finished_at = null, reported_at = null
          where org_id = ${tx.orgId} and id = ${id}`
      } else {
        await tx.named('review.insert')`
          insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, from_fork, trigger, requested_by, status, max_cost_usd, created_at, updated_at)
          values (${id}, ${tx.orgId}, ${repositoryId}, ${prNumber}, ${headSha}, ${baseRef.slice(0, 255)}, ${now.isPrivate}, ${isOutside}, ${input.trigger}, ${input.requestedBy}, 'queued', ${env.limits.maxCostUsd}, ${at}, ${at})`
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

/**
 * What a pull request is now that the host told of as closed, or as a draft again. Its messages may come late, twice or in another order: of one that somebody
 * closed and opened again a moment later, "closed" may come last, and the sweep for lost messages brings some after hours. Null: it is open, and its review goes on
 * or begins. What the host does not answer is as its message said: ending a review costs nothing, and the next message begins another.
 */
async function overNow(env: ReviewEnv, ctx: Pick<JobContext, 'attempt'>, host: ReviewHost, prNumber: number, told: 'closed' | 'draft'): Promise<'closed' | 'draft' | null> {
  let pr
  try {
    pr = await host.readPullRequest(prNumber)
  } catch (err) {
    if (err instanceof HostTrouble) return told
    throw err
  }
  if (pr?.state !== 'open') return 'closed'
  if (told === 'draft' && pr.draft) return 'draft'
  if (ctx.attempt === 1) throw new RetryJobAt(new Date(env.now() + LAG_MS), 'the code host says that it is open')
  return null
}

/** Whether the host's word is enough for a second review of the same commit: when the first one was not done, for a reason that is gone. */
function mayBeginAgain(row: { status: string; reason: string | null }, isMakeUp: boolean): boolean {
  if (row.status === 'canceled') return true
  if (row.status === 'skipped' && (row.reason === 'author_left_out' || row.reason === 'fork_left_out' || row.reason === 'stranger_left_out')) return true
  return isMakeUp && row.reason !== null && MAKE_UP_REASONS.includes(row.reason)
}

/**
 * The pull request is closed: the last chance to see which conversations people closed on the host. Only when nothing came after the commit that was reviewed:
 * else a conversation may be closed because the line was repaired. What is missed here is lost for learning, and nothing else.
 */
async function lastAnswers(env: ReviewEnv, orgId: string, repositoryId: string, prNumber: number, host: ReviewHost): Promise<void> {
  try {
    const known = await env.db.withOrg(orgId, async (tx) => ({ review: await newestReview(tx, repositoryId, prNumber), findings: await findingsOf(tx, repositoryId, prNumber) }), { name: 'review.last_known' })
    const headSha = known.review?.headSha
    if (known.review?.status !== 'completed' || !headSha || !known.findings.some((f) => f.status === 'open' && f.written !== null && f.written !== 'summary')) return
    if ((await host.readPullRequest(prNumber))?.headSha !== headSha) return
    const comments = await host.ownComments(prNumber)
    await env.db.withOrg(orgId, (tx) => takeAnswers(tx, { repositoryId, prNumber, headSha }, comments, () => false, new Date(env.now())), { name: 'review.last_answers' })
  } catch (err) {
    if (isDbUnavailable(err)) throw err
    env.logger.warn('The conversations of a closed pull request were not read', { event: 'review.last_answers_missed', org_id: orgId, repository_id: repositoryId, pr_number: prNumber, error: err instanceof HostTrouble ? `${err.op}:${err.status}` : err instanceof Error ? err.name : 'error' })
  }
}

/** Ends the open reviews of the pull request but the one of `except`. */
async function endOpen(env: ReviewEnv, tx: OrgTx, repositoryId: string, prNumber: number, except: string | null, reason: 'closed' | 'draft' | 'newer_commit'): Promise<void> {
  const open = await tx.named('review.open_of_pull_request')<{ id: string }>`
    select id from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and finished_at is null and head_sha is distinct from ${except}::text for update`
  for (const { id } of open) await finishReview(env, tx, id, { status: 'canceled', reason })
  // nobody has to make up for a review of a pull request that is over
  if (reason === 'closed') await tx.named('review.not_to_make_up')`update pull_request_reviews set is_over = true where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and not is_over`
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
