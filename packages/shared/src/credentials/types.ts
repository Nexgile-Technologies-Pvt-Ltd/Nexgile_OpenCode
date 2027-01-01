/**
 * Credential Storage Types
 *
 * Defines the types for secure credential storage using AES-256-GCM encryption.
 * Supports global and source-scoped credentials.
 *
 * Credential key format: "{type}::{scope...}"
 *
 * Examples:
 *   - anthropic_api_key::global
 *   - claude_oauth::global
 *   - source_oauth::{workspaceId}::{sourceId}
 *   - source_bearer::{workspaceId}::{sourceId}
 *   - decision_api_key::{provider}
 *   - browser_secret::{key}, browser_signin::{folder digest|environment|session}
 *   - project_secrets::{workspaceId}::{projectId}
 *   - mcp_server_secrets::{installId}
 *   - github_token::global
 *
 * Note: Using "::" as delimiter to avoid conflicts with "/" in URLs or paths.
 */

/** Types of credentials we store */
export type CredentialType =
  // Global credentials (legacy, kept for backwards compatibility)
  | 'anthropic_api_key'  // Anthropic API key for Claude
  | 'claude_oauth'       // Claude OAuth token (Max subscription)
  // LLM connection credentials (keyed by connection slug)
  | 'llm_api_key'        // API key for LLM connection
  | 'llm_oauth'          // OAuth token for LLM connection
  | 'llm_iam'            // AWS IAM credentials (accessKeyId + secretAccessKey)
  | 'llm_service_account' // GCP service account JSON
  // Workspace credentials
  | 'workspace_oauth'    // Workspace MCP OAuth token
  // Source credentials (stored at ~/.nexgile-opencode/workspaces/{ws}/sources/{slug}/)
  | 'source_oauth'       // OAuth tokens for MCP/API sources
  | 'source_bearer'      // Bearer tokens
  | 'source_apikey'      // API keys
  | 'source_basic'       // Basic auth (base64 encoded user:pass)
  // Legacy: tokens of the removed messaging gateway (issue #7). Kept only so
  // startup clean-up can find and delete them (main/removed-surfaces.ts).
  | 'messaging_bearer'
  // Page publication admin token (keyed by workspaceId + pageId)
  | 'page_publish_token' // Secret capability that authorizes publication update/unpublish
  // Decision layer (Jev / System One) API key, keyed by decision provider id via `name`
  | 'decision_api_key'
  // Optional Nexgile account sign-in, used for licensing only (#82)
  | 'nexgile_account'
  // The desktop app's Nexgile Cloud account (HND-03): one refresh token and the /api access token, nexgile_cloud::global
  | 'nexgile_cloud'
  // What opens the line of this computer to the cloud, while its person lets it use a folder (CLI-7), computer_line::global
  | 'computer_line'
  // Browser test accounts: the value of a `secret:<key>` ref of .nexgile/browser.json, keyed by the key via `name` (BRW-01)
  | 'browser_secret'
  // Browser saved sign-ins: one environment's cookies and site storage, keyed via `name` (BRW-01)
  | 'browser_signin'
  // A project's secret environment variables (PRJ-07), one JSON map per project,
  // keyed by workspaceId + projectId (in `name`)
  | 'project_secrets'
  // Secret environment variables and headers of an MCP server installed from the
  // marketplace (MCP-02), one JSON map per install, keyed by the install id (in `name`)
  | 'mcp_server_secrets'
  // Optional GitHub token for the Skills Marketplace's GitHub requests (SKL-01): github_token::global
  | 'github_token';

/** Valid credential types for validation */
const VALID_CREDENTIAL_TYPES: readonly CredentialType[] = [
  'anthropic_api_key',
  'claude_oauth',
  'llm_api_key',
  'llm_oauth',
  'llm_iam',
  'llm_service_account',
  'workspace_oauth',
  'source_oauth',
  'source_bearer',
  'source_apikey',
  'source_basic',
  'messaging_bearer',
  'page_publish_token',
  'decision_api_key',
  'nexgile_account',
  'nexgile_cloud',
  'computer_line',
  'browser_secret',
  'browser_signin',
  'project_secrets',
  'mcp_server_secrets',
  'github_token',
] as const;

/** Check if a string is a valid CredentialType */
function isValidCredentialType(type: string): type is CredentialType {
  return VALID_CREDENTIAL_TYPES.includes(type as CredentialType);
}

