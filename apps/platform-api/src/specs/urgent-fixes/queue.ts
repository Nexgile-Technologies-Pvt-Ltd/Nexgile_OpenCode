/**
 * The job that reads the pull request of an urgent fix (IMP-5, `pull-request.ts` runs it). It is enqueued by the hosts'
 * webhooks, by a person who records or changes a fix, by the daily look, by a project that can be changed again (#2546), and
 * by a drift check that found the label on a pull request nobody recorded yet.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const PULL_REQUEST_JOB = 'specs.urgent_fix.pull_request'
/** PLT-02's backoff over about ten minutes; the daily look reads an open fix again. */
export const PULL_REQUEST_MAX_ATTEMPTS = 6

export interface ReadPullRequest {
  repositoryId: string
  prNumber: number
  /** The drift check of the head commit starts over after the read, whatever it finds: it waits for this answer. */
  recheck?: boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('urgent fixes enqueue their jobs in the transaction of the change only')
    },
  }),
)

/** Enqueues one read; `why` keeps a retried delivery from reading twice. */
export async function enqueueRead(tx: OrgTx, read: ReadPullRequest, why: string): Promise<void> {
  await IN_TX.enqueue(
    { kind: PULL_REQUEST_JOB, payload: { ...read }, dedupeKey: `urgent-fix-pr:${read.repositoryId}:${read.prNumber}:${why}`.slice(0, 400), maxAttempts: PULL_REQUEST_MAX_ATTEMPTS },
    tx,
  )
}

/** #2546: the pull requests of the project's open fixes that were not merged when it was closed, without waiting for the daily look (specs/open-again.ts). */
export async function readAgainForProject(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  const open = await tx.named('specs.urgent_fixes.again')<ReadPullRequest>`
    select distinct repository_id as "repositoryId", pr_number as "prNumber" from urgent_fixes
    where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'open' and repository_id is not null and pr_number is not null and draft_state is null and pr_state is distinct from 'closed'
    order by repository_id, pr_number`
  for (const read of open) await enqueueRead(tx, read, `open-again:${at.getTime()}`)
}
