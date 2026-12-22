/**
 * The hosted code index of a cloud workspace (SAG-07): one index per connected repository in the workspace's runner,
 * over a detached checkout of the default branch. platform-api's `code-index` service (PLT-15's `callRunner`, the
 * only caller: the cloud table marks the channels `callers: 'platform'`) reads it through three channels:
 *
 * - `codebaseIndex:status` (workspaceId) → `CodeIndexRepoStatus[]`, one per connected repository;
 * - `codebaseIndex:refresh` (workspaceId, `CodeIndexRefreshRequest`) → `CodeIndexRepoStatus`: moves the index to a
 *   commit of the default branch (a push), or rebuilds it (`full`);
 * - `codebaseIndex:search` (workspaceId, `CodeIndexSearchRequest`) → `CodeIndexSearchResult`.
 *
 * The arguments reach `git`, so the runner checks them first (`checkCodeIndexRefreshRequest`,
 * `checkCodeIndexSearchRequest`): a repository that is not connected, a commit that is not a full hex id, or a value
 * out of range is refused before any process starts. Browser-safe: types and checks only.
 */
import type { CodebaseIndexStatus, CodebaseSearchResult, LeftOut } from '@nexgile/shared/codebase-index'

export const CODE_INDEX_LIMITS = {
  queryMaxChars: 500,
  maxHits: 20,
  defaultMaxHits: 5,
  maxChars: 20_000,
  defaultMaxChars: 6_000,
  /** `paths` of a refresh, and the most changed paths a refresh applies one by one (more: the whole tree again). */
  maxPaths: 1_000,
  /** The longest path a refresh accepts in `paths`. */
  maxPathChars: 4_096,
  /** How long a search waits for the repository's first build or a running refresh before answering `stale`. */
  searchWaitMs: 30_000,
  /** `lastError.message`: at most this many characters, never a file path. */
  errorMessageChars: 200,
} as const

/** A full commit id: SHA-1 (40 hex) or SHA-256 (64 hex), lower case, so it can never be read as a `git` option. */
export const CODE_INDEX_COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Why a call was refused (input checks) or why the last refresh failed (`lastError.code`). */
export type CodeIndexErrorCode =
  // Refusals of the input checks (the call is answered with an error, nothing runs)
  | 'unknown_repository'
  | 'invalid_commit'
  | 'invalid_argument'
  // Failures of a refresh (the previous index stays and answers searches)
  | 'no_checkout'
  | 'worktree_failed'
  | 'fetch_failed'
  | 'commit_not_found'
  | 'checkout_failed'
  | 'index_failed'

export interface CodeIndexRepoStatus extends CodebaseIndexStatus {
  /** `owner/repo`, as PLT-15's `WorkspaceInfo.repositories[].fullName`. */
  repository: string
  /** The commit the index answers from; empty before the first build. */
  commit: string
  /** A newer commit queued behind the running refresh. */
  pendingCommit?: string
  /** The last refresh's failure (cleared by the next one that works): a code and a fixed sentence, never a path. */
  lastError?: { code: CodeIndexErrorCode; message: string; at: number }
  /**
   * The files of `commit` the index did not take, by reason and by extension or folder name (CIX-1), never a path;
   * absent until counted, and when Git could not list the commit's files.
   */
  leftOut?: LeftOut
}

export interface CodeIndexRefreshRequest {
  repository: string
  /** The default branch's commit to index (a push's `after`). */
  commit: string
  /** Paths changed since the index's commit; tests only (the runner computes them with `git diff`). */
  paths?: string[]
  /** Re-read every file (Rebuild index). */
  full?: boolean
}

export interface CodeIndexSearchRequest {
  repository: string
  query: string
  /** 1 to 20, default 5. */
  maxHits?: number
  /** 1 to 20,000 characters of hit text in all, default 6,000. */
  maxChars?: number
}

