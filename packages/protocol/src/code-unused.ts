/**
 * Code of one repository that is probably never used (DBR-8): platform-api's `code-index` service asks the runner of the
 * project's agent workspace, and the runner answers from the repository's code graph and its files.
 *
 * - `codeGraph:unused` (workspaceId, `CodeUnusedRequest`) → `CodeUnusedAnswer`.
 *
 * As `codeGraph:uses` (code-uses.ts): names, files and lines, never source, and no graph is an answer too. The runner checks
 * the request first (`checkCodeUnusedRequest`). Browser-safe: types and checks only.
 *
 * A look takes seconds for a small repository and a minute for one of 6,000 files. The runner does not keep the caller waiting
 * for that: it answers `building` with the phase `looking`, goes on, and has the answer for whoever asks again.
 */
import { record, repositoryOf } from './code-request'
import type { CodeSettingsAnswer } from './code-settings'

export interface CodeUnusedRequest {
  repository: string
  /**
   * SCN-5: the caller looks at each piece afterwards, so what is less sure is listed too: pieces of a file that nothing but a name
   * keeps, and what only tests use in every language. A runner of before leaves this out of account.
   */
  forReview?: true
}

/**
 * Why nothing seems to use it: nothing names it (`nothing_uses`), it is open to other code and none here takes it
 * (`open_unused`), only code of this list uses it (`only_unused`, `by`), only tests do (`only_tests`), nothing reaches its
 * file (`file_alone`), or it handles a message that nothing sends (`never_sent`).
 */
export const CODE_UNUSED_REASONS = ['nothing_uses', 'open_unused', 'only_unused', 'only_tests', 'file_alone', 'never_sent'] as const
export type CodeUnusedReason = (typeof CODE_UNUSED_REASONS)[number]

export interface CodeUnusedThing {
  name: string
  what: string
  /** What a list of calls would have it under; null: in none. */
  sort: 'route' | 'program' | 'routine' | null
  file: string
  line: number
  /** The package or class around it. */
  in: string | null
}

export type CodeUnusedAnswer =
  | {
    state: 'answered'
    graph: { commit: string | null; builtAt: number; files: number; newer: boolean }
    /** By folder, at most 2,000. `whole`: everything in its file is on this list. */
    found: Array<CodeUnusedThing & { lines: number; why: CodeUnusedReason; by: string | null; whole: boolean }>
    foundTotal: number
    /**
     * What no code calls, but whose name stands somewhere, such as in a table's data: not claimed. At most 100; `at` has nulls for a file that is not named.
     * `at.name`: the name that stands there, when it is not the thing's own, such as a routine that a listed file declares (#1293).
     */
    named: Array<CodeUnusedThing & { at: { file: string | null; line: number | null; name?: string } }>
    namedTotal: number
    /**
     * Routes, jobs, programs and routines that are not claimed, which a list of calls can name; at most 3,000. `used`: something in
     * the code uses it, or its name stands somewhere; `runs`: the handler of a route; `service`: the folder of the service that a
     * route is of (`''`: the root), null where none is known. A runner of before sends none.
     */
    startable: Array<CodeUnusedThing & { used: boolean; runs: { name: string; file: string; line: number } | null; service?: string | null }>
    startableTotal: number
    /** Files that were looked at. */
    files: number
    /** Not everything was looked at, or the lists have more. */
    cut: boolean
  }
  | { state: 'building'; phase: 'looking'; current: 0; total: 0 }
  | Exclude<CodeSettingsAnswer, { state: 'answered' }>

/** Checks a `codeGraph:unused` request. */
export function checkCodeUnusedRequest(raw: unknown, repositories: readonly string[]): CodeUnusedRequest {
  const request = record(raw)
  return { repository: repositoryOf(request.repository, repositories), ...(request.forReview === true ? { forReview: true } : {}) }
}
