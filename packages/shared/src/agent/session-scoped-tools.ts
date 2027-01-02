/**
 * Session-Scoped Tools
 *
 * Tools that are scoped to a specific session. Each session gets its own
 * instance of these tools with session-specific callbacks and state.
 *
 * This file is a thin adapter that wraps the shared handlers from
 * @nexgile/session-tools-core for use with the Claude SDK.
 *
 * All tool definitions, schemas, and handlers live in session-tools-core.
 * This adapter only handles:
 * - Session callback registry (per-session onPlanSubmitted, onAuthRequest, queryFn)
 * - Plan state management
 * - Claude SDK tool() wrapping with DOC_REF-enriched descriptions
 * - call_llm (backend-specific, not in registry)
 */

import { tool } from '@anthropic-ai/claude-agent-sdk';
import { getSessionPlansPath, getSessionPath } from '../sessions/storage.ts';
import { DOC_REFS } from '../docs/index.ts';
import { createClaudeContext } from './claude-context.ts';
import { createToolServer, type ToolServer } from './backend/claude/live-mcp-servers.ts';
import { workspaceFolderName } from '../utils/workspace-slug.ts';
import { SMALL_WINDOW_TOOLS } from '../mcp-config/tool-settings.ts';
import { COORDINATOR_ONLY_APP_TOOLS } from '../modes/tool-groups.ts';

// Import from session-tools-core: registry + schemas + base descriptions
import {
  SESSION_BACKEND_TOOL_NAMES,
  SESSION_TOOL_REGISTRY,
  getSessionToolDefs,
  THREAD_ONLY_TOOLS,
  TOOL_DESCRIPTIONS as BASE_DESCRIPTIONS,
  TRY_OUT_ONLY_TOOLS,
  // Types
  type ToolResult,
  type AuthRequest,
  type SessionToolFilterOptions,
} from '@nexgile/session-tools-core';
import { createLLMTool, type LLMQueryRequest, type LLMQueryResult } from './llm-tool.ts';
import { createSpawnSessionTool, type SpawnSessionFn } from './spawn-session-tool.ts';
import { createBrowserTools, type BrowserPaneFns } from './browser-tools.ts';
import { FEATURE_FLAGS } from '../feature-flags.ts';
import { getArtifactsPolicyState, getOfficeAddinsEnabled, isBrowserToolAvailable } from '../config/storage.ts';
import { isCodeGraphOffered } from '../code-graph/index.ts';
import { isCodeHistoryOffered } from '../code-history/index.ts';
import { areStacksOffered } from '../threads/stacks-offered.ts';
import { isRepositoryWikiOffered } from '../repository-wiki/offered.ts';
import { areComputersOffered } from '../computers/offered.ts';
import { areDatabasesOffered, areMapQuestionsOffered, isCompanyMapOffered } from '../databases/offered.ts';
import { isLargeFileFetchOffered } from '../large-files/index.ts';
import { computerUseOffer } from '../computer-use/settings.ts';
import { runComputerUseTool } from '../computer-use/tool.ts';
import { runDevServerTool } from '../dev-servers/tool.ts';
import { isDecisionFeatureActive } from '../decisions/resolve.ts';

// Re-export types for backward compatibility
export type {
  CredentialInputMode,
  AuthRequestType,
  AuthRequest,
  AuthResult,
  CredentialAuthRequest,
  McpOAuthAuthRequest,
  GoogleOAuthAuthRequest,
  SlackOAuthAuthRequest,
  MicrosoftOAuthAuthRequest,
  GoogleService,
  SlackService,
  MicrosoftService,
} from '@nexgile/session-tools-core';

// Re-export browser pane types for session manager wiring
export type { BrowserPaneFns } from './browser-tools.ts';

// ============================================================
// Session-Scoped Tool Callbacks (re-exported from dedicated registry module)
// ============================================================

