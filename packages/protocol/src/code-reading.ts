/**
 * The repositories a project's agent opens on demand (RPO-5.1). An agent workspace checks out and indexes at most five
 * repositories at once, its main ones; the project's others are listed to the runner as reading ones, cloned when a chat
 * or a job needs them and removed again when the space is needed. platform-api's `specs-agent` service, the only caller
 * (the cloud table marks the channels `callers: 'platform'`), uses:
 *
 * - `codeReading:open` (workspaceId, `CodeReadingOpenRequest`) → `CodeReadingOpened`: starts opening a repository for a
 *   session, or joins an opening that runs, and answers at once with how far it is;
 * - `codeReading:status` (workspaceId, `{ session? }`) → `CodeReadingStatus`: every reading repository and the disk;
 * - `codeReading:search` (workspaceId, `CodeReadingSearchRequest`) → `CodeReadingSearchResult` (RPO-5.2): the passages
 *   with the query's words in the indexes of the repositories named, the main ones and the reading ones, open or not.
 *
 * Browser-safe: types and checks only.
 */

export const CODE_READING_LIMITS = {
  /** Reading repositories one chat or job has open at once; the next one closes the one it used longest ago. */
  openPerSession: 5,
  /** Reading repositories open at once in a workspace, over all its sessions. */
  openPerWorkspace: 20,
  /** Clones that run at once. */
  opening: 2,
  /** The clones kept on disk take at most this share of the volume, and never more than `cacheMaxBytes`. */
  cacheShare: 0.3,
  cacheMaxBytes: 10 * 1024 ** 3,
  /** Nothing is opened with less free disk than this; a clone that takes it below half is stopped. */
  minFreeBytes: 2 * 1024 ** 3,
  /** A repository opened again within this time is not fetched again. */
  freshMs: 60_000,
  /** The indexes of repositories that are not open take at most this share of the volume, and never more than the bytes. */
  indexShare: 0.1,
  indexMaxBytes: 2 * 1024 ** 3,
  /** RPO-5.2, a search: characters of a query, repositories of one search, hits in all and of one repository. */
  searchQueryChars: 300,
  searchRepositories: 200,
  searchHits: 30,
  searchHitsPerRepository: 3,
  /** The hits of one repository when at most three were asked for by name. */
  searchHitsFew: 10,
  /** Lines of text of a hit. */
  searchExcerptLines: 5,
  /** The most a search waits for repositories that are read for the first time. */
  searchWaitMs: 15_000,
  /** The most it searches, after that wait. */
  searchMs: 8_000,
  /** A repository whose first reading failed is not tried again by a search within this time. */
  firstReadAgainMs: 10 * 60_000,
} as const

/**
 * - `on_demand`: not on the runner's disk; opening it clones it.
 * - `kept`: on disk from an earlier opening, and nobody reads it; opening it takes a fetch and the changed files.
 * - `waiting`: asked for, behind other clones.
 * - `cloning`, `indexing`: being opened.
 * - `open`: a session reads it.
 * - `failed`: the last opening failed (`error`); asking again tries again.
 */
export type CodeReadingState = 'on_demand' | 'kept' | 'waiting' | 'cloning' | 'indexing' | 'open' | 'failed'

export type CodeReadingErrorCode =
  // the repository
  | 'not_connected'
  | 'invalid_repository'
  | 'auth_failed'
  | 'clone_timeout'
  | 'platform_unavailable'
  | 'git_error'
  // the disk
  | 'low_disk'
  | 'too_large'
  | 'cache_full'

/** The fixed sentence of each failure (never Git's own text, which can name files). */
export const CODE_READING_ERROR_MESSAGES: Record<CodeReadingErrorCode, string> = {
  not_connected: 'The repository is not connected any more.',
  invalid_repository: 'The repository cannot be checked out.',
  auth_failed: 'The Git host refused access to the repository.',
  clone_timeout: 'The clone took too long and was stopped.',
  platform_unavailable: 'The Git host could not be reached.',
  git_error: 'The clone failed.',
  low_disk: 'Less than 2 GB of disk space is free, so nothing more is opened.',
  too_large: 'The repository is larger than the space for repositories opened on demand.',
  cache_full: 'The space for repositories opened on demand is taken by repositories that other chats read now.',
}

export interface CodeReadingRepository {
  /** The platform's id of the repository. */
  repositoryId: string
  /** `owner/repo`. */
  repository: string
  state: CodeReadingState
  /** While cloning: Git's own share of the objects received (0 to 100), null before Git says one. */
  percent: number | null
  /** How long the opening has run, or took (ms); null when it was never opened. */
  ms: number | null
  /** How long the opening before took (ms). */
  lastMs: number | null
  /** The commit of the default branch that is read; null when it is not on disk. */
  commit: string | null
  /** Files in its index; null before the first one. */
  files: number | null
  /** RPO-6: the files its index would hold with room for all; only when it holds fewer. */
  filesTotal?: number
  /** Its size on disk; null when it is not there. */
  bytes: number | null
  /** The session that asked has it open (or is opening it). */
  mine: boolean
  error?: { code: CodeReadingErrorCode; message: string }
}

export interface CodeReadingOpenRequest {
  repositoryId: string
  /** Who reads it: `chat:<id>` or `job:<id>`. */
  session: string
}

