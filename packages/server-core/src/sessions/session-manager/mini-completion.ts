/**
 * One-off completions with a session's model connection (titles, AI commit messages).
 *
 * Part of SessionManager. Uses the session's running agent when it has one; otherwise a
 * temporary headless agent on the session's connection (or the workspace's default connection
 * for a session that has not chosen one yet), destroyed afterwards. (Title generation in
 * titles.ts predates this and keeps its own copy of the temporary-agent setup.)
 */

import { createBackendFromConnection, resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { getLlmConnection, getMiniModel } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { sessionLog, buildBackendHostRuntimeContext } from './runtime'
import type { AgentInstance, ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

export interface SessionMiniAgent {
  agent: AgentInstance
  /** Destroys a temporary agent; a no-op for the session's own agent */
  release(): void
}

/**
 * The session's agent, or a temporary one on its connection. Returns null when no model
 * connection is set up; throws when creating the temporary agent fails.
 */
export async function acquireSessionMiniAgent(managed: ManagedSession, purpose: string): Promise<SessionMiniAgent | null> {
  if (managed.agent) return { agent: managed.agent, release: () => {} }

  const workspaceDefault = loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection
  const slug = resolveSessionConnection(managed.llmConnection, workspaceDefault)?.slug
  if (!slug) return null

  const connection = getLlmConnection(slug)
  const agent = createBackendFromConnection(slug, {
    workspace: managed.workspace,
    model: managed.model,
    miniModel: connection ? (getMiniModel(connection) ?? connection.defaultModel) : undefined,
    session: {
      id: `${purpose}-${managed.id}`,
      workspaceRootPath: managed.workspace.rootPath,
      llmConnection: slug,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    },
    isHeadless: true,
  }, buildBackendHostRuntimeContext()) as AgentInstance
  try {
    await agent.postInit()
  } catch (error) {
    agent.destroy()
    throw error
  }
  sessionLog.info(`[${purpose}] Created temporary agent for session ${managed.id}`)
  return { agent, release: () => agent.destroy() }
}

/**
 * Runs `prompt` as a one-off completion with the session's model connection (its mini model).
 * Throws when the session is unknown or no model connection is set up.
 */
export async function runSessionMiniCompletion(
  this: SessionManager,
  sessionId: string,
  prompt: string,
  purpose: string,
): Promise<string | null> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error('Session not found')
  const mini = await acquireSessionMiniAgent(managed, purpose)
  if (!mini) throw new Error('No model connection is set up for this session')
  try {
    return await mini.agent.runMiniCompletion(prompt)
  } finally {
    mini.release()
  }
}
