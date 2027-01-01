/** The rows of the automatic review (PRQ-1, migration "auto_review"). Every function works in a transaction of the organisation. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { ReviewCategory, ReviewCertainty, ReviewRuleFile, ReviewSeverity } from '@nexgile/spec-model/agent-jobs-review'
import type { Usage } from './ask.ts'
import type { SettledFinding } from './findings.ts'
import type { HostCheckout, WrittenHow } from './host.ts'
import { learn } from './learning.ts'
import type { Marks, NotReadWhy } from './reading.ts'
import type { LimitedBy } from './room.ts'
import type { RulesForReview } from './rules.ts'

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled' | 'skipped'
export type ReviewStep = 'look' | 'check' | 'write'
export type ReviewTrigger = 'host' | 'again' | 'person'

export interface FindingCounts {
  must: number
  should: number
  note: number
  solved: number
  dropped: number
  files: number
  filesRead: number
  lines: number
  /** The host does not list all files of the pull request. */
  moreFiles?: boolean
  /** Files of which only a part was read. Left out of reviews from before it was counted. */
  partly?: number
}

/** What the first look leaves for the second one, and the second for the writing. */
export interface ReviewWork {
  /** Settled findings with the lines around them, nothing secret in them. */
  found: Array<SettledFinding & { extract: string }>
  /** Open findings of before that the first look calls solved. */
  solved: string[]
  dropped: number
  /** The rules that the first look had, and their branch: the second one is held to the same. */
  rules?: ReviewRuleFile[]
  branch?: string
  /** Where the agents find the commit. */
  checkout?: HostCheckout
}

/** Which files with rules a review was given, and from where. */
export interface RulesSaid {
  branch: string
  commit: string
  files: RulesForReview['said']
}

export interface ReviewRow {
  id: string
  orgId: string
  repositoryId: string
  prNumber: number
  headSha: string
  baseRef: string
  trigger: ReviewTrigger
  requestedBy: string | null
  /** Its commit comes from a fork: a stranger may have written it. */
  fromFork: boolean
  status: ReviewStatus
  step: ReviewStep
  reason: string | null
  tries: number
  asked: number
  takenOver: number
  holder: string | null
  heldUntil: Date | null
  waitsUntil: Date | null
  workspaceId: string | null
  work: ReviewWork | null
  notRead: Array<{ path: string; why: NotReadWhy }> | null
  summary: string | null
  counts: FindingCounts | null
  checkRunId: number | null
  commentId: number | null
  hostError: 'access_lost' | 'unavailable' | null
  model: string | null
  costUsd: number
  maxCostUsd: number
  /** Which limit made `maxCostUsd` what it is (room.ts); null: it did not begin yet. */
  limitedBy: LimitedBy | null
  /** The rules of the team that it was given (rules.ts); null: it did not come so far. */
  rules: RulesSaid | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  reportedAt: Date | null
}

const columns = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", repository_id as "repositoryId", pr_number as "prNumber", head_sha as "headSha", base_ref as "baseRef", trigger, requested_by as "requestedBy", from_fork as "fromFork", status, step, reason,
  tries, asked, taken_over as "takenOver", holder, held_until as "heldUntil", waits_until as "waitsUntil", workspace_id as "workspaceId", work, not_read as "notRead", summary, counts, check_run_id::float8 as "checkRunId", comment_id::float8 as "commentId",
  host_error as "hostError", model, cost_usd::float8 as "costUsd", max_cost_usd::float8 as "maxCostUsd", limited_by as "limitedBy", rules, created_at as "createdAt", started_at as "startedAt", finished_at as "finishedAt", reported_at as "reportedAt"`

export async function readReview(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ReviewRow | null> {
  const rows = await tx.named('review.read')<ReviewRow>`select ${columns(tx)} from pull_request_reviews where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return rows[0] ?? null
}

