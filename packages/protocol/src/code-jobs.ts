/**
 * The batch jobs of one repository with the data files that each reads and writes (DBR-6): platform-api's `code-index` service
 * asks the runner of the project's agent workspace, with the names that the imported plan runs, and the runner answers from
 * the repository's code graph and the names of its files.
 *
 * - `codeGraph:jobs` (workspaceId, `CodeJobsRequest`) → `CodeJobsAnswer`.
 *
 * As `codeGraph:uses` (code-uses.ts): names, files and lines, never source, and no graph is an answer too. The runner checks
 * the request first (`checkCodeJobsRequest`). Browser-safe: types and checks only.
 */
import { namesOf, record, repositoryOf } from './code-request'
import type { CodeSettingsAnswer } from './code-settings'

/** `names` to `allChars` of the request; `jobs`, `files` (that one job reads, and that it writes) and `programs` of the answer, `also` of one name. */
export const CODE_JOBS_LIMITS = { names: 5_000, nameChars: 200, allChars: 500_000, jobs: 5_000, files: 500, programs: 100, also: 5 } as const

export interface CodeJobsRequest {
  repository: string
  names: string[]
}

/** A job of JCL: a JOB card, or a member with steps and no card. */
export interface CodeBatchJob {
  name: string
  file: string
  line: number
  /** With what the procedures do that it runs, at the line of its own step. Temporary files and names with variables are left out. */
  reads: Array<{ file: string; line: number }>
  writes: Array<{ file: string; line: number }>
  /** The programs of its steps. `file` null: the code has none of this name. A procedure that is not there is `proc:NAME`. */
  programs: Array<{ name: string; file: string | null; line: number }>
}

export type CodeJobsAnswer =
  | {
    state: 'answered'
    graph: { commit: string | null; builtAt: number; files: number; newer: boolean }
    jobs: CodeBatchJob[]
    /** The program or script of each name of the request that is there. `also`: other files that fit the name as well, at most `also`. */
    found: Array<{ name: string; file: string; line: number; also?: string[] }>
    /** There are more jobs or files than are answered, or not every file's name was looked at. */
    cut: boolean
  }
  | Exclude<CodeSettingsAnswer, { state: 'answered' }>

/** Checks a `codeGraph:jobs` request. */
export function checkCodeJobsRequest(raw: unknown, repositories: readonly string[]): CodeJobsRequest {
  const request = record(raw)
  return { repository: repositoryOf(request.repository, repositories), names: namesOf(request.names, CODE_JOBS_LIMITS) }
}