export interface CodeReadingOpened {
  repository: CodeReadingRepository
  /** The repository that was closed for the session to make room, or null. */
  closed: string | null
}

export interface CodeReadingStatus {
  repositories: CodeReadingRepository[]
  /** What the repositories opened on demand take on disk, the most they may take, and what is free. */
  bytes: number
  limitBytes: number
  freeBytes: number | null
}

/** Why a repository was not searched: it could not be opened, it has no index, or the search took too long before it. */
export type CodeReadingSearchErrorCode = CodeReadingErrorCode | 'no_index' | 'index_space' | 'time'

export const CODE_READING_SEARCH_ERROR_MESSAGES: Record<CodeReadingSearchErrorCode, string> = {
  ...CODE_READING_ERROR_MESSAGES,
  no_index: 'Its index could not be built.',
  index_space: 'There is no space for the indexes of more repositories.',
  time: 'The search ended before it came to this repository.',
}

/** HLP-4: a person asks that a repository that could not be read is fetched once more. */
export interface CodeReadingAgainRequest {
  repositoryId: string
}

export interface CodeReadingSearchRequest {
  query: string
  /** The platform's ids of the repositories to search: those the person who asks may read. */
  repositoryIds: string[]
  /** Who asks: `chat:<id>` or `job:<id>`. */
  session: string
  /** How long to wait for repositories that nobody read yet (at most `searchWaitMs`, the default). */
  waitMs?: number
}

export interface CodeReadingSearchHit {
  repositoryId: string
  /** Relative to the repository, forward slashes. */
  path: string
  /** The passage of the file that has the words, and its line that has one. */
  startLine: number
  endLine: number
  line: number
  /** What the passage defines. */
  symbols: string[]
  /** How many of the query's words are in the passage. */
  matched: number
  /** A few lines around `line`, with credentials masked; null when the repository's files are not on the disk now. */
  text: string | null
}

export interface CodeReadingSearched {
  repositoryId: string
  repository: string
  /** `reading`: nobody opened it before, so it is being read for the first time now (or waits for that). */
  state: 'searched' | 'reading' | 'not_searched'
  /** The session has its files in its folder now: a main repository, or one it opened. */
  open: boolean
  /** The default branch's commit its index was made of, and when; null when the runner does not know. */
  commit: string | null
  indexedAt: number | null
  /** Files in the index, and whether there was no room for all of the repository's. */
  files: number | null
  partly: boolean
  /** With `not_searched`. */
  error?: { code: CodeReadingSearchErrorCode; message: string }
}

export interface CodeReadingSearchResult {
  /** The query's words that are looked for (0: it has none that can be found). */
  words: number
  /** Best first: those with the most of the words. */
  hits: CodeReadingSearchHit[]
  /** Each repository asked for that the runner knows. */
  repositories: CodeReadingSearched[]
}

const ID = /^[A-Za-z0-9-]{1,100}$/
/** `chat:<uuid>` or `job:<uuid>`. */
export const CODE_READING_SESSION_RE = /^(?:chat|job):[0-9a-f-]{8,64}$/

/** Checks a `codeReading:open` request; throws a `TypeError` for anything else. */
export function checkCodeReadingOpenRequest(raw: unknown): CodeReadingOpenRequest {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  if (typeof r.repositoryId !== 'string' || !ID.test(r.repositoryId)) throw new TypeError('repositoryId is not a repository id')
  if (typeof r.session !== 'string' || !CODE_READING_SESSION_RE.test(r.session)) throw new TypeError('session is not a chat or a job')
  return { repositoryId: r.repositoryId, session: r.session }
}

/** Checks a `codeReading:again` request; throws a `TypeError` for anything else. */
export function checkCodeReadingAgainRequest(raw: unknown): CodeReadingAgainRequest {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  if (typeof r.repositoryId !== 'string' || !ID.test(r.repositoryId)) throw new TypeError('repositoryId is not a repository id')
  return { repositoryId: r.repositoryId }
}

/** Checks a `codeReading:search` request; throws a `TypeError` for anything else. */
export function checkCodeReadingSearchRequest(raw: unknown): Required<CodeReadingSearchRequest> {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  if (typeof r.query !== 'string' || !r.query.trim() || r.query.length > CODE_READING_LIMITS.searchQueryChars) throw new TypeError(`query is not 1 to ${CODE_READING_LIMITS.searchQueryChars} characters`)
  const ids = r.repositoryIds
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > CODE_READING_LIMITS.searchRepositories || !ids.every((id): id is string => typeof id === 'string' && ID.test(id))) {
    throw new TypeError(`repositoryIds is not 1 to ${CODE_READING_LIMITS.searchRepositories} repository ids`)
  }
  if (typeof r.session !== 'string' || !CODE_READING_SESSION_RE.test(r.session)) throw new TypeError('session is not a chat or a job')
  const waitMs = r.waitMs ?? CODE_READING_LIMITS.searchWaitMs
  if (typeof waitMs !== 'number' || !(waitMs >= 0 && waitMs <= CODE_READING_LIMITS.searchWaitMs)) throw new TypeError(`waitMs is not 0 to ${CODE_READING_LIMITS.searchWaitMs}`)
  return { query: r.query, repositoryIds: [...new Set(ids)], session: r.session, waitMs }
}
