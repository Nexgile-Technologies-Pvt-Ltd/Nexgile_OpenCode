/**
 * Workspace Types
 *
 * Workspaces are the top-level organizational unit. Everything (sources, sessions)
 * is scoped to a workspace.
 *
 * Directory structure:
 * ~/.nexgile-opencode/workspaces/{slug}/
 *   ├── config.json      - Workspace settings
 *   ├── sources/         - Data sources (MCP, API, local)
 *   └── sessions/        - Conversation sessions
 */

import type { PermissionMode } from '../agent/mode-manager.ts';
import type { ThinkingLevel } from '../agent/thinking-levels.ts';

/**
 * A user-defined prompt chip shown on the new-chat screen.
 * Stored in workspace config.json under `chatStarters`.
 */
export interface ChatStarter {
  label: string;
  prompt: string;
}

/**
 * Local MCP server configuration
 * Controls whether stdio-based (local subprocess) MCP servers can be spawned.
 */
export interface LocalMcpConfig {
  /**
   * Whether local (stdio) MCP servers are enabled for this workspace.
   * When false, only HTTP-based MCP servers will be used.
   * Default: true (can be overridden by NEXGILE_LOCAL_MCP_ENABLED env var)
   */
  enabled: boolean;
}

/**
 * Workspace configuration (stored in config.json)
 */
export interface WorkspaceConfig {
  id: string;
  name: string;
  slug: string; // Folder name (URL-safe)

  /**
   * Default settings for new sessions in this workspace
   */
  defaults?: {
    model?: string;
    /** Default LLM connection for new sessions (slug). Overrides global default. */
    defaultLlmConnection?: string;
    enabledSourceSlugs?: string[]; // Sources to enable by default
    permissionMode?: PermissionMode; // Default permission mode ('safe', 'ask', 'guarded', 'allow-all')
    cyclablePermissionModes?: PermissionMode[]; // Which modes can be cycled with SHIFT+TAB (min 2, default: all four)
    workingDirectory?: string;
    thinkingLevel?: ThinkingLevel; // Default thinking level for new sessions (default: 'medium')
    codingMode?: boolean; // Start new sessions in coding mode (default: off)
    agentId?: string; // Default custom agent for new sessions (E9-7). Undefined = the built-in default agent.
    colorTheme?: string; // Color theme override for this workspace (preset ID). Undefined = inherit from app default.
  };

  /**
   * Profile per mode (MSH-04): mode slug → slug of the configuration profile (LLM connection) the
   * mode last ran on in this workspace. Switching a session's mode moves it to that profile.
   */
  modeProfiles?: Record<string, string>;
  /** Keep a session's profile when its mode changes (MSH-04, "Lock profile across modes"). Default: off. */
  lockProfileAcrossModes?: boolean;

  /** This workspace's skill choices by slug (Settings → Skills, SKL-05); they win over this machine's. */
  skillOverrides?: Record<string, import('../skills/overrides.ts').SkillOverrideState>;
  /** Day (YYYY-MM-DD) each choice's skill was first seen missing; forgotten after 90 days. */
  skillOverridesMissingSince?: Record<string, string>;

  /**
   * Version of the one-time permission-default migrations applied to this workspace.
   * 1: Guarded became the default mode and joined the SHIFT+TAB cycle (issue #14).
   * 2: the SHIFT+TAB list was chosen in Settings, so it stands also when it equals the default from before
   *    Edit automatically existed.
   */
  permissionDefaultsVersion?: number;

  /**
   * Local MCP server configuration.
   * Controls whether stdio-based MCP servers can be spawned in this workspace.
   * Resolution order: ENV (NEXGILE_LOCAL_MCP_ENABLED) > workspace config > default (true)
   */
  localMcpServers?: LocalMcpConfig;

  /**
   * Custom prompt chips shown on the new-chat screen for this workspace.
   * When non-empty, replaces the auto-generated source-based suggestions.
   * Capped at 3 chips.
   */
  chatStarters?: ChatStarter[];

  /**
   * Workflows (task.yaml runs) — the "Use workflows" setting. Off hides the Workflows view and
   * /workflow-run and refuses to start workflow runs. Default: on (absent).
   */
  workflows?: { enabled: boolean };

  createdAt: number;
  updatedAt: number;
}

/**
 * Workspace creation input
 */
export interface CreateWorkspaceInput {
  name: string;
  defaults?: WorkspaceConfig['defaults'];
}

/**
 * Loaded workspace with resolved sources
 */
export interface LoadedWorkspace {
  config: WorkspaceConfig;
  sourceSlugs: string[]; // Available source slugs (not fully loaded to save memory)
  sessionCount: number; // Number of sessions
}

/**
 * Workspace summary for listing (lightweight)
 */
export interface WorkspaceSummary {
  slug: string;
  name: string;
  sourceCount: number;
  sessionCount: number;
  createdAt: number;
  updatedAt: number;
}
