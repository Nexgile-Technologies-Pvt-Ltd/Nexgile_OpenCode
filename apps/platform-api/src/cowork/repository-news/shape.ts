/**
 * AUT-3: what a Git host tells of a repository, in one shape for all of them. Each host's reader (`hosts/`) asks its own API and gives these; what is
 * news of it is said once for all (`news.ts`), so a task sees the same fields whatever the host is, and an event has the same key however it was
 * noticed: by a message of the host or by a look (`look.ts`).
 */
import type { RepositoryEventType } from '@nexgile/platform-client'

/** The connection may not read this kind of news. `right`: as the host calls it, for whoever gives it. */
export class NoRightToRead extends Error {
  override readonly name = 'NoRightToRead'
  constructor(readonly right: string) {
    super(`the connection may not read ${right}`)
  }
}

/** Who did something at the host. `id`: the host's own, which stays when they are renamed. */
export interface NewsPerson {
  id: string | null
  login: string | null
  name: string | null
  /** The host says that it is a program: a bot, a token of a project. */
  isProgram: boolean
}

export type ReviewWord = 'approved' | 'changes_requested' | 'commented'
export interface ReviewNow {
  by: NewsPerson
  said: ReviewWord
  text: string
  /** Its own id at the host, where a review is a thing of its own; null: it is a mark beside a name. */
  id: string | null
  at: Date | null
}

export interface PullNow {
  number: number
  title: string
  text: string
  author: NewsPerson | null
  base: string
  head: string
  /** The newest commit; null where the host does not say it yet. */
  sha: string | null
  labels: readonly string[]
  isDraft: boolean
  state: 'open' | 'merged' | 'closed'
  /** Its branch lies in another repository: whoever opened it needed no right here. */
  isFromFork: boolean
  link: string | null
  openedAt: Date | null
  mergedAt: Date | null
  /** When anything of it changed last; null where the host does not say it. */
  changedAt: Date | null
  /** What its reviewers say now; null: nobody asked, because nothing of it changed or nobody wants to know. */
  reviews: readonly ReviewNow[] | null
}

export interface CommentNow {
  id: string
  on: 'pull_request' | 'issue'
  /** The number of the pull request or of the issue. */
  number: number
  /** Its title; null: it has to be asked for (`NewsHost.titleOf`). */
  title: string | null
  text: string
  by: NewsPerson | null
  at: Date
  link: string | null
}

export type EndWord = 'passed' | 'failed' | 'stopped'
export interface CheckNow {
  id: string
  /** The name of the pipeline, the workflow, the build. */
  name: string
  result: EndWord
  /** Null: the host names only the commit. */
  branch: string | null
  sha: string | null
  number: number | null
  by: NewsPerson | null
  at: Date
  link: string | null
  /** It ran the code of a fork, or of a commit of which nobody can say that it is none. */
  isOfFork: boolean
  /** What began it can be done by people who may only read, such as a comment: whoever it was is asked about. */
  isOfAnybody?: true
}

export interface ReleaseNow {
  tag: string
  name: string | null
  text: string
  by: NewsPerson | null
  at: Date
  link: string | null
}

export interface DeploymentNow {
  id: string
  environment: string
  result: EndWord
  branch: string | null
  sha: string | null
  by: NewsPerson | null
  at: Date
  link: string | null
}

export interface IssueNow {
  number: number
  title: string
  text: string
  labels: readonly string[]
  author: NewsPerson | null
  openedAt: Date | null
  link: string | null
}
/** A label that somebody put on an issue. */
export interface LabelledNow {
  id: string
  label: string
  by: NewsPerson | null
  at: Date
  issue: IssueNow
}

/** What is asked for together. */
export const NEWS_PARTS = ['pulls', 'comments', 'checks', 'releases', 'deployments', 'issues'] as const
export type NewsPart = (typeof NEWS_PARTS)[number]
export const PART_OF: Readonly<Record<RepositoryEventType, NewsPart>> = {
  pr_opened: 'pulls', pr_updated: 'pulls', pr_merged: 'pulls', pr_draft: 'pulls', review_given: 'pulls', comment_written: 'comments', ci_finished: 'checks', release_published: 'releases',
  deployment_finished: 'deployments', issue_opened: 'issues', issue_labeled: 'issues',
}

/** What a message of the host named: a commit whose checks changed, a pull request that was talked about. A reader that needs no such hint ignores it. */
export interface NewsHints {
  commits: readonly string[]
  numbers: readonly number[]
  /** For a person who waits for the last event only: what is asked for one by one is asked of so many of the newest. */
  newest?: number
}
export const NO_HINTS: NewsHints = { commits: [], numbers: [] }

/** How much one question brings at most; what is more than that is left for the next look, which begins where this one ended. */
export const NEWS_MAX = 100

/** How often a repository is looked at (minutes): where its host tells us nothing, and where it does. `days`: so far a look reaches back at most. */
export const LOOK_LIMITS = { quietMinutes: 15, toldMinutes: 60, days: 1 } as const

/** One host's answers about one repository. What is younger than `since`, in any order; a reader may give older ones as well. */
export interface NewsHost {
  /**
   * Those that are open, and those that were merged since then; `reviews`: with what the reviewers say, of those that changed since then. Where a host
   * gives a review no time, what they say of the others is asked as well, unless it is `known`: else the first review of each would pass for an old one.
   */
  pulls(since: Date, want: { reviews: boolean; newest?: number; known?: ReadonlySet<number> }): Promise<PullNow[]>
  /** With what a list leaves out, at a host where it does. */
  whole?(pull: PullNow): Promise<PullNow>
  comments(since: Date, hints: NewsHints): Promise<CommentNow[]>
  titleOf?(on: CommentNow['on'], number: number): Promise<string | null>
  checks(since: Date, hints: NewsHints): Promise<CheckNow[]>
  releases(since: Date): Promise<ReleaseNow[]>
  deployments(since: Date, hints?: NewsHints): Promise<DeploymentNow[]>
  issues(since: Date, labelled: boolean): Promise<{ opened: IssueNow[]; labelled: LabelledNow[] }>
}

// ── reading ──────────────────────────────────────────────────────────

export type Obj = Record<string, unknown>
export const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
export const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
export const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
export const idOf = (v: unknown): string | null => (typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : textOf(v))
export const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)
/** A moment as a host writes it: a text, or milliseconds (Bitbucket Data Center). */
export function momentOf(v: unknown): Date | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  // GitLab's hooks write `2026-12-30 10:41:00 UTC`
  const at = new Date(typeof v === 'string' ? v.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?) UTC$/, '$1T$2Z') : v)
  return Number.isNaN(at.getTime()) ? null : at
}
export const webOf = (v: unknown): string | null => {
  const url = textOf(v)
  return url && /^https?:\/\//i.test(url) ? url : null
}
const HEADS = 'refs/heads/'
export const branchIn = (ref: unknown): string | null => {
  const text = textOf(ref)
  return text?.startsWith(HEADS) ? text.slice(HEADS.length) : text?.startsWith('refs/') ? null : text
}
export function person(id: unknown, login: unknown, name: unknown, isProgram = false): NewsPerson | null {
  const known = { id: idOf(id), login: textOf(login), name: textOf(name) }
  return known.id || known.login || known.name ? { ...known, isProgram } : null
}
/** The name of a person that a filter and a run see: the short one, as people call each other at the host. */
export const calledAt = (p: NewsPerson | null): string | null => p?.login ?? p?.name ?? null
