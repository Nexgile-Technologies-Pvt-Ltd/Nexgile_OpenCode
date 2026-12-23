/**
 * Tables of one repository that look like settings, such as limits and rates (DBR-2): platform-api's `code-index` service
 * asks the runner of the project's agent workspace, and the runner answers from the repository's code graph.
 *
 * - `codeGraph:settingTables` (workspaceId, `CodeSettingsRequest`) → `CodeSettingsAnswer`.
 *
 * As `codeGraph:uses` (code-uses.ts): names, files and lines, never source or a value, and no graph is an answer too. The
 * runner checks the request first (`checkCodeSettingsRequest`). Browser-safe: types and checks only.
 */
import { record, repositoryOf } from './code-request'
import type { CodeUsesFailure } from './code-uses'

export interface CodeSettingsRequest {
  repository: string
}

/**
 * Why a table looks like settings: code reads it and none writes it (`never_written`), its name says so (`name`), or its
 * columns do (`columns`: a key and a value, or a limit or a rate with the day from which it holds).
 */
export const CODE_SETTING_REASONS = ['never_written', 'name', 'columns'] as const
export type CodeSettingReason = (typeof CODE_SETTING_REASONS)[number]

export interface CodeSettingTable {
  name: string
  why: CodeSettingReason[]
  /** Where a script creates it; null when none does. */
  file: string | null
  line: number | null
  /** As far as the script names them. */
  columns: string[]
  /** Pieces of code that read it, tests left out, and the first three of them. */
  readers: number
  readBy: Array<{ name: string; file: string; line: number }>
}

export type CodeSettingsAnswer =
  | {
    state: 'answered'
    graph: { commit: string | null; builtAt: number; files: number; newer: boolean }
    /** Tables that the repository creates or its code names. */
    tables: number
    /** The likeliest first, at most 50; `more` says how many others there are. */
    candidates: CodeSettingTable[]
    more: number
  }
  | { state: 'building'; phase: 'waiting' | 'starting' | 'scanning' | 'parsing' | 'resolving' | 'linking' | 'finishing'; current: number; total: number }
  | { state: 'failed'; code: CodeUsesFailure }
  | { state: 'error'; code: 'timeout' | 'engine_error' }

/** Checks a `codeGraph:settingTables` request. */
export function checkCodeSettingsRequest(raw: unknown, repositories: readonly string[]): CodeSettingsRequest {
  return { repository: repositoryOf(record(raw).repository, repositories) }
}
