/**
 * `drift_checks` rows (SAG-06 step 3): reads, the list's pages and the answer shape. Ids, states and counts only:
 * the evidence stays in the agent job's report and on GitHub.
 */
import type { OrgTx } from '@nexgile/db'
import type { DriftCheck, DriftCounts } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { isMoment, momentOf } from '../http/moments.ts'
import type { HostProvider } from '../specs/repo-sync/host-errors.ts'
import { pullRequestPage } from '../specs/repo-sync/host-pages.ts'

export type DriftStatus = 'queued' | 'running' | 'completed' | 'canceled' | 'skipped' | 'stale'
export type DriftConclusion = 'success' | 'neutral' | 'failure' | 'cancelled' | 'skipped'

export interface DriftCheckRow {
  id: string
  orgId: string
  projectId: string
  repositoryId: string
  /** `owner/name` of the repository now (GitLab: the project's path with its namespace). */
  fullName: string
  /** SYNC-6: the repository's host: a GitHub pull request, a GitLab merge request (`prNumber` is its `iid`), or a pull request of Azure DevOps or Bitbucket. */
  provider: HostProvider
  /** The repository's page on its host. */
  htmlUrl: string
  prNumber: number
  headSha: string
  baseRef: string
  checkRunId: number | null
  jobId: string | null
  status: DriftStatus
  staleFrom: Exclude<DriftStatus, 'stale'> | null
  githubError: 'github_access_lost' | 'github_unavailable' | null
  conclusion: DriftConclusion | null
  reason: string | null
  repositoryPrivate: boolean
  counts: DriftCounts | null
  requestedBy: string | null
  deliveryId: string
  createdAt: Date
  updatedAt: Date
  completedAt: Date | null
}

/** The state GitHub should show: the row's own, or the one it had when its writes failed. */
export const shownStatus = (row: Pick<DriftCheckRow, 'status' | 'staleFrom'>): Exclude<DriftStatus, 'stale'> =>
  row.status === 'stale' ? (row.staleFrom ?? 'queued') : row.status

export async function readCheck(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<DriftCheckRow | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null
  const rows = opts.lock
    ? await tx.named('drift.check_lock')<DriftCheckRow>`
        select d.id, d.org_id as "orgId", d.project_id as "projectId", d.repository_id as "repositoryId", r.full_name as "fullName", r.provider, r.html_url as "htmlUrl",
          d.pr_number as "prNumber", d.head_sha as "headSha", d.base_ref as "baseRef", d.check_run_id::float8 as "checkRunId", d.job_id as "jobId",
          d.status, d.stale_from as "staleFrom", d.github_error as "githubError", d.conclusion, d.reason, d.repository_private as "repositoryPrivate",
          d.counts, d.requested_by as "requestedBy", d.delivery_id as "deliveryId", d.created_at as "createdAt", d.updated_at as "updatedAt", d.completed_at as "completedAt"
        from drift_checks d join repositories r on r.org_id = d.org_id and r.id = d.repository_id
        where d.org_id = ${tx.orgId} and d.id = ${id}
        for no key update of d`
    : await tx.named('drift.check')<DriftCheckRow>`
        select d.id, d.org_id as "orgId", d.project_id as "projectId", d.repository_id as "repositoryId", r.full_name as "fullName", r.provider, r.html_url as "htmlUrl",
          d.pr_number as "prNumber", d.head_sha as "headSha", d.base_ref as "baseRef", d.check_run_id::float8 as "checkRunId", d.job_id as "jobId",
          d.status, d.stale_from as "staleFrom", d.github_error as "githubError", d.conclusion, d.reason, d.repository_private as "repositoryPrivate",
          d.counts, d.requested_by as "requestedBy", d.delivery_id as "deliveryId", d.created_at as "createdAt", d.updated_at as "updatedAt", d.completed_at as "completedAt"
        from drift_checks d join repositories r on r.org_id = d.org_id and r.id = d.repository_id
        where d.org_id = ${tx.orgId} and d.id = ${id}`
  return rows[0] ?? null
}

/** The newest check of a pull request that compared something: the one whose words its comment has. */
export async function newestVerdictOf(tx: OrgTx, repositoryId: string, prNumber: number): Promise<string | null> {
  const [row] = await tx.named('drift.newest_verdict')<{ id: string }>`
    select id from drift_checks where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and reason is null and counts is not null and coalesce(stale_from, status) = 'completed'
    order by completed_at desc, id desc limit 1`
  return row?.id ?? null
}

