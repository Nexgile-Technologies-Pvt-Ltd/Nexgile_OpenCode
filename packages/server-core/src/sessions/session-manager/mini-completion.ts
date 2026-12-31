/**
 * One-off completions with a session's model connection (titles, AI commit messages).
 *
 * Part of SessionManager. Uses the session's running agent when it has one; otherwise a
 * temporary headless agent on the session's connection (or the workspace's default connection
 * for a session that has not chosen one yet), destroyed afterwards. (Title generation in
 * titles.ts predates this and keeps its own copy of the temporary-agent setup.)
 */

import { createBackendFromConnection, resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { NO_ANSWER_WITHIN_LIMIT, SIDE_REQUEST_MAX_TOKENS, type LLMQueryOptions } from '@nexgile/shared/agent'
import { modelBeside, withoutAutoModel } from '@nexgile/shared/agent/model-router'
import { getActiveWorkspace, getAllowedConnectionModel, getDefaultModelsForConnection, getHookModel, getHookProfile, getLlmConnection, getUtilityModel, getWorkspaces, type LlmConnection } from '@nexgile/shared/config'
import { modelPricesOf, priceBilledTokens } from '@nexgile/shared/config/profile-settings'
import type { HookProfileRequest } from '@nexgile/shared/hooks/profile-asker'
import type { RunModel } from '@nexgile/shared/threads/run-models'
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
    miniModel: connection ? getUtilityModel(connection, managed.model) : undefined,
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

/** What the caller says of the call itself: how to stop it, how long it may take, and who reads its answer as it comes in. */
interface AskOptions {
  signal?: AbortSignal
  timeoutMs?: number
  onText?: (delta: string) => void
}

function queryOptions({ signal, timeoutMs, onText }: AskOptions): LLMQueryOptions | undefined {
  return signal || timeoutMs || onText ? { ...(signal ? { signal } : {}), ...(timeoutMs ? { timeoutMs } : {}), ...(onText ? { onTextDelta: onText } : {}) } : undefined
}

export interface SessionModelRequest extends AskOptions {
  systemPrompt: string
  prompt: string
  purpose?: string
  maxTokens?: number
  /**
   * CWK-3: another model than the session's own where its connection has one that is no small one, or the session's own. CWK-7: or this
   * one, which may belong to another connection. Absent: the model for hooks.
   */
  model?: 'other' | 'own' | RunModel
  /** What the request cost, as the provider's prices or the connection's own say it (USD), and the model that answered. */
  onCost?: (usd: number, model?: string) => void
}

/** The model that a session works with now: with "Auto", the one that its turn was given; where nobody chose one, the one that its agent has. */
export function sessionModelNow(managed: ManagedSession): string | undefined {
  const model = managed.turnModelRoute?.model ?? withoutAutoModel(managed.model) ?? managed.agent?.getModel() ?? defaultModelOf(managed)
  return model?.startsWith('pi/') ? model.slice(3) : model
}

/** What a chat where nobody chose a model gets: the default of its connection, or one that the rules allow (CTL-6). */
function defaultModelOf(managed: ManagedSession): string | undefined {
  const connection = connectionOf(managed)
  return connection ? getAllowedConnectionModel(connection, managed.id) ?? connection.defaultModel : undefined
}

const connectionOf = (managed: ManagedSession) => resolveSessionConnection(managed.llmConnection, loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection)

type Answered = Awaited<ReturnType<AgentInstance['queryLlm']>>
/** What an answer cost: by the prices of its connection where it has some. */
function costOf(result: Answered, connection: LlmConnection | null | undefined, model: string | undefined): number {
  const prices = modelPricesOf(connection, model)
  return prices ? priceBilledTokens({ input: result.inputTokens ?? 0, output: result.outputTokens ?? 0, cacheRead: 0, cacheWrite: 0 }, prices) : result.costUsd ?? 0
}

/** CWK-3: a request of whoever checks the session's work. Settings' model for hooks does not count: it is a small one, and nobody chose it for this. */
async function askNamedModel(managed: ManagedSession, request: SessionModelRequest, which: NonNullable<SessionModelRequest['model']>): Promise<string> {
  const connection = connectionOf(managed)
  const purpose = request.purpose ?? 'thread-check'
  if (typeof which === 'object' && which.connection !== connection?.slug) {
    const target = getLlmConnection(which.connection)
    if (!target) throw new Error(`The connection "${which.connection}" no longer exists`)
    sessionLog.info(`[${purpose}] Session ${managed.id}: asks ${which.model} of ${which.connection}`)
    const result = await askOnConnection(target, which.model, { ...request, purpose, workspace: managed.workspace })
    request.onCost?.(costOf(result, target, which.model), which.model)
    return result.text
  }
  const mini = await acquireSessionMiniAgent(managed, purpose)
  if (!mini) throw new Error('No model connection is set up for this session')
  try {
    const own = managed.turnModelRoute?.model ?? withoutAutoModel(managed.model) ?? connection?.defaultModel
    const other = typeof which === 'object'
      ? which.model
      : which === 'other' && connection
        ? modelBeside(connection.models?.length ? connection : { ...connection, models: getDefaultModelsForConnection(connection.providerType, connection.piAuthProvider) }, own, managed.id)
        : undefined
    const model = other ?? own
    sessionLog.info(`[${purpose}] Session ${managed.id}: asks ${model ?? 'the default model'}${other ? ` beside ${own ?? 'the default model'}` : ''}`)
    const result = await mini.agent.queryLlm(
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: request.maxTokens ?? SIDE_REQUEST_MAX_TOKENS },
      queryOptions(request),
    )
    request.onCost?.(costOf(result, connection, model), model)
    return result.text
  } finally {
    mini.release()
  }
}

