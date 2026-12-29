/**
 * How a work item's status follows its linked pull requests (SPC-12 step 4), pure. The caller runs the rules when a
 * linked pull request's state changed, or a link is new, and writes the change with source `github` and that pull
 * request; SPC-10 then rewrites the task checkbox by its mapping.
 *
 * | Linked pull requests | Status before | Status after |
 * |---|---|---|
 * | one is open and not a draft | `backlog`, `ready`, `in_progress` | `in_review` |
 * | none is open, one is a draft | `backlog`, `ready` | `in_progress` |
 * | none is open or a draft, at least one is merged, and `doneOnMerge` | any but `done` | `done` |
 * | the same without `doneOnMerge` | `backlog`, `ready`, `in_progress` | `in_review` |
 * | every one closed without merge | `in_review` | `in_progress` |
 * | none is open or a draft, at least one is merged, and `doneOnMerge` | `blocked` by a program | `done` |
 * | one that takes a merged one back is merged, and `doneOnMerge` | `done` | `in_progress`, or as an open one says |
 * | anything else | `done`, `canceled`, `blocked` by a person | unchanged |
 *
 * A pull request closed without merge does not keep the item from Done once another one is merged: work is often
 * redone in a second pull request after the first is closed, and the item would otherwise never be Done. Without
 * `doneOnMerge` a person closes the item, and In review is where they look for it: a pull request that was merged before
 * anybody told us that it is open brings the item there too. An agent says
 * Blocked for what it could not do itself, such as running the tests: who merges its pull request has settled that. A link whose
 * pull request has not been read yet (`state` null) counts for nothing. With `moveItems` off nothing moves.
 *
 * A pull request that takes the item's change back (`takesBack`, mentions.ts) does none of its work: open or merged, it counts for nothing itself.
 * What was merged before it was merged counts as closed: it is no longer in the code. So a Done that the merge had set ends with it, once, when it
 * is merged; a person who says Done again has the last word. Where a person closes the items (`doneOnMerge` off), Done stays and the item's page says it.
 */
import type { WorkItemStatus } from '@nexgile/platform-client'

/** The pull request switches of a project (`spec_projects.settings.prSync`). */
export interface PrSyncSettings {
  /** Move items by the rules above. */
  moveItems: boolean
  /** Set Done once the linked pull requests are merged. */
  doneOnMerge: boolean
  /** Keep one comment on each pull request listing its linked items. */
  commentOnPr: boolean
}

export const PR_SYNC_DEFAULTS: Readonly<PrSyncSettings> = Object.freeze({ moveItems: true, doneOnMerge: true, commentOnPr: false })

/** The pull request switches of `spec_projects.settings`, a missing or malformed key taking its default. */
export function prSyncSettingsOf(settings: unknown): PrSyncSettings {
  const prSync = isObject(settings) && isObject(settings.prSync) ? settings.prSync : {}
  const flag = (key: keyof PrSyncSettings) => (typeof prSync[key] === 'boolean' ? (prSync[key] as boolean) : PR_SYNC_DEFAULTS[key])
  return { moveItems: flag('moveItems'), doneOnMerge: flag('doneOnMerge'), commentOnPr: flag('commentOnPr') }
}

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed'

/** Statuses the rules never change: the person sets them, and only the person clears them. */
const KEPT: ReadonlySet<WorkItemStatus> = new Set(['done', 'blocked', 'canceled'])
/** Who sets Blocked in place of a person. */
const PROGRAMS: ReadonlySet<string> = new Set(['agent', 'automation', 'mcp', 'api'])

/** Whether a merge ends the item's Blocked: a program set it, and no person. */
export const isBlockedByProgram = (item: { status: WorkItemStatus; blockedSource?: string | null }): boolean =>
  item.status === 'blocked' && PROGRAMS.has(item.blockedSource ?? '')

export interface LinkedRequestState {
  state: PullRequestState | null
  /** It takes the item's change out of the code. */
  takesBack?: boolean | null
  /** When it was merged; null where nobody says it. */
  mergedAt?: string | null
}

/** The states that count for the item: without those that take its change back, and with what one of them took back as closed. */
export function countingStates(prs: readonly LinkedRequestState[]): (PullRequestState | null)[] {
  const timeOf = (at: string | null | undefined, unknown: number) => (at ? Date.parse(at) : unknown)
  const takenBack = prs.filter((pr) => pr.takesBack && pr.state === 'merged').map((pr) => timeOf(pr.mergedAt, Number.POSITIVE_INFINITY))
  const isGone = (pr: LinkedRequestState) => pr.state === 'merged' && takenBack.some((at) => timeOf(pr.mergedAt, Number.NEGATIVE_INFINITY) <= at)
  return prs.filter((pr) => !pr.takesBack).map((pr) => (isGone(pr) ? 'closed' : pr.state))
}

/** The status the item moves to, or null when it keeps the one it has. `isTakenBack`: a pull request that takes its change back was merged just now. */
export function nextStatusFromPullRequests(
  item: { status: WorkItemStatus; blockedSource?: string | null },
  prs: readonly LinkedRequestState[],
  settings: Pick<PrSyncSettings, 'moveItems' | 'doneOnMerge'>,
  isTakenBack = false,
): WorkItemStatus | null {
  const isDoneOver = item.status === 'done' && isTakenBack && settings.doneOnMerge
  if (!settings.moveItems || (KEPT.has(item.status) && !isBlockedByProgram(item) && !isDoneOver)) return null
  const states = new Set(countingStates(prs).filter((s): s is PullRequestState => s !== null))
  if (isDoneOver) return states.has('merged') ? null : states.has('open') ? 'in_review' : 'in_progress'
  if (states.size === 0) return null
  const status = item.status
  const toReview = status === 'backlog' || status === 'ready' || status === 'in_progress' ? 'in_review' : null
  if (states.has('open')) return toReview
  if (states.has('draft')) return status === 'backlog' || status === 'ready' ? 'in_progress' : null
  if (states.has('merged')) return settings.doneOnMerge ? 'done' : toReview
  return status === 'in_review' ? 'in_progress' : null
}

/** "Done, with an open pull request": the item page's note for a done item with an open or draft linked PR that does its work. */
export function doneWithOpenPullRequest(item: { status: WorkItemStatus }, prs: readonly LinkedRequestState[]): boolean {
  return item.status === 'done' && prs.some((pr) => !pr.takesBack && (pr.state === 'open' || pr.state === 'draft'))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