// Re-export for all downstream consumers (index.ts, claude-agent.ts, pi-agent.ts, etc.)
export {
  type SessionScopedToolCallbacks,
  registerSessionScopedToolCallbacks,
  mergeSessionScopedToolCallbacks,
  unregisterSessionScopedToolCallbacks,
  getSessionScopedToolCallbacks,
  setOfficeToolCallbacks,
  getOfficeToolCallbacks,
  setThreadReportCallbacks,
  getThreadReportCallbacks,
  isThreadSession,
  threadHasRunSteps,
  threadLooksIntoAlarm,
  threadMeasures,
  sessionReadsReviews,
  threadTriesOut,
  setTryOutCallbacks,
  getTryOutCallbacks,
  sessionTriesOut,
  setSessionUnwatched,
  isUnwatchedSession,
  setSessionForSpecsAgent,
  isSpecsAgentSession,
  mistakeLimitOf,
  SPECS_AGENT_MISTAKE_LIMIT,
  setSessionKeptApart,
  isSessionKeptApart,
  setSessionPromptOnly,
  isPromptOnlySession,
  setSessionVerbatim,
  isVerbatimSession,
  setSessionReadScope,
  getSessionReadScope,
  setSessionHelpers,
  getSessionHelpers,
  setSessionIsHelper,
  getSessionAsHelper,
  setDelegatedCompletionCallbacks,
  getDelegatedCompletionCallbacks,
  isDelegatedTaskSession,
  setDelegatedTurnCap,
  noteDelegatedModelTurn,
  isDelegatedTurnCapReached,
  setThreadCommandEnv,
  getThreadCommandEnv,
  setThreadMergeGrant,
  getThreadMergeGrant,
  setThreadApprovals,
  getThreadApprovals,
  setThreadBranches,
  getThreadBranches,
  lookAtThreadBranches,
  setThreadFolderAccess,
  getThreadFolderAccess,
  setThreadReviewRequest,
  getThreadReviewRequest,
  forgetThreadSessions,
  type ThreadReviewRequest,
} from './session-scoped-tool-callback-registry.ts';
export type { SessionReadScope } from './core/read-scope.ts';

// Local imports for use within this file's factory function
import { getSessionScopedToolCallbacks } from './session-scoped-tool-callback-registry.ts';
import { editorOf } from './editor/index.ts';
import { isPhoneToolOffered } from './phone-tool.ts';
import { attachSessionSelfManagementBindings } from './session-self-management-bindings.ts';

/** Backend-executed session tools currently supported by the Claude adapter layer. */
export const CLAUDE_BACKEND_SESSION_TOOL_NAMES = new Set<string>([
  'call_llm',
  'spawn_session',
  'browser_tool',
  'browser_request_takeover',
  'browser_handle_dialog',
  'computer_use',
  'dev_server',
]);

/**
 * Guardrail: ensure Claude adapter wiring stays in sync with backend-mode tools
 * declared in session-tools-core. Fail fast during setup instead of runtime drift.
 */
function assertClaudeBackendSessionToolParity(): void {
  const missing = [...SESSION_BACKEND_TOOL_NAMES].filter(
    (name) => !CLAUDE_BACKEND_SESSION_TOOL_NAMES.has(name),
  );

  if (missing.length > 0) {
    throw new Error(
      `Claude session tools missing backend adapter implementations: ${missing.join(', ')}`,
    );
  }
}

// ============================================================
// Plan State Management
// ============================================================

// Map of sessionId -> last submitted plan path (for retrieval after submission)
const sessionPlanFilePaths = new Map<string, string>();

/**
 * Get the last submitted plan file path for a session
 */
export function getLastPlanFilePath(sessionId: string): string | null {
  return sessionPlanFilePaths.get(sessionId) ?? null;
}

/**
 * Set the last submitted plan file path for a session
 */
export function setLastPlanFilePath(sessionId: string, path: string): void {
  sessionPlanFilePaths.set(sessionId, path);
}

/**
 * Clear plan file state for a session
 */
export function clearPlanFileState(sessionId: string): void {
  sessionPlanFilePaths.delete(sessionId);
}

// ============================================================
// Plan Path Helpers
// ============================================================

/**
 * Get the plans directory for a session
 */
export function getSessionPlansDir(workspacePath: string, sessionId: string): string {
  return getSessionPlansPath(workspacePath, sessionId);
}

/**
 * Check if a path is within a session's plans directory
 */
export function isPathInPlansDir(path: string, workspacePath: string, sessionId: string): boolean {
  const plansDir = getSessionPlansDir(workspacePath, sessionId);
  return path.startsWith(plansDir);
}

// ============================================================
// Tool Result Converter
// ============================================================

/**
 * Convert shared ToolResult to SDK format
 */