/** One plain request to `model` of a connection, by a temporary agent that is gone afterwards. */
async function askOnConnection(
  connection: LlmConnection,
  model: string | undefined,
  request: AskOptions & { systemPrompt: string; prompt: string; maxTokens?: number; purpose: string; workspace: ManagedSession['workspace'] },
): Promise<Answered> {
  const { workspace } = request
  const mainModel = connection.defaultModel ?? model
  const agent = createBackendFromConnection(connection.slug, {
    workspace,
    ...(mainModel ? { model: mainModel } : {}),
    ...(model ? { miniModel: model } : {}),
    session: {
      id: `${request.purpose}-${Date.now().toString(36)}`,
      workspaceRootPath: workspace.rootPath,
      llmConnection: connection.slug,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    },
    isHeadless: true,
  }, buildBackendHostRuntimeContext()) as AgentInstance
  try {
    await agent.postInit()
    return await agent.queryLlm(
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: request.maxTokens ?? SIDE_REQUEST_MAX_TOKENS },
      queryOptions(request),
    )
  } finally {
    agent.destroy()
  }
}

/**
 * THR-06: one plain request on the session's model connection, for a check of the session's work
 * (Verify threads, Second opinion). The model is the one chosen for prompt hooks in Settings → AI:
 * the connection's fast model (the default) or the session's own.
 */
export async function askSessionModel(
  this: SessionManager,
  sessionId: string,
  request: SessionModelRequest,
): Promise<string> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error('Session not found')
  if (request.model) return askNamedModel(managed, request, request.model)
  // Settings → Hooks → Model for prompt hooks (MSH-17): a chosen profile is asked instead
  const profile = getHookProfile()
  if (profile && profile !== managed.llmConnection) {
    return askHookProfile({
      profile,
      systemPrompt: request.systemPrompt,
      prompt: request.prompt,
      fast: getHookModel() !== 'session',
      maxTokens: request.maxTokens ?? SIDE_REQUEST_MAX_TOKENS,
      workspaceRootPath: managed.workspace.rootPath,
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}),
      ...(request.onText ? { onText: request.onText } : {}),
    })
  }
  const mini = await acquireSessionMiniAgent(managed, request.purpose ?? 'thread-check')
  if (!mini) throw new Error('No model connection is set up for this session')
  try {
    const model = getHookModel() === 'session' ? managed.model : undefined
    const result = await mini.agent.queryLlm(
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: request.maxTokens ?? SIDE_REQUEST_MAX_TOKENS },
      queryOptions(request),
    )
    return result.text
  } finally {
    mini.release()
  }
}

/**
 * MSH-17: one plain request to a profile (LLM connection) other than the
 * session's, for prompt and verifier hooks (Settings → Hooks → Model for prompt
 * hooks) and THR-06 checks. A temporary headless agent on that connection, on
 * its fast model unless the user chose the main one, destroyed afterwards.
 */
export async function askHookProfile(request: HookProfileRequest): Promise<string> {
  const connection = getLlmConnection(request.profile)
  if (!connection) throw new Error(`The profile "${request.profile}" no longer exists`)
  const workspace = (request.workspaceRootPath ? getWorkspaces().find(w => w.rootPath === request.workspaceRootPath) : undefined) ?? getActiveWorkspace()
  if (!workspace) throw new Error('No workspace to ask the hook profile from')
  const model = request.fast ? getUtilityModel(connection, connection.defaultModel) ?? connection.defaultModel : connection.defaultModel
  return (await askOnConnection(connection, model, { ...request, purpose: 'hook-profile', workspace })).text
}

