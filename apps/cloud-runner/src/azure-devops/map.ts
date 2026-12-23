/**
 * RPO-3.3 (#972): a pull request of Azure DevOps as the thread's PR card and watcher read one of GitHub (`gh pr view`'s
 * shape, `PrView`), as `gitlab/map.ts` does for a merge request.
 *
 * - `state`: `active` → open (draft when `isDraft`), `completed` → merged, `abandoned` → closed.
 * - checks: the newest status of each name (`succeeded` passes, `notApplicable` is skipped, `failed` and `error` fail,
 *   `pending` and `notSet` are pending), the builds that branch policies ask for (`approved` passes, `rejected` and
 *   `broken` fail, `queued` waits, `running` runs), and a status that a policy asks for and nobody has posted yet, which
 *   is pending.
 * - review: a vote -10 (rejected) or -5 (waiting for the author) → changes requested; a policy on reviewers that isn't met
 *   → review required; a vote 10 or 5 → approved; else none.
 * - mergeable: `conflicts` → conflicting (GitHub's DIRTY); a draft → DRAFT; a required policy that isn't met → BLOCKED;
 *   `succeeded` → CLEAN; `rejectedByPolicy` and `failure` → BLOCKED; else unknown.
 * - comments: those of threads that are open or have no state; with a file, inline comments. Azure DevOps does not say what
 *   a comment's author may do, so an author counts as one who can write only in a private project, or when they approved the
 *   pull request.
 */