function convertResult(result: ToolResult): { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean } {
  return {
    content: [
      ...result.content.map(c => ({ type: 'text' as const, text: c.text })),
      ...(result.images ?? []).map(image => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
    ],
    ...(result.isError ? { isError: true } : {}),
  };
}

// ============================================================
// Cache for Session-Scoped Tools
// ============================================================

/** Profile inputs for the session tool set (see `getSessionToolDefs` in session-tools-core). */
export type SessionToolProfileOptions = Pick<SessionToolFilterOptions, 'profile' | 'hasEnabledSources' | 'hasProject' | 'memory' | 'includeThreadReport' | 'includeRunSteps' | 'includeIncident' | 'includeMeasure' | 'includeReviews' | 'includeTryItOut' | 'includeTryOut' | 'forThread' | 'includeAttemptCompletion' | 'includeTeamTools' | 'forSpecsAgent' | 'forSpecsHelper' | 'includeHelpers'>;

// Cache tools by session to avoid recreating them on every query.
// We cache the tools array (expensive to build) but NOT the MCP server wrapper,
// because createToolServer returns an MCP Server instance that holds transport
// state. The SDK's query() calls connect() on it, setting _transport. On the next
// query(), connect() is called again — but if the previous Query's subprocess hasn't
// fully exited yet, _transport is still set and connect() throws
// "Already connected to a transport". Creating a fresh server wrapper per query avoids this.
const sessionToolsCache = new Map<string, ReturnType<typeof tool>[]>();

/**
 * The tools that a Claude model has in front of it at once. With Anthropic's own address the program leaves the others out of a request: the model sees their
 * names and looks up those that it wants (`ToolSearch`), one answer more for each. What a chat cannot go on without, and what only this kind of session is offered
 * (a thread's report, all that a project's chat does), is not among them.
 */
const IN_SIGHT: ReadonlySet<string> = new Set([...SMALL_WINDOW_TOOLS, ...THREAD_ONLY_TOOLS, ...TRY_OUT_ONLY_TOOLS, ...COORDINATOR_ONLY_APP_TOOLS]);

/**
 * Invalidate ALL session tool caches (e.g., when a global setting like browserToolEnabled changes).
 * This forces tools to be rebuilt on the next message for every session.
 */
export function invalidateAllSessionToolsCaches(): void {
  sessionToolsCache.clear();
}

/**
 * Clean up cached tools for a session
 */
export function cleanupSessionScopedTools(sessionId: string): void {
  const prefix = `${sessionId}::`;
  for (const key of sessionToolsCache.keys()) {
    if (key.startsWith(prefix)) {
      sessionToolsCache.delete(key);
    }
  }
}

// ============================================================
// Tool Descriptions (base from registry + Claude-specific DOC_REFS)
// ============================================================

const TOOL_DESCRIPTIONS: Record<string, string> = {
  ...BASE_DESCRIPTIONS,
  // Claude-specific enrichments with DOC_REFs
  config_validate: BASE_DESCRIPTIONS.config_validate + `\n\n**Reference:** ${DOC_REFS.sources}`,
  skill_validate: BASE_DESCRIPTIONS.skill_validate + `\n\n**Reference:** ${DOC_REFS.skills}`,
  plugin_validate: BASE_DESCRIPTIONS.plugin_validate + `\n\n**Reference:** ${DOC_REFS.plugins}`,
  mermaid_validate: BASE_DESCRIPTIONS.mermaid_validate + `\n\n**Reference:** ${DOC_REFS.mermaid}`,
  source_test: BASE_DESCRIPTIONS.source_test + `\n\n**Reference:** ${DOC_REFS.sources}`,
};

// ============================================================
// Main Factory Function
// ============================================================

/**
 * Get or create session-scoped tools for a session.
 * Returns an MCP server with all session-scoped tools registered.
 *
 * All tools come from the canonical SESSION_TOOL_DEFS registry in session-tools-core,
 * except call_llm which is backend-specific.
 */
export function getSessionScopedTools(
  sessionId: string,
  workspaceRootPath: string,
  workspaceId?: string,
  profileOptions?: SessionToolProfileOptions,
): ToolServer {
  // A coding session's tool set depends on its profile inputs, so they are part of its key.
  // The default key is unchanged: the default tool set does not depend on them.
  // The memory policy (mode, account memory) decides which memory tools are offered.
  const includeEditor = editorOf(sessionId)?.canWrite === true;
  const memoryKey = (profileOptions?.memory ? `::memory:${profileOptions.memory.mode}:${profileOptions.memory.accountMemory ? 1 : 0}` : '')
    + (profileOptions?.includeThreadReport ? '::thread' : '')
    + (profileOptions?.includeRunSteps ? '::steps' : '')
    + (profileOptions?.includeIncident ? '::incident' : '')
    + (profileOptions?.includeMeasure ? '::measure' : '')
    + (profileOptions?.includeReviews ? '::reviews' : '')
    + (profileOptions?.includeTryItOut ? '::tries' : '')
    + (profileOptions?.includeTryOut ? `::try-${profileOptions.includeTryOut}` : '')
    + (profileOptions?.forThread ? '::unwatched' : '')
    + (profileOptions?.includeTeamTools ? '::team' : '')
    + (profileOptions?.forSpecsAgent ? '::specs' : '')
    + (profileOptions?.forSpecsHelper ? '::helper' : '')
    + (profileOptions?.includeHelpers ? '::helpers' : '')
    + (profileOptions?.includeAttemptCompletion === false ? '::no-completion' : '')
    + (includeEditor ? '::editor' : '');
  const cacheKey = profileOptions?.profile === 'coding'
    ? `${sessionId}::${workspaceRootPath}::coding:${profileOptions.hasEnabledSources ? 1 : 0}:${profileOptions.hasProject ? 1 : 0}${memoryKey}`
    : `${sessionId}::${workspaceRootPath}${memoryKey}`;

  // Return cached tools if available, but always create a fresh MCP server wrapper
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tools: any[] | undefined = sessionToolsCache.get(cacheKey);
  if (!tools) {
    // Create Claude context with full capabilities
    const ctx = createClaudeContext({
      sessionId,
      workspacePath: workspaceRootPath,
      workspaceId: workspaceId || workspaceFolderName(workspaceRootPath) || '',
      onPlanSubmitted: (planPath: string) => {
        setLastPlanFilePath(sessionId, planPath);
        const callbacks = getSessionScopedToolCallbacks(sessionId);
        callbacks?.onPlanSubmitted?.(planPath);
      },
      onAuthRequest: (request: unknown) => {
        const callbacks = getSessionScopedToolCallbacks(sessionId);
        callbacks?.onAuthRequest?.(request as AuthRequest);
      },
    });

    // Attach session self-management bindings (lazy getters from callback registry)
    attachSessionSelfManagementBindings(ctx, sessionId);

    // Helper to create a tool from the canonical registry.
    // The `as any` on schema bridges a Zod generic-variance issue when .shape
    // types (ZodType<string>) flow into Record<string, ZodType<unknown>>.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function registryTool(name: string, schema: any) {
      const def = SESSION_TOOL_REGISTRY.get(name)!;
      return tool(name, TOOL_DESCRIPTIONS[name] || def.description, schema, async (args: any) => {
        const result = await def.handler!(ctx, args);
        return convertResult(result);
      }, def.readOnly ? { annotations: { readOnlyHint: true } } : undefined);
    }

    // Ensure backend-mode tool wiring is in sync with core metadata.
    assertClaudeBackendSessionToolParity();

    // Tool visibility is centrally filtered in session-tools-core to avoid backend drift:
    // feature flags, the "Built-in browser" setting and the agent profile (coding mode).
    const defs = getSessionToolDefs({
      includeDeveloperFeedback: FEATURE_FLAGS.developerFeedback,
      // `decide` is advertised only while the decision layer is on; the tool list
      // is built per agent, so toggling the setting applies to new sessions.
      includeDecide: isDecisionFeatureActive('decideTool'),
      // Users with external browser tools (Playwright, Puppeteer, etc.) can disable the built-in one.
      // Settings > Browser: "Let the agent use a browser", and for Coding mode "Check UI changes in the browser" (BRW-01).
      includeBrowser: isBrowserToolAvailable(profileOptions?.profile),
      // Office add-in tools while the Office bridge is turned on (Settings → Office add-ins).
      includeOffice: getOfficeAddinsEnabled(),
      // Computer use is off unless the user turned it on (Settings > App > Computer use, or `/computer-use`
      // in this chat), and is not offered while the desktop app knows it cannot work here (no
      // X11/xdotool, macOS permissions).
      includeComputerUse: computerUseOffer(sessionId),
      // The phones of a cloud workspace (MCH-8)
      includePhones: isPhoneToolOffered(),
      // The nxgraph_* tools while this host keeps code graphs (Settings > App > Code graph).
      includeCodeGraph: isCodeGraphOffered(),
      includeCodeHistory: isCodeHistoryOffered(),
      // PRQ-10: a coordinator's stacks of pull requests, where they are switched on
      includeStacks: areStacksOffered(),
      includeRepositoryWiki: isRepositoryWikiOffered(),
      includeDatabases: areDatabasesOffered(),
      includeCompanyMap: isCompanyMapOffered(),
      includeMapQuestions: areMapQuestionsOffered(),
      includeComputers: areComputersOffered(sessionId),
      // fetch_large_file where this host fetches files kept in Git LFS (the cloud runner, RPO-11).
      includeLargeFiles: isLargeFileFetchOffered(),
      includeEditor,
      // ART-37: no artifact or page tool while artifacts are turned off (by the person or the organisation)
      includeArtifacts: getArtifactsPolicyState().enabled,
      // Tools that cannot run on this platform (script_sandbox on Windows) are not offered
      platform: process.platform,
      ...profileOptions,
    });
    const visible = new Set(defs.map(def => def.name));

    // Registry tools — all tools with handlers
    tools = defs
      .filter(def => def.handler !== null) // Backend-specific tools are added below
      .map(def => registryTool(def.name, def.inputSchema.shape));

    // Add call_llm — backend-specific (not in registry handler)
    if (visible.has('call_llm')) {
      const sessionPath = getSessionPath(workspaceRootPath, sessionId);
      tools.push(
        createLLMTool({
          sessionId,
          sessionPath,
          getQueryFn: () => {
            const callbacks = getSessionScopedToolCallbacks(sessionId);
            return callbacks?.queryFn;
          },
        }),
      );
    }

    // Add spawn_session — backend-specific (not in registry handler)
    if (visible.has('spawn_session')) {
      tools.push(
        createSpawnSessionTool({
          sessionId,
          getSpawnSessionFn: () => {
            const callbacks = getSessionScopedToolCallbacks(sessionId);
            return callbacks?.spawnSessionFn;
          },
        }),
      );
    }

    // Add browser_* tools — backend-specific (requires BrowserPaneManager in Electron)
    if (visible.has('browser_tool') || visible.has('browser_request_takeover') || visible.has('browser_handle_dialog')) {
      tools.push(
        ...createBrowserTools({
          sessionId,
          getBrowserPaneFns: () => {
            const callbacks = getSessionScopedToolCallbacks(sessionId);
            return callbacks?.browserPaneFns;
          },
          getModelVision: () => getSessionScopedToolCallbacks(sessionId)?.browserModelVision?.(),
          sessionPath: getSessionPath(workspaceRootPath, sessionId),
          onTextOnly: (model) => getSessionScopedToolCallbacks(sessionId)?.onBrowserTextOnly?.(model),
        }).filter(t => visible.has(t.name)),
      );
    }

    // Add computer_use — backend-specific (the desktop app captures the screen and sends input)
    if (visible.has('computer_use')) {
      const def = defs.find(def => def.name === 'computer_use')!;
      const sessionPath = getSessionPath(workspaceRootPath, sessionId);
      // `as any`: the same Zod generic-variance bridge as registryTool() above.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const schema = def.inputSchema.shape as any;
      tools.push(
        tool('computer_use', def.description, schema, async (args: Record<string, unknown>) => {
          const output = await runComputerUseTool({
            input: args,
            fns: getSessionScopedToolCallbacks(sessionId)?.computerUseFns,
            sessionPath,
            getModelSupport: () => getSessionScopedToolCallbacks(sessionId)?.computerUseModelSupport?.(),
          });
          const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [
            { type: 'text', text: output.text },
          ];
          if (output.image) content.push({ type: 'image', data: output.image.data, mimeType: output.image.mimeType });
          return output.isError ? { content, isError: true } : { content };
        }),
      );
    }

    // Add dev_server — backend-specific (the desktop app runs the command in a named terminal)
    if (visible.has('dev_server')) {
      const def = SESSION_TOOL_REGISTRY.get('dev_server')!;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const schema = def.inputSchema.shape as any;
      tools.push(
        tool('dev_server', def.description, schema, async (args: Record<string, unknown>) => {
          const output = await runDevServerTool({ input: args, fns: getSessionScopedToolCallbacks(sessionId)?.devServerFns });
          const content = [{ type: 'text' as const, text: output.text }];
          return output.isError ? { content, isError: true } : { content };
        }),
      );
    }

    for (const one of tools) if (IN_SIGHT.has(one.name)) one._meta = { ...one._meta, 'anthropic/alwaysLoad': true };
    sessionToolsCache.set(cacheKey, tools);
  }

  // Always create a fresh MCP server wrapper to avoid "Already connected to a transport"
  // race condition when queries are sent back-to-back (see comment on sessionToolsCache).
  return createToolServer({
    name: 'session',
    version: '1.0.0',
    tools,
  });
}