/** One decision at a time for a pull request: a job for a newer commit waits for the one for the older. */
export async function lockPullRequest(tx: OrgTx, repositoryId: string, prNumber: number): Promise<void> {
  await tx.named('review.pr_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.pr:${repositoryId}:${prNumber}`}, 0))`
}

export async function reviewOf(tx: OrgTx, repositoryId: string, prNumber: number, headSha: string): Promise<ReviewRow | null> {
  const rows = await tx.named('review.of_commit')<ReviewRow>`
    select ${columns(tx)} from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and head_sha = ${headSha} for update`
  return rows[0] ?? null
}

export async function newestReview(tx: OrgTx, repositoryId: string, prNumber: number): Promise<ReviewRow | null> {
  const rows = await tx.named('review.newest')<ReviewRow>`
    select ${columns(tx)} from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} order by created_at desc, id desc limit 1`
  return rows[0] ?? null
}

/** What all reviews of the pull request cost. */
export async function prSpentUsd(tx: OrgTx, repositoryId: string, prNumber: number): Promise<number> {
  const rows = await tx.named('review.pr_spent')<{ usd: number }>`select coalesce(sum(cost_usd), 0)::float8 as usd from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber}`
  return rows[0]!.usd
}

/** The lines that earlier reviews of the pull request read, from the newest one that came to its end; null for the first review. */
export async function marksBefore(tx: OrgTx, repositoryId: string, prNumber: number, notOf: string): Promise<Marks | null> {
  const rows = await tx.named('review.marks')<{ marks: Marks }>`
    select marks from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and id <> ${notOf} and status = 'completed' and marks is not null
    order by finished_at desc limit 1`
  return rows[0]?.marks ?? null
}

/** The number of the pull request's summary on the host, once one was written. */
export async function summaryIdOf(tx: OrgTx, repositoryId: string, prNumber: number): Promise<number | null> {
  const rows = await tx.named('review.summary_id')<{ id: number }>`
    select comment_id::float8 as id from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and comment_id is not null order by created_at desc limit 1`
  return rows[0]?.id ?? null
}

/** The workspace that reads for this review. Its costs are the repository's also when it is gone (room.ts, numbers.ts). */
export async function noteWorkspace(tx: OrgTx, review: Pick<ReviewRow, 'id' | 'repositoryId'>, workspaceId: string): Promise<void> {
  await tx.named('review.workspace')`update pull_request_reviews set workspace_id = ${workspaceId} where org_id = ${tx.orgId} and id = ${review.id}`
  await tx.named('review.workspace_of')`
    insert into review_workspaces (org_id, workspace_id, repository_id) values (${tx.orgId}, ${workspaceId}, ${review.repositoryId}) on conflict (org_id, workspace_id) do nothing`
}

// ── findings ────────────────────────────────────────────────────────────────

export interface FindingRow {
  id: string
  repositoryId: string
  prNumber: number
  reviewId: string
  path: string
  side: 'new' | 'old' | null
  line: number | null
  startLine: number | null
  saidLine: number
  code: string
  anchor: string
  severity: ReviewSeverity
  category: ReviewCategory
  certainty: ReviewCertainty
  title: string
  reason: string
  failure: string
  suggestion: string | null
  kind: string | null
  rule: string | null
  rulePath: string | null
  status: 'open' | 'solved' | 'closed'
  statusAt: Date
  written: WrittenHow['how'] | null
  commentId: number | null
  solvedSha: string | null
  solvedShown: boolean
  /** Who closed it in Nexgile; null when it was closed on the host. */
  closedBy: string | null
  /** The newest thread that somebody asked to repair it (fix.ts); the comment on the host that asked, and our answer to it. */
  fixThreadId: string | null
  fixAskedIn: number | null
  fixReplyId: number | null
  createdAt: Date
}

const findingColumns = (tx: OrgTx) => tx.fragment`
  id, repository_id as "repositoryId", pr_number as "prNumber", review_id as "reviewId", path, side, line, start_line as "startLine", said_line as "saidLine", code, anchor, severity, category, certainty, title, reason,
  failure, suggestion, kind, rule, rule_path as "rulePath", status, status_at as "statusAt", written, comment_id::float8 as "commentId", solved_sha as "solvedSha", solved_shown as "solvedShown", closed_by as "closedBy", fix_thread_id as "fixThreadId", fix_asked_in::float8 as "fixAskedIn", fix_reply_id::float8 as "fixReplyId", created_at as "createdAt"`
const worst = (tx: OrgTx) => tx.fragment`array_position(array['open', 'solved', 'closed'], status), array_position(array['must', 'should', 'note'], severity), created_at, id`

export async function findingsOf(tx: OrgTx, repositoryId: string, prNumber: number, limit = 500): Promise<FindingRow[]> {
  return [...(await tx.named('review.findings')<FindingRow>`
    select ${findingColumns(tx)} from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} order by ${worst(tx)} limit ${limit}`)]
}

export async function readFinding(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<FindingRow | null> {
  const rows = await tx.named('review.finding')<FindingRow>`select ${findingColumns(tx)} from pull_request_review_findings where org_id = ${tx.orgId} and id = ${id} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return rows[0] ?? null
}

export async function insertFindings(tx: OrgTx, review: Pick<ReviewRow, 'id' | 'repositoryId' | 'prNumber'>, found: ReadonlyArray<SettledFinding & { id: string }>, at: Date): Promise<void> {
  for (const f of found) {
    await tx.named('review.finding_insert')`
      insert into pull_request_review_findings (id, org_id, repository_id, pr_number, review_id, path, side, line, start_line, said_line, code, anchor, severity, category, certainty, title, reason, failure, suggestion, kind, rule, rule_path, status_at, created_at)
      values (${f.id}, ${tx.orgId}, ${review.repositoryId}, ${review.prNumber}, ${review.id}, ${f.path.slice(0, 1_000)}, ${f.place?.side ?? null}, ${f.place?.line ?? null}, ${f.place?.startLine ?? null}, ${f.saidLine},
        ${f.code}, ${f.anchor}, ${f.severity}, ${f.category}, ${f.certainty}, ${f.title.slice(0, 400)}, ${f.reason.slice(0, 2_000)}, ${f.failure.slice(0, 2_000)}, ${f.suggestion}, ${f.kind}, ${f.rule}, ${f.rulePath}, ${at}, ${at})`
  }
}

/** A finding that a person closed, here or on the host, or opened again. True when that changed something. Its kind learns from it (learning.ts). */
export async function setFindingStatus(tx: OrgTx, id: string, to: { status: 'open' } | { status: 'closed'; by: string | null } | { status: 'solved'; sha: string }, at: Date): Promise<boolean> {
  const rows = await tx.named('review.finding_status')<{ repositoryId: string; kind: string | null }>`
    update pull_request_review_findings set status = ${to.status}, status_at = ${at}, solved_sha = ${to.status === 'solved' ? to.sha : null}, solved_shown = false, closed_by = ${to.status === 'closed' ? to.by : null}
    where org_id = ${tx.orgId} and id = ${id} and status <> ${to.status} returning repository_id as "repositoryId", kind`
  if (!rows[0]) return false
  await learn(tx, rows[0].repositoryId, rows[0].kind, at)
  return true
}

export async function noteWritten(tx: OrgTx, id: string, w: WrittenHow): Promise<void> {
  await tx.named('review.finding_written')`update pull_request_review_findings set written = ${w.how}, comment_id = coalesce(${w.commentId}, comment_id) where org_id = ${tx.orgId} and id = ${id}`
}

export async function noteSolvedShown(tx: OrgTx, id: string): Promise<void> {
  await tx.named('review.finding_solved_shown')`update pull_request_review_findings set solved_shown = true where org_id = ${tx.orgId} and id = ${id}`
}

// ── the repositories that have it switched on ───────────────────────────────

export interface ReviewRepositoryRow {
  id: string
  fullName: string
  provider: string
  installationId: string | null
  /** Its page on the host. */
  htmlUrl: string | null
  isRemoved: boolean
  isPrivate: boolean
  isOn: boolean
  forks: boolean
  /** PRQ-2: which pull requests are reviewed. Empty: all branches, everybody, every file. */
  drafts: boolean
  branches: string[]
  authors: string[]
  authorsNot: string[]
  pathsNot: string[]
  /** From this severity on a finding is written. */
  strictness: ReviewSeverity
  /** The language of the comments (`de`, `pt-BR`); null: that of the pull request. */
  language: string | null
  /** Whether the check fails when something must be fixed, so that a branch that asks for it holds the merge back. */
  holdsMerge: boolean
  /** US dollars; null: the service's own for a pull request, none for a day and a month. */
  limitPrUsd: number | null
  limitDayUsd: number | null
  limitMonthUsd: number | null
  /** Goes up with each change; 0: nobody set anything. */
  version: number
  /** PRQ-3: the right that the connection lacks, and for what (missing-right.ts). */
  missingRight: string | null
  missingFor: string | null
}

/** The settings of `review_repositories s`, as somebody who set nothing has them. */
export const settingColumns = (tx: OrgTx) => tx.fragment`
  coalesce(s.is_on, false) as "isOn", coalesce(s.forks, false) as forks, coalesce(s.drafts, false) as drafts, coalesce(s.branches, '{}') as branches, coalesce(s.authors, '{}') as authors, coalesce(s.authors_not, '{}') as "authorsNot",
  coalesce(s.paths_not, '{}') as "pathsNot", coalesce(s.strictness, 'note') as strictness, s.language, coalesce(s.holds_merge, true) as "holdsMerge", s.limit_pr_usd::float8 as "limitPrUsd", s.limit_day_usd::float8 as "limitDayUsd",
  s.limit_month_usd::float8 as "limitMonthUsd", coalesce(s.version, 0) as version`

export async function reviewRepository(tx: OrgTx, repositoryId: string): Promise<ReviewRepositoryRow | null> {
  const rows = await tx.named('review.repository')<ReviewRepositoryRow>`
    select r.id, r.full_name as "fullName", r.provider, r.installation_id as "installationId", r.html_url as "htmlUrl", r.removed_at is not null as "isRemoved", r.private as "isPrivate",
      ${settingColumns(tx)}, s.missing_right as "missingRight", s.missing_for as "missingFor"
    from repositories r left join review_repositories s on s.org_id = r.org_id and s.repository_id = r.id where r.org_id = ${tx.orgId} and r.id = ${repositoryId}`
  return rows[0] ?? null
}

// ── jobs ────────────────────────────────────────────────────────────────────

export const RUN_JOB = 'review.run'
export const SHOW_JOB = 'review.show'
/** Our answer under a finding that a thread repairs (fix-command.ts). */
export const FIX_SHOW_JOB = 'review.fix_show'
export const RUN_MAX_ATTEMPTS = 5
export const SHOW_MAX_ATTEMPTS = 6

/** Jobs of a review go into the queue only together with what they are about. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('jobs of a review are enqueued in the transaction of the change only')
    },
  }),
)

/** `tag` tells two runs of one review apart; the same tag again adds nothing. */
export async function enqueueRun(tx: OrgTx, reviewId: string, tag: string, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RUN_JOB, payload: { reviewId }, dedupeKey: `review-run:${reviewId}:${tag}`, maxAttempts: RUN_MAX_ATTEMPTS, ...(runAt ? { runAt } : {}) }, tx)
}

/** Shows the state of the review on the host as its check; with a finding that a person closed or opened: its conversation and the summary change too. */
export async function enqueueShow(tx: OrgTx, reviewId: string, tag: string, findingId: string | null = null): Promise<void> {
  await IN_TX.enqueue({ kind: SHOW_JOB, payload: { reviewId, findingId }, dedupeKey: `review-show:${reviewId}:${tag}`, maxAttempts: SHOW_MAX_ATTEMPTS }, tx)
}

export async function enqueueFixShow(tx: OrgTx, findingId: string, tag: string): Promise<void> {
  await IN_TX.enqueue({ kind: FIX_SHOW_JOB, payload: { findingId }, dedupeKey: `review-fix-show:${findingId}:${tag}`, maxAttempts: SHOW_MAX_ATTEMPTS }, tx)
}

/** What an agent used, also one that was stopped: it was paid for. */
export async function addUsage(tx: OrgTx, reviewId: string, usage: Usage | null): Promise<void> {
  if (!usage) return
  await tx.named('review.usage')`
    update pull_request_reviews set input_tokens = input_tokens + ${usage.inputTokens}, output_tokens = output_tokens + ${usage.outputTokens}, cost_usd = cost_usd + ${usage.costUsd}, model = coalesce(${usage.model}, model)
    where org_id = ${tx.orgId} and id = ${reviewId}`
}
