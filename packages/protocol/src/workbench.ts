/**
 * Workbench (code editor) protocol types.
 *
 * The workbench is the IDE surface beside the chat: an editor with tabs and split
 * view (E2-1), and later explorer, search, source control and terminal views. Files
 * are read and written through the workspace server so the editor sees exactly the
 * files the agent works on (the session's working directory).
 */

/** Result of reading a file for the editor. */
export interface WorkbenchTextFile {
  /** Absolute path that was read (symlinks resolved) */
  path: string
  /** The text; empty when `binary` or `tooLarge` */
  content: string
  /** Modification time, used to detect changes made on disk (by the agent or other tools) */
  mtimeMs: number
  size: number
  /** The file is not text (contains NUL bytes); the editor shows a notice instead */
  binary?: boolean
  /** The file is larger than WORKBENCH_MAX_TEXT_BYTES; the editor shows a notice instead */
  tooLarge?: boolean
  /** Line ending style of most of the file's lines, preserved on save */
  eol: 'LF' | 'CRLF'
  /** The character set as people write it, for a file that is not plain UTF-8. A save keeps it. */
  charset?: string
  /** Saving would change bytes nobody edited (characters that are broken in the file): the editor shows it read-only */
  readOnly?: true
}

/** Options for saving a file from the editor. */
export interface WorkbenchWriteOptions {
  /**
   * The mtime the editor loaded. When the file changed on disk since then the save is
   * refused with `conflict` so the user decides (overwrite or reload) instead of silently
   * clobbering an agent edit.
   */
  expectedMtimeMs?: number
  /** Overwrite even if the file changed on disk */
  force?: boolean
}

export type WorkbenchWriteResult =
  | { ok: true; mtimeMs: number; size: number }
  | { ok: false; conflict: true; mtimeMs: number }
  /** Nothing was written: the file's character set does not have these characters */
  | { ok: false; conflict: false; charset: string; characters: string[] }

/** Largest file the editor opens as text (bytes). */
export const WORKBENCH_MAX_TEXT_BYTES = 5 * 1024 * 1024

// ---------------------------------------------------------------------------
// Explorer (E2-2)
// ---------------------------------------------------------------------------

/** One entry of a folder in the explorer tree. */
export interface WorkbenchDirEntry {
  name: string
  /** Absolute path (under the folder that was read, symlinks not resolved) */
  path: string
  kind: 'file' | 'directory'
  /** A symbolic link; `kind` is what it points to */
  isSymlink?: boolean
  /** git ignores it (.gitignore); the explorer dims it */
  ignored?: boolean
}

export interface WorkbenchDirListing {
  /** The folder that was read */
  path: string
  /** Folders first, then files, by name */
  entries: WorkbenchDirEntry[]
  /** The folder has more than WORKBENCH_MAX_DIR_ENTRIES entries; the rest are left out */
  truncated?: boolean
}

/** Most entries the explorer lists for one folder. */
export const WORKBENCH_MAX_DIR_ENTRIES = 2000

/** How the explorer marks a changed file. */
export type WorkbenchGitDecoration = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'

export type WorkbenchExplorerStatus =
  | {
      repo: true
      /** Top folder of the repository */
      repoRoot: string
      /** The repository's git folder (its `index` and `HEAD` change on stage, commit and checkout) */
      gitDir: string
      branch: string | null
      /** Changed files under the explorer's folder, keyed by `/`-separated path relative to it */
      files: Record<string, WorkbenchGitDecoration>
      /** git listed more changes than it reported */
      truncated?: boolean
    }
  /** The folder is not in a git repository, or git is not available */
  | { repo: false; reason?: string }

/** Files found under a folder for Quick Open. */
export interface WorkbenchFileList {
  /** The folder that was listed, as requested */
  root: string
  /** Paths relative to `root`, with `/` separators, sorted */
  files: string[]
  /** More files exist than were returned (the cap was reached or the listing timed out) */
  truncated: boolean
}

/** Most files Quick Open lists for one folder. */
export const WORKBENCH_LIST_FILES_LIMIT = 20_000
