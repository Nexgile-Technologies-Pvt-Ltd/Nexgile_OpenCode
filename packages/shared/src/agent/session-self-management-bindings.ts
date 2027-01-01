/**
 * Session Self-Management Bindings
 *
 * Attaches the session-scoped tool properties (session management, tasks,
 * messaging, pages, MCP resources/prompts, decide) to a SessionToolContext using
 * Object.defineProperty with non-memoized lazy getters. Each access resolves
 * the callback from the session-scoped tool callback registry at call time,
 * so late merges and callback replacements are immediately visible without
 * recreating the context.
 *
 * Used by both the Claude and Pi agent paths to ensure a single binding
 * implementation — the root cause of #511 was that PiAgent's context was
 * missing these bindings entirely.
 *
 * Design rules:
 * - Each getter calls getSessionScopedToolCallbacks() fresh — NO memoization
 * - Returns undefined when the callback is missing — NO no-ops, NO fake data
 * - getSessionInfo is the only field that wraps (for sid ?? sessionId defaulting)
 * - All other fields return the raw registry callback directly (signatures match)
 */

import type { SessionToolContext } from '@nexgile/session-tools-core';
import { getDelegatedCompletionCallbacks, getOfficeToolCallbacks, getSessionHelpers, getSessionScopedToolCallbacks, getThreadReportCallbacks, getTryOutCallbacks } from './session-scoped-tool-callback-registry.ts';

/**
 * Attach session self-management bindings to a SessionToolContext.
 *
 * Defines lazy getters for the session-management callbacks (labels, status,
 * archive, list/info, resolve helpers), messaging, createTask, project memory
 * appends, pages, MCP source resources/prompts, and decide.
 *
 * @param context - The SessionToolContext to augment (mutated in place)
 * @param sessionId - The session ID for registry lookup and getSessionInfo defaulting
 */
export function attachSessionSelfManagementBindings(
  context: SessionToolContext,
  sessionId: string,
): void {
  // Direct pass-through bindings — signatures match, no wrapping needed.
  // Each getter resolves fresh from the registry on every access.

  Object.defineProperty(context, 'setSessionLabels', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.setSessionLabelsFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'setSessionStatus', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.setSessionStatusFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'switchMode', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.switchModeFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'askUser', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.askUserFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'checkCompletion', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.checkCompletionFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'completeTask', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.completeTaskFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'specCheckpoint', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.specCheckpointFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'planUnchangedSinceKept', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.planUnchangedSinceKeptFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'delegation', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.delegation;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'team', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.team;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'delegatedCompletion', {
    get() {
      return getDelegatedCompletionCallbacks(sessionId);
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'runSlashCommand', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.runSlashCommandFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'securityScan', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.securityScanFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'codeGraph', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.codeGraphFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'codeHistory', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.codeHistoryFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'computers', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.computersFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'databases', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.databasesFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'repositoryWiki', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.repositoryWikiFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'fetchLargeFile', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.fetchLargeFileFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'saveInEditor', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.saveInEditorFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'lookAt3dModel', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.lookAt3dModelFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'usePhone', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.phoneToolFn;
    },
    configurable: true,
    enumerable: true,
  });

  // LIV-3: kept apart from the callbacks above: they are made with the session's agent, this comes with each answer
  Object.defineProperty(context, 'askHelpers', {
    get() {
      return getSessionHelpers(sessionId);
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'startBatchWorkers', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.startBatchWorkersFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'runJourneys', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.runJourneysFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'archiveSession', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.archiveSessionFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'listSessions', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.listSessionsFn;
    },
    configurable: true,
    enumerable: true,
  });

  // listBackgroundTasks defaults sid → sessionId (like getSessionInfo)
  Object.defineProperty(context, 'listBackgroundTasks', {
    get() {
      const fn = getSessionScopedToolCallbacks(sessionId)?.listBackgroundTasksFn;
      if (!fn) return undefined;
      return (sid?: string) => fn(sid ?? sessionId);
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'resolveLabels', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.resolveLabelsFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'resolveStatus', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.resolveStatusFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'sendAgentMessage', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.sendAgentMessageFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'activateSourceInSession', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.activateSourceInSessionFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'createTask', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.createTaskFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'appendProjectMemory', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.appendProjectMemoryFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'saveToProjectLibrary', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.saveToProjectLibraryFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'getMemoryPolicy', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.getMemoryPolicyFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'readMemory', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.readMemoryFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'updateFolderInstructions', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.updateFolderInstructionsFn;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'pages', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.pages;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'artifacts', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.artifacts;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'mcpSources', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.mcpSources;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'decide', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.decide;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'plugins', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.plugins;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'prWatch', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.prWatch;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'threads', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.threads;
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'threadReport', {
    get() {
      return getThreadReportCallbacks(sessionId);
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'tryOut', {
    get() {
      return getTryOutCallbacks(sessionId);
    },
    configurable: true,
    enumerable: true,
  });

  Object.defineProperty(context, 'office', {
    get() {
      return getSessionScopedToolCallbacks(sessionId)?.office ?? getOfficeToolCallbacks();
    },
    configurable: true,
    enumerable: true,
  });

  // getSessionInfo needs wrapping to default sid → sessionId
  Object.defineProperty(context, 'getSessionInfo', {
    get() {
      const fn = getSessionScopedToolCallbacks(sessionId)?.getSessionInfoFn;
      if (!fn) return undefined;
      return (sid?: string) => fn(sid ?? sessionId);
    },
    configurable: true,
    enumerable: true,
  });
}
