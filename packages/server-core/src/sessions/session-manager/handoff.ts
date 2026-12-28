/**
 * Continuing a session in a new session with a handoff summary.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { randomUUID } from 'node:crypto'
import { generateConversationSummary } from '@nexgile/shared/agent'
import { resolveBackendContext, createBackendFromResolvedContext } from '@nexgile/shared/agent/backend'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { sessionPersistenceQueue } from '@nexgile/shared/sessions'
import { getUtilityModel, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getDefaultSummarizationModel } from '@nexgile/shared/config/models'
import { sessionLog, buildBackendHostRuntimeContext } from './runtime'
import { worksForOf } from './turn-persons'
import type { AgentInstance, ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/**
 * Continue a started session in a new one with coding mode set to `codingMode` (coding mode is
 * fixed once a conversation starts, see {@link setSessionCodingMode}). The new session keeps the
 * working directory, model, connection, thinking level, permission mode, sources and project, and
 * gets a summary of this conversation as one-shot hidden context on its first turn (the same
 * handoff remote transfers use). The source session is left untouched.
 *
 * The summary is a model call that takes seconds, so the new session is returned at once and the
 * summary is attached in the background (`attachHandoffSummary`); a first message sent before it
 * is ready waits for it in `sendMessage`.
 */
export async function continueSessionInNewSession(this: SessionManager, sessionId: string, codingMode: boolean): Promise<{ sessionId: string }> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  // A project's thread stays in its project: switching Coding mode would continue it outside
  if (managed.modeLocked) throw new Error("This is a project's thread: its project chose its modes, so it cannot continue in another session.")

  const session = await this.createSession(managed.workspace.id, {
    permissionMode: managed.permissionMode,
    thinkingLevel: managed.thinkingLevel,
    workingDirectory: managed.workingDirectory ?? 'none',
    model: managed.model,
    llmConnection: managed.llmConnection,
    enabledSourceSlugs: managed.enabledSourceSlugs,
    projectId: managed.projectId,
    codingMode,
    agentId: managed.agentId,
    modeSlug: managed.modeSlug,
  }, { worksFor: worksForOf(managed) })

  const created = this.sessions.get(session.id)
  if (created) {
    const pending: Promise<void> = this.attachHandoffSummary(managed, created).finally(() => {
      if (created.pendingHandoffSummary === pending) created.pendingHandoffSummary = undefined
    })
    created.pendingHandoffSummary = pending
  }
  sessionLog.info(`Session ${sessionId}: continued in ${session.id} with coding mode ${codingMode ? 'on' : 'off'}; summarizing the conversation in the background`)
  return { sessionId: session.id }
}

/** Wait for a continued session's handoff summary, at most `handoffSummaryWaitMs`. */
export async function waitForHandoffSummary(this: SessionManager, managed: ManagedSession): Promise<void> {
  const pending = managed.pendingHandoffSummary
  if (!pending) return
  const startedAt = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const ready = await Promise.race([
    pending.then(() => true),
    new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), this.handoffSummaryWaitMs) }),
  ])
  clearTimeout(timer)
  sessionLog.info(`Session ${managed.id}: first turn waited ${Date.now() - startedAt} ms for the previous session's summary${ready ? '' : ', starting without it'}`)
}

/**
 * Summarize `source`'s conversation and give it to `target` as one-shot hidden context for its
 * first turn (`transferredSessionSummary`). Never throws: without a summary the new session just
 * starts without the earlier context.
 */
export async function attachHandoffSummary(this: SessionManager, source: ManagedSession, target: ManagedSession): Promise<void> {
  const startedAt = Date.now()
  try {
    const summary = await this.generateSessionHandoffSummary(source)
    // Deleted while the summary was generated
    if (this.sessions.get(target.id) !== target) return
    if (summary) {
      target.transferredSessionSummary = summary
      target.transferredSessionSummaryApplied = false
      this.persistSession(target)
      await sessionPersistenceQueue.flush(target.id)
    }
    sessionLog.info(`Session ${target.id}: summary of ${source.id} ${summary ? `ready (${summary.length} chars)` : 'empty'} after ${Date.now() - startedAt} ms`)
  } catch (error) {
    sessionLog.warn(`Session ${target.id}: summary of ${source.id} failed after ${Date.now() - startedAt} ms:`, error)
  }
}