/** Credential identifier - determines credential store entry key */
export interface CredentialId {
  type: CredentialType;

  // LLM connection-scoped format
  /** LLM connection slug for llm_api_key/llm_oauth credentials */
  connectionSlug?: string;

  // Workspace-scoped format
  /** Workspace ID for workspace-scoped credentials */
  workspaceId?: string;
  /** Source ID for source credentials */
  sourceId?: string;
  /** Server name or API name */
  name?: string;
}

/**
 * Stored credential value in encrypted file.
 *
 * This is a generic type for all credential types (OAuth, bearer tokens, API keys, IAM, service accounts).
 * All fields except `value` are optional since not all credential types use them.
 *
 * Note: `clientId` is optional here unlike `OAuthCredentials` (in storage.ts)
 * where it's required, because this type also covers bearer tokens and API keys
 * which don't have a clientId.
 */
export interface StoredCredential {
  /** The secret value (API key, access token, or primary credential) */
  value: string;
  /** OAuth refresh token */
  refreshToken?: string;
  /** OAuth token expiration (Unix timestamp ms) */
  expiresAt?: number;
  /** OAuth client ID (needed for token refresh) */
  clientId?: string;
  /** OAuth client secret (needed for Google token refresh - Google requires both ID and secret) */
  clientSecret?: string;
  /** Token type (e.g., "Bearer") */
  tokenType?: string;
  /** Where the credential came from: 'native' (our OAuth), 'cli' (Claude CLI import) */
  source?: 'native' | 'cli';
  /**
   * OIDC id_token (JWT with user identity claims).
   * Used by OpenAI/Codex which returns both id_token and access_token.
   * The `value` field stores access_token, this field stores id_token.
   */
  idToken?: string;

  // --- AWS IAM credentials (for llm_iam type) ---

  /** AWS Access Key ID (for IAM credentials) */
  awsAccessKeyId?: string;
  /** AWS Secret Access Key (for IAM credentials) - stored in `value` field */
  // awsSecretAccessKey is stored in the `value` field
  /** AWS Region (for IAM credentials) */
  awsRegion?: string;
  /** AWS Session Token (for temporary credentials) */
  awsSessionToken?: string;

  // --- GCP Service Account (for llm_service_account type) ---

  /** GCP Project ID (for service account) */
  gcpProjectId?: string;
  /** GCP Region (for service account) */
  gcpRegion?: string;
  /** Service account email (for identification) */
  serviceAccountEmail?: string;
  // Full service account JSON is stored in the `value` field
}

// Using "::" as delimiter instead of "/" because server names and API names
// could contain "/" (e.g., URLs like "https://api.example.com")
const CREDENTIAL_DELIMITER = '::';

/** Source credential types */
export const SOURCE_CREDENTIAL_TYPES = [
  'source_oauth',
  'source_bearer',
  'source_apikey',
  'source_basic',
] as const;

/** Messaging credential types */
const MESSAGING_CREDENTIAL_TYPES = [
  'messaging_bearer',
] as const;

/** Check if type is a messaging credential */
function isMessagingCredential(type: CredentialType): boolean {
  return (MESSAGING_CREDENTIAL_TYPES as readonly string[]).includes(type);
}

/** Check if type is a page publication credential (workspaceId + pageId via `name`) */
function isProjectSecretsCredential(type: CredentialType): boolean {
  return type === 'project_secrets';
}

function isPageCredential(type: CredentialType): boolean {
  return type === 'page_publish_token';
}

/** Check if type is a decision-layer credential (decision provider id via `name`) */
function isDecisionCredential(type: CredentialType): boolean {
  return type === 'decision_api_key' || type === 'browser_secret' || type === 'browser_signin' || type === 'mcp_server_secrets';
}

/** LLM connection credential types */
const LLM_CREDENTIAL_TYPES = [
  'llm_api_key',
  'llm_oauth',
  'llm_iam',
  'llm_service_account',
] as const;

/** Check if type is a source credential */
function isSourceCredential(type: CredentialType): boolean {
  return (SOURCE_CREDENTIAL_TYPES as readonly string[]).includes(type);
}

/** Check if type is an LLM connection credential */
function isLlmCredential(type: CredentialType): boolean {
  return (LLM_CREDENTIAL_TYPES as readonly string[]).includes(type);
}

