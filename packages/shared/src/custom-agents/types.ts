/**
 * Custom agents (E9-7, KR-28 / KR-49 / KR-123).
 *
 * A custom agent is a named profile the user picks for a session: its own
 * instructions, model, tools, permissions, resources, hooks, MCP sources and
 * welcome message. Agents come from three places:
 *
 * - **Built-in**: shipped with the app (`agents/builtin.ts`).
 * - **User**: `~/.nexgile-opencode/agents/*.md|json`, available in every workspace.
 * - **Workspace**: `<project>/.nexgile/agents/*.md|json`, for one project.
 *
 * A workspace agent overrides a user agent with the same id, and both override
 * a built-in one. The id is the file name without its extension; it is also
 * the agent's `/id` command in the composer.
 */

import type { PermissionMode } from '../agent/mode-types.ts';

export type CustomAgentScope = 'builtin' | 'user' | 'workspace';

export const CUSTOM_AGENT_SCOPES: readonly CustomAgentScope[] = ['builtin', 'user', 'workspace'];

export interface CustomAgentPermissions {
  /** Permission mode the session switches to when the agent is selected. */
  mode?: PermissionMode;
  /** Tool patterns that run without an approval prompt (in Ask mode). */
  allow?: string[];
  /** Tool patterns that are always blocked while the agent is selected. */
  deny?: string[];
}

/**
 * A hook carried by an agent: the same shape as a `.nexgile/hooks/<id>.json`
 * file (trigger, matcher, action, timeout, …), active only while the agent is
 * selected. Kept as plain data here and validated by the hooks module.
 */
export type CustomAgentHook = Record<string, unknown>;

export interface CustomAgentDefinition {
  /** File name without extension (lowercase, `[a-z0-9-_]`); the `/id` command. */
  id: string;
  /** Display name (front matter `name`, else derived from the id). */
  name: string;
  /** One line shown in the selector and the `/` menu. */
  description: string;
  /** Instructions added to the system context while the agent is selected. */
  prompt: string;
  /** Model id the session switches to when the agent is selected. */
  model?: string;
  /**
   * Tools the agent may use (patterns, see `agent/tool-categories.ts`).
   * Absent: every tool. The app's own session tools stay available unless denied.
   */
  tools?: string[];
  permissions?: CustomAgentPermissions;
  /**
   * Files added to the agent's context: `file://path`, a path or a glob,
   * relative to the project root (or absolute, or `~/…`).
   */
  resources?: string[];
  /** Hooks active while the agent is selected. */
  hooks?: CustomAgentHook[];
  /** Source (MCP server) slugs enabled for the session when the agent is selected. */
  mcpServers?: string[];
  /** Shown in an empty chat when the agent is selected. */
  welcomeMessage?: string;
  /** Emoji shown next to the name. */
  icon?: string;
  scope: CustomAgentScope;
  /** Absolute path of the definition file (user and workspace agents). */
  filePath?: string;
  /** Set when this agent hides one with the same id from a lower scope. */
  overrides?: CustomAgentScope;
}

/** A definition file that could not be loaded, and why (shown in the selector). */
export interface CustomAgentLoadIssue {
  filePath: string;
  scope: CustomAgentScope;
  messages: string[];
}

export interface CustomAgentsLoadResult {
  agents: CustomAgentDefinition[];
  issues: CustomAgentLoadIssue[];
}

/**
 * The renderer's view of an agent: everything except the prompt body and hook
 * bodies (the prompt can be long; it is read from the file when needed).
 */
export interface CustomAgentSummary {
  id: string;
  name: string;
  description: string;
  scope: CustomAgentScope;
  icon?: string;
  model?: string;
  tools?: string[];
  permissionMode?: PermissionMode;
  mcpServers?: string[];
  resources?: string[];
  hookCount: number;
  welcomeMessage?: string;
  filePath?: string;
  overrides?: CustomAgentScope;
}

export interface CustomAgentsListing {
  agents: CustomAgentSummary[];
  issues: CustomAgentLoadIssue[];
  /** The workspace's default agent for new sessions (`default` when unset). */
  defaultAgentId: string;
  /** Folders the agents were read from (for "Open folder" / "New agent"). */
  userAgentsDir: string;
  workspaceAgentsDir: string;
}

/** Input for creating a new agent file from the template. */
export interface NewCustomAgentInput {
  scope: Exclude<CustomAgentScope, 'builtin'>;
  id: string;
  name?: string;
  description?: string;
  prompt?: string;
}

/** Id of the built-in agent that means "no custom agent". */
export const DEFAULT_AGENT_ID = 'default';
