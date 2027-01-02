/**
 * Workspace Storage
 *
 * CRUD operations for workspaces.
 * Workspaces can be stored anywhere on disk via rootPath.
 * Default location: ~/.nexgile-opencode/workspaces/
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  statSync,
  cpSync,
} from 'fs';
import { basename, join } from 'path';
import { homedir } from 'os';
import { randomUUID } from 'crypto';
import { expandPath, toPortablePath } from '../utils/paths.ts';
import { plainLetters } from '../utils/slug.ts';
import { WORKSPACE_DATA_DIR, workspaceFolderName } from '../utils/workspace-slug.ts';
import { BrokenFileError, fieldsBeforeCut } from '../utils/broken-files.ts';
import { atomicWriteFileSync, readOwnJson } from '../utils/files.ts';
import { CONFIG_DIR, PREVIOUS_CONFIG_DIR_NAME } from '../config/paths.ts';
import { getDefaultStatusConfig, saveStatusConfig, ensureDefaultIconFiles } from '../statuses/storage.ts';
import { getDefaultLabelConfig, saveLabelConfig } from '../labels/storage.ts';
import { loadConfigDefaults } from '../config/storage.ts';
import { parsePermissionMode, DEFAULT_PERMISSION_MODES, DEFAULT_NEW_SESSION_PERMISSION_MODE, isOldDefaultCycle, PERMISSION_MODE_ORDER, type PermissionMode } from '../agent/mode-types.ts';
import { normalizeThinkingLevel } from '../agent/thinking-levels.ts';
import type {
  WorkspaceConfig,
  CreateWorkspaceInput,
  LoadedWorkspace,
  WorkspaceSummary,
} from './types.ts';

const DEFAULT_WORKSPACES_DIR = join(CONFIG_DIR, 'workspaces');

// One-time migration: upstream v0.13.5 always stored workspaces in the default
// config dir (then <home>/<PREVIOUS_CONFIG_DIR_NAME>/workspaces) even when the config-dir
// env override was set. Copy on first access so the workspace list survives. This
// names the old default on purpose: the current one (~/.nexgile-opencode) is never
// where that version wrote.
const LEGACY_WORKSPACES_DIR = join(homedir(), PREVIOUS_CONFIG_DIR_NAME, 'workspaces');
function migrateWorkspacesIfNeeded(): void {
  if (DEFAULT_WORKSPACES_DIR === LEGACY_WORKSPACES_DIR) return;
  if (existsSync(DEFAULT_WORKSPACES_DIR) || !existsSync(LEGACY_WORKSPACES_DIR)) return;
  try {
    cpSync(LEGACY_WORKSPACES_DIR, DEFAULT_WORKSPACES_DIR, { recursive: true });
  } catch {
    // Best-effort: an empty workspace list is better than a crashed app.
  }
}

// ============================================================
// Path Utilities
// ============================================================

/**
 * Get the default workspaces directory (~/.nexgile-opencode/workspaces/)
 */
export function getDefaultWorkspacesDir(): string {
  return DEFAULT_WORKSPACES_DIR;
}

/**
 * Ensure default workspaces directory exists
 */
export function ensureDefaultWorkspacesDir(): void {
  migrateWorkspacesIfNeeded();
  if (!existsSync(DEFAULT_WORKSPACES_DIR)) {
    mkdirSync(DEFAULT_WORKSPACES_DIR, { recursive: true });
  }
}

/**
 * Get workspace root path from ID
 * @param workspaceId - Workspace ID
 * @returns Absolute path to workspace root in default location
 */
export function getWorkspacePath(workspaceId: string): string {
  return join(DEFAULT_WORKSPACES_DIR, workspaceId);
}

/**
 * Get path to workspace sources directory
 * @param rootPath - Absolute path to workspace root folder
 */
export function getWorkspaceSourcesPath(rootPath: string): string {
  return join(rootPath, 'sources');
}

/**
 * Get path to workspace sessions directory
 * @param rootPath - Absolute path to workspace root folder
 */
