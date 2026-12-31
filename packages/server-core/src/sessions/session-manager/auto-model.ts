/**
 * The "Auto" model choice at turn start: rate the turn, pick a model of the session's connection,
 * point the agent at it and record the pick on the turn's user message (shown in the transcript).
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import type { FileAttachment, SendMessageOptions } from '@nexgile/shared/protocol'
import type { Message, TurnModelRoute } from '@nexgile/core/types'
import { resolveSessionConnection } from '@nexgile/shared/agent/backend'
import { isAutoModel, routeTurnModel } from '@nexgile/shared/agent/model-router'
import { getDefaultModelsForConnection, type LlmConnection } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { rateAutoModelTurn } from '../../decisions/auto-model'
import { sessionLog } from './runtime'
import type { AgentInstance, ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** The connection an Auto session's models come from (a seam for tests). */
export function resolveAutoModelConnection(this: SessionManager, managed: ManagedSession): LlmConnection | null {
  const workspaceDefault = loadWorkspaceConfig(managed.workspace.rootPath)?.defaults?.defaultLlmConnection
  return resolveSessionConnection(managed.llmConnection, workspaceDefault)
}

/**
 * Start choosing this turn's model when the session is on Auto (`null` otherwise). Runs while the
 * agent is set up. When adaptive thinking rates the turn, its answer is reused (no second call).
 * Retries of a request keep the model it started on.
 */
export function startAutoModelRoute(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  options: SendMessageOptions | undefined,
  turn: { activationResend?: boolean; authRetry?: boolean; attachments?: FileAttachment[] },
  preTurnDecisions: Promise<unknown> | null,
): Promise<TurnModelRoute | null> | null {
  if (!isAutoModel(managed.model)) {
    managed.turnModelRoute = null
    return null
  }
  if ((turn.activationResend || turn.authRetry) && managed.turnModelRoute) return Promise.resolve(managed.turnModelRoute)
  managed.turnModelRoute = null

  const connection = this.resolveAutoModelConnection(managed)
  if (!connection) return null
  const routable = connection.models?.length
    ? connection
    : { ...connection, models: getDefaultModelsForConnection(connection.providerType, connection.piAuthProvider) }
  const needsImages = turn.attachments?.some(a => a.type === 'image') ?? false
  const log = (line: string) => sessionLog.info(line)

  return (async (): Promise<TurnModelRoute | null> => {
    // Slash commands (/compact, ...) are instructions to the app: they run on the strong model.
    if (message.trim().startsWith('/')) return routeTurnModel(routable, { demand: 3, source: 'heuristic', reasons: ['command'] }, { needsImages, sessionId: managed.id })
    // Adaptive thinking asks the decision model the same question: wait for it and reuse the answer.
    if (preTurnDecisions && this.decisionFeatureActive('adaptiveThinking')) await preTurnDecisions.catch(() => null)
    const rating = await rateAutoModelTurn({
      message,
      previousReply: managed.messages.findLast(m => m.role === 'assistant' && !m.isIntermediate)?.content,
      attachments: turn.attachments?.map(a => `${a.name} (${a.type}, ${Math.max(1, Math.round(a.size / 1024))} KB)`),
    }, {
      sessionId: managed.id,
      log,
      reuse: managed.thinkingTrace ?? null,
      // Smart intent detection ran just before (detectTurnIntent): a confident question leans fast.
      intent: managed.turnIntent ?? null,
      isActive: () => !options?.hidden && this.decisionFeatureActive('autoModel'),
    })
    return routeTurnModel(routable, rating, { needsImages, sessionId: managed.id })
  })()
    .then((route) => {
      managed.turnModelRoute = route
      if (route) sessionLog.info(`[auto-model] Session ${managed.id}: ${route.model} (${route.tier}, ${route.source}${route.reasons?.length ? `: ${route.reasons.join(', ')}` : ''})`)
      return route
    })
    .catch((e) => {
      sessionLog.warn(`[auto-model] Routing failed for session ${managed.id}, using the connection default:`, e)
      return null
    })
}

/**
 * Run this turn on the routed model and show the pick on the user's message. The session's own
 * model stays Auto; the agent's model is set again at the start of every Auto turn.
 */
export function applyTurnModelRoute(this: SessionManager, managed: ManagedSession, agent: AgentInstance, userMessage: Message, route: TurnModelRoute, optimisticMessageId?: string): void {
  if (agent.getModel() !== route.model) agent.setModel(route.model)
  userMessage.modelRoute = route
  this.persistSession(managed)
  this.sendEvent({
    type: 'turn_model_routed',
    sessionId: managed.id,
    messageId: userMessage.id,
    ...(optimisticMessageId ? { optimisticMessageId } : {}),
    route,
  }, managed.workspace.id)
}
