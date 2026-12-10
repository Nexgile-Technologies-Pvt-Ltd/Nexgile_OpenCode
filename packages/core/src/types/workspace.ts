/**
 * Workspace and authentication types
 */

/**
 * How MCP server should be authenticated (workspace-level)
 * Note: Different from SourceMcpAuthType which uses 'oauth' | 'bearer' | 'none' for individual sources
 */
export type McpAuthType = 'workspace_oauth' | 'workspace_bearer' | 'public';

/**
 * Client-facing workspace DTO — safe to send over RPC to remote clients.
 * Does not expose server-internal filesystem paths.
 */
export interface WorkspaceInfo {
  id: string;
  name: string;
  slug: string;              // Server-computed from rootPath basename
  lastAccessedAt?: number;
  iconUrl?: string;
  mcpUrl?: string;
  mcpAuthType?: McpAuthType;
}

/**
 * Full workspace with server-internal details.
 * Used by server code and local Electron renderer (LOCAL_ONLY channels).
 */
export interface Workspace extends WorkspaceInfo {
  rootPath: string;        // Absolute path to local workspace folder (metadata, config).
  createdAt: number;
  /**
   * Set for a cloud workspace opened from the desktop (HND-05, #470): its chats and threads live in that Nexgile Cloud
   * workspace and reach it through the runner gateway. A new field, not the removed `remoteServer` (an entry with
   * `remoteServer` is still removed at startup, even if it has `cloud` too).
   */
  cloud?: CloudWorkspaceTarget;
}

/**
 * Where a cloud workspace lives (HND-05): the Nexgile Cloud address, the organisation and the workspace's id. No token:
 * the routed client asks the computer's cloud account for one on every connect.
 */
export interface CloudWorkspaceTarget {
  /** The Nexgile Cloud address (canonical, as the cloud account's), e.g. `https://code.nexgile.com`. */
  apiUrl: string;
  orgId: string;
  /** The organisation's name when the workspace was added (shown in the switcher). */
  orgName: string;
  workspaceId: string;
}

/**
 * Authentication type for AI provider
 * - api_key: Anthropic API key
 * - oauth_token: Claude Max OAuth (Anthropic)
 * - codex_oauth: ChatGPT Plus OAuth via Codex app-server
 * - codex_api_key: OpenAI API key via Codex (OpenRouter, Vercel AI Gateway compatible)
 */
export type AuthType = 'api_key' | 'oauth_token' | 'codex_oauth' | 'codex_api_key';

/**
 * OAuth credentials from a fresh authentication flow.
 * Used for temporary state in UI components before saving to credential store.
 */
export interface OAuthCredentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId: string;
  tokenType: string;
}

// Config stored in JSON file (credentials stored in encrypted file, not here)
export interface StoredConfig {
  authType?: AuthType;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeSessionId: string | null;  // Currently active session (primary scope)
  model?: string;
}

