/**
 * RUN-19 step 3: a GitLab merge request as the thread's PR card and watcher read a GitHub pull request. The watcher
 * (`ThreadPrWatcher`) and the card work from `gh pr view`'s shape (`PrView`), so a merge request, its approvals and its
 * discussion are put in that shape here, and the card's `ThreadPr` comes from it through the same `summarizePr`.
 *
 * - `state`: `opened` and `locked` (GitLab's short state during a merge) → open (draft when `draft`), `merged`,
 *   `closed` (GitLab's four documented states).
 * - checks, from `head_pipeline.status` as one check named "pipeline", or of a failed one its failed jobs (PRQ-8), and the review, from `detailed_merge_status` and the
 *   approvals: `@nexgile/shared/threads/host-checks`, which the platform's own reads use too.
 * - mergeable, from `detailed_merge_status`: `mergeable` → mergeable (GitHub's CLEAN), `conflict` (or `has_conflicts`)
 *   → conflicting (DIRTY), `need_rebase` → BEHIND, `draft_status` → DRAFT, `unchecked`, `checking`, `preparing`,
 *   `approvals_syncing` → unknown; every other status (`not_approved`, `ci_must_pass`, `ci_still_running`,
 *   `discussions_not_resolved`, `requested_changes`, `merge_request_blocked`, `not_open`, …) → BLOCKED, so
 *   Merge when ready waits for GitLab, and what it waits for is said (`wants`, #2305).
 * - the merge train (#2305): whether it waits there, and when and why it was taken out, which GitLab writes into a system note.
 * - comments: the discussion's notes that are not system notes nor resolved: diff notes (a path and a line) as inline
 *   comments, the others as comments, each with `<web_url>#note_<id>`. A note does not say what its author may do in the
 *   project, so an author counts as one who can write to it (`MEMBER`) on a private project, when they approved it, or when
 *   GitLab says that they may push (`writers`, which `thread-gitlab.ts` asks for); a note on an internal or public project
 *   from anyone else is never passed to the thread.
 *   Approvals are reviews without words.
 */
