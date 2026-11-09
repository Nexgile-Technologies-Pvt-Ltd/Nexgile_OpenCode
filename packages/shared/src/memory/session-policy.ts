/**
 * Resolve the memory policy of a running session.
 *
 * SessionManager registers a live `getMemoryPolicyFn` per session (it knows the session's
 * memory switch, whether it is a sub-agent, and its project). Without one (tests, the
 * CLI, a mini agent), the policy is resolved from the settings and the fields the agent
 * was created with.
 */

import { resolveMemoryPolicy, type SessionMemoryPolicy } from '@nexgile/session-tools-core';
import { getSessionScopedToolCallbacks } from '../agent/session-scoped-tool-callback-registry.ts';
import { loadProjectById } from '../projects/storage.ts';
import { getMemorySettings } from './settings.ts';

export interface SessionMemoryFields {
  projectId?: string;
  memoryEnabled?: boolean;
  memoryReadOnly?: boolean;
}

/** Resolve a policy from the settings, the session's fields and its project's config. */
export function resolveMemoryPolicyForSession(workspaceRootPath: string, session: SessionMemoryFields | undefined): SessionMemoryPolicy {
  let projectUsesAccountMemory: boolean | undefined;
  let hasProject = false;
  if (session?.projectId && workspaceRootPath) {
    try {
      const project = loadProjectById(workspaceRootPath, session.projectId);
      if (project) {
        hasProject = true;
        projectUsesAccountMemory = project.config.useAccountMemory !== false;
      }
    } catch {
      // A broken project folder never blocks a turn; treat the session as unbound.
    }
  }
  return resolveMemoryPolicy({
    settings: getMemorySettings(),
    sessionMemoryEnabled: session?.memoryEnabled,
    readOnly: session?.memoryReadOnly,
    hasProject,
    projectUsesAccountMemory,
  });
}

/** The live policy for `sessionId`: SessionManager's when registered, else resolved from `fallback`. */
export function getSessionMemoryPolicy(
  sessionId: string | undefined,
  workspaceRootPath: string,
  fallback: SessionMemoryFields | undefined,
): SessionMemoryPolicy {
  const live = sessionId ? getSessionScopedToolCallbacks(sessionId)?.getMemoryPolicyFn : undefined;
  if (live) {
    try {
      return live();
    } catch {
      // Fall through to the static resolution.
    }
  }
  return resolveMemoryPolicyForSession(workspaceRootPath, fallback);
}
