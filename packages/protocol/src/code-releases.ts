/**
 * RPO-10 (#984): the code of a release beside the code the agent reads (its repositories' default branches). A project's
 * release names a branch, a tag or a commit of a repository; the workspace of the project's agent checks that commit out
 * into a folder of its own, read only, when a chat asks for it. platform-api's `specs-agent` service, the only caller
 * (the cloud table marks the channels `callers: 'platform'`), uses:
 *
 * - `codeRelease:open` (workspaceId, `CodeReleaseRequest`) → `CodeReleaseOpened`: starts checking a release out for a
 *   session, or joins a checkout that runs, and answers at once with how far it is;
 * - `codeRelease:status` (workspaceId, `{ session }`) → `CodeReleaseStatus`: what the workspace has of releases;
 * - `codeRelease:search` (workspaceId, `CodeReleaseSearchRequest`) → `CodeReleaseSearchResult`: the passages with the
 *   query's words in the index of a release that the session has open;
 * - `codeRelease:compare` (workspaceId, `CodeReleaseCompareRequest`) → `CodeReleaseCompareResult`: which files differ
 *   between two releases the session has open, or between one and the default branch, folder by folder when there are
 *   many, and how the files named differ.
 *
 * Browser-safe: types, names and checks only.
 */
import { CODE_READING_ERROR_MESSAGES, CODE_READING_LIMITS, CODE_READING_SESSION_RE, type CodeReadingErrorCode, type CodeReadingRepository, type CodeReadingSearchHit } from './code-reading'

/** The folder of the releases' code, below the workspace's. A search over the whole workspace does not enter it. */
export const CODE_RELEASES_FOLDER = '.releases'

export const CODE_RELEASE_LIMITS = {
  /** Releases one chat has open at once; the next one closes the one it used longest ago. */
  openPerSession: 4,
  /** Releases on the disk of a workspace; past it the one nobody reads that was used longest ago goes. */
  onDisk: 8,
  /** A release nobody asked about for this long goes, with its index and its code graph. */
  unusedMs: 7 * 24 * 60 * 60_000,
  /** Files a comparison lists; of a folder with more, its folders are listed instead. And files whose differences one call shows. */
  comparedFiles: 300,
  comparedPaths: 10,
  /** Characters of the differences of one file, and of all files of a call. */
  differenceChars: 16_000,
  differencesChars: 48_000,
} as const

export const CODE_RELEASE_REF_TYPES = ['branch', 'tag', 'commit'] as const
export type CodeReleaseRefType = (typeof CODE_RELEASE_REF_TYPES)[number]

/** What a release's code is: a branch's newest commit, a tag's, or a commit (7 to 64 hexadecimal digits). */
export interface CodeReleaseRef {
  type: CodeReleaseRefType
  name: string
}

/** `release_not_found`: the host has no such branch, tag or commit any more. */
export type CodeReleaseErrorCode = CodeReadingErrorCode | 'release_not_found'

export const CODE_RELEASE_ERROR_MESSAGES: Record<CodeReleaseErrorCode, string> = {
  ...CODE_READING_ERROR_MESSAGES,
  clone_timeout: 'Reading the release took too long and was stopped.',
  git_error: 'Git could not read the release.',
  release_not_found: 'The Git host does not have the branch, tag or commit of this release any more.',
  cache_full: 'The space for the code of releases is taken by releases that other chats read now.',
}

/** A release's code as the workspace has it; `repository` is `owner/repo`, `folder` its folder below the workspace's. */
export interface CodeReleaseReading extends Omit<CodeReadingRepository, 'error'> {
  ref: CodeReleaseRef
  folder: string
  error?: { code: CodeReleaseErrorCode; message: string }
}

export interface CodeReleaseRequest {
  repositoryId: string
  ref: CodeReleaseRef
  /** Who reads it: `chat:<id>` or `job:<id>`. */
  session: string
}

export interface CodeReleaseOpened {
  release: CodeReleaseReading
  /** The folder of the release that was closed for the session to make room, or null. */
  closed: string | null
}

export interface CodeReleaseStatus {
  releases: CodeReleaseReading[]
}

export interface CodeReleaseSearchRequest extends CodeReleaseRequest {
  query: string
}

export interface CodeReleaseSearchResult {
  /** `not_open`: the session does not have it open; `no_index`: its index could not be made. */
  state: 'searched' | 'not_open' | 'no_index'
  hits: CodeReadingSearchHit[]
  commit: string | null
  /** Files in the index, and whether there was no room for all of the release's. */
  files: number | null
  partly: boolean
}

export interface CodeReleaseCompareRequest {
  repositoryId: string
  from: CodeReleaseRef
  /** Null: the commit of the default branch that the workspace reads now. */
  to: CodeReleaseRef | null
  /** `from` is, or was, the default branch itself: with `to` null it can only be older than that is now. */
  ofDefault?: boolean
  session: string
  /** Only what is below this folder. */
  area?: string
  /** Files whose differences are wanted, by their path in either of the two. */
  paths?: string[]
}

export type CodeReleaseChange = 'added' | 'removed' | 'changed' | 'renamed'

export interface CodeReleaseChangedFile {
  path: string
  change: CodeReleaseChange
  /** With `renamed`: its path in `from`. */
  was?: string
  /** Lines that came and went; null for a file that is no text. */
  added: number | null
  removed: number | null
}

/** A folder below which files differ, and how many did what. */
export type CodeReleaseArea = { folder: string; files: number } & Record<CodeReleaseChange, number>

