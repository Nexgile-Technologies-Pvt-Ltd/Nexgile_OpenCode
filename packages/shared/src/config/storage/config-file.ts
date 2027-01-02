/**
 * The app config file (config.json): its shape, loading, saving, backups, config defaults and bundled tool icons.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { createWorkspaceAtPath, isValidWorkspace } from '../../workspaces/storage.ts';
import { initializeDocs } from '../../docs/index.ts';
import { expandPath, toPortablePath, getBundledAssetsDir } from '../../utils/paths.ts';
import { debug } from '../../utils/debug.ts';
import { noteBrokenFile } from '../../utils/broken-files.ts';
import { readJsonFileSync, readOwnJson, saveFileSync } from '../../utils/files.ts';
import { CONFIG_DIR } from '../paths.ts';
import type { PermissionMode } from '../../agent/mode-manager.ts';
import type { ThinkingLevel } from '../../agent/thinking-levels.ts';
import { parsePermissionMode, DEFAULT_PERMISSION_MODES, DEFAULT_NEW_SESSION_PERMISSION_MODE } from '../../agent/mode-types.ts';
import type { ConfigDefaults } from '../config-defaults-schema.ts';
import type { DecisionLayerStoredSettings } from '../../decisions/settings.ts';
import type { Workspace } from '@nexgile/core/types';
import type { LlmConnection } from '../llm-connections.ts';
import { copyFileSync } from 'fs';
import type { HookModel, SubagentModel } from './preferences.ts';

// Config stored in JSON file (credentials stored in encrypted file, not here)
export interface StoredConfig {
  // LLM Connections (authoritative source for auth and model config)
  llmConnections?: LlmConnection[];
  defaultLlmConnection?: string;  // Slug of default connection for new sessions
  defaultThinkingLevel?: ThinkingLevel;  // App-level default thinking level for new sessions

  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeSessionId: string | null;  // Currently active session (primary scope)
  // Notifications
  notificationsEnabled?: boolean;  // Desktop notifications for task completion (default: true)
  feedbackUrl?: string;  // In-app feedback is POSTed here as JSON (NEXGILE_FEEDBACK_URL overrides). Unset: feedback is only saved locally
  notificationTypes?: Partial<Record<import('../notification-types.ts').NotificationKind, boolean>>;  // Per-type switches under the master toggle (each defaults to true)
  // Appearance
  colorTheme?: string;  // ID of selected preset theme (e.g., 'dracula', 'nord'). Default: 'default'
  // Auto-update
  dismissedUpdateVersion?: string;  // Version that user dismissed (skip notifications for this version)
  lastLaunchedVersion?: string;  // App version of the previous launch (detects the first launch after an update)
  updateHoldVersion?: string;  // Release not to auto-update back to after the user installed an earlier version
  updateChannel?: 'stable' | 'beta';  // Update channel the user chose (an organization's managed setting wins, issue #79)
  // Input settings
  autoCapitalisation?: boolean;  // Auto-capitalize first letter when typing (default: false: a coding chat keeps commands such as "git status" as typed)
  sendMessageKey?: 'enter' | 'cmd-enter';  // Key to send messages (default: 'enter')
  spellCheck?: boolean;  // Enable spell check in input (default: false)
  agentReactions?: boolean;  // Settings → Input → Agent reacts to your messages: the agent reacts to the person's message with one emoji its utility model picks, or none (default: true, unset)
  promptSuggestions?: boolean;  // Settings → Input → Suggest next message: after a reply the empty message box shows a guess at the next message (default: true, unset)
  promptHints?: boolean;  // Settings → Input → Hints for a first message: a line under the box when it leaves out something important (EVR-6; default: false, unset)
  // Power settings
  keepAwakeWhileRunning?: boolean;  // Prevent screen sleep while sessions are running (default: false)
  // Background running (tray / menu bar)
  keepRunningInBackground?: boolean;  // Keep the app running when its last window closes, so schedules keep firing (default: true)
  schedulesPaused?: boolean;  // Pause scheduled (SchedulerTick) automations app-wide (default: false)
  // Tool metadata
  richToolDescriptions?: boolean;  // Add intent/action metadata to all tool calls (default: true)
  // Tools
  browserToolEnabled?: boolean;  // Enable built-in browser tool (default: true). Disable for Playwright/Puppeteer.
  codeGraphEnabled?: boolean;  // Settings > App > Code graph: index repositories and offer the nxgraph_* tools (default: true, unset)
  agentBrowser?: 'builtin' | 'chrome';  // Browser the agent drives: the built-in one (default) or the user's Chrome through the extension (issue #75)
  chromeExtensionToken?: string;  // Pairing token the Chrome extension must present (part of the connection code)
  officeAddins?: OfficeAddinsSettings;  // Excel/PowerPoint add-ins bridge (issue #71). Default: off.
  computerUse?: Partial<import('../../computer-use/types.ts').ComputerUseSettings>;  // Computer use: on/off, mode, allowed and blocked apps (default: off)
  // Prompt caching & context
  extendedPromptCache?: boolean;  // Use 1h prompt cache TTL instead of 5m (default: false)
  enable1MContext?: boolean;  // Enable 1M context window for supported models (default: false — opt-in; requires Anthropic Tier 4+)
  autoCompactWindow?: number;  // Auto-compact when the context reaches this many tokens (100000–1000000), in Claude and Pi sessions. Unset: each SDK's default, near the model's full window (1M on Opus 5.5)
  newSessionModelChoice?: 'last' | 'default';  // New chats use Settings defaults unless remembering regular chats' last choice is explicitly enabled.
  lastSessionChoice?: { llmConnection?: string; model?: string; thinkingLevel?: ThinkingLevel; efforts?: Record<string, ThinkingLevel> };  // COW-04: the model and effort last chosen (and the effort per model)
  subagentModel?: SubagentModel;  // Claude: model for subagents whose call names none (never above the session's model). Unset: same as the session
  hookModel?: HookModel;  // Model of prompt and verifier hooks (MSH-13): the connection's fast model (unset) or the session's
  codeCompletion?: { isOn?: boolean; connection?: string; model?: string; dayUsd?: number; inComments?: boolean };  // Settings → AI → Suggestions while you type (SHW-7). Unset: what the host says, the small model, US$1 a day
  hookProfile?: string;  // Profile (LLM connection slug) prompt and verifier hooks ask (MSH-17). Unset: the task's own
  hooksEnabled?: boolean;  // Settings → Hooks → Enable hooks (MSH-17). Unset: on; false stops every hook
  hooksVerboseLogging?: boolean;  // Settings → Hooks → Log full hook output to the Output panel (MSH-17). Default: off
  alwaysAllowModeSwitch?: boolean;  // Settings → Permissions → Always allow mode switch (Coding Agent `alwaysAllowModeSwitch`): switch_mode never asks. Default: off
  alwaysAllowSubtasks?: boolean;  // Settings → Permissions → Always allow sub-tasks (Coding Agent `alwaysAllowSubtasks`): new_task and new_parallel_tasks never ask. Default: off
  // Auto mode's reviewer (Settings → Permissions → Auto mode; Claude Code's CLAUDE_CODE_AUTO_MODE_MODEL): unset = the chat's own connection and model
  autoModeConnection?: string;
  autoModeModel?: string;
  autoModeTimeoutMs?: number;  // How long one check may take before the action asks (2–60 s, default 15 s)
  autoModeEnvironmentNotes?: string;  // Infrastructure the person trusts, shown to the reviewer (capped at 2,000 characters)
  // The live line's words while the agent works (Settings → Appearance → Working words; Claude Code's spinnerVerbs)
  spinnerVerbs?: { mode: 'append' | 'replace'; verbs: string[] };
  specDefaultWorkflow?: 'ask' | 'requirements-first' | 'design-first' | 'quick';  // Settings → Modes → New spec workflow (Coding Agent `specDefaultWorkflow`). Unset: ask
  intentDetection?: boolean;  // Smart intent detection: a message read as a question is answered without changes (changes ask first). Default: true
  // Token optimization
  rtkEnabled?: boolean;  // Route Bash commands through rtk to compress tool output (default: false). https://github.com/rtk-ai/rtk
  rtkExcludeCommands?: string[];  // Base commands never routed through rtk, e.g. ["grep", "cat"] (default: none)
  // Tools
  terminalCommandTimeoutSeconds?: number;  // Max run time of one agent shell command, 1–600 s; 0 = no limit (default when unset: 120). See agent/core/command-timeout.ts
  defaultTerminalProfile?: import('../../terminal/profiles.ts').TerminalProfileId;  // Default terminal profile (#32): the shell of the integrated terminal and the agents' commands. Unset: automatic. See terminal/profiles.ts
  // Slash commands (Settings → Slash Commands, MSH-11)
  runSlashCommand?: boolean;  // Enable model-initiated slash commands: the run_slash_command tool runs your commands. Default: true (unset)
  // Artifacts (ART-14; Settings → Artifacts is ART-35, the managed switches ART-37). See prompts/artifacts-section.ts.
  artifacts?: {
    enabled?: boolean;     // Artifacts on at all. Off: no artifact tools, and the prompt says there are none. Default: true (unset)
    autoCreate?: boolean;  // Create artifacts automatically: the agent makes one unasked when a page beats text. Default: true (unset)
    capabilities?: boolean;  // ART-45: pages may ask to save themselves and offer files (window.nexgile). Off refuses every call. Default: true (unset)
    ai?: boolean;  // ART-76: pages may ask the model (window.nexgile.ai, useAi), each asked once per artifact. Off refuses ai calls with `disabled`. Default: true (unset)
    renderCheck?: boolean;  // ART-20: the agent's one look at each visual artifact it makes (390 and 1280 px, light and dark). Off: the result says "not checked". Default: true (unset)
    typesOff?: string[];  // ART-35: Settings → Artifacts → Types allowed: the types turned off; create_artifact refuses them naming the setting. Default: none
    keepVersions?: number | null;  // ART-35: Keep versions: 50 or 20 per artifact; unset/null keeps all the store keeps (200). Default: unset
    thumbnails?: boolean;  // ART-35: gallery thumbnails are drawn. Default: true (unset)
  };
  skillShellEnabled?: boolean;  // Settings → Skills → Run commands in skills and commands (SKL-07): `!`cmd`` lines run before the agent reads them. Default: true (unset)
  skillSuggestionsEnabled?: boolean;  // Settings → Skills → Suggest skills from my work (SKL-08): after a task, a suggested skill to review. Default: true (unset)
  // Skills (Settings → Skills, SKL-05). See skills/overrides.ts and skills/skill-list.ts.
  skillOverrides?: Record<string, import('../../skills/overrides.ts').SkillOverrideState>;  // This machine's choice per skill slug (missing = On)
  skillOverridesMissingSince?: Record<string, string>;  // Day (YYYY-MM-DD) a choice's skill was first seen missing; forgotten after 90 days
  skillListBudget?: number;  // Skill list size in characters, 2,000–200,000. Unset: automatic (about 1% of the model's context window, at least 4,000)
  // Agent ignore files (E6-4): project-root ignore files the agent honours, in order (default: [".nexgileignore"])
  agentIgnoreFiles?: string[];
  agentIgnoreGlobalFile?: boolean;  // Also honour <config dir>/nexgileignore (default: true)
  // Memory (Settings → Memory): mode and "Include sensitive topics in memory". See src/memory/.
  memory?: { mode?: import('@nexgile/session-tools-core').MemoryMode; includeSensitive?: boolean };
  // Decision layer (Jev / TypeSafe System One) — opt-in, off by default. See src/decisions/.
  decisionLayer?: DecisionLayerStoredSettings;
  // Crash reporting: opt-in consent (issue #8). Nothing is sent to Sentry unless consent is 'granted'.
  crashReporting?: CrashReportingSettings;
  /** Isolated execution for agent commands (issue #11). Missing fields use DEFAULT_SANDBOX_SETTINGS. */
  sandbox?: Partial<import('../../sandbox/settings.ts').SandboxSettings>;
  // Network proxy
  networkProxy?: import('../types.ts').NetworkProxySettings;
  // Nexgile Cloud (HND-03): the Cloud address typed in Settings → Account (wins over NEXGILE_CLOUD_URL). See ./cloud.ts
  cloud?: { address?: string };
  // OpenTelemetry export of agent activity (issue #80)
  openTelemetry?: import('../../telemetry/otlp/config.ts').OpenTelemetrySettings;
  // Threads in projects (THR-01, issue #142): the Coding Agent's `threads.*` settings, same names and defaults. See ../../threads/settings.ts
  threads?: Partial<import('../../threads/settings.ts').ThreadsSettings>;
  // Built-in browser site allow-list / block-list (issue #16). See ../browser-site-policy.ts
  browserSitePolicy?: import('../browser-site-policy.ts').BrowserSitePolicy;
  // Settings > Browser switches (BRW-01, issue #127). See ../browser-settings.ts
  browserSettings?: Partial<import('../browser-settings.ts').BrowserSettings>;
  // Approved project .nexgile/browser.json files, one per folder, bound to a content digest (BRW-01). See ../browser-project-approval.ts
  browserProjectApprovals?: import('../browser-project-approval.ts').BrowserProjectApproval[];
  // Variables that ${VAR} references in MCP source config may expand (issue #17). Unset means the
  // default list. See ../mcp-env-expansion.ts
  mcpApprovedEnvVars?: string[];
  // Enable MCP Servers (MCP-04): false leaves every MCP server's tools out of both backends. Default: true.
  // See ../../mcp-config/servers-enabled.ts
  mcpEnabled?: boolean;
  // MCP tool settings (MCP-09): Load tools when needed, Call MCP tools as code, Enable MCP Server
  // Creation. See ../../mcp-config/tool-settings.ts
  mcpToolSearch?: import('../../mcp-config/tool-settings.ts').McpToolSearchMode;
  mcpToolScripting?: boolean;
  mcpServerCreation?: boolean;
  // Windows: path to Git Bash (bash.exe) for the SDK subprocess
  gitBashPath?: string;
  // User chose "Setup later" during onboarding — skip showing onboarding on next launch
  setupDeferred?: boolean;
  // One-shot migration markers. Used by migrations that should run at most
  // once per user (e.g. restoring a previously-removed model to connection
  // lists without re-adding it if the user later removes it deliberately).
  migrationsApplied?: string[];
}