export interface CodeIndexSearchResult extends CodebaseSearchResult {
  repository: string
  /** The commit the hits come from; empty when the repository has no index yet. */
  commit: string
  /** The first build or a refresh did not finish within 30 s: the hits come from the index as it was. */
  stale?: boolean
}

/** An input check's refusal. `code` is one of the first three `CodeIndexErrorCode`s. */
export class CodeIndexRequestError extends Error {
  constructor(readonly code: 'unknown_repository' | 'invalid_commit' | 'invalid_argument', message: string) {
    super(message)
    this.name = 'CodeIndexRequestError'
  }
}

function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CodeIndexRequestError('invalid_argument', 'The request must be an object.')
  return raw as Record<string, unknown>
}

/** The repository named exactly as one of the connected ones; nothing is built from any other value. */
function repositoryOf(value: unknown, repositories: readonly string[]): string {
  if (typeof value !== 'string' || !repositories.includes(value)) {
    throw new CodeIndexRequestError('unknown_repository', 'The repository is not connected to this workspace.')
  }
  return value
}

function wholeNumber(value: unknown, name: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new CodeIndexRequestError('invalid_argument', `${name} must be a whole number from ${min} to ${max}.`)
  }
  return value
}

/** A path relative to the repository's root: no absolute path, no `.` or `..` part, no `.git`, no control characters. */
export function isCodeIndexRelativePath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > CODE_INDEX_LIMITS.maxPathChars) return false
  if (/[\u0000-\u001f\\]/.test(path) || path.startsWith('/')) return false
  return path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

/** Checks a `codebaseIndex:refresh` request against the connected repositories (step 2's input checks). */
export function checkCodeIndexRefreshRequest(raw: unknown, repositories: readonly string[]): CodeIndexRefreshRequest {
  const input = record(raw)
  const repository = repositoryOf(input.repository, repositories)
  if (typeof input.commit !== 'string' || !CODE_INDEX_COMMIT_RE.test(input.commit)) {
    throw new CodeIndexRequestError('invalid_commit', 'commit must be a full commit id of 40 or 64 lower-case hex characters.')
  }
  const request: CodeIndexRefreshRequest = { repository, commit: input.commit }
  if (input.full !== undefined) {
    if (typeof input.full !== 'boolean') throw new CodeIndexRequestError('invalid_argument', 'full must be true or false.')
    if (input.full) request.full = true
  }
  if (input.paths !== undefined) {
    if (!Array.isArray(input.paths) || input.paths.length > CODE_INDEX_LIMITS.maxPaths) {
      throw new CodeIndexRequestError('invalid_argument', `paths must be a list of at most ${CODE_INDEX_LIMITS.maxPaths} paths.`)
    }
    if (!input.paths.every(isCodeIndexRelativePath)) {
      throw new CodeIndexRequestError('invalid_argument', 'paths must be relative to the repository, without . or .. parts.')
    }
    request.paths = [...input.paths]
  }
  return request
}

/** Checks a `codebaseIndex:search` request and fills in the defaults. */
export function checkCodeIndexSearchRequest(raw: unknown, repositories: readonly string[]): Required<CodeIndexSearchRequest> {
  const input = record(raw)
  const repository = repositoryOf(input.repository, repositories)
  const query = input.query
  if (typeof query !== 'string' || query.trim().length === 0 || query.length > CODE_INDEX_LIMITS.queryMaxChars) {
    throw new CodeIndexRequestError('invalid_argument', `query must be 1 to ${CODE_INDEX_LIMITS.queryMaxChars} characters.`)
  }
  return {
    repository,
    query,
    maxHits: wholeNumber(input.maxHits, 'maxHits', 1, CODE_INDEX_LIMITS.maxHits, CODE_INDEX_LIMITS.defaultMaxHits),
    maxChars: wholeNumber(input.maxChars, 'maxChars', 1, CODE_INDEX_LIMITS.maxChars, CODE_INDEX_LIMITS.defaultMaxChars),
  }
}
