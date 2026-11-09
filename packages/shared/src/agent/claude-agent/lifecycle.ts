/**
 * Project context, post-init checks and permission responses.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import type { PostInitResult } from '../backend/types.ts'
import { getLlmConnection } from '../../config/storage.ts'
import { getValidClaudeOAuthToken } from '../../auth/state.ts'
import { clearClaudeBedrockRoutingEnvVars, resolveAuthEnvVars } from '../../config/llm-connections.ts'
import {
  loadProjectById,
  getProjectAssetsPath,
  listProjectAssets,
  getProjectMemoryPath,
  loadProjectMemory,
} from '../../projects/storage.ts'
import { getCredentialManager } from '../../credentials/index.ts'
import { debug } from '../../utils/debug.ts'
import type { ClaudeAgent } from '../claude-agent.ts'

/**
 * Look up the bound project (if any) and return a snapshot for system-prompt injection.
 * Resolution silently no-ops when the session is unbound or the project no longer exists,
 * so this never blocks a chat() call.
 */
export function resolveProjectContext(this: ClaudeAgent): import('../../projects/types.ts').ProjectPromptContext | null {
  const projectId = this.config.session?.projectId;
  if (!projectId) return null;

  try {
    const project = loadProjectById(this.workspaceRootPath, projectId);
    if (!project) return null;
    const slug = project.config.slug;
    return {
      name: project.config.name,
      description: project.config.description,
      details: project.config.details,
      assetsPath: getProjectAssetsPath(this.workspaceRootPath, slug),
      assets: listProjectAssets(this.workspaceRootPath, slug).map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
      memoryPath: getProjectMemoryPath(this.workspaceRootPath, slug),
      memoryContent: loadProjectMemory(this.workspaceRootPath, slug) ?? undefined,
    };
  } catch (error) {
    debug(`[resolveProjectContext] Failed to load project ${projectId}:`, error);
    return null;
  }
}

/**
 * Post-construction auth setup.
 * Fetches credentials and sets process.env before the SDK subprocess spawns.
 * The subprocess spawns lazily on first chat(), so postInit() is early enough.
 */
export async function postInit(this: ClaudeAgent): Promise<PostInitResult> {
  const slug = this.config.connectionSlug;
  if (!slug) {
    return { authInjected: false, authWarning: 'No connection slug available', authWarningLevel: 'error' };
  }

  const connection = getLlmConnection(slug);
  if (!connection) {
    return { authInjected: false, authWarning: `Connection not found: ${slug}`, authWarningLevel: 'error' };
  }

  // Clear all auth env vars first for clean state.
  // Claude subprocesses must never inherit Bedrock-routing toggles from a
  // previous connection or parent process environment.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  delete process.env.ANTHROPIC_BASE_URL;
  clearClaudeBedrockRoutingEnvVars();

  // Resolve auth env vars via shared utility
  const manager = getCredentialManager();
  const result = await resolveAuthEnvVars(connection, slug, manager, getValidClaudeOAuthToken);

  if (!result.success) {
    return { authInjected: false, authWarning: result.warning, authWarningLevel: 'error' };
  }

  // Apply env vars to process.env (for SDK subprocess) and envOverrides (per-session isolation)
  for (const [key, value] of Object.entries(result.envVars)) {
    process.env[key] = value;
  }

  // Pass mini model to SDK subprocess so built-in tools like WebFetch
  // use the correct summarization model (instead of hardcoded Haiku).
  // This is critical for custom providers where the default Haiku model ID
  // doesn't exist on the provider's endpoint.
  if (this.config.miniModel) {
    process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL = this.config.miniModel;
  }

  return { authInjected: true };
}

/**
 * Respond to a pending permission request.
 * Uses permissionManager for whitelisting.
 */
export function respondToPermission(this: ClaudeAgent, requestId: string, allowed: boolean, alwaysAllow: boolean = false): void {
  this.debug(`respondToPermission: ${requestId}, allowed=${allowed}, alwaysAllow=${alwaysAllow}, pending=${this.pendingPermissions.has(requestId)}`);
  const pending = this.pendingPermissions.get(requestId);
  if (pending) {
    this.debug(`Resolving permission promise for ${requestId}`);

    // "Always Allow": remember exactly what the permission check computed (see permission-remember.ts).
    if (alwaysAllow && allowed && pending.remember) {
      this.permissionManager.remember(pending.remember);
      this.debug(`Remembered ${JSON.stringify(pending.remember)} for this session`);
    }

    pending.resolve(allowed);
    this.pendingPermissions.delete(requestId);
  } else {
    this.debug(`No pending permission found for ${requestId}`);
  }
}