/** Crash reporting consent. Absent means the user has not been asked yet, which counts as "no". */
export interface CrashReportingSettings {
  consent: 'granted' | 'denied';
  /** Epoch ms when the user made the choice. */
  decidedAt: number;
  /**
   * The install's random crash report ID (a UUID, DSK-08), sent as the Sentry user id and shown in
   * Settings > App > Privacy. Made when the user agrees, removed when they turn reports off, so
   * turning them on again makes a new one.
   */
  installId?: string;
}

export const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

export const CONFIG_DEFAULTS_FILE = join(CONFIG_DIR, 'config-defaults.json');

// Track if config-defaults have been synced this session (prevents re-sync on hot reload)
export let configDefaultsSynced = false;

/**
 * Sync config-defaults.json from bundled assets.
 * Always writes on launch to ensure defaults are up-to-date with the running version.
 * Follows the same pattern as docs, themes, and other bundled assets.
 *
 * Source of truth: packages/agent-resources/resources/config-defaults.json
 */
/** Minimal config-defaults used when bundled assets aren't available (CI, standalone server). */
export const FALLBACK_CONFIG_DEFAULTS: ConfigDefaults = {
  version: '1.0',
  description: 'Default configuration values for Craft Agents',
  defaults: {
    notificationsEnabled: true,
    colorTheme: 'default',
    autoCapitalisation: false,
    sendMessageKey: 'enter',
    spellCheck: false,
    keepAwakeWhileRunning: false,
    richToolDescriptions: true,
    extendedPromptCache: false,
    browserToolEnabled: true,
  },
  workspaceDefaults: {
    thinkingLevel: 'medium',
    permissionMode: DEFAULT_NEW_SESSION_PERMISSION_MODE,
    cyclablePermissionModes: [...DEFAULT_PERMISSION_MODES],
    localMcpServers: { enabled: true },
  },
};