export interface CodeReleaseCompareResult {
  /**
   * `not_open`: the session does not have one of the two open; `behind`: with `to` null and `ofDefault`, the clone
   * has an older default branch than `from`, so it is not the code of today; `failed`: Git could not compare them.
   */
  state: 'compared' | 'not_open' | 'behind' | 'failed'
  from: string | null
  to: string | null
  /** The files of the area that differ; with more than `comparedFiles`, those directly in it, and `areas` has the others. */
  files: CodeReleaseChangedFile[]
  areas: CodeReleaseArea[]
  /** The whole area. */
  total: CodeReleaseArea
  /** Files that differ and are hidden from the agent: they are only counted. */
  hidden: number
  /** Of `paths`, those that differ: each line with its number in `from` or in `to`, credentials masked. */
  differences: Array<{ path: string; text: string; cut: boolean }>
}

const ID = /^[A-Za-z0-9-]{1,100}$/
const REF_MAX = 255
const COMMIT = /^[0-9a-f]{7,64}$/

/** Why `name` cannot be a branch or a tag (`git check-ref-format`'s rules, without a process), or null. */
function refNameProblem(name: string): string | null {
  if (name.length === 0 || name.length > REF_MAX) return `is not 1 to ${REF_MAX} characters`
  if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(name) || name.includes('..') || name.includes('@{') || name.includes('//')) return 'has characters that no branch or tag has'
  if (/^[-/.]|[/.]$|\.lock(?:\/|$)|\/\./.test(name) || name === '@') return 'is no name of a branch or tag'
  return null
}

/** Whether `ref` can be a branch, a tag or a commit. */
export function isCodeReleaseRef(ref: unknown): ref is CodeReleaseRef {
  const r = ref && typeof ref === 'object' ? (ref as Partial<Record<keyof CodeReleaseRef, unknown>>) : {}
  if (typeof r.name !== 'string' || !(CODE_RELEASE_REF_TYPES as readonly unknown[]).includes(r.type)) return false
  return r.type === 'commit' ? COMMIT.test(r.name) : refNameProblem(r.name) === null
}

/** 32 bits of a text as 8 hexadecimal digits (FNV-1a): tells two names apart whose letters became the same. */
function shortHash(text: string): string {
  let h = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) h = Math.imul(h ^ byte, 0x01000193) >>> 0
  return h.toString(16).padStart(8, '0')
}

/**
 * What follows `@` in the name of a release's folder: the tag itself (`v5.0.3`) where it is a plain name, a commit's
 * first 12 digits, and for anything else its letters with a hash of the whole (`release-5-1c2d3e4f`).
 */
export function codeReleaseSuffix(ref: CodeReleaseRef): string {
  if (ref.type === 'commit') return ref.name.slice(0, 12)
  const plain = ref.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40)
  return ref.type === 'tag' && plain === ref.name ? plain : `${plain || 'release'}-${shortHash(`${ref.type}:${ref.name}`)}`
}

/** The name of a repository at a release, as folders, code links and searches have it: `acme/shop@v5.0.3`. */
export const codeReleaseName = (repository: string, ref: CodeReleaseRef): string => `${repository}@${codeReleaseSuffix(ref)}`

function checkRequest(r: Record<string, unknown>): CodeReleaseRequest {
  if (typeof r.repositoryId !== 'string' || !ID.test(r.repositoryId)) throw new TypeError('repositoryId is not a repository id')
  if (!isCodeReleaseRef(r.ref)) throw new TypeError('ref is not a branch, a tag or a commit')
  if (typeof r.session !== 'string' || !CODE_READING_SESSION_RE.test(r.session)) throw new TypeError('session is not a chat or a job')
  return { repositoryId: r.repositoryId, ref: { type: r.ref.type, name: r.ref.name }, session: r.session }
}

const fields = (raw: unknown) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {})

/** Checks a `codeRelease:open` request; throws a `TypeError` for anything else. */
export const checkCodeReleaseRequest = (raw: unknown): CodeReleaseRequest => checkRequest(fields(raw))

/** Checks a `codeRelease:search` request; throws a `TypeError` for anything else. */
export function checkCodeReleaseSearchRequest(raw: unknown): CodeReleaseSearchRequest {
  const r = fields(raw)
  if (typeof r.query !== 'string' || !r.query.trim() || r.query.length > CODE_READING_LIMITS.searchQueryChars) throw new TypeError(`query is not 1 to ${CODE_READING_LIMITS.searchQueryChars} characters`)
  return { ...checkRequest(r), query: r.query }
}

/** Checks a `codeRelease:compare` request; throws a `TypeError` for anything else. */
export function checkCodeReleaseCompareRequest(raw: unknown): Required<CodeReleaseCompareRequest> {
  const r = fields(raw)
  const { repositoryId, ref: from, session } = checkRequest({ ...r, ref: r.from })
  if (r.to !== null && !isCodeReleaseRef(r.to)) throw new TypeError('to is not a branch, a tag, a commit or null')
  const paths = r.paths ?? []
  if (!Array.isArray(paths) || paths.length > CODE_RELEASE_LIMITS.comparedPaths || !paths.every((p): p is string => typeof p === 'string' && isRepositoryPath(p))) {
    throw new TypeError(`paths is not up to ${CODE_RELEASE_LIMITS.comparedPaths} paths of files`)
  }
  const area = typeof r.area === 'string' ? r.area.replace(/\/+$/, '') : (r.area ?? '')
  if (typeof area !== 'string' || (area !== '' && !isRepositoryPath(area))) throw new TypeError('area is not a folder')
  return { repositoryId, from, to: r.to && { type: r.to.type, name: r.to.name }, ofDefault: r.ofDefault === true, session, area, paths: [...new Set(paths)] }
}

/** A path below a repository's root, as Git writes it. */
const isRepositoryPath = (path: string) => path.length > 0 && path.length <= 1_024 && !/[\u0000-\u001f\u007f\\]/.test(path) && !path.startsWith('/') && !path.split('/').some(part => part === '' || part === '.' || part === '..')
