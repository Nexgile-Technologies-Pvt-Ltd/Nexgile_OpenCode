/**
 * Project context, post-init checks and permission responses.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import type { PostInitResult } from '../backend/types.ts'
import type { ClaudeAuthFailure } from '../backend/claude/auth-failure.ts'
import { getLlmConnection } from '../../config/storage.ts'
import { getValidClaudeOAuthToken } from '../../auth/state.ts'
import { clearClaudeBedrockRoutingEnvVars, resetClaudeFoundryEnvVars, resetClaudeVertexEnvVars, resolveAuthEnvVars } from '../../config/llm-connections.ts'
// Registers the Vertex credentials-file writer resolveAuthEnvVars uses (PRV-01).
import '../../config/provider-credentials.ts'
import { loadProjectById, buildProjectPromptContext } from '../../projects/storage.ts'
import { getCredentialManager } from '../../credentials/index.ts'
import { debug } from '../../utils/debug.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { approveCoveredPermissions } from '../core/permission-manager.ts'

/**
 * Look up the bound project (if any) and return a snapshot for system-prompt injection.
 * Resolution silently no-ops when the session is unbound or the project no longer exists,
 * so this never blocks a chat() call.
 */
export function resolveProjectContext(
  this: ClaudeAgent,
  memoryPolicy?: import('@nexgile/session-tools-core').SessionMemoryPolicy,
): import('../../projects/types.ts').ProjectPromptContext | null {
  const projectId = this.config.session?.projectId;
  // Memory off: the project block keeps its context and assets but no memory.
  const memoryMode = memoryPolicy?.mode ?? 'learn';
  if (!projectId) return null;

  try {
    const project = loadProjectById(this.workspaceRootPath, projectId);
    if (!project) return null;
    return buildProjectPromptContext(this.workspaceRootPath, project, memoryMode);
  } catch (error) {
    debug(`[resolveProjectContext] Failed to load project ${projectId}:`, error);
    return null;
  }
}

/**
 * Post-construction auth setup.
 * Fetches credentials and sets process.env before the SDK subprocess spawns.
 * The subprocess spawns lazily on first chat(), so postInit() is early enough.
 * A failure is recorded, and turns and completions then fail closed (recheckAuthFailure).
 */
export async function postInit(this: ClaudeAgent): Promise<PostInitResult> {
  try {
    return await injectConnectionAuth.call(this);
  } catch (error) {
    // The credential store could not be read or written: fail closed like any other failure,
    // or the next turn would start the CLI with whatever process.env holds. The credentials
    // may be fine, so it is a retryable error, not an expired sign-in.
    const message = error instanceof Error ? error.message : String(error);
    return recordAuthFailure.call(this, {
      kind: 'unavailable',
      warning: `Could not resolve credentials for ${this.config.connectionSlug}: ${message}`,
    });
  }
}

async function injectConnectionAuth(this: ClaudeAgent): Promise<PostInitResult> {
  const slug = this.config.connectionSlug;
  if (!slug) {
    return recordAuthFailure.call(this, { kind: 'connection', warning: 'No connection slug available' });
  }

  const connection = getLlmConnection(slug);
  if (!connection) {
    return recordAuthFailure.call(this, { kind: 'connection', warning: `Connection not found: ${slug}` });
  }

  // Clear all auth env vars first for clean state.
  // Claude subprocesses must never inherit Bedrock-routing toggles from a
  // previous connection or parent process environment.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  delete process.env.ANTHROPIC_BASE_URL;
  clearClaudeBedrockRoutingEnvVars();
  resetClaudeVertexEnvVars();
  resetClaudeFoundryEnvVars();

  // Resolve auth env vars via shared utility
  const manager = getCredentialManager();
  let transientRefreshError: string | undefined;
  const result = await resolveAuthEnvVars(connection, slug, manager, async (connectionSlug) => {
    const token = await getValidClaudeOAuthToken(connectionSlug);
    transientRefreshError = token.transientRefreshError;
    return token;
  });

  if (!result.success) {
    return recordAuthFailure.call(this, {
      kind: connection.authType === 'oauth' ? 'oauth' : 'api_key',
      warning: result.warning ?? `No credentials for: ${slug}`,
      transientRefreshError,
    });
  }
  this.authFailure = null;

  // This agent's CLI processes start with these (buildClaudeSubprocessEnv). process.env gets
  // them too, for code that still reads the ambient credentials, but the next session's
  // postInit overwrites them there: a CLI started from it ran on that session's account.
  const connectionEnv = { ...result.envVars };
  for (const [key, value] of Object.entries(result.envVars)) {
    process.env[key] = value;
  }

  // Pass mini model to SDK subprocess so built-in tools like WebFetch
  // use the correct summarization model (instead of hardcoded Haiku).
  // This is critical for custom providers where the default Haiku model ID
  // doesn't exist on the provider's endpoint. It wins over a route's own
  // Haiku deployment (Foundry), as it did when only process.env carried both.
  if (this.config.miniModel) {
    process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL = this.config.miniModel;
    connectionEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL = this.config.miniModel;
  }
  this.connectionEnv = connectionEnv;

  return { authInjected: true };
}

function recordAuthFailure(this: ClaudeAgent, failure: ClaudeAuthFailure): PostInitResult {
  this.authFailure = failure;
  this.connectionEnv = null;
  return { authInjected: false, authWarning: failure.warning, authWarningLevel: 'error' };
}

/**
 * Fail closed: without its connection's credentials the CLI would sign in with
 * whatever it finds (another session's token left in process.env, or the
 * user's own Claude Code login). A recorded failure gets one more postInit(),
 * since it may have passed (network back, signed in again); returns what
 * still fails, or null.
 */
export async function recheckAuthFailure(this: ClaudeAgent): Promise<ClaudeAuthFailure | null> {
  if (this.authFailure) await this.postInit();
  return this.authFailure;
}

/**
 * Respond to a pending permission request.
 * Uses permissionManager for whitelisting.
 */
export function respondToPermission(this: ClaudeAgent, requestId: string, allowed: boolean, alwaysAllow: boolean = false): string[] {
  this.debug(`respondToPermission: ${requestId}, allowed=${allowed}, alwaysAllow=${alwaysAllow}, pending=${this.pendingPermissions.has(requestId)}`);
  const pending = this.pendingPermissions.get(requestId);
  if (!pending) {
    this.debug(`No pending permission found for ${requestId}`);
    return [];
  }
  this.debug(`Resolving permission promise for ${requestId}`);
  pending.resolve(allowed);
  this.pendingPermissions.delete(requestId);

  // "Always Allow": remember exactly what the permission check computed (see permission-remember.ts),
  // and approve the other waiting prompts it covers
  if (alwaysAllow && allowed && pending.remember) {
    this.permissionManager.remember(pending.remember);
    this.debug(`Remembered ${JSON.stringify(pending.remember)} for this session`);
    const alsoApproved = approveCoveredPermissions(this.pendingPermissions, this.permissionManager);
    if (alsoApproved.length > 0) this.debug(`Always Allow also approved ${alsoApproved.join(', ')}`);
    return alsoApproved;
  }
  return [];
}
