/**
 * What uses a piece of code or data, for the Uses page of a Specs project (DBR-4): platform-api's `code-index` service
 * asks the runner of the project's agent workspace, which answers from the code graph of one connected repository.
 *
 * - `codeGraph:uses` (workspaceId, `CodeUsesRequest`) → `CodeUsesAnswer`.
 *
 * An answer holds names, files and lines, never source. No graph is an answer too (`building`, `failed`), as for the
 * agent's tools. The runner checks the request first (`checkCodeUsesRequest`). Browser-safe: types and checks only.
 */
import { CodeIndexRequestError, record, repositoryOf, wholeNumber } from './code-request'

export const CODE_USES_LIMITS = {
  /** The name asked about. */
  symbolChars: 300,
  /** `match`: a file's path and a line, or a name the repository does not declare. */
  matchChars: 1_200,
  columnChars: 128,
  /** How many steps away a use may be: 1 is code that names the thing itself. */
  maxSteps: 5,
  defaultSteps: 3,
  /** Uses of one answer. */
  pageSize: 200,
  /** Uses that are found of one thing; `more` says when there are others. */
  maxUses: 5_000,
  /** Things of one name that are listed. */
  maxMatches: 50,
} as const

/** How code uses a thing, in the order they are listed: what changes it comes first. `uses` is any other mention. */
export const CODE_USE_KINDS = ['writes', 'reads', 'calls', 'runs', 'uses'] as const
export type CodeUseKind = (typeof CODE_USE_KINDS)[number]

export interface CodeUsesRequest {
  repository: string
  symbol: string
  /** One of an answer's `matches`, where several things have the name. */
  match?: string
  /** Only code whose own lines hold this word: a table's column, found by name. */
  column?: string
  steps?: number
  /** With uses in tests (default true). */
  tests?: boolean
  /** Only uses of this kind. */
  kind?: CodeUseKind
  offset?: number
  limit?: number
}

/** A thing that a name names. */
export interface CodeUsesThing {
  /** What to send back as `match`. */
  match: string
  name: string
  /** What it is: `table`, `procedure`, `class`, `step`, …, or `undeclared` for one no file of the repository declares. */
  what: string
  file: string | null
  line: number | null
  /** The package, class or program it is a part of. */
  in: string | null
  /** In how many places the repository declares it. */
  places: number
  /** How many pieces of code name it directly; only where one of several is chosen. */
  uses?: number
}

/** One piece of code and how it uses the thing. */
export interface CodeUse {
  name: string
  what: string
  file: string
  line: number
  how: CodeUseKind
  /** 1: it names the thing itself; 2: it uses such code; and so on. */
  steps: number
  /** From two steps on, what it uses on the way. */
  through: string | null
  in: string | null
  test: boolean
}

/** Why there is no graph to ask: the reasons a build ends with, and `off` (a person switched it off in the workspace). */
export type CodeUsesFailure = 'memory' | 'too_large' | 'no_memory' | 'interrupted' | 'timeout' | 'disk_full' | 'not_writable' | 'unsafe_folder' | 'folder_in_use'
  | 'engine_error' | 'not_available' | 'off'

export type CodeUsesAnswer =
  | {
    state: 'answered'
    graph: {
      /** The commit the graph is of; null when the runner does not know it. */
      commit: string | null
      builtAt: number
      files: number
      /** The repository's code on the runner is newer than the graph. */
      newer: boolean
    }
    name: string
    /** What the uses are of; null while one of `matches` has to be chosen, and when nothing has the name. */
    target: CodeUsesThing | null
    /** For a column: how many pieces of code use the table without naming it, and whether not every file was read. */
    column: { name: string; without: number; cut: boolean } | null
    matches: CodeUsesThing[]
    matchesTotal: number
    /** Things with a name like it, when nothing has the name. */
    similar: CodeUsesThing[]
    uses: CodeUse[]
    /** Of all uses that `tests` and `kind` leave. */
    total: number
    /** By kind, of all uses that `tests` leaves. */
    counts: Record<CodeUseKind, number>
    /** Uses in tests, whether they are left out or not. */
    inTests: number
    /** There are more than `maxUses`: the counts are of the nearest ones. */
    more: boolean
  }
  | { state: 'building'; phase: 'waiting' | 'starting' | 'scanning' | 'parsing' | 'resolving' | 'linking' | 'finishing'; current: number; total: number }
  | { state: 'failed'; code: CodeUsesFailure }
  | { state: 'error'; code: 'timeout' | 'engine_error' }

/** A text of a request: one line, at most `max` characters; undefined when absent. */
function line(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined) return undefined
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CodeIndexRequestError('invalid_argument', `${name} must be one line of 1 to ${max} characters.`)
  }
  return value.trim()
}

/** Checks a `codeGraph:uses` request and fills in the defaults. */
export function checkCodeUsesRequest(raw: unknown, repositories: readonly string[]): CodeUsesRequest & Required<Pick<CodeUsesRequest, 'steps' | 'tests' | 'offset' | 'limit'>> {
  const input = record(raw)
  const repository = repositoryOf(input.repository, repositories)
  const symbol = line(input.symbol, 'symbol', CODE_USES_LIMITS.symbolChars)
  if (symbol === undefined) throw new CodeIndexRequestError('invalid_argument', 'symbol is needed.')
  const match = line(input.match, 'match', CODE_USES_LIMITS.matchChars)
  const column = line(input.column, 'column', CODE_USES_LIMITS.columnChars)
  if (input.tests !== undefined && typeof input.tests !== 'boolean') throw new CodeIndexRequestError('invalid_argument', 'tests must be true or false.')
  const kind = input.kind as CodeUseKind | undefined
  if (kind !== undefined && !CODE_USE_KINDS.includes(kind)) throw new CodeIndexRequestError('invalid_argument', `kind must be one of ${CODE_USE_KINDS.join(', ')}.`)
  return {
    repository,
    symbol,
    ...(match !== undefined ? { match } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(kind !== undefined ? { kind } : {}),
    tests: input.tests ?? true,
    steps: wholeNumber(input.steps, 'steps', 1, CODE_USES_LIMITS.maxSteps, CODE_USES_LIMITS.defaultSteps),
    offset: wholeNumber(input.offset, 'offset', 0, CODE_USES_LIMITS.maxUses, 0),
    limit: wholeNumber(input.limit, 'limit', 1, CODE_USES_LIMITS.pageSize, CODE_USES_LIMITS.pageSize),
  }
}
