/**
 * What the pull request views show, as data (SPC-12 step 8), so it is tested without a browser: how a pull request is
 * named on its Git host, the words of checks and reviews, which pull request a badge stands for, the note on a Done
 * item whose pull requests say something else, the source of a history entry that a pull request made, and the words of a re-scan
 * refusal.
 *
 * Pull request titles, branches and logins are the Git host's data: the views write them as text (`nameProps`), never
 * as HTML or Markdown. Every i18n key is spelt out in full here, so the coverage lint finds it.
 */
import { isPullRequestUrl, PULL_REQUEST_HOSTS, type PullRequestHost, type PullRequestLink, type WORK_ITEM_PR_CHECKS, type WORK_ITEM_PR_REVIEWS, type WORK_ITEM_PR_STATES, type WorkItemEvent, type WorkItemLink, type WorkItemStatus } from '@nexgile/platform-client'

type PrState = (typeof WORK_ITEM_PR_STATES)[number]
type PrChecks = (typeof WORK_ITEM_PR_CHECKS)[number]
type PrReview = (typeof WORK_ITEM_PR_REVIEWS)[number]
export type PullRequestRefView = PullRequestLink['ref']

export const CHECKS_KEYS: Readonly<Record<PrChecks, string>> = {
  none: 'specs.prs.checks.none',
  pending: 'specs.prs.checks.pending',
  passing: 'specs.prs.checks.passing',
  failing: 'specs.prs.checks.failing',
}

export const REVIEW_KEYS: Readonly<Record<PrReview, string>> = {
  none: 'specs.prs.review.none',
  review_required: 'specs.prs.review.reviewRequired',
  changes_requested: 'specs.prs.review.changesRequested',
  approved: 'specs.prs.review.approved',
}

export const STATE_KEYS: Readonly<Record<PrState, string>> = {
  open: 'specs.prs.state.open',
  draft: 'specs.prs.state.draft',
  merged: 'specs.prs.state.merged',
  closed: 'specs.prs.state.closed',
}

/** The words of a link's origin (how the pull request came to be linked). */
export const ORIGIN_KEYS: Readonly<Record<PullRequestLink['origin'], string>> = {
  manual: 'specs.prs.origin.manual',
  mention: 'specs.prs.origin.mention',
  thread: 'specs.prs.origin.thread',
  mcp: 'specs.prs.origin.mcp',
}

/** The pull request links of an item's links, in the order they were made. */
export function pullRequestLinks(links: readonly WorkItemLink[]): PullRequestLink[] {
  const out: PullRequestLink[] = []
  for (const link of links) {
    if (link.kind === 'pull_request') out.push({ id: link.id, ref: link.ref, origin: link.origin, createdBy: link.createdBy, createdAt: link.createdAt })
  }
  return out
}

