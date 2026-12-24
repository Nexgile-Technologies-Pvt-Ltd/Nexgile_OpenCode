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

import type { ProjectTools } from './tools.ts';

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
  /**
   * The project's Instructions (labelled "Instructions" since PRJ-02; the field keeps its
   * old name): injected into the system prompt of every new session. At most
   * PROJECT_INSTRUCTIONS_MAX (16,000) characters on save.
   */
  details?: string;
  /** One line the work in the project aims at (PRJ-02): shown in the page header, given to the agent. */
  goal?: string;
  /**
   * Cost limit in US dollars (PRJ-10). Once the project's spend (the sum of its sessions'
   * cost) reaches it, no new turn starts in its sessions and its scheduled tasks do not run.
   * null (not undefined) removes it: it survives the JSON round-trip of an update patch.
   */
  costLimitUsd?: number | null;
  /** Optional color theme ID for project-branded UI */
  colorTheme?: string;
  /** Optional accent color (hex, e.g. "#6366f1") shown on bound sessions in the SessionList */
  color?: string;
  /**
   * Icon (PRJ-11): one of `PROJECT_ICON_IDS` (projects/icons.ts), shown in the sidebar,
   * on the Projects page and in the project's header. Absent = the default icon.
   */
  icon?: string;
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
  /** When the project was pinned (sidebar "Pinned" section, Projects page); null = the person
   *  unpinned it; absent = never chosen, which reads as pinned (as in Claude) unless archived.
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
  /**
   * Environment (PRJ-07): variables every command of the project's sessions gets, the
   * names of its secrets (their values live in the credential store, never here), and
   * the setup and run commands with the base port. Secrets and variables share one
   * namespace.
   */
  environment?: ProjectEnvironment;
  /**
   * The workspace sources and skills offered to sessions in this project (PRJ-08,
   * see `./tools.ts`). Absent = all of them.
   */
  tools?: ProjectTools;
  /**
   * "Threads open pull requests on GitHub" (THR-02): the project's threads may open pull
   * requests on their own. false: a thread opens one only when the person asks. Needs `gh`.
   * Absent = on (the New project form ticks it to start with).
   */
  threadsOpenPullRequests?: boolean;
  /**
   * Defaults for new sessions in the project (PRJ-09, `./session-defaults.ts`): the AI connection
   * (profile), model, thinking level and permission mode a new session starts with. Copied onto
   * the session when it is created. Absent = the workspace's defaults.
   */
  sessionDefaults?: import('./session-defaults.ts').ProjectSessionDefaults;
  /**
   * The project's thread settings (THR-21): profiles and efforts, Verify threads, Second
   * opinion, insights, landing, keep awake, Start threads, Threads at once, Thread approvals,
   * Notifications, New issues start threads. Every field optional; read them with
   * `projectThreadSettings` (`@nexgile/shared/threads/project-settings`), which fills the
   * defaults. Written only by RPC `threads:updateProjectSettings`.
   */
  threadSettings?: import('../threads/project-settings.ts').StoredProjectThreadSettings;
  /**
   * ART-35: the project's own "Create artifacts automatically" for its chats, coordinator and
   * threads. Absent = inherit Settings → Artifacts; never over the organisation's managed value.
   */
  artifactsAutoCreate?: boolean;
}

/**
 * A change to a project's settings. `icon`, `color`, `description`, `goal` and
 * `workingDirectory` take null to clear them (an undefined field does not survive the JSON
 * round-trip of an update).
 */
export type ProjectConfigPatch = Partial<Omit<ProjectConfig, 'id' | 'slug' | 'createdAt' | 'icon' | 'color' | 'description' | 'goal' | 'workingDirectory' | 'sessionDefaults' | 'artifactsAutoCreate'>> & {
  icon?: string | null;
  color?: string | null;
  description?: string | null;
  goal?: string | null;
  workingDirectory?: string | null;
  /** PRJ-09: replaces the project's defaults for new sessions; null or {} removes them. */
  sessionDefaults?: import('./session-defaults.ts').ProjectSessionDefaults | null;
  /** ART-35: on or off for this project; null inherits Settings → Artifacts. */
  artifactsAutoCreate?: boolean | null;
};

