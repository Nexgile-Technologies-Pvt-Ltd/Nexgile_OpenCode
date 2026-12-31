/**
 * The code index of a repository as files that platform-api keeps (WIS-1, docs/cloud/code-index-on-the-platform.md): one
 * for the search by words and by names (`index`), one for who uses something (`graph`). A runner makes them of the index
 * and the graph that it has anyway; platform-api's `code-index` service, the only caller, takes them in pieces:
 *
 * - `codebaseIndex:pack` (workspaceId, `CodePackRequest`) → `CodePackAnswer`, at once. The first call with an `ask` begins
 *   the work, the next ones with the same `ask` say how far it is. A runner that was started again knows no `ask` and
 *   begins anew;
 * - `codebaseIndex:packRead` (workspaceId, `CodePackReadRequest`) → `CodePackPiece`.
 *
 * Browser-safe: types and checks only.
 */
import { CODE_INDEX_COMMIT_RE } from './code-index'
import { CodeIndexRequestError, record, wholeNumber } from './code-request'

export const CODE_PACK_KINDS = ['index', 'graph'] as const
export type CodePackKind = (typeof CODE_PACK_KINDS)[number]

export const CODE_PACK_LIMITS = {
  /** The most bytes of one piece: in Base64 it is a third longer, and a message has at most 16 MB. */
  pieceBytes: 4 * 1024 * 1024,
  /** A file that nobody read from for this long is deleted. */
  keptMs: 30 * 60_000,
} as const

export interface CodePackRequest {
  /** platform-api's id of it: the workspace checks it out, or opens it on demand. */
  repositoryId: string
  kind: CodePackKind
  /** The commit of the default branch that it should be of; without one, its newest. */
  commit?: string
  /** An id of the asker's own for this one try. */
  ask: string
}

export const CODE_PACK_ERRORS = [
  'unknown_repository',
  /** The repository could not be cloned, fetched or checked out. */
  'fetch_failed',
  'auth_failed',
  'not_found',
  /** Its clone is larger than what the machine keeps. */
  'too_large',
  /** Nothing was pushed to it yet. */
  'empty',
  /** The commit is not on the default branch (any more). */
  'commit_not_found',
  'index_failed',
  'low_disk',
  'memory',
  /** With `graph`: this runner makes none, or it is switched off. */
  'not_available',
] as const
export type CodePackError = (typeof CODE_PACK_ERRORS)[number]

export type CodePackAnswer =
  | { state: 'making'; step: 'cloning' | 'indexing' | 'writing' }
  | {
    state: 'ready'
    /** What the file is of: the commit asked for, or a newer one. */
    commit: string
    bytes: number
    sha256: string
    /** The files that are in it, and that the repository has. */
    files: number
    filesTotal: number
    /** `INDEX_FORMAT_VERSION`, or the version of the graph's file. */
    version: number
  }
  | { state: 'failed'; code: CodePackError }

export interface CodePackReadRequest {
  repositoryId: string
  kind: CodePackKind
  /** The `sha256` that `codebaseIndex:pack` answered: never a piece of another file. */
  sha256: string
  from: number
  length: number
}

/** `data` is null when that file is not there any more: it is asked for again. */
export interface CodePackPiece {
  /** Base64. */
  data: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ASK_RE = /^[A-Za-z0-9_-]{8,64}$/

function kindOf(value: unknown): CodePackKind {
  if (!CODE_PACK_KINDS.includes(value as CodePackKind)) throw new CodeIndexRequestError('invalid_argument', `kind must be one of ${CODE_PACK_KINDS.join(', ')}.`)
  return value as CodePackKind
}

function repositoryIdOf(value: unknown): string {
  const id = typeof value === 'string' ? value.toLowerCase() : ''
  if (!UUID_RE.test(id)) throw new CodeIndexRequestError('invalid_argument', 'repositoryId must be a UUID.')
  return id
}

export function checkCodePackRequest(raw: unknown): CodePackRequest {
  const input = record(raw)
  const request: CodePackRequest = { repositoryId: repositoryIdOf(input.repositoryId), kind: kindOf(input.kind), ask: '' }
  if (typeof input.ask !== 'string' || !ASK_RE.test(input.ask)) throw new CodeIndexRequestError('invalid_argument', 'ask must be 8 to 64 letters, digits, - or _.')
  request.ask = input.ask
  if (input.commit !== undefined) {
    if (typeof input.commit !== 'string' || !CODE_INDEX_COMMIT_RE.test(input.commit)) throw new CodeIndexRequestError('invalid_commit', 'commit must be a full commit id of 40 or 64 lower-case hex characters.')
    request.commit = input.commit
  }
  return request
}

export function checkCodePackReadRequest(raw: unknown): CodePackReadRequest {
  const input = record(raw)
  if (typeof input.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.sha256)) throw new CodeIndexRequestError('invalid_argument', 'sha256 must be 64 lower-case hex characters.')
  return {
    repositoryId: repositoryIdOf(input.repositoryId),
    kind: kindOf(input.kind),
    sha256: input.sha256,
    from: wholeNumber(input.from ?? null, 'from', 0, Number.MAX_SAFE_INTEGER, 0),
    length: wholeNumber(input.length ?? null, 'length', 1, CODE_PACK_LIMITS.pieceBytes, 0),
  }
}
