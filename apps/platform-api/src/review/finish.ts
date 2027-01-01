/** The end of an automatic review (PRQ-1): one place for the row, the numbers, the audit log and the check on the host. */
import type { OrgTx } from '@nexgile/db'
import { leaveLine } from '../modules/runners/line/store.ts'
import { reviewSubject } from '../modules/runners/line/subjects.ts'
import { noteChanged } from '../modules/runners/watches.ts'
import { enqueueApproval } from './approvals/store.ts'
import type { ReviewEnv } from './env.ts'
import { enqueueRun, enqueueShow, readReview, type FindingCounts, type ReviewRow } from './store.ts'

export const REVIEW_ACTOR = { type: 'system' as const, id: 'review' }

export type ReviewEnd =
  | { status: 'completed'; counts: FindingCounts }
  | { status: 'failed'; reason: string; counts?: FindingCounts; hostError?: 'access_lost' | 'unavailable' }
  | { status: 'canceled' | 'skipped'; reason: string }

/** Ends an open review; false when it is over already. The caller holds the row, or gets it here. */
export async function finishReview(env: Pick<ReviewEnv, 'now' | 'audit' | 'logger' | 'metrics'>, tx: OrgTx, id: string, end: ReviewEnd): Promise<boolean> {
  const row = await readReview(tx, id, { lock: true })
  if (!row || row.finishedAt !== null) return false
  const at = new Date(env.now())
  const reason = end.status === 'completed' ? null : end.reason
  const counts = 'counts' in end && end.counts ? end.counts : null
  await tx.named('review.finish')`
    update pull_request_reviews set status = ${end.status}, reason = ${reason}, counts = coalesce(${counts}::jsonb, counts), work = null,
      host_error = ${'hostError' in end ? (end.hostError ?? null) : null}, holder = null, held_until = null, waits_until = null, updated_at = ${at}, finished_at = ${at}, reported_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
  // what was found for a commit that nobody waits for any more was never shown: the next review reads the same lines
  if (end.status === 'canceled') await tx.named('review.not_shown')`delete from pull_request_review_findings where org_id = ${tx.orgId} and review_id = ${id} and written is null and status = 'open'`
  await leaveLine(tx, reviewSubject(id), at)
  await enqueueShow(tx, id, `end:${at.getTime()}`)
  // LST-6: the thread whose pull request it is reads what was found at once, also where no webhook comes from the host
  if (end.status === 'completed') await noteChanged(tx, { repositoryId: row.repositoryId, numbers: [row.prNumber], at })
  // PRQ-9: a rule may have waited for it
  await enqueueApproval(tx, row.repositoryId, row.prNumber, env.now())
  // the next one of the organisation that waits for its turn does not have to wait for its next look
  const [next] = await tx.named('review.next')<{ id: string }>`
    select id from pull_request_reviews where org_id = ${tx.orgId} and status = 'queued' and holder is null and (waits_until is null or waits_until <= ${at}) order by created_at, id limit 1`
  if (next && next.id !== id) await enqueueRun(tx, next.id, `next:${id}:${at.getTime()}`)
  await env.audit.record(
    {
      action: 'review.finished',
      orgId: tx.orgId,
      actor: REVIEW_ACTOR,
      target: { type: 'pull_request_review', id },
      outcome: 'success',
      details: { repository_id: row.repositoryId, pr_number: row.prNumber, status: end.status, ...(reason ? { reason } : {}), ...(counts ? { must: counts.must, should: counts.should, note: counts.note } : {}), cost_usd: row.costUsd },
    },
    tx,
  )
  note(env, row, end.status, reason, at)
  return true
}

function note(env: Pick<ReviewEnv, 'logger' | 'metrics'>, row: ReviewRow, status: string, reason: string | null, at: Date): void {
  const seconds = Math.max(0, at.getTime() - row.createdAt.getTime()) / 1000
  env.metrics?.reviews.inc({ status, reason: reason ?? 'none' })
  if (status === 'completed') env.metrics?.seconds.observe(undefined, seconds)
  env.logger.info('A review of a pull request is over', { event: 'review.finished', org_id: row.orgId, review_id: row.id, pr_number: row.prNumber, status, ...(reason ? { reason } : {}), seconds: Math.round(seconds), cost_usd: row.costUsd, tries: row.tries })
}
