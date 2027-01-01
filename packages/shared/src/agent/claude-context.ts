/**
 * Claude Context Factory
 *
 * Creates a SessionToolContext implementation for Claude with full access
 * to Electron internals, credential managers, MCP validation, etc.
 *
 * This enables the shared handlers in session-tools-core to work with
 * Claude's full feature set.
 */

import { isProjectMcpApproved } from '../mcp-config/project-files.ts';
import { withMarketplaceSecrets } from '../mcp-config/marketplace.ts';
import { getCredentialManager } from '../credentials/index.ts';
import { existsSync, writeFileSync, readdirSync, statSync, mkdirSync } from '../utils/guarded-fs.ts';
import { join, basename } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import type {
  SessionToolContext,
  SessionToolCallbacks,
  FileSystemInterface,
  CredentialManagerInterface,
  ValidatorInterface,
  LoadedSource,
  StdioMcpConfig,
  StdioValidationResult,
  HttpMcpConfig,
  McpValidationResult,
  ApiTestResult,
  SourceConfig,
  DeveloperFeedback,
} from '@nexgile/session-tools-core';
import {
  validateConfig,
  validateSource,
  validateAllSources,
  validateStatuses,
  validatePreferences,
  validateAll,
  validateSkill,
  validateWorkspacePermissions,
  validateSourcePermissions,
  validateAllPermissions,
  validateToolIcons,
} from '../config/validators.ts';
import { validateAutomations } from '../automations/index.ts';
import {
  validateMcpConnection as validateMcpConnectionImpl,
  validateStdioMcpConnection as validateStdioMcpConnectionImpl,
} from '../mcp/validation.ts';
import {
  loadSourceConfig as loadSourceConfigImpl,
  saveSourceConfig as saveSourceConfigImpl,
  getSourcePath,
} from '../sources/storage.ts';
import type { FolderSourceConfig, LoadedSource as SharedLoadedSource } from '../sources/types.ts';
import { adoptServerSignIn, getSourceCredentialManager, loadSource } from '../sources/index.ts';
import { expandSourceMcpEnv } from '../sources/mcp-env.ts';
import { sourcePlace } from '../sources/place.ts';
import {
  inferGoogleServiceFromUrl,
  inferSlackServiceFromUrl,
  inferMicrosoftServiceFromUrl,
  type GoogleService,
  type SlackService,
  type MicrosoftService,
} from '../sources/types.ts';
import { askForOwnSignIn, ownSignInRuleOf } from '../sources/own-sign-ins.ts';
import { isGoogleOAuthConfigured as isGoogleOAuthConfiguredImpl } from '../auth/google-oauth.ts';
import { isMicrosoftOAuthConfigured as isMicrosoftOAuthConfiguredImpl } from '../auth/microsoft-oauth.ts';
import { launchAgentScript } from '../sandbox/script-launch.ts';
import { debug } from '../utils/debug.ts';
import { workspaceFolderName } from '../utils/workspace-slug.ts';
import { getSessionPlansPath, getSessionPath, getSessionDataPath } from '../sessions/storage.ts';
import { updatePreferences as updatePreferencesImpl } from '../config/preferences.ts';
import { forChat } from '../rule-sets/in-force.ts';
import { mustNotLeadOut, readProjectBytes, readProjectText } from './core/project-files.ts';

// Re-export types that may be needed by consumers
export type { SessionToolContext, SessionToolCallbacks } from '@nexgile/session-tools-core';

/**
 * Options for creating a Claude context
 */
export interface ClaudeContextOptions {
  sessionId: string;
  workspacePath: string;
  workspaceId: string;
  onPlanSubmitted: (planPath: string) => void;
  onAuthRequest: (request: unknown) => void;
}

/**
 * Create a SessionToolContext for Claude with full capabilities.
 *
 * This provides:
 * - Full file system access
 * - Full Zod validators
 * - Credential manager with keychain access
 * - MCP connection validation
 * - Icon management
 */
