/**
 * RUN-19 step 3: a GitLab merge request as the thread's PR card and watcher read a GitHub pull request. The watcher
 * (`ThreadPrWatcher`) and the card work from `gh pr view`'s shape (`PrView`), so a merge request, its approvals and its
 * discussion are put in that shape here, and the card's `ThreadPr` comes from it through the same `summarizePr`.
 *
 * - `state`: `opened` and `locked` (GitLab's short state during a merge) → open (draft when `draft`), `merged`,
 *   `closed` (GitLab's four documented states).
 * - checks, from `head_pipeline.status` as one check named "pipeline": `success` passes; `failed` fails; `created`,
 *   `waiting_for_resource`, `preparing`, `pending`, `scheduled` are queued and `running`, `canceling` in progress
 *   (pending); `manual` waits for someone to start a job (pending); `canceled` and `skipped` are done without failing,
 *   as GitHub's cancelled and skipped checks are; an unknown status is pending (never passing); no pipeline: none.
 * - review: `requested_changes` (GitLab's "Request changes") → changes requested; approvals still needed →
 *   review required; approved by someone → approved; else none.
 * - mergeable, from `detailed_merge_status`: `mergeable` → mergeable (GitHub's CLEAN), `conflict` (or `has_conflicts`)
 *   → conflicting (DIRTY), `need_rebase` → BEHIND, `draft_status` → DRAFT, `unchecked`, `checking`, `preparing`,
 *   `approvals_syncing` → unknown; every other status (`not_approved`, `ci_must_pass`, `ci_still_running`,
 *   `discussions_not_resolved`, `requested_changes`, `merge_request_blocked`, `not_open`, …) → BLOCKED, so
 *   Merge when ready waits for GitLab.
 * - comments: the discussion's notes that are not system notes nor resolved: diff notes (a path and a line) as inline
 *   comments, the others as comments, each with `<web_url>#note_<id>`. GitLab does not say what a note's author may do
 *   in the project, so an author counts as one who can write to it (`MEMBER`) only on a private project, or when they
 *   approved it; a note on an internal or public project from anyone else is never passed to the thread.
 *   Approvals are reviews without words.
 */