/** The drift check an agent job belongs to, locked. */
export async function checkOfJob(tx: OrgTx, jobId: string): Promise<DriftCheckRow | null> {
  const rows = await tx.named('drift.check_of_job')<{ id: string }>`select id from drift_checks where org_id = ${tx.orgId} and job_id = ${jobId}`
  return rows[0] ? readCheck(tx, rows[0].id, { lock: true }) : null
}

const CURSOR = /^(.+Z)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

/** One page of a project's checks, newest first (`cursor`: when the last row was made, and its id). */
export async function listChecks(tx: OrgTx, projectId: string, limit: number, cursor?: string): Promise<{ rows: DriftCheckRow[]; nextCursor: string | null }> {
  let after: { at: string; id: string } | null = null
  if (cursor) {
    const m = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!m || !isMoment(m[1])) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
    after = { at: m[1], id: m[2]! }
  }
  const ids = after
    ? await tx.named('drift.list_after')<{ id: string; moment: string }>`
        select id, ${momentOf(tx, tx.fragment`created_at`)} as moment from drift_checks where org_id = ${tx.orgId} and project_id = ${projectId} and (created_at, id) < (${after.at}::timestamptz, ${after.id}::uuid)
        order by created_at desc, id desc limit ${limit + 1}`
    : await tx.named('drift.list')<{ id: string; moment: string }>`
        select id, ${momentOf(tx, tx.fragment`created_at`)} as moment from drift_checks where org_id = ${tx.orgId} and project_id = ${projectId}
        order by created_at desc, id desc limit ${limit + 1}`
  const rows: DriftCheckRow[] = []
  for (const r of ids.slice(0, limit)) {
    const row = await readCheck(tx, r.id)
    if (row) rows.push(row)
  }
  const last = ids[limit - 1]
  const nextCursor = ids.length > limit && last ? Buffer.from(`${last.moment}|${last.id}`, 'utf8').toString('base64url') : null
  return { rows, nextCursor }
}

export type SuggestionsToReview = NonNullable<z.input<typeof DriftCheck>['toReview']>

/**
 * The suggestions of these checks that nobody has decided yet (#1732), by check: how many, and the first document with one,
 * in a spec's own order. `counts.suggestions` is what the check made, and stays that after a person accepted them.
 */
export async function suggestionsToReview(tx: OrgTx, projectId: string, rows: readonly Pick<DriftCheckRow, 'id' | 'counts'>[]): Promise<Map<string, SuggestionsToReview>> {
  const ids = rows.filter((r) => (r.counts?.suggestions ?? 0) > 0).map((r) => r.id)
  if (ids.length === 0) return new Map()
  const found = await tx.named('drift.suggestions_to_review')<SuggestionsToReview & { id: string }>`
    select distinct on (s.source_ref->>'driftCheckId') s.source_ref->>'driftCheckId' as id, sp.slug as "specSlug", d.kind as document,
      count(*) over (partition by s.source_ref->>'driftCheckId')::int as count
    from spec_suggestions s
    join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
    join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id and sp.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.status = 'pending' and s.source = 'automation'
      and s.source_ref->>'driftCheckId' = any(${ids}::text[])
    order by s.source_ref->>'driftCheckId', array_position(array['requirements', 'bugfix', 'design', 'tasks'], d.kind), s.created_at, s.id`
  return new Map(found.map(({ id, count, specSlug, document }) => [id, { count, specSlug, document }]))
}

/** A row as the list and Retry answer it (only GitHub has a check run: a status has no page of its own). */
export function checkJson(row: DriftCheckRow, githubWebUrl: string, toReview: SuggestionsToReview | null = null): z.input<typeof DriftCheck> {
  const web = githubWebUrl.replace(/\/+$/, '')
  const github = row.provider === 'github'
  return {
    id: row.id,
    repository: { id: row.repositoryId, fullName: row.fullName, provider: row.provider },
    pullRequest: { number: row.prNumber, url: github ? `${web}/${row.fullName}/pull/${row.prNumber}` : (pullRequestPage(row, row.prNumber) ?? row.htmlUrl) },
    headSha: row.headSha,
    status: row.status,
    conclusion: row.conclusion,
    reason: row.status === 'stale' ? row.githubError : row.reason,
    counts: row.counts,
    toReview,
    checkRunUrl: row.checkRunId && github ? `${web}/${row.fullName}/runs/${row.checkRunId}` : null,
    jobId: row.jobId,
    retryable: row.status === 'stale',
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  }
}
