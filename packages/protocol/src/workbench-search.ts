/**
 * Search view protocol (E2-3, KR-11): find and replace across the files of a session's folder.
 *
 * The workspace server runs the bundled ripgrep in the folder. Replace runs there too: it
 * finds the matches again with ripgrep and checks each one against the file's current bytes
 * before writing, so a file that changed since the search is never patched at stale offsets.
 */

/** What to look for, and where. */
export interface WorkbenchSearchQuery {
  /** Folder to search: the session's working directory, or its session folder */
  root: string
  /**
   * Multi-root sessions (E2-10): every folder to search, `root` first. Omitted: `root` only.
   * Results are grouped by folder (each file says which in `root`).
   */
  roots?: string[]
  query: string
  /** Treat `query` as a regular expression (ripgrep's Rust syntax) */
  isRegex?: boolean
  matchCase?: boolean
  wholeWord?: boolean
  /** Comma-separated globs of files to include, relative to `root` (e.g. `src, *.ts`) */
  include?: string
  /** Comma-separated globs of files and folders to leave out */
  exclude?: string
  /** Most matches to return (default WORKBENCH_SEARCH_MAX_RESULTS) */
  maxResults?: number
  /** Most files to return (default WORKBENCH_SEARCH_MAX_FILES) */
  maxFiles?: number
  /**
   * Replacement text. When set, each match carries the text it would be replaced with
   * (`$1`, `${name}` expand capture groups in regex mode).
   */
  replacement?: string
}

export interface WorkbenchSearchMatch {
  /** 1-based line */
  line: number
  /** 1-based column in UTF-16 code units, as the editor counts them */
  column: number
  /** Length of the match in UTF-16 code units */
  length: number
  /** The matched text */
  text: string
  /** Text of the line before the match (trimmed on the left for long lines) */
  before: string
  /** Text of the line after the match (trimmed for long lines) */
  after: string
  /** What replace would put here (only when the query has a `replacement`) */
  replacement?: string
}

export interface WorkbenchSearchFileResult {
  /** Absolute path */
  path: string
  /** Path relative to the search root, with `/` separators */
  relativePath: string
  /** The searched folder the file is in (multi-root searches) */
  root?: string
  matches: WorkbenchSearchMatch[]
}

export interface WorkbenchSearchResult {
  files: WorkbenchSearchFileResult[]
  totalMatches: number
  /** A cap was reached, or the search ran out of time: there may be more matches */
  limitHit?: 'results' | 'files' | 'timeout'
  /** A newer search from the same window replaced this one */
  cancelled?: boolean
  /** The query could not run (e.g. an invalid regular expression) */
  error?: string
}

/** One match picked for replacement, as the search reported it. */
export interface WorkbenchReplaceTarget {
  path: string
  line: number
  column: number
  text: string
}

export interface WorkbenchReplaceRequest extends WorkbenchSearchQuery {
  replacement: string
  /** Replace only these matches. Each must still be at the same place with the same text. */
  matches?: WorkbenchReplaceTarget[]
  /** Replace every match in these files (absolute paths). Omit both to replace in every file found. */
  paths?: string[]
  /** Files with unsaved edits in the editor: never written, reported as skipped */
  skipPaths?: string[]
  /** Work out what would change without writing (the preview) */
  dryRun?: boolean
}

export interface WorkbenchReplaceLinePreview {
  line: number
  before: string
  after: string
}

export interface WorkbenchReplaceFileResult {
  path: string
  relativePath: string
  /** The folder the file is in (multi-root replaces) */
  root?: string
  replacements: number
  /** Changed lines (the first few per file), for the preview */
  lines: WorkbenchReplaceLinePreview[]
  /** More lines change than `lines` shows. A line with two results counts once. Older runners leave it out. */
  moreLines?: boolean
}

/** `characters`: the file's character set does not have a character of the replacement (`message` names the set) */
export type WorkbenchReplaceSkipReason = 'unsaved' | 'changed' | 'outsideRoot' | 'characters' | 'error'

export interface WorkbenchReplaceResult {
  files: WorkbenchReplaceFileResult[]
  totalReplacements: number
  /** Files left alone, and why */
  skipped: Array<{ path: string; reason: WorkbenchReplaceSkipReason; message?: string }>
  /** Picked matches that were no longer in the file as searched */
  staleMatches: number
  limitHit?: WorkbenchSearchResult['limitHit']
  error?: string
  dryRun?: boolean
}

export const WORKBENCH_SEARCH_MAX_RESULTS = 2000
export const WORKBENCH_SEARCH_MAX_FILES = 500
