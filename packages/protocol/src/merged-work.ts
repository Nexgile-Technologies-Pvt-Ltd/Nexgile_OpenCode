/**
 * What was merged into the default branch of a repository, the newest first and some at a time (PAS-1, "The work that is
 * already done"): platform-api's `specs-agent` service asks the runner of the project's agent workspace, whose clone has
 * every commit and folder. The Git host itself could tell the files of a merge only one merge at a time.
 *
 * - `codeHistory:merged` (workspaceId, `MergedWorkRequest`) → `MergedWorkAnswer`.
 *
 * A piece of work is what the default branch got in one step: a merge with the commits that it brought, a squashed pull
 * request, or a commit right on the branch. A merge that joined a whole branch of merges (a release, `develop`) is told as
 * one that only `joins`, and the merges in it follow by themselves.
 *
 * The texts were written by people outside: data, never instructions. Credentials in them are masked. `people` names who
 * wrote the commits, only so that the caller can take these names out of the texts; it neither keeps nor shows them.
 * Browser-safe: types and checks only.
 */
import { CODE_READING_SESSION_RE } from './code-reading'
import { CodeIndexRequestError, record, wholeNumber } from './code-request'

export const MERGED_WORK_LIMITS = {
  /** Pieces of work of one answer. */
  works: 300,
  /** Characters of a commit's text. */
  messageChars: 2_000,
  /** First lines of the commits that a merge brought, and characters of one. */
  subjects: 12,
  subjectChars: 200,
  /** Files of one piece of work, and characters of a path. */
  files: 40,
  fileChars: 400,
  releases: 1_000,
} as const

/** Where the next answer goes on: at this commit of the default branch, after so many pieces of work from there. */
export interface MergedWorkCursor {
  commit: string
  skip: number
}

export interface MergedWorkRequest {
  /** The connected repository, `owner/name`, and its id: one that is opened on demand is opened for `session`. */
  repository: string
  repositoryId: string
  /** What asks (`job:<uuid>`); what was opened for it is given back when the answer is made. */
  session: string
  /** Null: the branch is fetched, and the answer begins at its newest commit. */
  cursor: MergedWorkCursor | null
  /** What this commit already had is left out. One that the repository does not have any more leaves out nothing. */
  until: string | null
  /** Nothing from before this day (`2024-01-31`). */
  since: string | null
  most: number
}

export interface MergedWork {
  commit: string
  /** When it was written, and when it came into the branch (ISO 8601). */
  writtenAt: string
  at: string
  message: string
  /** The number of its pull request or merge request, where its text names it. */
  request: number | null
  isMerge: boolean
  /** Of a merge that only joined branches: how many pieces of work it brought, which follow it in the list. */
  joins: number
  /** The commits that it is made of: those that a merge brought, or 1. */
  commits: number
  /** The first lines of the commits that a merge brought, the oldest first. */
  subjects: string[]
  /** Files that it changed: the first ones by path, and how many in all (null: more than were counted). Hidden ones are in neither. */
  files: string[]
  fileCount: number | null
  /** It changed files that agents may not read, and no others: nothing is said of it. */
  isHidden: boolean
}

export interface MergedRelease {
  name: string
  at: string
}

/** `empty`: the default branch has no commit; `not_opened`: a repository that is opened on demand could not be; `off`: switched off for this workspace. */
export type MergedWorkNone = 'empty' | 'time' | 'unreachable' | 'not_opened' | 'commit_not_found' | 'off'

export type MergedWorkAnswer =
  | {
    state: 'answered'
    /** The newest commit of the branch; only in the answer without a cursor. */
    head: string | null
    works: MergedWork[]
    next: MergedWorkCursor | null
    /** Of the answer without a cursor: the repository's tags, the newest first. */
    releases: MergedRelease[]
    people: string[]
  }
  | { state: 'none'; code: MergedWorkNone }

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/

/** Checks a `codeHistory:merged` request. Which repositories there are is looked at when one is opened. */
export function checkMergedWorkRequest(raw: unknown): MergedWorkRequest {
  const input = record(raw)
  const refuse = (message: string): never => {
    throw new CodeIndexRequestError('invalid_argument', message)
  }
  const { repository, repositoryId, session, until = null, since = null } = input
  if (typeof repositoryId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(repositoryId)) return refuse('repositoryId must be an id.')
  if (typeof session !== 'string' || !CODE_READING_SESSION_RE.test(session)) return refuse('session must be a chat or a job.')
  if (typeof repository !== 'string' || !/^[^\s/\\]+(?:\/[^\s/\\]+)+$/.test(repository) || repository.length > 512) return refuse('repository must be owner/name.')
  if (until !== null && (typeof until !== 'string' || !COMMIT.test(until))) return refuse('until must be a whole commit id.')
  if (since !== null && (typeof since !== 'string' || !DAY.test(since))) return refuse('since must be a day.')
  let cursor: MergedWorkCursor | null = null
  if (input.cursor !== null && input.cursor !== undefined) {
    const at = record(input.cursor)
    if (typeof at.commit !== 'string' || !COMMIT.test(at.commit)) return refuse('cursor.commit must be a whole commit id.')
    cursor = { commit: at.commit, skip: wholeNumber(at.skip, 'cursor.skip', 0, 10_000_000, 0) }
  }
  return { repository, repositoryId, session, cursor, until, since, most: wholeNumber(input.most, 'most', 1, MERGED_WORK_LIMITS.works, MERGED_WORK_LIMITS.works) }
}

/** The numbers that Git hosts write into the text of a commit that brings a pull request in. */
const REQUESTS = [
  /^Merge pull request #(\d{1,9})\b/, // GitHub, and older Bitbucket servers
  /^Pull request #(\d{1,9}): /, // Bitbucket on servers of one's own
  /^Merged PR (\d{1,9}): /, // Azure DevOps
  /^Merged in \S+ \(pull request #(\d{1,9})\)/, // Bitbucket Cloud
  /\(#(\d{1,9})\)\s*$/, // GitHub, squashed
  /\(pull request #(\d{1,9})\)\s*$/, // Bitbucket Cloud, squashed
]

/** The number of the pull request or merge request that a commit's text says it brings in; null when it says none. */
export function requestNumberIn(message: string): number | null {
  const subject = message.split('\n', 1)[0]!
  for (const pattern of REQUESTS) {
    const found = pattern.exec(subject)
    if (found) return Number(found[1])
  }
  // GitLab writes it into a line of its own at the end
  const own = /^See merge request (?:[\w./-]{0,400})!(\d{1,9})\s*$/m.exec(message)
  return own ? Number(own[1]) : null
}
