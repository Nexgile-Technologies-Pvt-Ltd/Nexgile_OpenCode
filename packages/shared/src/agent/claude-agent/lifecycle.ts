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
import { resetClaudeFoundryEnvVars, resetClaudeVertexEnvVars, resolveAuthEnvVars } from '../../config/llm-connections.ts'
// Registers the Vertex credentials-file writer resolveAuthEnvVars uses (PRV-01).
import '../../config/provider-credentials.ts'
import { loadProjectById, buildProjectPromptContext } from '../../projects/storage.ts'
import { getCredentialManager } from '../../credentials/index.ts'
import { debug } from '../../utils/debug.ts'
import type { ClaudeAgent } from '../claude-agent.ts'
import { approveCoveredPermissions } from '../core/permission-manager.ts'
import { KeyBrokerRefusal, proxyClaudeConnectionEnv } from '../key-broker.ts'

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

  // Nothing writes a connection's credentials to process.env any more (upstream v0.16.1), and
  // buildClaudeSubprocessEnv drops the ambient auth and Bedrock routing variables for the CLI, so
  // the user's own environment stays as it was. The Vertex and Foundry variables are put back to
  // what the app started with (PRV-01, COW-03).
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

  // Only this agent's CLI processes start with these (buildClaudeSubprocessEnv), never
  // process.env: every process the app starts would inherit them, the Pi subprocess and the
  // shell commands its agent runs included (upstream v0.16.1, "Claude credentials stay with
  // Claude sessions").
  const env: Record<string, string> = {
    ...result.envVars,
    // Built-in tools like WebFetch summarize with the "Haiku" model: the connection's mini
    // model, whose id a custom provider's endpoint knows (Claude's Haiku id may not exist
    // there). It wins over a route's own Haiku deployment (Foundry).
    ...(this.config.miniModel ? { ANTHROPIC_DEFAULT_HAIKU_MODEL: this.config.miniModel } : {}),
  };

  // In the cloud runner (RUN-20) the CLI gets the runner's key proxy as its endpoint and a token
  // in place of the key. The grant is kept while the connection and endpoint stay the same, since
  // a live CLI started with its token; the desktop has no broker and keeps the key.
  try {
    this.keyGrant = await proxyClaudeConnectionEnv(env, {
      sessionId: this.config.session?.id || this.keyGrantSessionId,
      connectionSlug: slug,
    }, undefined, this.keyGrant);
  } catch (error) {
    this.keyGrant = null;
    if (error instanceof KeyBrokerRefusal) {
      return recordAuthFailure.call(this, { kind: 'connection', warning: error.message });
    }
    throw error;
  }

  this.authFailure = null;
  this.connectionEnv = env;
  return { authInjected: true };
}

/** RUN-20: ends this agent's key proxy grant (its CLI processes are gone). */
export function releaseKeyGrant(this: ClaudeAgent): void {
  this.keyGrant?.grant.revoke();
  this.keyGrant = null;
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