export function syncConfigDefaults(): void {
  if (configDefaultsSynced) return;
  configDefaultsSynced = true;

  // Get bundled config-defaults.json from resources folder
  const bundledDir = getBundledAssetsDir('.');
  if (!bundledDir) {
    debug('[config] No bundled assets dir found - using fallback config-defaults');
    if (!existsSync(CONFIG_DEFAULTS_FILE)) {
      writeFileSync(CONFIG_DEFAULTS_FILE, JSON.stringify(FALLBACK_CONFIG_DEFAULTS, null, 2), 'utf-8');
    }
    return;
  }

  const bundledFile = join(bundledDir, 'config-defaults.json');
  if (!existsSync(bundledFile)) {
    debug('[config] Bundled config-defaults.json not found at: ' + bundledFile + ' - using fallback');
    if (!existsSync(CONFIG_DEFAULTS_FILE)) {
      writeFileSync(CONFIG_DEFAULTS_FILE, JSON.stringify(FALLBACK_CONFIG_DEFAULTS, null, 2), 'utf-8');
    }
    return;
  }

  // Sync from bundled file (same pattern as docs)
  const content = readFileSync(bundledFile, 'utf-8');
  writeFileSync(CONFIG_DEFAULTS_FILE, content, 'utf-8');
  debug('[config] Synced config-defaults.json from bundled assets');
}

