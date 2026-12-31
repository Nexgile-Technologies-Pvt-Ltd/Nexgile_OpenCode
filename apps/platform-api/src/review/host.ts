/**
 * What the automatic review reads from a code host and writes there (PRQ-1). GitHub's is in `github-host.ts`; the other hosts get theirs with
 * PRQ-3. Everything that writes may run twice: a comment carries the number of its finding in a hidden line, and is looked for before it is
 * written.
 */
import type { PullRequestData } from '../drift/pull-request-job.ts'
import type { ChangedFile, Place } from './diff.ts'

export type { PullRequestData }

/** The host refused for good (the access is gone, the pull request or the repository too), asks for patience, or does not answer. */
export class HostTrouble extends Error {
  override name = 'HostTrouble'
  constructor(
    readonly kind: 'lost' | 'wait' | 'away',
    readonly op: string,
    /** `wait`: when it may be asked again. */
    readonly until: number | null = null,
    /** The HTTP status, or a short word: never a text of the host. */
    readonly status: string = 'error',
  ) {
    super(`${op}: ${kind} (${status})`)
  }
}

/** One comment of ours beside a line. */
export interface OwnComment {
  commentId: number
  /** The conversation under it, as the host names it. */
  threadId: string | null
  /** Closed by a person, by us, or not at all. */
  resolved: 'no' | 'us' | 'person'
}

export interface FindingToWrite {
  id: string
  path: string
  /** Null: only the summary names it. */
  place: Place | null
  /** With the hidden line of the finding. */
  body: string
  /** The same for a comment at the file, not at a line: a proposed change has no place there. */
  fileBody: string
}

/** `commentId` null at a line or a file: it stands there, and the host did not say its number. */
export interface WrittenHow {
  how: 'line' | 'file' | 'summary'
  commentId: number | null
}

/** A comment that somebody wrote beside a line. */
export interface HostComment {
  body: string
  /** The first comment of its conversation; null: it is the first one. */
  conversation: number | null
  /** Null: a program wrote it, or nobody whom the host names. */
  writer: { login: string; accountId: number } | null
}

export interface CheckState {
  status: 'queued' | 'in_progress' | 'completed'
  /** Never `action_required`: a review asks nobody for anything. */
  conclusion?: 'success' | 'failure' | 'neutral' | 'skipped' | 'cancelled'
  title?: string
  summary?: string
}

export interface ReviewHost {
  /** Null: there is no such pull request. */
  readPullRequest(number: number): Promise<PullRequestData | null>
  /** The changed files with their differences. `more`: the host lists no more than these. */
  changedFiles(number: number): Promise<{ files: ChangedFile[]; more: boolean }>
  /** Our comments on the pull request, by the finding they stand for. */
  ownComments(number: number): Promise<Map<string, OwnComment>>
  /** Writes the findings that have no comment yet, all at once where the host can. */
  writeFindings(number: number, headSha: string, said: string, findings: readonly FindingToWrite[]): Promise<Map<string, WrittenHow>>
  /** Changes the text of a comment, and closes its conversation where we may. */
  markSolved(number: number, comment: OwnComment, body: string): Promise<void>
  /** Closes the conversation under a comment, or opens it again, where we may. */
  setConversation(number: number, comment: OwnComment, closed: boolean): Promise<void>
  /** A comment beside a line, as it is now; null: there is none any more. */
  readComment(commentId: number): Promise<HostComment | null>
  /** Whether this account of the host may write to the repository. */
  mayWrite(login: string): Promise<boolean>
  /** Shows the person that their comment beside a line was seen. */
  markSeen(commentId: number): Promise<void>
  /**
   * Our one answer in the conversation under a comment, made or changed. `mark` is a hidden line of `body` by which it is found again. Returns its
   * number; null: the conversation is gone, or somebody deleted the answer.
   */
  answer(number: number, conversation: number, answerId: number | null, mark: string, body: string): Promise<number | null>
  /** The one summary of the pull request, made or changed. Returns its number. */
  writeSummary(number: number, commentId: number | null, body: string): Promise<number>
  /** The check of the commit, made or changed. Returns its number. */
  showCheck(headSha: string, checkId: number | null, state: CheckState, link: { externalId: string; url: string }): Promise<number>
}

export const FINDING_MARK = /<!-- nexgile-review:finding:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) -->/
export const findingMark = (id: string): string => `<!-- nexgile-review:finding:${id} -->`
/** Our answer to the comment that asked for a repair. */
export const fixMark = (commentId: number): string => `<!-- nexgile-review:fix:${commentId} -->`
export const SUMMARY_MARK = '<!-- nexgile-review:summary -->'
export const REVIEW_CHECK_NAME = 'Nexgile review'
