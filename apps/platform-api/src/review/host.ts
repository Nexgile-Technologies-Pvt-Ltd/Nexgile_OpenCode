/**
 * What the automatic review reads from a code host and writes there (PRQ-1). GitHub's is in `github-host.ts`; GitLab, Azure DevOps and Bitbucket
 * share the one in `hosts/connected.ts` (PRQ-3). Everything that writes may run twice: a comment carries the number of its finding in a hidden
 * line, and is looked for before it is written.
 */
import type { PullRequestData } from '../drift/pull-request-job.ts'
import type { HostCheck, HostPerson } from '../specs/repo-sync/request-to-read.ts'
import type { ChangedFile, Place } from './diff.ts'
import type { HostWords } from './hosts/words.ts'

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
    /** `lost`: the right that the connection's credential lacks, as the host calls it. */
    readonly right: string | null = null,
  ) {
    super(`${op}: ${kind} (${status})`)
  }
}

/** PRQ-9: the host does not take an approval, because of a rule of its own (who opened the pull request, a policy of the branch). */
export class ApprovalRefused extends Error {
  override name = 'ApprovalRefused'
  constructor(
    /** What the host says, as it says it. */
    readonly says: string,
  ) {
    super('the code host does not take the approval')
  }
}

/** The account of the connection, by which its approvals and pull requests are known. Null: what the host does not tell. */
export interface OwnAccount {
  login: string | null
  accountId: string | null
  /** The host says that it is a program: no person approves with it by hand. */
  isProgram: boolean
}

export interface StandingApproval {
  /** As the host names it: the review on GitHub, elsewhere the account. */
  ref: string
  /** The commit that it was given for; null: the host does not say. */
  commit: string | null
}

/** One push to the branch of a pull request, as the host keeps it. Nobody can write it into a commit, as they can the name of an author. */
export interface BranchPush {
  /** Null: the push made the branch. */
  before: string | null
  after: string
  /** Null: the host does not say who. */
  by: (HostPerson & { isProgram: boolean }) | null
}

/** Pages of a hundred that one look reads to learn who pushed. */
export const PUSH_PAGES = 10
/** What a host writes for the side of a push where the branch was not there. */
export const commitOrNone = (v: unknown): string | null => (typeof v === 'string' && v !== '' && !/^0+$/.test(v) ? v : null)

/** PRQ-9: approvals in the name of the App, or of the account of the connection. Never of a person who works in Nexgile. */
export interface ReviewApprovals {
  /** `summaryId`: our summary of the pull request, whose writer is us where the host tells it in no other way. Null: it does not tell. */
  us(number: number, summaryId: number | null): Promise<OwnAccount | null>
  /** Our approval as it stands there now. */
  standing(number: number, us: OwnAccount): Promise<StandingApproval | null>
  /** Approves this commit and no other. `moved`: the pull request has a newer one. Throws `ApprovalRefused`. */
  give(number: number, headSha: string, us: OwnAccount, body: string): Promise<StandingApproval | 'moved'>
  /** Takes our approval back; none there is fine. */
  take(number: number, approval: StandingApproval, us: OwnAccount, body: string): Promise<void>
  /** The checks of this commit one by one, where those of `requestToRead` are fewer, or may be of an older commit. Null: we may not see all of them. */
  checks?(number: number, headSha: string): Promise<HostCheck[] | null>
  /** The pushes to the branch of a pull request, the newest first, back to where `isEnough` says so, or as far as the host keeps them and one look may read. Null: it does not tell. */
  pushes(pr: Pick<PullRequestData, 'number' | 'headRef' | 'headSha'>, isEnough: (soFar: readonly BranchPush[]) => boolean): Promise<BranchPush[] | null>
  /** Where an approval has no text of its own: the one comment that says by which rule it was given, made or changed. */
  note?(number: number, body: string): Promise<void>
}

/** Whether two names of an account are the same one: by the host's number where both have it, else by the login in whatever letters. */
export function sameAccount(a: { login: string | null; accountId: string | null }, b: { login: string | null; accountId: string | null }): boolean {
  if (a.accountId !== null && b.accountId !== null) return a.accountId.toLowerCase() === b.accountId.toLowerCase()
  const plain = (login: string | null): string | null => login?.replace(/\[bot\]$/i, '').toLowerCase() ?? null
  return plain(a.login) !== null && plain(a.login) === plain(b.login)
}