/**
 * Load config defaults from ~/.nexgile-opencode/config-defaults.json
 * This file is synced from bundled assets on every launch.
 */
export function loadConfigDefaults(): ConfigDefaults {
  if (!existsSync(CONFIG_DEFAULTS_FILE)) {
    throw new Error('config-defaults.json not found at ' + CONFIG_DEFAULTS_FILE + '. Ensure ensureConfigDir() was called at startup.');
  }

  const defaults = readJsonFileSync<ConfigDefaults>(CONFIG_DEFAULTS_FILE);

  const parsedPermissionMode =
    typeof defaults.workspaceDefaults?.permissionMode === 'string'
      ? parsePermissionMode(defaults.workspaceDefaults.permissionMode)
      : null;
  defaults.workspaceDefaults.permissionMode = parsedPermissionMode ?? DEFAULT_NEW_SESSION_PERMISSION_MODE;

  const rawCyclable = Array.isArray(defaults.workspaceDefaults?.cyclablePermissionModes)
    ? defaults.workspaceDefaults.cyclablePermissionModes
    : [];

  const normalizedCyclable: PermissionMode[] = [];
  for (const mode of rawCyclable) {
    if (typeof mode !== 'string') continue;
    const parsed = parsePermissionMode(mode);
    if (!parsed) continue;
    if (!normalizedCyclable.includes(parsed)) {
      normalizedCyclable.push(parsed);
    }
  }

  defaults.workspaceDefaults.cyclablePermissionModes =
    normalizedCyclable.length >= 2 ? normalizedCyclable : [...DEFAULT_PERMISSION_MODES];

  return defaults;
}

