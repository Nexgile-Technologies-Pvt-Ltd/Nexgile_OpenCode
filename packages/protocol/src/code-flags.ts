/**
 * Where the code of one repository reads feature flags (DBR-5): platform-api's `code-index` service asks the runner of the
 * project's agent workspace, with the names of the flags that a person imported, and the runner answers from the
 * repository's code graph and its files.
 *
 * - `codeGraph:flagReads` (workspaceId, `CodeFlagsRequest`) → `CodeFlagsAnswer`.
 *
 * As `codeGraph:uses` (code-uses.ts): names, files and lines, never source, and no graph is an answer too. The runner checks
 * the request first (`checkCodeFlagsRequest`). Browser-safe: types and checks only.
 */
import { namesOf, record, repositoryOf } from './code-request'
import type { CodeSettingsAnswer } from './code-settings'

/** The names of one request: more flags than this are none that people keep in their heads, and the request stays a line. */
export const CODE_FLAGS_LIMITS = { names: 2_000, nameChars: 200, allChars: 200_000 } as const

export interface CodeFlagsRequest {
  repository: string
  names: string[]
}

export interface CodeFlagPlace {
  /** The function around it, or the file. */
  name: string
  file: string
  line: number
}

export type CodeFlagsAnswer =
  | {
    state: 'answered'
    graph: { commit: string | null; builtAt: number; files: number; newer: boolean }
    /** One for each name of the request, in its order. */
    flags: Array<{
      name: string
      /** Places that read it, tests left out, and the first 20; `through`: the wrapper function or the constant it is read by. */
      reads: number
      at: Array<CodeFlagPlace & { through: string | null }>
      tests: number
      /** Where a constant or a file that is no code has the name. */
      elsewhere: CodeFlagPlace | null
      /** Reads with a name put together from parts that this one fits. */
      perhaps: number
    }>
    /** Names that the code asks for in the same way and the request does not have, at most 100. */
    unknown: Array<{ name: string; reads: number; at: CodeFlagPlace[] }>
    unknownTotal: number
    /** Reads with a name that is made while the code runs, at most 100. `pattern`: its fixed parts (`pricing-…`), null without any. */
    unresolved: Array<CodeFlagPlace & { pattern: string | null }>
    unresolvedTotal: number
    /** The functions that are asked for the flags. */
    readers: string[]
    /** Not every file was looked through. */
    cut: boolean
  }
  | Exclude<CodeSettingsAnswer, { state: 'answered' }>

/** Checks a `codeGraph:flagReads` request. */
export function checkCodeFlagsRequest(raw: unknown, repositories: readonly string[]): CodeFlagsRequest {
  const request = record(raw)
  return { repository: repositoryOf(request.repository, repositories), names: namesOf(request.names, CODE_FLAGS_LIMITS) }
}
