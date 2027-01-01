/**
 * What a change reaches in one repository, for the impact report of a spec (IMP-1): platform-api's `code-index` service
 * asks the runner of the project's agent workspace once for everything the change starts from there, and the runner
 * answers from the repository's code graph.
 *
 * - `codeGraph:reach` (workspaceId, `CodeReachRequest`) → `CodeReachAnswer`.
 *
 * As `codeGraph:uses` (code-uses.ts): names, files and lines, never source, and no graph is an answer too. The runner
 * checks the request first (`checkCodeReachRequest`). Browser-safe: types and checks only.
 */
import { CodeIndexRequestError, line, record, repositoryOf, wholeNumber } from './code-request'
import { CODE_USES_LIMITS, type CodeUse, type CodeUsesFailure, type CodeUsesThing } from './code-uses'

export const CODE_REACH_LIMITS = {
  /** What one question starts from. */
  maxStarts: 200,
  fileChars: 1_024,
  /** The names of one package (SCN-3). */
  importNames: 10,
  routineChars: 200,
  /** Code and tests this many steps away are answered. */
  nearSteps: 3,
  /** Routes and jobs are looked for this far: they are at the end of the chain. */
  maxSteps: 5,
  /** Entries of a group that are answered; `total` counts them all. */
  entries: 200,
  /** Places of code that are answered, nearest first. */
  maxPlaces: 5_000,
} as const

/**
 * Where a change starts: a name of the code, some lines of a file (with the routine they are said to be in), or a file. SCN-3: or a package from outside, by the
 * names that it is imported with (`inside`: what stands between it and a part of it). Of a package, `things` are the lines that load it, `direct` counts the
 * files that do and are no tests, and nothing is followed from there. A runner of before refuses such a start (`invalid_argument`).
 */
export type CodeReachStart = { imports: string[]; inside?: string } | { symbol: string; column?: string; match?: string } | { file: string; from?: number; to?: number; routine?: string }

export interface CodeReachRequest {
  repository: string
  starts: CodeReachStart[]
}

/** A thing a start stands for, with its last line. */
export type CodeReachThing = CodeUsesThing & { end: number | null }

export const CODE_REACH_RISKS = ['unknown', 'low', 'medium', 'high', 'critical'] as const
export type CodeReachRisk = (typeof CODE_REACH_RISKS)[number]

export interface CodeReachStartAnswer {
  /** `choose`: several things have the name. `not_found`: the graph has no such name or file. `late`: the time was over. */
  state: 'found' | 'choose' | 'not_found' | 'late'
  /** At most 20 of `thingsTotal`. */
  things: CodeReachThing[]
  thingsTotal: number
  /** The column of the table, or the field of the class, that the start is. */
  column: { name: string; without: number; cut: boolean } | null
  matches: CodeUsesThing[]
  matchesTotal: number
  /** How many pieces of code use it: themselves, and also through others. */
  direct: number
  total: number
  /** Pieces of test code that reach it, at most `nearSteps` away (IMP-2); an older runner does not say. */
  tests?: number
  /** The engine's level for a change to it. */
  risk: CodeReachRisk
  more: boolean
}

/** One piece of code the change reaches, by the shortest way to it. */
export interface CodeReached extends CodeUse {
  /** The first and last line of its code (`line` is where it uses the thing); one line for code outside of any routine. */
  start: number
  end: number
  /** A digest of its own lines without spaces: the same one means the same code. */
  print: string
  /** The first ten of the request's starts it uses, by their place in it. */
  from: number[]
}

/** `routes` and `jobs` are where the system is entered; `tests` is any code in a file of tests; the rest is `code`. */
export const CODE_REACH_GROUPS = ['code', 'routes', 'jobs', 'tests'] as const
export type CodeReachGroup = (typeof CODE_REACH_GROUPS)[number]

export type CodeReachAnswer =
  | {
    state: 'answered'
    graph: { commit: string | null; builtAt: number; files: number; newer: boolean }
    /** One for each start of the request, in its order. */
    starts: CodeReachStartAnswer[]
    groups: Record<CodeReachGroup, { total: number; entries: CodeReached[] }>
    /** Where all of it is, tests left out, nearest first. */
    places: Array<{ file: string; start: number; end: number; steps: number }>
    /** There is more than was found, or answered as places. */
    more: boolean
  }
  | { state: 'building'; phase: 'waiting' | 'starting' | 'scanning' | 'parsing' | 'resolving' | 'linking' | 'finishing'; current: number; total: number }
  | { state: 'failed'; code: CodeUsesFailure }
  | { state: 'error'; code: 'timeout' | 'engine_error' }

/** Checks a `codeGraph:reach` request. */
export function checkCodeReachRequest(raw: unknown, repositories: readonly string[]): CodeReachRequest {
  const input = record(raw)
  const repository = repositoryOf(input.repository, repositories)
  const L = CODE_REACH_LIMITS
  if (!Array.isArray(input.starts) || input.starts.length === 0 || input.starts.length > L.maxStarts) {
    throw new CodeIndexRequestError('invalid_argument', `starts must have 1 to ${L.maxStarts} entries.`)
  }
  const given = <T extends object>(values: T) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T
  const starts = input.starts.map((one: unknown): CodeReachStart => {
    const start = record(one)
    if (start.imports !== undefined) {
      if (!Array.isArray(start.imports) || start.imports.length === 0 || start.imports.length > L.importNames) throw new CodeIndexRequestError('invalid_argument', `imports must have 1 to ${L.importNames} names.`)
      return given({ imports: start.imports.map((name: unknown) => line(name ?? '', 'imports', CODE_USES_LIMITS.symbolChars)!), inside: line(start.inside, 'inside', 4) })
    }
    const file = line(start.file, 'file', L.fileChars)
    if (file !== undefined) {
      const from = start.from === undefined ? undefined : wholeNumber(start.from, 'from', 1, 100_000_000, 1)
      const to = start.to === undefined ? undefined : wholeNumber(start.to, 'to', from ?? 1, 100_000_000, 1)
      return given({ file, from, to, routine: line(start.routine, 'routine', L.routineChars) })
    }
    const symbol = line(start.symbol, 'symbol', CODE_USES_LIMITS.symbolChars)
    if (symbol === undefined) throw new CodeIndexRequestError('invalid_argument', 'A start needs symbol or file.')
    return given({ symbol, column: line(start.column, 'column', CODE_USES_LIMITS.columnChars), match: line(start.match, 'match', CODE_USES_LIMITS.matchChars) })
  })
  return { repository, starts }
}