export function getWorkspaceSessionsPath(rootPath: string): string {
  return join(rootPath, 'sessions');
}

/**
 * Get path to workspace skills directory
 * @param rootPath - Absolute path to workspace root folder
 */
export function getWorkspaceSkillsPath(rootPath: string): string {
  return join(rootPath, 'skills');
}

// ============================================================
// Config Operations
// ============================================================

/** `permissionDefaultsVersion` of a workspace whose SHIFT+TAB list somebody chose in Settings. */
export const CHOSEN_CYCLE_VERSION = 2;

/** What a new workspace is set to. */
function newWorkspaceConfig(name: string, defaults?: WorkspaceConfig['defaults']): WorkspaceConfig {
  const now = Date.now();
  // Load global defaults from config-defaults.json
  const { workspaceDefaults } = loadConfigDefaults();
  return {
    id: `ws_${randomUUID().slice(0, 8)}`,
    name,
    slug: generateSlug(name),
    // Merge global defaults with provided defaults.
    // AI settings (model, thinkingLevel, defaultLlmConnection) are left undefined
    // so they fall back to app-level defaults
    defaults: {
      model: undefined,
      thinkingLevel: undefined,
      // defaultLlmConnection: undefined - falls back to app default
      permissionMode: workspaceDefaults.permissionMode,
      cyclablePermissionModes: workspaceDefaults.cyclablePermissionModes,
      enabledSourceSlugs: [],
      workingDirectory: undefined,
      ...defaults, // User-provided defaults override global defaults
    },
    localMcpServers: workspaceDefaults.localMcpServers,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * A config.json that is broken counts as what it still tells, and as that of a new workspace for the rest. Without one nobody could change a setting of the
 * workspace any more (#2305). The next one that is saved leaves the broken one beside itself.
 */
function readOwnConfig(rootPath: string, configPath: string): WorkspaceConfig {
  try {
    return readOwnJson<WorkspaceConfig>(configPath);
  } catch (error) {
    if (!(error instanceof BrokenFileError)) throw error;
    const told = fieldsBeforeCut(readFileSync(configPath, 'utf-8'));
    return { ...newWorkspaceConfig(workspaceFolderName(rootPath)), ...told };
  }
}

/**
 * Load workspace config.json from a workspace folder
 * @param rootPath - Absolute path to workspace root folder
 */
export function loadWorkspaceConfig(rootPath: string): WorkspaceConfig | null {
  const configPath = join(rootPath, 'config.json');
  if (!existsSync(configPath)) return null;

  try {
    const config = readOwnConfig(rootPath, configPath);

    // Expand path variables in defaults for portability
    if (config.defaults?.workingDirectory) {
      config.defaults.workingDirectory = expandPath(config.defaults.workingDirectory);
    }

    // Compatibility: accept canonical or legacy permission mode names on read
    if (config.defaults?.permissionMode && typeof config.defaults.permissionMode === 'string') {
      const parsed = parsePermissionMode(config.defaults.permissionMode);
      config.defaults.permissionMode = parsed ?? undefined;
    }

    if (Array.isArray(config.defaults?.cyclablePermissionModes)) {
      const normalized = config.defaults.cyclablePermissionModes
        .map(mode => (typeof mode === 'string' ? parsePermissionMode(mode) : null))
        .filter((mode): mode is NonNullable<typeof mode> => !!mode)
        .filter((mode, index, arr) => arr.indexOf(mode) === index);

      const nobodyChoseIt = (config.permissionDefaultsVersion ?? 0) < CHOSEN_CYCLE_VERSION && isOldDefaultCycle(normalized);
      config.defaults.cyclablePermissionModes = normalized.length >= 2 && !nobodyChoseIt
        ? normalized
        : [...DEFAULT_PERMISSION_MODES];
    }

    if (config.defaults && 'thinkingLevel' in config.defaults) {
      // TODO: Remove legacy 'think' normalization after old persisted workspace configs
      // have realistically aged out across upgrades.
      config.defaults.thinkingLevel = normalizeThinkingLevel(config.defaults.thinkingLevel);
    }

    return config;
  } catch {
    return null;
  }
}

/** The workspace's "Use workflows" setting (Workflows view, /workflow-run, workflow runs). Default on. */
export function areWorkflowsEnabled(rootPath: string): boolean {
  return loadWorkspaceConfig(rootPath)?.workflows?.enabled !== false;
}

/**
 * Save workspace config.json to a workspace folder
 * @param rootPath - Absolute path to workspace root folder
 */
export function saveWorkspaceConfig(rootPath: string, config: WorkspaceConfig): void {
  if (!existsSync(rootPath)) {
    mkdirSync(rootPath, { recursive: true });
  }

  // Convert paths to portable form for cross-machine compatibility
  const storageConfig: WorkspaceConfig = {
    ...config,
    updatedAt: Date.now(),
  };

  if (storageConfig.defaults?.workingDirectory) {
    storageConfig.defaults = {
      ...storageConfig.defaults,
      workingDirectory: toPortablePath(storageConfig.defaults.workingDirectory),
    };
  }

  // Use atomic write to prevent corruption on crash/interrupt
  atomicWriteFileSync(join(rootPath, 'config.json'), JSON.stringify(storageConfig, null, 2));
}

// ============================================================
// Load Operations
// ============================================================

/**
 * Count subdirectories in a path
 */
function countSubdirs(dirPath: string): number {
  if (!existsSync(dirPath)) return 0;
  try {
    return readdirSync(dirPath, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
  } catch {
    return 0;
  }
}

/**
 * List subdirectory names in a path
 */
function listSubdirNames(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  try {
    return readdirSync(dirPath, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/**
 * Load workspace with summary info from a rootPath
 * @param rootPath - Absolute path to workspace root folder
 */
export function loadWorkspace(rootPath: string): LoadedWorkspace | null {
  const config = loadWorkspaceConfig(rootPath);
  if (!config) return null;

  // Guarded became the default permission mode (issue #14)
  migrateGuardedDefault(rootPath, config);

  return {
    config,
    sourceSlugs: listSubdirNames(getWorkspaceSourcesPath(rootPath)),
    sessionCount: countSubdirs(getWorkspaceSessionsPath(rootPath)),
  };
}

/**
 * One-time migration (issue #14): Guarded became the default mode for new sessions
 * and joined the SHIFT+TAB cycle. A workspace whose default was Explore or Ask
 * (the old built-in defaults) now starts new sessions in Guarded; one that chose
 * Execute keeps it. Runs once per workspace (`permissionDefaultsVersion`), so a
 * mode picked afterwards in Workspace settings sticks.
 */
export function migrateGuardedDefault(rootPath: string, config: WorkspaceConfig): boolean {
  if ((config.permissionDefaultsVersion ?? 0) >= 1) return false;
  const defaults = config.defaults ?? (config.defaults = {});
  if (!defaults.permissionMode || defaults.permissionMode === 'safe' || defaults.permissionMode === 'ask') {
    defaults.permissionMode = DEFAULT_NEW_SESSION_PERMISSION_MODE;
  }
  if (Array.isArray(defaults.cyclablePermissionModes) && !defaults.cyclablePermissionModes.includes('guarded')) {
    const listed = new Set<PermissionMode>([...defaults.cyclablePermissionModes, 'guarded']);
    defaults.cyclablePermissionModes = PERMISSION_MODE_ORDER.filter(mode => listed.has(mode));
  }
  config.permissionDefaultsVersion = 1;
  try {
    saveWorkspaceConfig(rootPath, config);
  } catch {
    // Read-only workspace folder: the migration runs again next time.
  }
  return true;
}

/**
 * Get workspace summary from a rootPath
 * @param rootPath - Absolute path to workspace root folder
 */
export function getWorkspaceSummary(rootPath: string): WorkspaceSummary | null {
  const config = loadWorkspaceConfig(rootPath);
  if (!config) return null;

  return {
    slug: config.slug,
    name: config.name,
    sourceCount: countSubdirs(getWorkspaceSourcesPath(rootPath)),
    sessionCount: countSubdirs(getWorkspaceSessionsPath(rootPath)),
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
  };
}

// ============================================================
// Create/Delete Operations
// ============================================================

/**
 * Generate URL-safe slug from name
 */
export function generateSlug(name: string): string {
  let slug = plainLetters(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 50);

  if (!slug) {
    slug = 'workspace';
  }

  return slug;
}

/**
 * Generate a unique folder path for a workspace by appending a numeric suffix
 * if the slug-based folder already exists.
 * E.g., "my-workspace", "my-workspace-2", "my-workspace-3", ...
 *
 * @param name - Display name to derive the slug from
 * @param baseDir - Parent directory where workspace folders live (e.g., ~/.nexgile-opencode/workspaces/)
 * @returns Full path to a unique, non-existing folder
 */
export function generateUniqueWorkspacePath(name: string, baseDir: string): string {
  const slug = generateSlug(name);
  let candidate = join(baseDir, slug);

  if (!existsSync(candidate)) {
    return candidate;
  }

  // Append numeric suffix until we find a non-existing path
  let counter = 2;
  while (existsSync(join(baseDir, `${slug}-${counter}`))) {
    counter++;
  }

  return join(baseDir, `${slug}-${counter}`);
}

/**
 * Create workspace folder structure at a given path
 * @param rootPath - Absolute path where workspace folder will be created
 * @param name - Display name for the workspace
 * @param defaults - Optional default settings for new sessions
 * @returns The created WorkspaceConfig
 */
export function createWorkspaceAtPath(
  rootPath: string,
  name: string,
  defaults?: WorkspaceConfig['defaults']
): WorkspaceConfig {
  const config = newWorkspaceConfig(name, defaults);

  // Create workspace directory structure. sources/, skills/ and projects/ are made by the
  // first source, skill or project saved there; every reader treats a missing one as empty.
  mkdirSync(rootPath, { recursive: true });
  mkdirSync(getWorkspaceSessionsPath(rootPath), { recursive: true });

  // Save config
  saveWorkspaceConfig(rootPath, config);

  // Initialize status configuration with defaults. A folder whose config.json went missing may have its own already (#2305)
  if (!existsSync(join(rootPath, 'statuses', 'config.json'))) saveStatusConfig(rootPath, getDefaultStatusConfig());
  ensureDefaultIconFiles(rootPath);

  // Initialize label configuration with defaults (two nested groups + valued labels)
  if (!existsSync(join(rootPath, 'labels', 'config.json'))) saveLabelConfig(rootPath, getDefaultLabelConfig());

  return config;
}

/**
 * Delete a workspace folder and all its contents
 * @param rootPath - Absolute path to workspace root folder
 */
export function deleteWorkspaceFolder(rootPath: string): boolean {
  if (!existsSync(rootPath)) return false;

  try {
    rmSync(rootPath, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if a valid workspace exists at a path
 * @param rootPath - Absolute path to check
 */
export function isValidWorkspace(rootPath: string): boolean {
  return existsSync(join(rootPath, 'config.json'));
}

/**
 * The data root (rootPath) for a workspace in `folder`.
 *
 * A new workspace keeps all its data in `<folder>/.nexgile/`, so the folder itself holds
 * only `.nexgile` (as in Nexgile Code). A folder that already is a workspace in the older
 * layout (config.json directly inside) keeps it, and a path that already ends in `.nexgile`
 * is the data root itself; so opening an existing workspace of either layout finds it.
 */
export function resolveWorkspaceRoot(folder: string): string {
  if (basename(folder) === WORKSPACE_DATA_DIR) return folder;
  if (isValidWorkspace(folder)) return folder;
  return join(folder, WORKSPACE_DATA_DIR);
}

/**
 * Rename a workspace (updates config.json in the workspace folder)
 * @param rootPath - Absolute path to workspace root folder
 * @param newName - New display name
 */
export function renameWorkspaceFolder(rootPath: string, newName: string): boolean {
  const config = loadWorkspaceConfig(rootPath);
  if (!config) return false;

  config.name = newName.trim();
  saveWorkspaceConfig(rootPath, config);
  return true;
}

// ============================================================
// Auto-Discovery (for default workspace location)
// ============================================================

/**
 * Discover workspace folders in the default location that have valid config.json
 * Returns paths to valid workspaces found in ~/.nexgile-opencode/workspaces/
 */
export function discoverWorkspacesInDefaultLocation(): string[] {
  const discovered: string[] = [];

  if (!existsSync(DEFAULT_WORKSPACES_DIR)) {
    return discovered;
  }

  try {
    const entries = readdirSync(DEFAULT_WORKSPACES_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const folder = join(DEFAULT_WORKSPACES_DIR, entry.name);
      if (isValidWorkspace(folder)) {
        discovered.push(folder);
      } else if (isValidWorkspace(join(folder, WORKSPACE_DATA_DIR))) {
        discovered.push(join(folder, WORKSPACE_DATA_DIR));
      }
    }
  } catch {
    // Ignore errors scanning directory
  }

  return discovered;
}

// ============================================================
// Workspace Color Theme
// ============================================================

/**
 * Get the color theme setting for a workspace.
 * Returns undefined if workspace uses the app default.
 *
 * @param rootPath - Absolute path to workspace root folder
 * @returns Theme ID or undefined (inherit from app default)
 */
export function getWorkspaceColorTheme(rootPath: string): string | undefined {
  const config = loadWorkspaceConfig(rootPath);
  return config?.defaults?.colorTheme;
}

/**
 * Set the color theme for a workspace.
 * Pass undefined to clear and use app default.
 *
 * @param rootPath - Absolute path to workspace root folder
 * @param themeId - Preset theme ID or undefined to inherit
 */
export function setWorkspaceColorTheme(rootPath: string, themeId: string | undefined): void {
  const config = loadWorkspaceConfig(rootPath);
  if (!config) return;

  // Validate theme ID if provided (skip for undefined = inherit default)
  // Only allow alphanumeric characters, hyphens, and underscores (max 64 chars)
  if (themeId && themeId !== 'default') {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(themeId)) {
      console.warn(`[workspace-storage] Invalid theme ID rejected: ${themeId}`);
      return;
    }
  }

  // Initialize defaults if not present
  if (!config.defaults) {
    config.defaults = {};
  }

  if (themeId) {
    config.defaults.colorTheme = themeId;
  } else {
    delete config.defaults.colorTheme;
  }

  saveWorkspaceConfig(rootPath, config);
}

// ============================================================
// Local MCP Configuration
// ============================================================

/**
 * Check if local (stdio) MCP servers are enabled for a workspace.
 * Resolution order: ENV (NEXGILE_LOCAL_MCP_ENABLED) > workspace config > default (true)
 *
 * @param rootPath - Absolute path to workspace root folder
 * @returns true if local MCP servers should be enabled
 */
export function isLocalMcpEnabled(rootPath: string): boolean {
  // 1. Environment variable override (highest priority)
  const envValue = process.env.NEXGILE_LOCAL_MCP_ENABLED;
  if (envValue !== undefined) {
    return envValue.toLowerCase() === 'true';
  }

  // 2. Workspace config
  const config = loadWorkspaceConfig(rootPath);
  if (config?.localMcpServers?.enabled !== undefined) {
    return config.localMcpServers.enabled;
  }

  // 3. Default: enabled
  return true;
}

// ============================================================
// Exports
// ============================================================

// No .claude-plugin/plugin.json is written into workspaces: the Claude backend loads no
// plugins (`plugins: []`) and has the SDK Skill tool disabled, so the manifest only named a
// skill prefix every consumer strips. extractWorkspaceSlug still reads one an older workspace has.

export { CONFIG_DIR, DEFAULT_WORKSPACES_DIR };
