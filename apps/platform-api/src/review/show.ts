/**
 * `review.show` (PRQ-1): the state of a review as the check of its commit on the code host. Payload: the review, and the finding that a person closed
 * or opened in Nexgile, so that its conversation on the host and the summary say the same.
 *
 * It always shows what the row says when it runs, one at a time for each review: a job that comes late or twice changes nothing. A review that failed
 * says so in the summary too, because there people look for its comments; so does one that a limit left out.
 */
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import type { ReviewEnv } from './env.ts'
import { HostTrouble } from './host.ts'
import { hostOf, pullRequestUrl } from './hosts.ts'
import { isLimitReason } from './reasons.ts'
import { newestReview, readReview, reviewRepository, SHOW_JOB, SHOW_MAX_ATTEMPTS, summaryIdOf } from './store.ts'
import { summaryOf } from './summary.ts'
import { checkState } from './texts.ts'

/** How long the database may hear nothing while the host is asked. */
const SILENCE_MS = 5 * 60_000

export async function showReview(env: ReviewEnv, orgId: string, reviewId: string, findingId: string | null): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      // one at a time: two of them would make two checks. The row itself stays free for the review that runs.
      await tx.named('review.show_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.show:${reviewId}`}, 0))`
      const row = await readReview(tx, reviewId)
      const repository = row && (await reviewRepository(tx, row.repositoryId))
      if (!row || !repository || repository.isRemoved || row.hostError === 'access_lost') return
      const host = hostOf(env, orgId, repository)
      if (!host) return
      const isOver = row.finishedAt !== null
      const { text, counts, findings } = await summaryOf(tx, row, repository)
      const summaryId = await summaryIdOf(tx, row.repositoryId, row.prNumber)
      const isNewest = (await newestReview(tx, row.repositoryId, row.prNumber))?.id === row.id
      const finding = findingId === null ? null : (findings.find((f) => f.id === findingId) ?? null)
      if (finding && finding.status !== 'solved') {
        const comment = (await host.ownComments(row.prNumber)).get(finding.id)
        if (comment) await host.setConversation(row.prNumber, comment, finding.status === 'closed')
      }
      if (isOver && isNewest && (row.status === 'failed' || (row.status === 'skipped' && isLimitReason(row.reason)) || (finding && row.status === 'completed' && summaryId !== null))) {
        const commentId = await host.writeSummary(row.prNumber, summaryId, text)
        await tx.named('review.summary_written')`update pull_request_reviews set comment_id = ${commentId} where org_id = ${tx.orgId} and id = ${row.id}`
      }
      const url = pullRequestUrl(repository, row.prNumber, summaryId === null ? null : { comment: summaryId }) ?? env.publicUrl
      const checkId = await host.showCheck({ number: row.prNumber, headSha: row.headSha }, row.checkRunId, checkState({ ...row, counts: row.counts && counts }, text, host.words, repository.holdsMerge), { externalId: row.id, url })
      if (checkId !== row.checkRunId) await tx.named('review.check_shown')`update pull_request_reviews set check_run_id = ${checkId} where org_id = ${tx.orgId} and id = ${row.id}`
    },
    { name: 'review.show', silentMs: SILENCE_MS },
  )
}

export function registerShowJob(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(SHOW_JOB, {
    maxAttempts: SHOW_MAX_ATTEMPTS,
    samplePayload: { reviewId: '01a2273d-97a2-7000-9e62-0000000000d2', findingId: null },
    async handler(payload, ctx) {
      const env = envOf()
      if (!env || !ctx.orgId || typeof payload.reviewId !== 'string') return
      await show(env, ctx, ctx.orgId, payload.reviewId, typeof payload.findingId === 'string' ? payload.findingId : null)
    },
  })
}

async function show(env: ReviewEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>, orgId: string, reviewId: string, findingId: string | null): Promise<void> {
  try {
    await showReview(env, orgId, reviewId, findingId)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    ctx.log.warn('The state of a review was not shown on the code host', { event: 'review.not_shown', org_id: orgId, review_id: reviewId, op: err.op, status: err.status, trouble: err.kind, attempt: ctx.attempt })
    if (err.kind === 'lost') return
    if (err.kind === 'wait' && ctx.attempt < ctx.maxAttempts) throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
    throw err
  }
}