/** One comment of ours beside a line. */
export interface OwnComment {
  commentId: number
  /** The conversation under it, as the host names it. */
  threadId: string | null
  /** Closed by a person, by us, or not at all. `unsure`: the host does not say who, or it was the account of the connection, which may be a person's. */
  resolved: 'no' | 'us' | 'person' | 'unsure'
  /** Closed, and something of it is still open: Bitbucket's task beside a conversation. Closing it once more settles that. */
  isHalfOpen?: true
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
  /** It must be fixed, and the team wants a merge held back until it is: a task, where the host has them. */
  isTask: boolean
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
  writer: HostWriter | null
  /** Written with the credential that this platform uses there; null: the host does not tell which account that is. */
  isOurs: boolean | null
}

/** `accountId`: the host's own number or name of the account, which stays when the person takes another login. */
export interface HostWriter {
  login: string
  accountId: string
}

export interface CheckState {
  status: 'queued' | 'in_progress' | 'completed'
  /** Never `action_required`: a review asks nobody for anything. */
  conclusion?: 'success' | 'failure' | 'neutral' | 'skipped' | 'cancelled'
  title?: string
  summary?: string
  /** The same in one line, for a host whose check has no more room. */
  line?: string
}

/** An open pull request in the host's list. */
export interface OpenPullRequest {
  number: number
  /** The newest commit, or the beginning of its id; null: the host does not know it yet. */
  head: string | null
  isDraft: boolean
  openedAt: string | null
  /** Its last change, a comment too; null: the host does not say it. */
  changedAt: string | null
}

/** Where an agent finds the commit of a pull request in the repository. */
export interface HostCheckout {
  ref: string
  /** Not the newest commit of `ref`, but this one in its history. */
  commit?: string
}

export interface ReviewHost {
  /** How comments are written there, and what its people can do. */
  words: HostWords
  /** Null: there is no such pull request. */
  readPullRequest(number: number): Promise<PullRequestData | null>
  /** Null: the host does not give the commit to this repository (some keep those of a fork in the fork). */
  checkoutOf(pr: PullRequestData): HostCheckout | null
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
  readComment(number: number, commentId: number): Promise<HostComment | null>
  /** Whether this account of the host may write to the repository; null: the host does not tell the connection. */
  mayWrite(writer: HostWriter): Promise<boolean | null>
  /** The newest open pull requests; `more`: there are others. Left out where the host always tells of them itself. */
  openPullRequests?(max: number): Promise<{ items: OpenPullRequest[]; more: boolean }>
  /** What people wrote below our findings and has no answer of ours with `markOf(its number)`. There where `openPullRequests` is. */
  unanswered?(number: number, markOf: (commentId: number) => string): Promise<Array<{ id: number; body: string }>>
  /** Shows the person that their comment beside a line was seen. */
  markSeen(number: number, commentId: number): Promise<void>
  /**
   * Our one answer in the conversation under a comment, made or changed. `mark` stands in a hidden line of `body`, by which it is found again. Returns its
   * number; null: the conversation is gone, or somebody deleted the answer.
   */
  answer(number: number, conversation: number, answerId: number | null, mark: string, body: string): Promise<number | null>
  /** The one summary of the pull request, made or changed. Returns its number. */
  writeSummary(number: number, commentId: number | null, body: string): Promise<number>
  /**
   * Before an agent is asked: when the host refused what was written last, the check of the commit is written now, and a refusal ends the review before it
   * costs anything. Left out where the host's App always has its rights.
   */
  mayWriteStill?(at: { number: number; headSha: string }, state: CheckState, url: string): Promise<void>
  approvals: ReviewApprovals
  /** The check of the commit, made or changed. Returns its number; null: the host finds it by its name. */
  showCheck(at: { number: number; headSha: string }, checkId: number | null, state: CheckState, link: { externalId: string; url: string }): Promise<number | null>
}

/** The marks of our comments. Each host hides them in a form of its own (`HostWords.hidden`). */
export const findingMark = (id: string): string => `nexgile-review:finding:${id}`
/** Our answer to the comment that asked for a repair. */
export const fixMark = (commentId: number): string => `nexgile-review:fix:${commentId}`
export const SUMMARY_MARK = 'nexgile-review:summary'
/** In front of the note that goes with the comments beside the lines, where a host sends them as one review: it says nothing that our own page does not show. */
export const COVER_MARK = 'nexgile-review:comments'
/** PRQ-9: the comment that says by which rule a pull request was approved. */
export const APPROVAL_MARK = 'nexgile-review:approval'
const FINDING_MARK = /^(?:<!-- |\[\/\/\]: # \()nexgile-review:finding:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?: -->|\))\s*$/gm
/** The finding that a comment of ours stands for. The mark is its last line: what the code beside it says does not count. */
export const findingIn = (body: string | null | undefined): string | null => [...(body ?? '').matchAll(FINDING_MARK)].at(-1)?.[1] ?? null
export const REVIEW_CHECK_NAME = 'Nexgile review'
