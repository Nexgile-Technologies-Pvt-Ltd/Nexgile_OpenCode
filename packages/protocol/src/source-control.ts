/**
 * Source Control view (gap analysis E2-4, KR-12 / KR-21): the changed files of the repository a
 * session works in, staging, commits, branches and sync, and an AI commit message in Conventional
 * Commits format. Pure types, safe to import from the renderer.
 *
 * Server: packages/server-core/src/services/source-control/ (RPCs `sourceControl:*`). Every call
 * takes the folder the session works in; the server finds the repository that contains it. File
 * paths are relative to the repository root, with forward slashes, as git prints them.
 */

export type SourceControlFileStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'type-changed'
  | 'untracked'
  | 'conflicted'

export interface SourceControlFileChange {
  /** Path relative to the repository root */
  path: string
  /** Former path of a renamed or copied file */
  origPath?: string
  status: SourceControlFileStatus
}

/** How many files are changed, whether or not the lists name all of them */
export interface SourceControlCounts {
  staged: number
  unstaged: number
  conflicts: number
}

export interface SourceControlStatus {
  /** Absolute path of the repository's top folder */
  repoRoot: string
  /** Checked-out branch; null on a detached HEAD */
  branch: string | null
  /** Abbreviated commit HEAD points at; null before the first commit */
  head: string | null
  /** Tracking branch, e.g. `origin/main`; null when the branch is not published */
  upstream: string | null
  /** Commits on the branch that its upstream does not have */
  ahead: number
  /** Commits on the upstream that the branch does not have */
  behind: number
  /** Changes in the index (what the next commit records) */
  staged: SourceControlFileChange[]
  /** Changes in the working tree that are not staged, untracked files included */
  unstaged: SourceControlFileChange[]
  /** Files with unresolved merge conflicts */
  conflicts: SourceControlFileChange[]
  /** Names of the configured remotes (sync needs one) */
  remotes: string[]
  /** A list was cut short (thousands of changed files) */
  truncated?: boolean
  /** With `truncated`: how many files each list would hold */
  counts?: SourceControlCounts
  /** A merge waits for its commit: a pull met lines that both sides changed. */
  merging?: boolean
}

export type SourceControlStatusResult =
  | { kind: 'repo'; status: SourceControlStatus }
  /** The folder is not inside a git repository (the view offers to initialize one) */
  /**
   * `repositories`: work trees below the folder (their whole paths), when there are any. A cloud workspace keeps its
   * repositories in `<owner>/<name>` and its chats start above them.
   */
  | { kind: 'not-a-repo'; repositories?: string[] }
  /** git is not installed, or the folder does not exist */
  /** `toTrust`: git rests until the person trusts this folder, since it names a program that git would start */
  | { kind: 'unavailable'; reason: string; toTrust?: { folder: string; program: string } }

export interface SourceControlBranch {
  /** Short name: `main` for a local branch, `origin/main` for a remote one */
  name: string
  remote: boolean
  current: boolean
  /** Tracking branch of a local branch */
  upstream?: string
}

/** One file's two sides for the diff view. */
export interface SourceControlFileDiff {
  path: string
  /** Left side: HEAD for a staged change, the index for an unstaged one; empty for a new file */
  original: string
  /** Right side: the index for a staged change, the working tree for an unstaged one; empty when deleted */
  modified: string
  /** A side is not text, or is larger than the view shows */
  binary?: boolean
  tooLarge?: boolean
}

export interface SourceControlCommitResult {
  /** Abbreviated hash of the new commit */
  commit: string
  /** First line of its message */
  summary: string
}

export interface SourceControlSyncResult {
  /** The branch had no upstream and was pushed to a remote as a new branch */
  published: boolean
  pulled: boolean
  pushed: boolean
}

export interface SourceControlCommitMessageResult {
  /** Conventional Commits message: `type(scope): subject`, optionally a blank line and a body */
  message: string
}