/**
 * Ensure config-defaults.json exists and is up-to-date.
 * Syncs from bundled assets on every launch (like docs, themes, permissions).
 */
export function ensureConfigDefaults(): void {
  syncConfigDefaults();
}

export let configDirInitialized = false;

/** What was last saved, once more: config.json names every workspace and every AI connection, and an app that could not read it began as a new one (#2305). */
export const CONFIG_LAST_SAVED_FILE = join(CONFIG_DIR, 'config.json.last-saved');

/** What config.json holds; null when it is broken or cannot be read right now, which is noted. */
function storedConfig(): StoredConfig | null {
  try {
    const config = readOwnJson<StoredConfig>(CONFIG_FILE, ['workspaces']);
    if (config.workspaces) return config;
    noteBrokenFile(CONFIG_FILE);
  } catch (error) {
    debug('[config]', error instanceof Error ? error.message : error);
  }
  return null;
}

/** The config that a copy of config.json holds; null when it is none. */
function storedIn(copy: string): StoredConfig | null {
  try {
    const config = readJsonFileSync<StoredConfig | null>(copy);
    return Array.isArray(config?.workspaces) ? config : null;
  } catch {
    return null;
  }
}

/** What config.json held before it broke: what was last saved, else the newest daily backup. */
function earlierConfig(): StoredConfig | null {
  const backups = readdirSync(CONFIG_DIR).filter(f => CONFIG_BACKUP_DATE_RE.test(f)).sort().reverse();
  for (const file of [CONFIG_LAST_SAVED_FILE, ...backups.map(f => join(CONFIG_DIR, f))]) {
    const config = storedIn(file);
    if (config) return config;
  }
  return null;
}