/**
 * THR-09: one plain request on the workspace's default connection and its main model (the
 * "window's provider and model"), with no session: a project's `/btw` side question. A temporary
 * headless agent, destroyed afterwards.
 */
export async function askWorkspaceModel(request: {
  workspaceRootPath: string
  systemPrompt: string
  prompt: string
  signal?: AbortSignal
  purpose?: string
}): Promise<{ text: string; model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number }> {
  const workspace = getWorkspaces().find(w => w.rootPath === request.workspaceRootPath)
  if (!workspace) throw new Error('The project\'s workspace was not found')
  const workspaceDefault = loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection
  const connection = resolveSessionConnection(undefined, workspaceDefault)
  if (!connection) throw new Error('No model connection is set up')
  const model = connection.defaultModel
  const agent = createBackendFromConnection(connection.slug, {
    workspace,
    ...(model ? { model } : {}),
    ...(model ? { miniModel: getUtilityModel(connection, model) ?? model } : {}),
    session: {
      id: `${request.purpose ?? 'workspace-model'}-${Date.now().toString(36)}`,
      workspaceRootPath: workspace.rootPath,
      llmConnection: connection.slug,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    },
    isHeadless: true,
  }, buildBackendHostRuntimeContext()) as AgentInstance
  try {
    await agent.postInit()
    const result = await agent.queryLlm(
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}) },
      request.signal ? { signal: request.signal } : undefined,
    )
    return result
  } finally {
    agent.destroy()
  }
}

type PageRequest = Parameters<AgentInstance['queryLlm']>[0] & { maxTokens: number }

/**
 * `maxTokens` of a page is the room for its answer ("one sentence": 120). A model that thinks first spends it on
 * thinking and writes nothing, so it is asked once more with room for that too. A model that answers with nothing of its
 * own accord is not asked, and paid, twice.
 */
export async function queryWithRoomToThink(
  agent: Pick<AgentInstance, 'queryLlm'>,
  request: PageRequest,
  options: Parameters<AgentInstance['queryLlm']>[1],
): ReturnType<AgentInstance['queryLlm']> {
  try {
    return await agent.queryLlm(request, options)
  } catch (error) {
    if (!(error instanceof Error && error.message.includes(NO_ANSWER_WITHIN_LIMIT))) throw error
  }
  return agent.queryLlm({ ...request, maxTokens: request.maxTokens + SIDE_REQUEST_MAX_TOKENS }, options)
}

/**
 * ART-76: one plain request for an artifact page's `ai.complete`: on the connection of the chat that
 * made the artifact while that chat is loaded (its model), else on the workspace's default
 * connection (its main model). No tools, files, web or history: `queryLlm` only. Null when no
 * model connection is set up.
 */
export async function askArtifactModel(
  this: SessionManager,
  request: { workspaceRootPath: string; sessionId?: string; systemPrompt: string; prompt: string; maxTokens: number; signal?: AbortSignal },
): Promise<{ text: string; inputTokens?: number; outputTokens?: number } | null> {
  const options = request.signal ? { signal: request.signal } : undefined
  const managed = request.sessionId ? this.sessions.get(request.sessionId) : undefined
  if (managed && managed.workspace.rootPath === request.workspaceRootPath) {
    const mini = await acquireSessionMiniAgent(managed, 'artifact-ai')
    if (mini) {
      try {
        const model = managed.model ?? mini.agent.getModel?.()
        const result = await queryWithRoomToThink(
          mini.agent,
          { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: request.maxTokens },
          options,
        )
        return { text: result.text, inputTokens: result.inputTokens, outputTokens: result.outputTokens }
      } finally {
        mini.release()
      }
    }
  }
  const workspace = getWorkspaces().find(w => w.rootPath === request.workspaceRootPath)
  if (!workspace) return null
  const workspaceDefault = loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection
  const connection = resolveSessionConnection(undefined, workspaceDefault)
  if (!connection) return null
  const model = connection.defaultModel
  const agent = createBackendFromConnection(connection.slug, {
    workspace,
    ...(model ? { model, miniModel: getUtilityModel(connection, model) ?? model } : {}),
    session: {
      id: `artifact-ai-${Date.now().toString(36)}`,
      workspaceRootPath: workspace.rootPath,
      llmConnection: connection.slug,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    },
    isHeadless: true,
  }, buildBackendHostRuntimeContext()) as AgentInstance
  try {
    await agent.postInit()
    const result = await queryWithRoomToThink(
      agent,
      { prompt: request.prompt, systemPrompt: request.systemPrompt, ...(model ? { model } : {}), maxTokens: request.maxTokens },
      options,
    )
    return { text: result.text, inputTokens: result.inputTokens, outputTokens: result.outputTokens }
  } finally {
    agent.destroy()
  }
}