/** Only the https address of a pull request's page becomes a link; anything else shows as text. */
export function safePullRequestUrl(url: string): string | null {
  return isPullRequestUrl(url) && !/["'<>]/.test(url) ? url : null
}

/** The number as the pull request's host writes it: "!12" on GitLab and Azure DevOps, "#12" on GitHub and Bitbucket. */
export const pullRequestNumber = (ref: Pick<PullRequestRefView, 'provider' | 'number'>): string => `${ref.provider === 'gitlab' || ref.provider === 'azure_devops' ? '!' : '#'}${ref.number}`

/** `acme/shop#12`, or `acme/shop!12` where the host writes it so. */
export const pullRequestName = (ref: Pick<PullRequestRefView, 'provider' | 'repo' | 'number'>): string => `${ref.repo}${pullRequestNumber(ref)}`

export const isPullRequestHost = (value: unknown): value is PullRequestHost => (PULL_REQUEST_HOSTS as readonly unknown[]).includes(value)

const isOpen = (ref: Pick<PullRequestRefView, 'state'>) => ref.state === 'open' || ref.state === 'draft'

type Counted = Pick<PullRequestRefView, 'provider' | 'repo' | 'number' | 'state' | 'mergedAt' | 'takesBack'>

/** The merged pull request that took the item's change out of the code, unless its work was merged again since (as `status-rules.ts` of the server counts them). */
export function takenBackBy<R extends Pick<Counted, 'state' | 'mergedAt' | 'takesBack'>>(refs: readonly R[]): R | null {
  const timeOf = (ref: R) => (ref.mergedAt ? Date.parse(ref.mergedAt) : 0)
  let last: R | null = null
  for (const ref of refs) if (ref.takesBack && ref.state === 'merged' && (!last || timeOf(ref) >= timeOf(last))) last = ref
  return last && refs.some((ref) => !ref.takesBack && ref.state === 'merged' && timeOf(ref) > timeOf(last!)) ? null : last
}

/**
 * What the page says of a Done item whose pull requests say something else: its change was taken out of the code again (`doneOnMerge` off, or a
 * person said Done afterwards), a pull request that would do so is open, or one that does its work is still open.
 */
export function doneNote(status: WorkItemStatus, refs: readonly Counted[]): { key: 'specs.prs.doneTakenBack' | 'specs.prs.doneMayBeTakenBack'; pr: string } | { key: 'specs.prs.doneWithOpen' } | null {
  if (status !== 'done') return null
  const back = takenBackBy(refs)
  if (back) return { key: 'specs.prs.doneTakenBack', pr: pullRequestName(back) }
  if (refs.some((ref) => !ref.takesBack && isOpen(ref))) return { key: 'specs.prs.doneWithOpen' }
  const open = refs.find((ref) => ref.takesBack && isOpen(ref))
  return open ? { key: 'specs.prs.doneMayBeTakenBack', pr: pullRequestName(open) } : null
}

/** How much a pull request needs attention, for the badge: failing or changes asked first, then open, then the rest. */
function weight(ref: PullRequestRefView): number {
  // what would take the change back is not where the item's work goes on
  if (ref.takesBack) return -1
  if (ref.staleSince) return 1
  if (isOpen(ref) && (ref.checks === 'failing' || ref.review === 'changes_requested')) return 5
  if (ref.state === 'open') return 4
  if (ref.state === 'draft') return 3
  if (ref.state === 'merged') return 2
  return 0
}

export interface BadgeParts {
  /** The pull request the badge names (the one that most needs attention). */
  ref: PullRequestRefView
  /** How many pull requests are linked. */
  count: number
  stateKey: string | null
  checksKey: string | null
  reviewKey: string | null
  stale: boolean
}

/** What a pull request badge shows for an item's pull requests (null without any). */
export function badgeParts(refs: readonly PullRequestRefView[]): BadgeParts | null {
  if (refs.length === 0) return null
  let ref = refs[0]!
  for (const r of refs) if (weight(r) > weight(ref)) ref = r
  const back = takenBackBy(refs)
  if (back && !isOpen(ref)) ref = back
  return {
    ref,
    count: refs.length,
    stateKey: ref === back ? 'specs.prs.takenBack' : ref.state ? STATE_KEYS[ref.state] : null,
    checksKey: ref.checks && ref.checks !== 'none' && isOpen(ref) ? CHECKS_KEYS[ref.checks] : null,
    reviewKey: ref.review && ref.review !== 'none' && isOpen(ref) ? REVIEW_KEYS[ref.review] : null,
    stale: Boolean(ref.staleSince),
  }
}

/**
 * The checks word of a pull request on the item page, or null for none. A pull request that merged or closed while its checks still ran keeps
 * the last word read, "Pending": a Git host names only open pull requests when a check ends, so nothing would ever change it.
 */
export function shownChecks(ref: Pick<PullRequestRefView, 'state' | 'checks'>): PullRequestRefView['checks'] {
  return ref.checks === 'pending' && ref.state && !isOpen(ref) ? null : ref.checks
}

/** The pull request that made a change, by its host and name (`owner/repo#12`), or null for any other entry. */
export function pullRequestSource(event: Pick<WorkItemEvent, 'source'> & { sourceRef?: string | null }): { host: PullRequestHost; pr: string } | null {
  return isPullRequestHost(event.source) && event.sourceRef ? { host: event.source, pr: event.sourceRef } : null
}

/** The words of a refused re-scan: how many minutes until the next one is allowed. */
export function rescanWaitMinutes(retryAfterSeconds: number | undefined): number {
  return Math.max(1, Math.ceil((retryAfterSeconds ?? 600) / 60))
}