import type { ChecksRollup, MergeState, PrState, ReviewDecision } from '@nexgile/shared/protocol'
import { checkFailed, summarizePr, type PrCheck, type PrComment, type PrInlineComment, type PrReview, type PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import type { AzureComment, AzureMergeStrategy, AzurePolicy, AzurePr, AzureStatus } from './client.ts'

/** The kinds of branch policies this reads, by their ids at Azure DevOps ("Policy types"), the same in every organisation. */
export const POLICY = {
  build: '0609b952-1397-4640-95ec-e00a01b2c241',
  status: 'cbdc66da-9728-4af8-aada-9a5a32e4a226',
  minimumReviewers: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd',
  requiredReviewers: 'fd2167ab-b0be-447a-8ec8-39368250530e',
  mergeStrategy: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab',
} as const

export interface AzurePrFacts {
  pr: AzurePr
  /** The pull request's page. */
  url: string
  statuses: readonly AzureStatus[]
  policies: readonly AzurePolicy[]
  comments: readonly AzureComment[]
  /** The project's (`private`, `public`); unknown counts as public. */
  visibility: string | null
  /** Who the connection signs in as, by id, and as its comments and `viewerLogin` name it. */
  viewer: { id: string; login: string } | null
}

/** `state` of a status, as a commit status of GitHub. */
const STATUS_STATE: Readonly<Record<string, string>> = { succeeded: 'SUCCESS', failed: 'FAILURE', error: 'ERROR', pending: 'PENDING', notSet: 'PENDING' }
/** A build's evaluation, as a check run of GitHub. */
const BUILD: Readonly<Record<string, Pick<PrCheck, 'status' | 'conclusion'>>> = {
  approved: { status: 'COMPLETED', conclusion: 'SUCCESS' },
  rejected: { status: 'COMPLETED', conclusion: 'FAILURE' },
  broken: { status: 'COMPLETED', conclusion: 'FAILURE' },
  running: { status: 'IN_PROGRESS', conclusion: null },
}

const said = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export function checksOf(f: Pick<AzurePrFacts, 'statuses' | 'policies' | 'url'>): PrCheck[] {
  const own = f.statuses.map((s): PrCheck => (s.state === 'notApplicable'
    ? { __typename: 'CheckRun', name: s.context, status: 'COMPLETED', conclusion: 'SKIPPED', detailsUrl: s.targetUrl }
    : { __typename: 'StatusContext', context: s.context, state: STATUS_STATE[s.state] ?? 'PENDING', targetUrl: s.targetUrl }))
  const posted = new Set(f.statuses.map(s => s.context.toLowerCase()))
  const asked = f.policies.filter(p => p.status !== 'notApplicable').flatMap((p): PrCheck[] => {
    if (p.type === POLICY.build) {
      const project = f.url.slice(0, f.url.indexOf('/_git/'))
      return [{ __typename: 'CheckRun', name: said(p.settings.displayName) ?? 'Build', workflowName: 'Azure Pipelines', ...(BUILD[p.status] ?? { status: 'QUEUED', conclusion: null }), detailsUrl: p.buildId === null ? null : `${project}/_build/results?buildId=${p.buildId}` }]
    }
    const name = said(p.settings.statusName)
    if (p.type !== POLICY.status || !name || p.status === 'approved') return []
    const genre = said(p.settings.statusGenre)
    const context = genre ? `${genre}/${name}` : name
    return posted.has(context.toLowerCase()) ? [] : [{ __typename: 'StatusContext', context, state: 'PENDING', targetUrl: null }]
  })
  return [...own, ...asked]
}

/** The required policies that are not met. How it may be merged is no condition: `strategiesOf` reads that one. */
const unmet = (policies: readonly AzurePolicy[]) => policies.filter(p => p.blocking && p.type !== POLICY.mergeStrategy && p.status !== 'approved' && p.status !== 'notApplicable')

export function reviewDecisionOf(pr: AzurePr, policies: readonly AzurePolicy[]): string | null {
  if (pr.votes.some(v => v.vote < 0)) return 'CHANGES_REQUESTED'
  if (unmet(policies).some(p => p.type === POLICY.minimumReviewers || p.type === POLICY.requiredReviewers)) return 'REVIEW_REQUIRED'
  return pr.votes.some(v => v.vote > 0) ? 'APPROVED' : null
}

export function mergeStateOf(pr: AzurePr, policies: readonly AzurePolicy[]): { mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'; mergeStateStatus: string } {
  if (pr.mergeStatus === 'conflicts') return { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }
  if (pr.draft) return { mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' }
  if (pr.mergeStatus === 'rejectedByPolicy' || pr.mergeStatus === 'failure' || unmet(policies).length > 0) return { mergeable: 'UNKNOWN', mergeStateStatus: 'BLOCKED' }
  return pr.mergeStatus === 'succeeded' ? { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' } : { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }
}

/** How the target branch lets a pull request be merged: all four ways without a policy on it. */
export function strategiesOf(policies: readonly AzurePolicy[]): AzureMergeStrategy[] {
  const all: Array<[AzureMergeStrategy, string]> = [['noFastForward', 'allowNoFastForward'], ['squash', 'allowSquash'], ['rebase', 'allowRebase'], ['rebaseMerge', 'allowRebaseMerge']]
  const asked = policies.filter(p => p.type === POLICY.mergeStrategy && p.blocking && p.status !== 'notApplicable').map(p => p.settings)
  // policies from before 2019 have only `useSquashMerge`
  const allows = (s: Record<string, unknown>, key: string) => (all.some(([, k]) => k in s) ? s[key] === true : s.useSquashMerge === true ? key === 'allowSquash' : true)
  return all.filter(([, key]) => asked.every(s => allows(s, key))).map(([strategy]) => strategy)
}

/** The first way GitHub's Merge button knows too that the branch allows. */
export function methodOf(strategies: readonly AzureMergeStrategy[]): ThreadMergeMethod {
  return strategies.includes('noFastForward') ? 'merge' : strategies.includes('squash') ? 'squash' : strategies.length > 0 ? 'rebase' : 'merge'
}

export function strategyOf(method: ThreadMergeMethod, strategies: readonly AzureMergeStrategy[]): AzureMergeStrategy {
  if (method === 'merge') return 'noFastForward'
  if (method === 'squash') return 'squash'
  return strategies.includes('rebase') || !strategies.includes('rebaseMerge') ? 'rebase' : 'rebaseMerge'
}

const OPEN = new Set(['active', 'pending'])
const live = (comments: readonly AzureComment[]) => comments.filter(c => (c.status === null || OPEN.has(c.status)) && c.body.trim() !== '')

const loginOf = (person: AzureComment['author'], viewer: AzurePrFacts['viewer']) => (viewer && person.id === viewer.id ? viewer.login : person.login)

function associationOf(c: AzureComment, f: AzurePrFacts): string {
  return (f.visibility ?? '').toLowerCase() === 'private' || f.pr.votes.some(v => v.vote > 0 && v.person.id === c.author.id) ? 'MEMBER' : 'NONE'
}

const pageOf = (url: string, c: AzureComment) => `${url}?discussionId=${c.threadId}`

export function prViewOf(f: AzurePrFacts): PrView {
  const { pr } = f
  const merge = mergeStateOf(pr, f.policies)
  const comments: PrComment[] = live(f.comments).filter(c => c.path === null).map(c => ({
    id: `thread:${c.id}`,
    author: { login: loginOf(c.author, f.viewer), ...(c.author.program ? { is_bot: true } : {}) },
    authorAssociation: associationOf(c, f),
    body: c.body,
    url: pageOf(f.url, c),
  }))
  const reviews: PrReview[] = pr.votes.filter(v => v.vote !== 0).map(v => ({ id: `vote:${v.person.id}:${v.vote}`, author: { login: v.person.login }, authorAssociation: 'MEMBER', body: '', state: v.vote > 0 ? 'APPROVED' : 'CHANGES_REQUESTED' }))
  return {
    number: pr.number,
    title: pr.title,
    url: f.url,
    state: pr.status === 'completed' ? 'MERGED' : pr.status === 'abandoned' ? 'CLOSED' : 'OPEN',
    isDraft: pr.draft,
    mergeable: merge.mergeable,
    mergeStateStatus: merge.mergeStateStatus,
    reviewDecision: reviewDecisionOf(pr, f.policies),
    statusCheckRollup: checksOf(f),
    comments,
    reviews,
    ...(pr.headSha ? { headRefOid: pr.headSha } : {}),
    ...(pr.baseSha ? { baseRefOid: pr.baseSha } : {}),
    baseRefName: pr.targetBranch,
    // Azure DevOps' auto-complete: Merge when ready leaves such a one to it
    autoMergeRequest: pr.autoComplete ? { by: 'azure_devops' } : null,
  }
}

/** A comment's number in the thread's list of what it was told: thread and comment in one. */
const inlineId = (c: AzureComment) => c.threadId * 10_000 + c.commentId

export function inlineCommentsOf(f: AzurePrFacts): PrInlineComment[] {
  return live(f.comments).flatMap(c => (c.path === null ? [] : [{
    id: inlineId(c),
    user: { login: loginOf(c.author, f.viewer), type: c.author.program ? 'Bot' : 'User' },
    author_association: associationOf(c, f),
    body: c.body,
    path: c.path,
    line: c.line,
    html_url: pageOf(f.url, c),
  }]))
}

/** The card's record of a pull request; `repo` is `organisation/project/repository`. */
export function threadPrOf(f: AzurePrFacts, fullName: string, at: string): ThreadPr {
  const base: ThreadPr = { number: f.pr.number, url: f.url, repo: fullName, title: f.pr.title, state: 'open', checks: 'none', review: 'none', at }
  return summarizePr(prViewOf(f), base, at)
}

/** A pull request as the chat chip's watcher shows it (`WatchedPr`). */
export function watchedPrOf(f: AzurePrFacts): {
  number: number; title: string; url: string; state: PrState; headRef: string; baseRef: string; checks: ChecksRollup
  reviewDecision: ReviewDecision; mergeState: MergeState; unresolvedThreads: number; headOid: string
} {
  const view = prViewOf(f)
  const checks = view.statusCheckRollup ?? []
  const summary = summarizePr(view, { number: f.pr.number, url: f.url, repo: '', title: f.pr.title, state: 'open', checks: 'none', review: 'none', at: '' }, '')
  const merge: Record<string, MergeState> = { CLEAN: 'clean', DIRTY: 'conflicting', DRAFT: 'draft', BLOCKED: 'blocked' }
  return {
    number: f.pr.number,
    title: f.pr.title,
    url: f.url,
    state: summary.state,
    headRef: f.pr.sourceBranch,
    baseRef: f.pr.targetBranch,
    checks: checks.some(checkFailed) ? 'failure' : summary.checks === 'pending' ? 'pending' : summary.checks === 'passing' ? 'success' : 'none',
    reviewDecision: summary.review,
    mergeState: merge[view.mergeStateStatus ?? ''] ?? 'unknown',
    unresolvedThreads: new Set(f.comments.filter(c => c.status !== null && OPEN.has(c.status)).map(c => c.threadId)).size,
    headOid: f.pr.headSha ?? '',
  }
}