export function createClaudeContext(options: ClaudeContextOptions): SessionToolContext {
  const { sessionId, workspacePath, workspaceId, onPlanSubmitted, onAuthRequest } = options;

  // File system implementation
  const fs: FileSystemInterface = {
    exists: (path: string) => existsSync(path),
    readFile: readProjectText,
    readFileBuffer: readProjectBytes,
    writeFile: (path: string, content: string) => { mustNotLeadOut(path); writeFileSync(path, content, 'utf-8'); },
    isDirectory: (path: string) => existsSync(path) && statSync(path).isDirectory(),
    readdir: (path: string) => readdirSync(path),
    stat: (path: string) => {
      const stats = statSync(path);
      return {
        size: stats.size,
        isDirectory: () => stats.isDirectory(),
      };
    },
  };

  // Callbacks implementation
  const callbacks: SessionToolCallbacks = {
    onPlanSubmitted,
    onAuthRequest: (request) => onAuthRequest(request),
  };

  // Validators implementation
  const validators: ValidatorInterface = {
    validateConfig: () => validateConfig(),
    validateSource: (wsPath: string, slug: string) => validateSource(wsPath, slug),
    validateAllSources: (wsPath: string) => validateAllSources(wsPath),
    validateStatuses: (wsPath: string) => validateStatuses(wsPath),
    validatePreferences: () => validatePreferences(),
    validatePermissions: (wsPath: string, sourceSlug?: string) => {
      if (sourceSlug) {
        return validateSourcePermissions(wsPath, sourceSlug);
      }
      return validateAllPermissions(wsPath);
    },
    validateAutomations: (wsPath: string) => validateAutomations(wsPath),
    validateToolIcons: () => validateToolIcons(),
    validateAll: (wsPath: string) => validateAll(wsPath),
    validateSkill: (wsPath: string, slug: string) => validateSkill(wsPath, slug),
  };

  // Credential manager adapter. The handlers build a source from the workspace's path; the key its credentials are
  // stored under is the one every other reader derives (workspaceFolderName), not the path's last part: that is
  // `.nexgile` for each workspace that keeps its data in its folder, where no token is ever found.
  const withStoredKey = (source: LoadedSource): SharedLoadedSource => ({
    config: source.config as unknown as FolderSourceConfig,
    guide: null, // not needed for credential operations
    folderPath: source.folderPath,
    workspaceRootPath: source.workspaceRootPath,
    workspaceId: workspaceFolderName(source.workspaceRootPath),
  });
  const credentialManager: CredentialManagerInterface = {
    hasValidCredentials: async source => !!(await getSourceCredentialManager().getToken(withStoredKey(source))),
    getToken: source => getSourceCredentialManager().getToken(withStoredKey(source)),
    refresh: source => getSourceCredentialManager().refresh(withStoredKey(source)),
  };

  // MCP validation
  const validateStdioMcpConnection = async (config: StdioMcpConfig): Promise<StdioValidationResult> => {
    try {
      const result = await validateStdioMcpConnectionImpl(config);
      return {
        success: result.success,
        error: result.error,
        toolCount: result.tools?.length,
        toolNames: result.tools,
        serverName: result.serverInfo?.name,
        serverVersion: result.serverInfo?.version,
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Validation failed' };
    }
  };

  const validateMcpConnection = async (config: HttpMcpConfig): Promise<McpValidationResult> => {
    try {
      const result = await validateMcpConnectionImpl({
        mcpUrl: config.url,
        mcpTransport: config.transport,
        mcpHeaders: config.headers,
        mcpAccessToken: config.accessToken,
        slug: config.slug,
        name: config.name,
      });
      const needsAuth = result.errorType === 'needs-auth';
      // An mcp.json has no word for a sign-in: the server's refusal says that it needs one, and where
      const asked = needsAuth && config.slug ? loadSource(workspacePath, config.slug) : null;
      const signInFound = asked ? (await adoptServerSignIn(asked, result.error)) === 'found' : false;
      return {
        success: result.success,
        error: result.error,
        needsAuth,
        ...(signInFound ? { signInFound } : {}),
        toolCount: result.tools?.length,
        toolNames: result.tools,
        serverName: result.serverInfo?.name,
        serverVersion: result.serverInfo?.version,
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Validation failed' };
    }
  };

  // Build context
  const context: SessionToolContext = {
    sessionId,
    workspacePath,
    get sourcesPath() { return join(workspacePath, 'sources'); },
    get skillsPath() { return join(workspacePath, 'skills'); },
    plansFolderPath: getSessionPlansPath(workspacePath, sessionId),
    sessionPath: getSessionPath(workspacePath, sessionId),
    dataPath: getSessionDataPath(workspacePath, sessionId),
    launchScript: (request) => launchAgentScript(sessionId, request),
    callbacks,
    fs,
    validators,
    checkSkillCreation: async (request) => {
      const { checkSkillCreation } = await import('../skills/creation-check.ts');
      return checkSkillCreation({ ...request, workspaceRoot: workspacePath });
    },
    credentialManager,
    updatePreferences: (updates: Record<string, unknown>) => {
      updatePreferencesImpl(updates as any);
    },
    submitFeedback: (feedback: DeveloperFeedback) => {
      const feedbackDir = join(CONFIG_DIR, 'feedback');
      mkdirSync(feedbackDir, { recursive: true });
      const filePath = join(feedbackDir, `${feedback.id}.json`);
      writeFileSync(filePath, JSON.stringify(feedback, null, 2), 'utf-8');
      debug('claude-context', `Developer feedback written to ${filePath}`);
    },
    // Source management
    loadSourceConfig: (sourceSlug: string): SourceConfig | null => {
      const config = loadSourceConfigImpl(workspacePath, sourceSlug);
      return config as unknown as SourceConfig | null;
    },
    saveSourceConfig: (source: SourceConfig) => {
      saveSourceConfigImpl(workspacePath, source as unknown as FolderSourceConfig);
    },

    // What this host lets a source reach (a cloud runner sets it)
    refusesSourceFolder: async (path: string) => (await sourcePlace().refusesFolder?.(path)) ?? null,
    refusesSourceHost: (host: string) => sourcePlace().refusesHost?.(host) ?? null,

    // Service inference
    inferGoogleService: (url?: string): GoogleService | undefined => {
      return inferGoogleServiceFromUrl(url);
    },
    inferSlackService: (url?: string): SlackService | undefined => {
      return inferSlackServiceFromUrl(url);
    },
    inferMicrosoftService: (url?: string): MicrosoftService | undefined => {
      return inferMicrosoftServiceFromUrl(url);
    },

    // OAuth config check
    isGoogleOAuthConfigured: (clientId?: string, clientSecret?: string): boolean => {
      return isGoogleOAuthConfiguredImpl(clientId, clientSecret);
    },
    isMicrosoftOAuthConfigured: (clientId?: string): boolean => {
      return isMicrosoftOAuthConfiguredImpl(clientId);
    },

    // MCP validation
    validateStdioMcpConnection,
    validateMcpConnection,
    isProjectMcpApproved: (projectRoot: string) => isProjectMcpApproved(projectRoot),
    addMcpSecrets: (source, mcp) => withMarketplaceSecrets(getCredentialManager(), source, mcp),
    ownSignIns: {
      has: (source) => ownSignInRuleOf({ config: source as unknown as FolderSourceConfig }) !== null,
      ask: (source) => askForOwnSignIn(sessionId, { config: source as unknown as FolderSourceConfig }),
    },
    expandMcpEnv: (sourceSlug, mcp) => {
      const expansion = forChat(sessionId, () => expandSourceMcpEnv(sourceSlug, mcp));
      return { mcp: expansion.config, message: expansion.message };
    },

    // Icon helpers (simplified - full implementation would use logo.ts)
    isIconUrl: (value: string): boolean => {
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    },

    deriveServiceUrl: (source: SourceConfig): string | null => {
      if (source.type === 'api' && source.api?.baseUrl) {
        try {
          const url = new URL(source.api.baseUrl);
          return `${url.protocol}//${url.hostname}`;
        } catch {
          return null;
        }
      }
      if (source.type === 'mcp' && source.mcp?.url) {
        try {
          const url = new URL(source.mcp.url);
          return `${url.protocol}//${url.hostname}`;
        } catch {
          return null;
        }
      }
      return null;
    },

    // Session self-management bindings are attached externally via
    // attachSessionSelfManagementBindings() — not part of the factory.
  };

  return context;
}