// ============================================
// Export / Import / Dispatch
// ============================================

/**
 * Summarize a session's conversation for a handoff into a fresh session: remote transfer and
 * "continue in a new session" (coding mode switch). Null when there is nothing to summarize.
 */
export async function generateSessionHandoffSummary(this: SessionManager, managed: ManagedSession): Promise<string | null> {
  await this.ensureMessagesLoaded(managed)

  const messages = managed.messages
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .filter(m => !m.isIntermediate)
    .map(m => ({
      type: m.role as 'user' | 'assistant',
      content: m.content,
    }))

  if (messages.length === 0) return null

  const agent = this.createUtilityAgent(managed.workspace, {
    id: `${managed.id}-remote-transfer-summary`,
    llmConnection: managed.llmConnection,
    model: managed.model,
    managed,
  })
  try {
    // On the session's own connection or not at all: without postInit the CLI started from
    // process.env, which holds another session's credentials, or none (the user's own login).
    const { authInjected, authWarning } = await agent.postInit()
    if (!authInjected) {
      sessionLog.warn(`[handoff] No summary for ${managed.id}: ${authWarning ?? 'no credentials'}`)
      return null
    }
    return await generateConversationSummary(messages, agent.runMiniCompletion.bind(agent))
  } finally {
    agent.destroy()
  }
}

/**
 * One completion outside any session, for Nexgile Assist's Rewrite and Translate: a throwaway
 * agent on the given connection (else the workspace's default) and its mini model, with no tools,
 * destroyed after. Nothing is stored, and no session appears in the list.
 */
export async function runUtilityCompletion(
  this: SessionManager,
  workspaceId: string,
  prompt: string,
  options: { llmConnection?: string; model?: string } = {},
): Promise<string> {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error(`Workspace ${workspaceId} not found`)
  const agent = this.createUtilityAgent(workspace, { id: `utility-${randomUUID()}`, ...options })
  try {
    // As for handoff summaries: without postInit the CLI would run on process.env's credentials
    const { authInjected, authWarning } = await agent.postInit()
    if (!authInjected) throw new Error(authWarning ?? 'This connection has no credentials.')
    const text = await agent.runMiniCompletion(prompt)
    if (!text) throw new Error('The model returned no text.')
    return text
  } finally {
    agent.destroy()
  }
}

/**
 * A throwaway agent for one completion (a handoff summary, Nexgile Assist's one-shots): the
 * connection resolved as for a session, its mini model, headless. `managed` is the session it
 * works for, if any (its folders and permission mode). The caller runs `postInit()` and destroys it.
 */
export function createUtilityAgent(
  this: SessionManager,
  workspace: ManagedSession['workspace'],
  options: { id: string; llmConnection?: string; model?: string; managed?: ManagedSession },
): AgentInstance {
  const workspaceRootPath = workspace.rootPath
  const wsConfig = loadWorkspaceConfig(workspaceRootPath)
  const backendContext = resolveBackendContext({
    sessionConnectionSlug: options.llmConnection,
    workspaceDefaultConnectionSlug: wsConfig?.defaults?.defaultLlmConnection,
    managedModel: options.model || wsConfig?.defaults?.model,
  })

  const miniModel = backendContext.connection
    ? (getUtilityModel(backendContext.connection, options.model) ?? getDefaultSummarizationModel())
    : getDefaultSummarizationModel()

  const envOverrides: Record<string, string> = {
    NEXGILE_WORKSPACE_PATH: workspaceRootPath,
    ...(miniModel ? { ANTHROPIC_DEFAULT_HAIKU_MODEL: miniModel } : {}),
  }

  const managed = options.managed
  return createBackendFromResolvedContext({
    context: backendContext,
    hostRuntime: buildBackendHostRuntimeContext(),
    coreConfig: {
      workspace,
      session: {
        id: options.id,
        workspaceRootPath,
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
        workingDirectory: managed?.workingDirectory,
        sdkCwd: managed?.sdkCwd,
        model: options.model,
        llmConnection: options.llmConnection,
        permissionMode: managed?.permissionMode,
        previousPermissionMode: managed?.previousPermissionMode,
      },
      miniModel,
      envOverrides,
      isHeadless: true,
    },
    providerOptions: { piAuthProvider: backendContext.connection?.piAuthProvider },
  })
}