/** Nobody may read it who may not read config.json: a server's token stands in both. */
function saveSecondCopy(text: string): void {
  try {
    if (existsSync(CONFIG_LAST_SAVED_FILE) && readFileSync(CONFIG_LAST_SAVED_FILE, 'utf-8') === text) return;
    saveFileSync(CONFIG_LAST_SAVED_FILE, text, statSync(CONFIG_FILE).mode & 0o777);
  } catch (error) {
    debug('[config] No second copy of config.json:', error instanceof Error ? error.message : error);
  }
}

/**
 * At the start, before anything reads it: a config.json that is broken is written again from what was last saved, and stands beside itself as it was. Some read
 * the file by themselves (the sandbox of a command, the folders whose settings ask first), and would go by the defaults meanwhile.
 */
function mendConfigFile(): void {
  try {
    if (!existsSync(CONFIG_FILE)) return;
    if (storedConfig()) {
      // Also what somebody wrote by hand, or a version of the app that knows no second copy
      saveSecondCopy(readFileSync(CONFIG_FILE, 'utf-8'));
      return;
    }
    // One that only could not be read just now is not written over: `saveFileSync` refuses it
    const earlier = earlierConfig();
    if (earlier) saveFileSync(CONFIG_FILE, JSON.stringify(earlier, null, 2));
  } catch (error) {
    debug('[config] config.json could not be mended:', error instanceof Error ? error.message : error);
  }
}

export const MAX_CONFIG_BACKUPS = 3;

export const CONFIG_BACKUP_DATE_RE = /^config\.json\.bak-\d{4}-\d{2}-\d{2}$/;

/**
 * Snapshot an existing config.json into a dated file (config.json.bak-YYYY-MM-DD)
 * and keep only the newest MAX_CONFIG_BACKUPS. Runs once at startup, before any
 * path can mutate or (in failure paths) overwrite the workspace registry.
 * Best-effort: failures are logged and swallowed so a backup never blocks startup.
 */
export function backupConfigFile(): void {
  try {
    // A broken one would be the copy of the day, and push out the good ones of the days before
    if (!existsSync(CONFIG_FILE) || !storedConfig()) return;

    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dated = join(CONFIG_DIR, `config.json.bak-${stamp}`);
    // One backup per day, never overwritten: the first snapshot of the day is taken
    // before any mutation, so it holds the good pre-reset state. A second startup that
    // day (e.g. after a reset already nuked the registry) must NOT clobber it.
    if (existsSync(dated)) return;
    // Without room there is none, and not an empty one that would stand for the day
    saveFileSync(dated, readFileSync(CONFIG_FILE, 'utf-8'));

    // ISO date in the name → lexical sort is chronological; drop all but the newest few.
    const backups = readdirSync(CONFIG_DIR).filter(f => CONFIG_BACKUP_DATE_RE.test(f)).sort();
    for (const stale of backups.slice(0, Math.max(0, backups.length - MAX_CONFIG_BACKUPS))) {
      try { rmSync(join(CONFIG_DIR, stale)); } catch { /* ignore individual cleanup errors */ }
    }
  } catch (error) {
    debug('[config] backupConfigFile failed:', error instanceof Error ? error.message : error);
  }
}