import type { ChecksRollup, MergeState, PrState, ReviewDecision } from '@nexgile/shared/protocol'
import { gitlabChecks, gitlabReview, NO_APPROVALS } from '@nexgile/shared/threads/host-checks'
import type { HostJob } from '@nexgile/shared/threads/failed-jobs'
import { checksWithJobs } from '@nexgile/shared/threads/host-jobs'
import { gitlabOutOfTrain, gitlabWants, type PrQueue } from '@nexgile/shared/threads/pr-holds'
import { summarizePr, type PrCheck, type PrComment, type PrInlineComment, type PrReview, type PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { GitLabApprovals, GitLabMr, GitLabNote } from './client.ts'

export { NO_APPROVALS }

/** The head pipeline as one check (none without a pipeline), or its failed `jobs`. */
export const pipelineChecks = (mr: Pick<GitLabMr, 'head_pipeline'>, jobs: readonly HostJob[] = []): PrCheck[] => checksWithJobs(gitlabChecks(mr.head_pipeline), jobs)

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
export const reviewDecisionOf = (mr: Pick<GitLabMr, 'detailed_merge_status'>, approvals: GitLabApprovals): string | null => gitlabReview(mr.detailed_merge_status, approvals)

export interface MrPeople {
  /** The project's visibility (`private`, `internal`, `public`); unknown counts as public. */
  visibility?: string | null
  /** #2305: the accounts that may push to a project that is not private, by their ids; the others of them are strangers. */
  writers?: ReadonlySet<number>
}

const noteUrl = (mr: Pick<GitLabMr, 'web_url'>, note: GitLabNote) => `${mr.web_url}#note_${note.id}`

/** #2305: how an answer names it, and the discussion that it stands in. */
const placeOf = (note: GitLabNote) => ({ ref: String(note.id), talk: note.discussionId })

/** The notes the thread may hear about: not system notes, not resolved, not empty. */
function liveNotes(notes: readonly GitLabNote[]): GitLabNote[] {
  return notes.filter(n => !n.system && !n.resolved && n.body.trim().length > 0)
}

function associationOf(note: GitLabNote, approvals: GitLabApprovals, people: MrPeople): string {
  if ((people.visibility ?? '').toLowerCase() === 'private' || (note.author.id !== undefined && people.writers?.has(note.author.id))) return 'MEMBER'
  return approvals.approved_by.some(a => a.user.username.toLowerCase() === note.author.username.toLowerCase()) ? 'MEMBER' : 'NONE'
}

/** #2305: whose rights GitLab has to be asked for: nobody in a private project, and no program. */
export const authorsToAsk = (notes: readonly GitLabNote[], visibility: string | null): number[] =>
  visibility?.toLowerCase() === 'private' ? [] : [...new Set(liveNotes(notes).flatMap(n => (n.author.bot || n.author.id === undefined ? [] : [n.author.id])))]

const isDiffNote = (n: GitLabNote) => !!n.position && !!(n.position.new_path ?? n.position.old_path)

/** What GitLab notes when a merge request goes into the train, and when it is out. */
const INTO_TRAIN = /^(?:started a merge train|added this merge request to the merge train)\b/i

/** #2305: how it stands with the train of a project that has them. */
export function trainOf(isIn: boolean, notes: readonly GitLabNote[]): PrQueue {
  if (isIn) return { isIn }
  const last = notes.filter(n => n.system && n.created_at && (INTO_TRAIN.test(n.body) || gitlabOutOfTrain(n.body))).sort((a, b) => Date.parse(a.created_at!) - Date.parse(b.created_at!)).at(-1)
  const why = last && gitlabOutOfTrain(last.body)
  return { isIn, ...(why ? { out: { at: last!.created_at!, why } } : {}) }
}

/** A merge request, its approvals and its discussion as `gh pr view --json` would give a pull request. */
export function prViewOf(mr: GitLabMr, approvals: GitLabApprovals = NO_APPROVALS, notes: readonly GitLabNote[] = [], people: MrPeople = {}, jobs: readonly HostJob[] = [], queue?: PrQueue): PrView {
  const comments: PrComment[] = liveNotes(notes).filter(n => !isDiffNote(n)).map(n => ({
    id: `note:${n.id}`,
    author: { login: n.author.username, ...(n.author.bot ? { is_bot: true } : {}) },
    authorAssociation: associationOf(n, approvals, people),
    body: n.body,
    url: noteUrl(mr, n),
    ...placeOf(n),
  }))
  const reviews: PrReview[] = approvals.approved_by.map(a => ({ id: `approval:${a.user.username}`, author: { login: a.user.username }, authorAssociation: 'MEMBER', body: '', state: 'APPROVED' }))
  const merge = mergeStateOf(mr)
  const wants = gitlabWants(mr.detailed_merge_status)
  return {
    number: mr.iid,
    title: mr.title,
    url: mr.web_url,
    state: prStateOf(mr),
    isDraft: mr.draft === true || mr.work_in_progress === true,
    mergeable: merge.mergeable,
    mergeStateStatus: merge.mergeStateStatus,
    reviewDecision: reviewDecisionOf(mr, approvals),
    statusCheckRollup: pipelineChecks(mr, jobs),
    comments,
    reviews,
    ...(mr.sha ? { headRefOid: mr.sha } : {}),
    ...(mr.diff_refs?.base_sha ? { baseRefOid: mr.diff_refs.base_sha } : {}),
    baseRefName: mr.target_branch,
    // GitLab's "Merge when pipeline succeeds" is its auto-merge: Merge when ready leaves such a one to GitLab
    autoMergeRequest: mr.merge_when_pipeline_succeeds ? { by: 'gitlab' } : null,
    ...(queue ? { queue } : {}),
    ...(wants.length > 0 ? { wants } : {}),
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
    ...placeOf(n),
  }))
}

/** The card's record of a merge request: `repo` is the project's path (`group/sub/project`), `number` its `iid`. */
export function threadPrOfMr(mr: GitLabMr, projectPath: string, at: string, approvals: GitLabApprovals = NO_APPROVALS, jobs: readonly HostJob[] = []): ThreadPr {
  const base: ThreadPr = { number: mr.iid, url: mr.web_url, repo: projectPath, title: mr.title, state: 'open', checks: 'none', review: 'none', at }
  return summarizePr(prViewOf(mr, approvals, [], {}, jobs), base, at)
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
