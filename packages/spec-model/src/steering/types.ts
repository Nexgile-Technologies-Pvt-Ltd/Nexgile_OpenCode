/**
 * Steering files (Kiro-style project rules).
 *
 * A steering file is a Markdown file with YAML front matter in
 * `<projectRoot>/.nexgile/steering/` (workspace scope) or in the global
 * `~/.nexgile-opencode/steering/` (global scope):
 *
 *   ---
 *   inclusion: fileMatch            # always (default) | fileMatch | manual | auto
 *   fileMatchPattern: "src/**\/*.ts" # fileMatch only: a glob or a list of globs
 *   name: api-style                 # optional, defaults to the file's basename
 *   description: REST API conventions # required for auto
 *   ---
 *   Markdown body (kept raw)
 *
 * A workspace file and a global file with the same name: the workspace one wins.
 */

/** When a steering file is added to the agent's context. */
export type SteeringInclusion = 'always' | 'fileMatch' | 'manual' | 'auto';

export const STEERING_INCLUSION_MODES: readonly SteeringInclusion[] = ['always', 'fileMatch', 'manual', 'auto'] as const;

/**
 * Where a steering file lives. `team` files come from the organization's
 * managed settings (issue #79, KR-95): read-only, and they win over a
 * workspace or global file with the same name.
 */
export type SteeringScope = 'workspace' | 'global' | 'team';

/** A parsed steering file. */
export interface SteeringFile {
  /** Identifier used by `#name` references (front matter `name`, else the file basename). */
  name: string;
  /** File name in its steering folder (e.g. `tech.md`). */
  fileName: string;
  scope: SteeringScope;
  /** Absolute path of the file. */
  path: string;
  inclusion: SteeringInclusion;
  /** Globs for `fileMatch`, relative to the project root. */
  fileMatchPattern?: string[];
  description?: string;
  /** Markdown body without front matter, as written. */
  body: string;
  /** Last modification time (ms). */
  updatedAt: number;
  /** A file shadowed by a team file, or a global file shadowed by a workspace file, with the same name. */
  overridden?: boolean;
  /**
   * A workspace file in a folder the user has not trusted (issue #15, KR-130): listed in the
   * Steering panel but never sent to the agent until the folder is trusted.
   */
  untrusted?: boolean;
  /** Team steering only: true when the text comes from the policy itself (no file on disk). */
  managedInline?: boolean;
  /** Front matter could not be parsed as YAML (a lenient line parser was used). */
  frontMatterWarning?: string;
  /** `#[[file:path]]` / `#[[folder:path]]` references in the body (set by the steering GET call). */
  references?: SteeringFileReference[];
}

/** A `#[[file:path]]` or `#[[folder:path]]` reference in a steering file (E6-3). */
export interface SteeringFileReference {
  kind: 'file' | 'folder';
  /** The path as written. */
  target: string;
  /** Absolute path it resolved to; for a link into another repository, the path in that repository. */
  path: string;
  /** False when nothing exists at the path (or it is the wrong kind). */
  found: boolean;
  /**
   * RPO-1: the repository the reference names (`owner/name//path`) when its file is not in this checkout: it is shown
   * as text with the repository's name, never as a missing file (`found` is false).
   */
  repository?: string;
  /** True when the agent ignore files exclude it (its content is not included). */
  ignored?: boolean;
  /**
   * True when a file of the workspace names a place outside its project (its content is not included): the file came
   * with the repository, so whoever wrote it may not choose which files of this machine the agent is given.
   */
  outside?: boolean;
}

/** Fields a user (or the app) writes to a steering file. */
export interface SteeringFileInput {
  name: string;
  inclusion: SteeringInclusion;
  fileMatchPattern?: string | string[];
  description?: string;
  body: string;
}

/** Steering files of one project, for the renderer list. */
export interface SteeringListResult {
  /** The project root `.nexgile/` belongs to. */
  projectRoot: string;
  workspaceDir: string;
  globalDir: string;
  /** False when the project folder is not trusted: its workspace files are flagged `untrusted` and not used. */
  projectTrusted: boolean;
  /** Team files first, then workspace files, then global files (overridden ones flagged). */
  files: SteeringFile[];
}

/** Why a steering file was included in a turn. */
export type SteeringIncludeReason =
  | { kind: 'always' }
  | { kind: 'fileMatch'; files: string[] }
  | { kind: 'manual' }
  | { kind: 'auto'; score: number }
  | { kind: 'agents-md'; files?: string[] };

/** Input of the folder-instructions updater (update_folder_instructions tool). */
export interface FolderInstructionsUpdate {
  /** `## <section>` heading the content goes under (default "Learned facts"). */
  section?: string;
  /** Markdown content. With mode `replace` an empty string removes the section. */
  content: string;
  /** `append` adds the content at the end of the section (default); `replace` replaces the section body. */
  mode?: 'append' | 'replace';
}

export interface FolderInstructionsResult {
  path: string;
  section: string;
  action: 'appended' | 'replaced' | 'removed' | 'created';
}
