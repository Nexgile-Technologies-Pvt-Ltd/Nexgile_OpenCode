/**
 * The Git servers of an area, as the rest of the Runtime knows them (TOL-5, docs/agents/repositories.md). Who asks them is `connectors/git`: the gateway for the
 * actions of a package, and the desk of the workbenches for what an agent sees and what the service of the boxes fetches.
 */
import type { RepositorySource } from './benches.ts'
import type { ContentShape } from './content.ts'

export const GIT_KINDS = ['commit', 'tree', 'blob', 'tag'] as const
export type GitKind = (typeof GIT_KINDS)[number]
export interface GitObject { id: string; kind: GitKind; content: Uint8Array }

export const PULL_REQUEST_STATES = ['open', 'merged', 'closed'] as const
export interface PullRequest {
  /** As its page is called: `214`. */
  number: string
  title: string
  state: (typeof PULL_REQUEST_STATES)[number]
  address: string
  branch: string
  into: string
  /** The commit at its end, as the server knows it. Some give only its first letters. */
  commit: string
  is_draft: boolean
  /** It cannot be merged as it is, because the other branch has changed the same lines. Null: the server does not say so, or not yet. */
  has_conflict: boolean | null
}

/** `waiting`: a person or another check has to do something first. `left_out`: it does not count. */
export const CHECK_STATES = ['running', 'waiting', 'green', 'red', 'left_out'] as const
export interface CheckOfServer {
  name: string
  state: (typeof CHECK_STATES)[number]
  address: string
  /** Why it is red, as far as the server tells: the end of its log, or its own words. */
  words: string
}

export interface CommentOfServer {
  /** For an answer to it. */
  id: string
  author: string
  text: string
  /** Where in the change it stands. Empty and null: it is about all of it. */
  file: string
  line: number | null
  at: string
  /** Somebody has said that it is done. */
  is_done: boolean
}

/** What the Runtime has seen itself in the commits that are new, object by object. */
export interface SeenChange {
  /** Every file that one of the commits changes, also one that a later commit changes back: the history keeps it. */
  files: readonly string[]
  /** The addresses of all authors and of those who made the commits. */
  authors: readonly string[]
  /** What was found in the lines that are new, in names and in messages, with the first place of each. */
  holds: ReadonlyArray<{ shape: ContentShape; place: string }>
}

export interface GitRefusal {
  code: string
  message: string
}
/** The new commits of a branch as the Runtime has read them from a workbench. */
export interface PreparedChange extends SeenChange {
  /** The new commits, the newest one among them. */
  commits: readonly string[]
  /** The commits of the server on which they stand. */
  rests: readonly string[]
  /**
   * What goes to the server with a push.
   *
   * - Repeat: the same objects.
   * - Restart: they are read again from the folder of the workbench.
   * - Cancel: the signal ends the reading, and nothing has been sent.
   */
  objects(signal: AbortSignal): Promise<readonly GitObject[]>
}
export interface Changes {
  /**
   * Null: this run has prepared nothing with this commit for this repository.
   *
   * - Repeat: the same change, as long as the workbench has it.
   * - Restart: it is found again by the row of its repository.
   * - Cancel: the signal ends the search. Nothing was changed.
   */
  of(asked: { areaId: string; runId: string; connection: string; repository: string; commit: string }, signal: AbortSignal): Promise<PreparedChange | null>
}

/** `mayPass`: the server or the place of the key does not answer now, and can answer later. */
export type NotGivenByServer = { kind: 'not_given'; message: string; mayPass: boolean }
export interface GitPlace { areaId: string; connection: string }

/** What the settings of the area say of the work with this server, as they are now. */
export interface GitRules {
  kind: 'rules'
  /** What a person knows the server by. */
  server: string
  /** It has pull requests, checks and comments. */
  hasPullRequests: boolean
  /** How each branch of an agent begins. */
  branches: string
  authorEmail: string
  hides: readonly ContentShape[]
  /**
   * Null: the settings allow this repository.
   *
   * - Repeat: the same answer.
   * - Restart: nothing is kept: it is asked again with the settings as they are then.
   * - Cancel: there is nothing to stop.
   */
  whyNotRepository(repository: string): GitRefusal | null
  /**
   * Null: an agent may push to this branch. `main`: the one that the server calls its main branch.
   *
   * - Repeat: the same answer.
   * - Restart: nothing is kept: it is asked again with the settings as they are then.
   * - Cancel: there is nothing to stop.
   */
  whyNotBranch(branch: string, main: string | null): GitRefusal | null
  /**
   * Null: nothing in the change keeps it from going out.
   *
   * - Repeat: the same answer.
   * - Restart: nothing is kept: it is asked again with the settings as they are then.
   * - Cancel: there is nothing to stop.
   */
  whyNotChange(change: SeenChange): GitRefusal | null
}
export interface BranchesOfServer { kind: 'branches'; main: string | null; tips: ReadonlyMap<string, string> }
export interface PullRequestNow { kind: 'pull_request'; request: PullRequest | null; checks: CheckOfServer[]; comments: CommentOfServer[]; /** There are more comments before these. */ hasOlder: boolean }

export interface GitRepositories {
  /**
   * What the settings say. No server is asked for this.
   *
   * - Repeat: the settings as they are now.
   * - Restart: nothing is kept.
   * - Cancel: there is nothing to stop.
   */
  rules(at: GitPlace): Promise<GitRules | NotGivenByServer>
  /**
   * For the service of the boxes: where each of these repositories is, and what a request for it carries. What it carries is a key: it goes nowhere else,
   * into no record and to no agent. A repository that the settings do not allow has a refusal in its place.
   *
   * - Repeat: the places as they are now, with the key as it is now.
   * - Restart: nothing is kept, and the key least of all.
   * - Cancel: the signal ends the question.
   */
  sources(at: GitPlace, repositories: readonly string[], signal: AbortSignal): Promise<{ kind: 'sources'; authorEmail: string; of: Map<string, Omit<RepositorySource, 'path'> | GitRefusal> } | NotGivenByServer>
  /**
   * Where the branches of a repository stand. A question that changes nothing.
   *
   * - Repeat: as they stand now.
   * - Restart: nothing is kept.
   * - Cancel: the signal ends the question.
   */
  branches(at: GitPlace, repository: string, signal: AbortSignal): Promise<BranchesOfServer | NotGivenByServer>
  /**
   * What the server says of a branch of an agent: its pull request with what people wrote there, and the checks of its last commit.
   *
   * - Repeat: what it says now.
   * - Restart: nothing is kept: a run that waits asks again.
   * - Cancel: the signal ends the question.
   */
  pullRequest(at: GitPlace, asked: { repository: string; branch: string; number: string | null; commit: string; comments: number }, signal: AbortSignal): Promise<PullRequestNow | NotGivenByServer>
}
