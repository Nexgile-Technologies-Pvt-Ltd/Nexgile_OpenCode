/**
 * What one pull request is for the numbers (CTL-11, docs/cloud/benefit.md, "What the numbers mean"): who made it, whether a person changed it after it was opened, and
 * what it takes back. Pure: it is made of what the Git host says and of what the platform knows of its own threads.
 */
import { THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import { THREAD_BRANCH_PREFIX, threadIdKey } from '@nexgile/shared/threads/worktrees'
import type { BenefitWork } from '@nexgile/platform-client'
import { isBotLogin } from '../modules/git/github/bot.ts'
import { requestsTakenBack, takenBackIn } from '../specs/github/mentions.ts'
import type { CommitToRead, OpenRequest, RequestToRead } from '../specs/repo-sync/request-to-read.ts'

export type MadeBy = 'agent' | 'person' | 'program'

/** What the platform knows of the thread that opened it: `threadId` is the runner's. */
export interface KnownThread {
  work: BenefitWork
  userId: string | null
  threadId: string | null
}

export interface RequestFact {
  number: number
  state: 'open' | 'merged' | 'closed'
  madeBy: MadeBy
  /** '' for people and programs, and for a thread of which only its use says it (`count.ts`). */
  work: BenefitWork | ''
  userId: string | null
  threads: string[]
  openedAt: Date
  endedAt: Date | null
  isChanged: boolean | null
  takesBack: number[]
  takesBackCommits: string[]
  mergeCommit: string | null
}

/** So many commits of one pull request are looked at. */
export const COMMITS_MAX = 250
const TAKEN_BACK_MAX = 100

/** Branches of pull requests that the platform opens by itself, without an agent's work: exports of specifications, the wiki, a proposed environment. */
const OWN_BRANCHES = /^nexgile\/(?:specs\/|studio\/|wiki(?:$|[-/])|review-rules|environment)/
/** Bringing a branch up to date is no change of the work. */
const MERGE_TITLE = /^merge (?:remote-tracking )?(?:branch(?:es)?|commit|tag|pull request|[0-9a-f]{7,40})\b/i
const PROGRAM = /\[bot\]$|^(?:github-actions|dependabot|renovate|pre-commit-ci)\b/i
const COMMIT_TAKEN_BACK = /\breverts (?:merge )?commit ([0-9a-f]{7,64})\b/gi
/** `Revert "Fix the price (#42)"`: how a host writes the title of a commit that it squashed. */
const NUMBER_IN_TITLE = /\((?:#|!)(\d{1,9})\)["”\s]*$/

const day = (text: string | null | undefined): Date | null => {
  const at = text ? new Date(text) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

export function madeByOf(request: Pick<OpenRequest, 'headRef' | 'author' | 'isByProgram'> & { body?: string }, known: KnownThread | null, botLogin: string | null): MadeBy {
  if (known || request.headRef.startsWith(THREAD_BRANCH_PREFIX) || request.body?.includes(THREAD_PR_SIGNATURE)) return 'agent'
  if (OWN_BRANCHES.test(request.headRef)) return 'program'
  const login = request.author?.login?.toLowerCase()
  if (isBotLogin(login, botLogin, request.isByProgram)) return 'agent'
  return request.isByProgram || PROGRAM.test(login ?? '') ? 'program' : 'person'
}

/** Whether a person added a commit after `openedAt`; null: not all of them are known, or not when they were made. */
export function changedAfterwards(list: { commits: readonly CommitToRead[]; isMore: boolean }, openedAt: Date, botLogin: string | null): boolean | null {
  let isSure = !list.isMore
  for (const { isAgents, author, title, at } of list.commits) {
    if (isAgents || MERGE_TITLE.test(title) || (author && (PROGRAM.test(author) || author.toLowerCase() === botLogin?.toLowerCase()))) continue
    const made = day(at)
    if (made === null) isSure = false
    else if (made > openedAt) return true
  }
  return isSure ? false : null
}

export function takesBackOf(request: Pick<RequestToRead, 'title' | 'body' | 'headRef'>, fullName: string): Pick<RequestFact, 'takesBack' | 'takesBackCommits'> {
  const numbers = new Set(requestsTakenBack(request, fullName))
  const back = takenBackIn(request.title)
  const inTitle = back && NUMBER_IN_TITLE.exec(back.quoted)
  if (inTitle) numbers.add(Number(inTitle[1]))
  const commits = new Set([...request.body.matchAll(COMMIT_TAKEN_BACK)].map((m) => m[1]!.toLowerCase()))
  return { takesBack: [...numbers].filter((n) => n > 0 && n <= 2_147_483_647).slice(0, TAKEN_BACK_MAX), takesBackCommits: [...commits].slice(0, TAKEN_BACK_MAX) }
}

/** One that is open, from a line of the host's list. Null: the host does not say when it was opened. */
export function openFact(request: Omit<OpenRequest, 'state'> & { body?: string }, known: KnownThread | null, botLogin: string | null): RequestFact | null {
  const openedAt = day(request.openedAt)
  if (!openedAt) return null
  return {
    number: request.number, state: 'open', madeBy: madeByOf(request, known, botLogin), work: known?.work ?? '', userId: known?.userId ?? null, threads: known?.threadId ? [threadIdKey(known.threadId)] : [],
    openedAt, endedAt: null, isChanged: null, takesBack: [], takesBackCommits: [], mergeCommit: null,
  }
}

/** One that was read by itself. `list`: its commits, which name the threads that made it; null: they were not asked for. */
export function readFact(
  request: RequestToRead,
  list: { commits: readonly CommitToRead[]; isMore: boolean } | null,
  o: { fullName: string; known: KnownThread | null; botLogin: string | null },
): RequestFact | null {
  const made = openFact(request, o.known, o.botLogin)
  const open = made?.madeBy === 'agent' && list ? { ...made, threads: [...new Set([...made.threads, ...list.commits.flatMap((c) => c.thread ?? [])])].slice(0, 50) } : made
  if (!open || (request.state !== 'merged' && request.state !== 'closed')) return open
  const endedAt = request.state === 'merged' ? day(request.mergedAt) : (day(request.closedAt) ?? day(request.changedAt))
  if (!endedAt) return open
  const commit = request.mergeCommit?.toLowerCase()
  return {
    ...open,
    state: request.state,
    // a host whose clock runs behind
    endedAt: endedAt < open.openedAt ? open.openedAt : endedAt,
    isChanged: request.state === 'merged' && list ? changedAfterwards(list, open.openedAt, o.botLogin) : null,
    ...(request.state === 'merged' ? takesBackOf(request, o.fullName) : {}),
    mergeCommit: request.state === 'merged' && commit && /^[0-9a-f]{7,64}$/.test(commit) ? commit : null,
  }
}
