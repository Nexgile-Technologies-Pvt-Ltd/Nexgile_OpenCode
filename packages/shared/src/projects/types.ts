/**
 * Project Types
 *
 * Projects are workspace-scoped collections that group sessions, working directory,
 * and shared assets/context for a body of work. Modeled after Codex/Cowork Projects.
 *
 * File structure:
 * {workspaceRootPath}/projects/{projectSlug}/
 *   ├── config.json   - Project settings (including saved context URLs)
 *   └── assets/       - Uploaded files (PDFs, images, text)
 */

/**
 * A web page saved as project context, next to the files in `assets/`.
 * Stored in config.json; listed in the system prompt of every session bound
 * to the project so the agent can fetch it when relevant.
 */
export interface ProjectContextUrl {
  /** Stable id (`url_xxxxxxxx`), used to remove the entry. */
  id: string;
  /** Normalized http(s) URL. */
  url: string;
  /** Optional user-given label. */
  title?: string;
  /** Optional note on why the page matters or what to look for. */
  note?: string;
  addedAt: number;
}

/** Input for adding a context URL to a project. */
export interface AddProjectContextUrlInput {
  url: string;
  title?: string;
  note?: string;
}

/**
 * One Kanban column in a project's custom board layout.
 *
 * When a project defines `kanbanColumns`, that array is the *full ordered set*
 * of board columns for the single-project view. Each column carries a stable
 * `id` (reused as the persisted `kanbanColumn` placement value on sessions) and
 * a user-authored `name` (not translated, like the project name itself).
 */
export interface KanbanColumnDef {
  /** Stable slug, generated once and never reused after delete. The built-in seed reuses 'todo' | 'in-progress' | 'done' so existing placement survives the first customization. */
  id: string;
  /** User-facing label, shown verbatim (no i18n — user-authored). */
  name: string;
  /** Status auto-applied when a card is dropped here (per-project; replaces the global drop-status atom in project views). */
  dropStatusId?: string;
  /** Optional header accent (hex, e.g. "#6366f1"). */
  color?: string;
}

/**
 * Main project configuration (stored in config.json)
 */
export interface ProjectConfig {
  id: string;
  slug: string;
  name: string;
  /** Short description shown in lists/detail header */
  description?: string;
  /** Absolute path bound to this project; new sessions inherit it when not overridden */
  workingDirectory?: string;
  /** Free-form text injected into the system prompt as project context */
  details?: string;
  /** Optional color theme ID for project-branded UI */
  colorTheme?: string;
  /** Optional accent color (hex, e.g. "#6366f1") shown on bound sessions in the SessionList */
  color?: string;
  createdAt: number;
  updatedAt: number;
  /** Set when project is archived (hidden from sidebar but kept on disk) */
  archivedAt?: number;
  /**
   * While archived: each of the project's scheduled tasks (automation matcher id) and
   * whether it was on before archiving. Archiving turns them all off; Unarchive puts
   * them back to this state and clears the field.
   */
  archivedScheduleStates?: Record<string, boolean>;
  /** When the project was pinned (sidebar "Pinned" section, Projects page); null/absent = not pinned.
   *  null (not undefined) unpins: it survives the JSON round-trip of an update patch. */
  pinnedAt?: number | null;
  /** Per-project Kanban columns. Absent → the board uses the default 3 columns. */
  kanbanColumns?: KanbanColumnDef[];
  /** Web pages saved as project context (shown next to the assets/ files). */
  contextUrls?: ProjectContextUrl[];
  /**
   * "Use account memory": sessions in this project read (and may learn into) the account
   * memory — what is known about the user. false keeps them to the project's own memory.
   * Absent = on.
   */
  useAccountMemory?: boolean;
}

/**
 * Project asset (resolved at read time from the assets folder)
 */
export interface ProjectAsset {
  filename: string;
  sizeBytes: number;
  mimeType: string;
  uploadedAt: number;
  /** Absolute path on disk; resolved at read time, never persisted in config */
  absolutePath: string;
}

/**
 * Project creation input (without auto-generated fields)
 */
export interface CreateProjectInput {
  name: string;
  description?: string;
  workingDirectory?: string;
  details?: string;
  colorTheme?: string;
  color?: string;
}

/**
 * Fully loaded project (config + folder paths)
 */
export interface LoadedProject {
  config: ProjectConfig;
  /** Absolute path to project folder */
  folderPath: string;
  /** Absolute path to project assets folder */
  assetsPath: string;
  /** Absolute path to workspace folder */
  workspaceRootPath: string;
  /** Workspace this project belongs to (derived from basename of workspaceRootPath) */
  workspaceId: string;
}

/**
 * Project context shape used for system-prompt injection.
 * Decoupled from ProjectConfig so prompt builders can be tested in isolation.
 */
export interface ProjectPromptContext {
  name: string;
  description?: string;
  details?: string;
  assetsPath: string;
  /** Lightweight manifest of reference files (newest-first); bodies are read on-demand. */
  assets: { filename: string; mimeType: string; sizeBytes: number }[];
  /** Web pages the user saved as project context; the agent fetches them on demand. */
  urls?: { url: string; title?: string; note?: string }[];
  /** Absolute path to MEMORY.md, so the agent knows where to persist learnings. */
  memoryPath: string;
  /** MEMORY.md content, already capped by loadProjectMemory. */
  memoryContent?: string;
  /**
   * The session's memory mode (see SessionMemoryPolicy). `off` leaves the memory path,
   * content and guidance out; `read` injects the memory but says it is read-only.
   * Absent = `learn`.
   */
  memoryMode?: import('@nexgile/session-tools-core').MemoryMode;
}