export function ensureConfigDir(): void {
  if (configDirInitialized) return;

  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }

  // Snapshot an existing config.json (dated, keep last 3) before anything can
  // mutate or — in a failure path — overwrite the workspace registry.
  backupConfigFile();
  mendConfigFile();
  // Initialize bundled docs (creates ~/.nexgile-opencode/docs/ with sources.md, agents.md, permissions.md)
  initializeDocs();

  // Initialize config defaults
  ensureConfigDefaults();

  // Initialize tool icons (CLI tool icons for turn card display)
  ensureToolIcons();

  configDirInitialized = true;
}

export function loadStoredConfig(): StoredConfig | null {
  try {
    if (!existsSync(CONFIG_FILE)) {
      return null;
    }
    const config = storedConfig() ?? earlierConfig();
    if (!config) return null;

    // An entry that is none (`null`, or one without a folder) took all the others away with it (#2305)
    const workspaces = config.workspaces.filter(w => typeof w?.id === 'string' && typeof w.rootPath === 'string');
    if (workspaces.length < config.workspaces.length) noteBrokenFile(CONFIG_FILE);
    config.workspaces = workspaces;
    if (config.llmConnections) config.llmConnections = [config.llmConnections].flat().filter(connection => typeof connection?.slug === 'string');

    // Expand path variables (~ and ${HOME}) for portability
    for (const workspace of config.workspaces) {
      workspace.rootPath = expandPath(workspace.rootPath);
    }

    // Validate active workspace exists
    const activeWorkspace = config.workspaces.find(w => w.id === config.activeWorkspaceId);
    if (!activeWorkspace) {
      // Default to first workspace
      config.activeWorkspaceId = config.workspaces[0]?.id || null;
    }

    // Ensure workspace folder structure exists for all workspaces.
    // Failures here are non-fatal — the workspace will be re-created on next access.
    for (const workspace of config.workspaces) {
      if (!isValidWorkspace(workspace.rootPath)) {
        try {
          createWorkspaceAtPath(workspace.rootPath, workspace.name);
        } catch (wsError) {
          debug('[config] Failed to create workspace at', workspace.rootPath, ':', wsError instanceof Error ? wsError.message : wsError);
        }
      }
    }

    return config;
  } catch (error) {
    debug('[config] loadStoredConfig failed:', error instanceof Error ? error.message : error);
    return null;
  }
}

// Legacy credential helpers removed - use connection-aware credential lookup instead:
// - getAnthropicApiKey() → credentialManager.getLlmApiKey(connectionSlug)
// - getClaudeOAuthToken() → credentialManager.getLlmOAuth(connectionSlug)

export function saveConfig(config: StoredConfig): void {
  ensureConfigDir();

  // Convert paths to portable form (~ prefix) for cross-machine compatibility
  const storageConfig: StoredConfig = {
    ...config,
    workspaces: config.workspaces.map(ws => ({
      ...ws,
      rootPath: toPortablePath(ws.rootPath),
    })),
  };

  const text = JSON.stringify(storageConfig, null, 2);
  saveFileSync(CONFIG_FILE, text);
  saveSecondCopy(text);
}

// Note: getDefaultWorkingDirectory/setDefaultWorkingDirectory removed
// Working directory is now stored per-workspace in workspace config.json (defaults.workingDirectory)
// Note: getDefaultPermissionMode/getEnabledPermissionModes removed
// Permission settings are now stored per-workspace in workspace config.json (defaults.permissionMode, defaults.cyclablePermissionModes)