import type { ChecksRollup, MergeState, PrState, ReviewDecision } from '@nexgile/shared/protocol'
import { summarizePr, type PrCheck, type PrComment, type PrInlineComment, type PrReview, type PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { GitLabApprovals, GitLabMr, GitLabNote } from './client.ts'

export const NO_APPROVALS: GitLabApprovals = { approved: false, approvals_required: 0, approvals_left: 0, approved_by: [] }

/** GitLab's pipeline statuses (Pipelines API, checked 2026-12-04) as a check run's `status` and `conclusion`. */
const PIPELINE: Record<string, Pick<PrCheck, 'status' | 'conclusion'>> = {
  success: { status: 'COMPLETED', conclusion: 'SUCCESS' },
  failed: { status: 'COMPLETED', conclusion: 'FAILURE' },
  canceled: { status: 'COMPLETED', conclusion: 'CANCELLED' },
  skipped: { status: 'COMPLETED', conclusion: 'SKIPPED' },
  created: { status: 'QUEUED', conclusion: null },
  waiting_for_resource: { status: 'QUEUED', conclusion: null },
  preparing: { status: 'QUEUED', conclusion: null },
  pending: { status: 'QUEUED', conclusion: null },
  scheduled: { status: 'QUEUED', conclusion: null },
  running: { status: 'IN_PROGRESS', conclusion: null },
  canceling: { status: 'IN_PROGRESS', conclusion: null },
  manual: { status: 'WAITING', conclusion: null },
}

/** The head pipeline as one check (none without a pipeline). */
export function pipelineChecks(mr: Pick<GitLabMr, 'head_pipeline'>): PrCheck[] {
  const p = mr.head_pipeline
  if (!p || typeof p.status !== 'string') return []
  const known = PIPELINE[p.status.toLowerCase()] ?? { status: 'IN_PROGRESS', conclusion: null }
  return [{ __typename: 'CheckRun', name: 'pipeline', workflowName: 'GitLab', ...known, detailsUrl: p.web_url ?? null }]
}

/** GitHub's `state` for a merge request. */
export function prStateOf(mr: Pick<GitLabMr, 'state'>): 'OPEN' | 'MERGED' | 'CLOSED' {
  const s = mr.state.toLowerCase()
  return s === 'merged' ? 'MERGED' : s === 'closed' ? 'CLOSED' : 'OPEN'
}

const UNKNOWN_STATUSES = new Set(['unchecked', 'checking', 'preparing', 'approvals_syncing'])

/** GitHub's `mergeable` and `mergeStateStatus` for a merge request. */
export function mergeStateOf(mr: Pick<GitLabMr, 'detailed_merge_status' | 'has_conflicts'>): { mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'; mergeStateStatus: string } {
  const s = (mr.detailed_merge_status ?? '').toLowerCase()
  if (s === 'conflict' || mr.has_conflicts === true) return { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }
  if (s === 'mergeable') return { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }
  if (s === 'need_rebase') return { mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' }
  if (s === 'draft_status') return { mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' }
  if (!s || UNKNOWN_STATUSES.has(s)) return { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }
  return { mergeable: 'UNKNOWN', mergeStateStatus: 'BLOCKED' }
}

/** GitHub's `reviewDecision` for a merge request and its approvals. */
export function reviewDecisionOf(mr: Pick<GitLabMr, 'detailed_merge_status'>, approvals: GitLabApprovals): string | null {
  if ((mr.detailed_merge_status ?? '').toLowerCase() === 'requested_changes') return 'CHANGES_REQUESTED'
  if (approvals.approvals_left > 0) return 'REVIEW_REQUIRED'
  if (approvals.approved_by.length > 0) return 'APPROVED'
  return null
}

export interface MrPeople {
  /** The project's visibility (`private`, `internal`, `public`); unknown counts as public. */
  visibility?: string | null
}

const noteUrl = (mr: Pick<GitLabMr, 'web_url'>, note: GitLabNote) => `${mr.web_url}#note_${note.id}`

/** The notes the thread may hear about: not system notes, not resolved, not empty. */
function liveNotes(notes: readonly GitLabNote[]): GitLabNote[] {
  return notes.filter(n => !n.system && !n.resolved && n.body.trim().length > 0)
}

function associationOf(note: GitLabNote, approvals: GitLabApprovals, people: MrPeople): string {
  if ((people.visibility ?? '').toLowerCase() === 'private') return 'MEMBER'
  return approvals.approved_by.some(a => a.user.username.toLowerCase() === note.author.username.toLowerCase()) ? 'MEMBER' : 'NONE'
}

const isDiffNote = (n: GitLabNote) => !!n.position && !!(n.position.new_path ?? n.position.old_path)

/** A merge request, its approvals and its discussion as `gh pr view --json` would give a pull request. */
export function prViewOf(mr: GitLabMr, approvals: GitLabApprovals = NO_APPROVALS, notes: readonly GitLabNote[] = [], people: MrPeople = {}): PrView {
  const comments: PrComment[] = liveNotes(notes).filter(n => !isDiffNote(n)).map(n => ({
    id: `note:${n.id}`,
    author: { login: n.author.username, ...(n.author.bot ? { is_bot: true } : {}) },
    authorAssociation: associationOf(n, approvals, people),
    body: n.body,
    url: noteUrl(mr, n),
  }))
  const reviews: PrReview[] = approvals.approved_by.map(a => ({ id: `approval:${a.user.username}`, author: { login: a.user.username }, authorAssociation: 'MEMBER', body: '', state: 'APPROVED' }))
  const merge = mergeStateOf(mr)
  return {
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    state: prStateOf(mr),
    isDraft: mr.draft === true || mr.work_in_progress === true,
    mergeable: merge.mergeable,
    mergeStateStatus: merge.mergeStateStatus,
    reviewDecision: reviewDecisionOf(mr, approvals),
    statusCheckRollup: pipelineChecks(mr),
    comments,
    reviews,
    ...(mr.sha ? { headRefOid: mr.sha } : {}),
    ...(mr.diff_refs?.base_sha ? { baseRefOid: mr.diff_refs.base_sha } : {}),
    baseRefName: mr.target_branch,
    // GitLab's "Merge when pipeline succeeds" is its auto-merge: Merge when ready leaves such a one to GitLab
    autoMergeRequest: mr.merge_when_pipeline_succeeds ? { by: 'gitlab' } : null,
  }
}

/** The discussion's diff notes as GitHub's inline review comments. */
export function inlineCommentsOf(mr: Pick<GitLabMr, 'web_url'>, notes: readonly GitLabNote[], approvals: GitLabApprovals = NO_APPROVALS, people: MrPeople = {}): PrInlineComment[] {
  return liveNotes(notes).filter(isDiffNote).map(n => ({
    id: n.id,
    user: { login: n.author.username, type: n.author.bot ? 'Bot' : 'User' },
    author_association: associationOf(n, approvals, people),
    body: n.body,
    path: (n.position!.new_path ?? n.position!.old_path)!,
    line: n.position!.new_line ?? n.position!.old_line ?? null,
    html_url: noteUrl(mr, n),
  }))
}

/** The card's record of a merge request: `repo` is the project's path (`group/sub/project`), `number` its `iid`. */
export function threadPrOfMr(mr: GitLabMr, projectPath: string, at: string, approvals: GitLabApprovals = NO_APPROVALS): ThreadPr {
  const base: ThreadPr = { number: mr.iid, url: mr.web_url, repo: projectPath, title: mr.title, state: 'open', checks: 'none', review: 'none', at }
  return summarizePr(prViewOf(mr, approvals), base, at)
}

/**
 * RUN-19 step 5: a merge request as the chat chip's watcher shows it (`WatchedPr`): its state, the pipeline as the
 * checks' rollup (`canceled` counts as failed here, as GitHub's rollup counts a cancelled check), the review, the merge
 * state, and the discussions not yet resolved.
 */
export function watchedPrOf(mr: GitLabMr, approvals: GitLabApprovals, notes: readonly GitLabNote[]): {
  number: number; title: string; url: string; state: PrState; headRef: string; baseRef: string; checks: ChecksRollup
  reviewDecision: ReviewDecision; mergeState: MergeState; unresolvedThreads: number; headOid: string
} {
  const view = prViewOf(mr, approvals)
  const pipeline = (mr.head_pipeline?.status ?? '').toLowerCase()
  const checks: ChecksRollup = !mr.head_pipeline ? 'none' : pipeline === 'success' || pipeline === 'skipped' ? 'success' : pipeline === 'failed' || pipeline === 'canceled' ? 'failure' : 'pending'
  const state: PrState = view.state === 'MERGED' ? 'merged' : view.state === 'CLOSED' ? 'closed' : view.isDraft ? 'draft' : 'open'
  const review = (view.reviewDecision ?? '').toLowerCase()
  const merge = (view.mergeStateStatus ?? '').toUpperCase()
  const mergeState: MergeState = merge === 'CLEAN' ? 'clean' : merge === 'DIRTY' ? 'conflicting' : merge === 'BEHIND' ? 'behind' : merge === 'DRAFT' ? 'draft' : merge === 'BLOCKED' ? 'blocked' : 'unknown'
  const unresolved = new Set(notes.filter(n => n.resolvable && !n.resolved && !n.system).map(n => n.discussionId || String(n.id)))
  return {
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    state,
    headRef: mr.source_branch,
    baseRef: mr.target_branch,
    checks,
    reviewDecision: review === 'approved' || review === 'changes_requested' || review === 'review_required' ? (review as ReviewDecision) : 'none',
    mergeState,
    unresolvedThreads: unresolved.size,
    headOid: mr.sha ?? '',
  }
}