/** Convert CredentialId to credential store account string */
export function credentialIdToAccount(id: CredentialId): string {
  const parts: string[] = [id.type];

  // LLM connection-scoped format:
  // llm_api_key::{connectionSlug}
  // llm_oauth::{connectionSlug}
  if (isLlmCredential(id.type) && id.connectionSlug) {
    parts.push(id.connectionSlug);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Workspace-scoped format (no source):
  // workspace_oauth::{workspaceId}
  if (id.type === 'workspace_oauth' && id.workspaceId) {
    parts.push(id.workspaceId);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Source-scoped format:
  // Source credentials: source_oauth::{workspaceId}::{sourceId}
  if (isSourceCredential(id.type) && id.workspaceId && id.sourceId) {
    parts.push(id.workspaceId);
    parts.push(id.sourceId);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Messaging-scoped format:
  // messaging_bearer::{workspaceId}::{platform}
  if (isMessagingCredential(id.type) && id.workspaceId && id.name) {
    parts.push(id.workspaceId);
    parts.push(id.name);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Page-scoped format:
  // page_publish_token::{workspaceId}::{pageId}
  if (isPageCredential(id.type) && id.workspaceId && id.name) {
    parts.push(id.workspaceId);
    parts.push(id.name);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Project-secrets format:
  // project_secrets::{workspaceId}::{projectId}
  if (isProjectSecretsCredential(id.type) && id.workspaceId && id.name) {
    parts.push(id.workspaceId);
    parts.push(id.name);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  // Decision-provider format:
  // decision_api_key::{provider}
  if (isDecisionCredential(id.type) && id.name) {
    parts.push(id.name);
    return parts.join(CREDENTIAL_DELIMITER);
  }

  parts.push('global');
  return parts.join(CREDENTIAL_DELIMITER);
}

// ============================================================
// Credential Health Check Types
// ============================================================

/** Types of credential health issues detected at startup */
export type CredentialHealthIssueType =
  | 'file_corrupted'         // Credential file exists but can't be parsed
  | 'decryption_failed'      // File exists but can't be decrypted (machine migration)
  | 'no_default_credentials' // No credentials for the default connection

/** A single credential health issue */
export interface CredentialHealthIssue {
  type: CredentialHealthIssueType
  /** Human-readable error message */
  message: string
  /** Original error if available */
  error?: string
}

/** Result of credential store health check */
export interface CredentialHealthStatus {
  /** True if credential store is healthy and usable */
  healthy: boolean
  /** List of issues found (empty if healthy) */
  issues: CredentialHealthIssue[]
}

/** Parse credential store account string back to CredentialId. Returns null if invalid. */
export function accountToCredentialId(account: string): CredentialId | null {
  const parts = account.split(CREDENTIAL_DELIMITER);
  const typeStr = parts[0];

  // Validate the type
  if (!typeStr || !isValidCredentialType(typeStr)) {
    return null;
  }

  const type = typeStr;

  // LLM connection-scoped format:
  // llm_api_key::{connectionSlug}
  // llm_oauth::{connectionSlug}
  if (isLlmCredential(type) && parts.length === 2) {
    return { type, connectionSlug: parts[1] };
  }

  // Workspace-scoped format (no source):
  // workspace_oauth::{workspaceId}
  if (type === 'workspace_oauth' && parts.length === 2) {
    return { type, workspaceId: parts[1] };
  }

  // Source-scoped format:
  // Source credentials: source_oauth::{workspaceId}::{sourceId}
  if (isSourceCredential(type) && parts.length === 3) {
    return { type, workspaceId: parts[1], sourceId: parts[2] };
  }

  // Messaging-scoped format:
  // messaging_bearer::{workspaceId}::{platform}
  if (isMessagingCredential(type) && parts.length === 3) {
    return { type, workspaceId: parts[1], name: parts[2] };
  }

  // Page-scoped format:
  // page_publish_token::{workspaceId}::{pageId}
  if (isPageCredential(type) && parts.length === 3) {
    return { type, workspaceId: parts[1], name: parts[2] };
  }

  // Project-secrets format:
  // project_secrets::{workspaceId}::{projectId}
  if (isProjectSecretsCredential(type) && parts.length === 3) {
    return { type, workspaceId: parts[1], name: parts[2] };
  }

  // Decision-provider format:
  // decision_api_key::{provider}
  if (isDecisionCredential(type) && parts.length === 2 && parts[1] && parts[1] !== 'global') {
    return { type, name: parts[1] };
  }

  if (parts.length === 2 && parts[1] === 'global') {
    return { type };
  }

  // Unknown format
  return null;
}
