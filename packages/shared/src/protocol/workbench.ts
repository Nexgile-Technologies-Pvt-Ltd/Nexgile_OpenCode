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
  /** UTF-8 text; empty when `binary` or `tooLarge` */
  content: string
  /** Modification time, used to detect changes made on disk (by the agent or other tools) */
  mtimeMs: number
  size: number
  /** The file is not text (contains NUL bytes); the editor shows a notice instead */
  binary?: boolean
  /** The file is larger than WORKBENCH_MAX_TEXT_BYTES; the editor shows a notice instead */
  tooLarge?: boolean
  /** Line ending style found in the file, preserved on save */
  eol: 'LF' | 'CRLF'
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

/** Largest file the editor opens as text (bytes). */
export const WORKBENCH_MAX_TEXT_BYTES = 5 * 1024 * 1024
