/**
 * Review RPC handlers: per-file and per-hunk Accept / Reject of the file
 * changes an agent turn made (#34).
 *
 * The renderer names a turn by its Write/Edit tool call ids. The baselines
 * captured for those calls (in the session folder) decide which files can be
 * touched, so a client can only restore files the session's agent changed.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { applyReviewAction, getTurnReview, type ReviewAction, type TurnReview } from '@nexgile/shared/review'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.review.GET_TURN,
  RPC_CHANNELS.review.APPLY,
] as const

function toRequest(deps: HandlerDeps, sessionId: string, toolCallIds: unknown) {
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('A session id is required.')
  if (!Array.isArray(toolCallIds) || toolCallIds.some(id => typeof id !== 'string')) {
    throw new Error('toolCallIds must be a list of tool call ids.')
  }
  const sessionPath = deps.sessionManager.getSessionPath(sessionId)
  if (!sessionPath) throw new Error(`Session not found: ${sessionId}`)
  return { sessionPath, toolCallIds: toolCallIds as string[] }
}

function isReviewAction(value: unknown): value is ReviewAction {
  if (!value || typeof value !== 'object') return false
  const action = value as Record<string, unknown>
  if (action.type !== 'accept' && action.type !== 'reject') return false
  if (action.seen !== undefined && (!action.seen || typeof action.seen !== 'object' || Object.values(action.seen).some(file => typeof file !== 'string'))) return false
  if (action.scope === 'all') return true
  if (action.scope === 'file') return typeof action.filePath === 'string'
  if (action.scope === 'hunk') return typeof action.filePath === 'string' && typeof action.hunkId === 'string'
  return false
}

export function registerReviewHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.review.GET_TURN, async (_ctx, sessionId: string, toolCallIds: string[]): Promise<TurnReview> => {
    return getTurnReview(toRequest(deps, sessionId, toolCallIds))
  })

  server.handle(RPC_CHANNELS.review.APPLY, async (_ctx, sessionId: string, toolCallIds: string[], action: ReviewAction): Promise<TurnReview> => {
    if (!isReviewAction(action)) throw new Error('Invalid review action.')
    const request = toRequest(deps, sessionId, toolCallIds)
    const review = await applyReviewAction(request, action)
    deps.platform.logger.info(
      `REVIEW: ${action.type} ${action.scope}${'filePath' in action ? ` ${action.filePath}` : ''} in session ${sessionId}; ${review.pendingHunks} change(s) still pending`,
    )
    return review
  })
}