export function getConfigPath(): string {
  return CONFIG_FILE;
}

/**
 * Clear all configuration and credentials (for logout).
 * Deletes config file and credentials file.
 */
export async function clearAllConfig(): Promise<void> {
  // Delete config file, and the copy that would bring it back
  for (const file of [CONFIG_FILE, CONFIG_LAST_SAVED_FILE]) rmSync(file, { force: true });

  // Delete credentials file
  const credentialsFile = join(CONFIG_DIR, 'credentials.enc');
  if (existsSync(credentialsFile)) {
    rmSync(credentialsFile);
  }

  // Optionally: Delete workspace data (conversations)
  const workspacesDir = join(CONFIG_DIR, 'workspaces');
  if (existsSync(workspacesDir)) {
    rmSync(workspacesDir, { recursive: true });
  }
}

export const TOOL_ICONS_DIR_NAME = 'tool-icons';

/**
 * Returns the path to the tool-icons directory: ~/.nexgile-opencode/tool-icons/
 */
export function getToolIconsDir(): string {
  return join(CONFIG_DIR, TOOL_ICONS_DIR_NAME);
}

/**
 * Ensure tool-icons directory exists and has bundled defaults.
 * Resolves bundled path automatically via getBundledAssetsDir('tool-icons').
 * Copies bundled tool-icons.json and icon files on first run.
 * Only copies files that don't already exist (preserves user customizations).
 */
export function ensureToolIcons(): void {
  const toolIconsDir = getToolIconsDir();

  // Create tool-icons directory if it doesn't exist
  if (!existsSync(toolIconsDir)) {
    mkdirSync(toolIconsDir, { recursive: true });
  }

  // Resolve bundled tool-icons directory via shared asset resolver
  const bundledToolIconsDir = getBundledAssetsDir('tool-icons');
  if (!bundledToolIconsDir) {
    return;
  }

  // Copy each bundled file if it doesn't exist in the target dir
  // This includes tool-icons.json and all icon files (png, ico, svg, jpg)
  try {
    const bundledFiles = readdirSync(bundledToolIconsDir);
    for (const file of bundledFiles) {
      const destPath = join(toolIconsDir, file);
      if (!existsSync(destPath)) {
        const srcPath = join(bundledToolIconsDir, file);
        copyFileSync(srcPath, destPath);
      }
    }
  } catch {
    // Ignore errors — tool icons are optional enhancement
  }

  removeUpstreamCliToolIcon(join(toolIconsDir, 'tool-icons.json'));
}

/**
 * Earlier versions installed a "Craft Agent" icon for the upstream `craft-agent` CLI, which the app
 * no longer ships; Settings listed it (QA 2026-11-10 item 16). Drop that entry, unchanged as it was
 * installed, from the user's copy; anything the user added or edited stays.
 */
export function removeUpstreamCliToolIcon(configPath: string): void {
  try {
    if (!existsSync(configPath)) return;
    const config = JSON.parse(readFileSync(configPath, 'utf-8')) as { tools?: Array<Record<string, unknown>> };
    if (!Array.isArray(config.tools)) return;
    const tools = config.tools.filter(tool => !(tool?.id === 'craft-agent' && tool?.displayName === 'Craft Agent'));
    if (tools.length === config.tools.length) return;
    saveFileSync(configPath, `${JSON.stringify({ ...config, tools }, null, 2)}\n`);
  } catch {
    // Leave the file as it is
  }
}

/** Settings for the Excel and PowerPoint add-ins (the desktop app's local Office bridge). */
export interface OfficeAddinsSettings {
  /** Run the local HTTPS bridge the add-ins connect to (default: false) */
  enabled: boolean;
  /** Port on localhost (default: 47318) */
  port?: number;
  /** Workspace where questions asked from the add-ins start sessions (default: the first workspace) */
  workspaceId?: string;
}