/** A plain (non-secret) environment variable of a project. */
export interface ProjectEnvVariable {
  name: string;
  value: string;
}

/** A project's environment (PRJ-07). See {@link ProjectConfig.environment}. */
export interface ProjectEnvironment {
  variables?: ProjectEnvVariable[];
  /** Names only: the values are kept in the credential store. */
  secretNames?: string[];
  /** Run once to prepare the folder (install dependencies, …): **Run setup**. */
  setupCommand?: string;
  /** Starts the app: **Run** on the project page. */
  runCommand?: string;
  /** Port the app should listen on: given to the setup and run commands as PORT. */
  basePort?: number;
}

/** What the Environment form saves (secrets are set one by one, by name). */
export type ProjectEnvironmentInput = Omit<ProjectEnvironment, 'secretNames'>;

/** **Run** / **Run setup** on the project page (PRJ-07). */
export type ProjectRunKind = 'run' | 'setup';

/** The state of a project's run or setup command. */
export interface ProjectRunStatus {
  kind: ProjectRunKind;
  command: string;
  cwd: string;
  running: boolean;
  exitCode: number | null;
  startedAt: number;
  /** The app's address, read from its output (else the base port, once something answers there). */
  address?: string;
  /** The base port of an app that runs, names no address and does not answer there (yet): it may ignore PORT. */
  silentPort?: number;
  /** The last lines of output. */
  output: string;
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
  goal?: string;
  colorTheme?: string;
  color?: string;
  /** Files copied into `assets/` when the project is made (New project → Files). */
  assets?: UploadProjectAssetInput[];
  /** Web pages saved as context when the project is made. */
  contextUrls?: AddProjectContextUrlInput[];
  /**
   * "Import from project": copy the instructions (`details`, unless `details` is given),
   * the assets and the links of this project (by id) into the new one. Sessions and
   * MEMORY.md are never copied, and the source is left unchanged.
   */
  copyFromProjectId?: string;
  /** "Threads open pull requests on GitHub" (THR-02); absent = on. */
  threadsOpenPullRequests?: boolean;
  /** Pinned from the start (the sidebar's Pinned section), as a project made in the app is. */
  pinned?: boolean;
}

/** One file for a project's `assets/` folder: base64, text, or a path to copy from. */
export interface UploadProjectAssetInput {
  filename: string;
  /** Base64-encoded contents (preferred for cross-process IPC) */
  base64?: string;
  /** Raw text contents (for small text/markdown uploads) */
  text?: string;
  /** Absolute source path on disk; copied into the assets folder */
  sourcePath?: string;
}

/** What "Before you start" found wrong with a project folder. */
export type ProjectFolderProblemCode =
  /** No path was given, or it is not absolute. */
  | 'not-absolute'
  /** Nothing exists at the path. */
  | 'missing'
  /** The path is a file, not a folder. */
  | 'not-directory'
  /** The folder exists but its contents cannot be listed. */
  | 'not-readable'
  /** The folder is a Git repository but `git` could not be run. */
  | 'git-unavailable'
  /** `git` runs but does not accept the folder as a repository (for example "dubious ownership"). */
  | 'git-error';

export interface ProjectFolderProblem {
  code: ProjectFolderProblemCode;
  /** Extra detail from the system (an error message, git's stderr), not translated. */
  detail?: string;
}

/** Result of the "Before you start" check of a project's folder (server-side). */
export interface ProjectFolderCheck {
  /** The path that was checked (absolute, `~` expanded). */
  path: string;
  /** True when the folder can be read (git problems do not block creating the project). */
  readable: boolean;
  /** True when the folder is inside a Git repository. */
  isGitRepository: boolean;
  /** Empty when everything passed. */
  problems: ProjectFolderProblem[];
  checkedAt: number;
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
  /** The project's one-line goal (PRJ-02). */
  goal?: string;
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
