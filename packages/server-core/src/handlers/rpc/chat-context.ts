/**
 * Resolve the composer's `#folder`, `#git diff`, `#url`, `#repository` and `#docs` tokens for a
 * session. Paths, git and the repository are read from the session's working directory.
 */

import { RPC_CHANNELS, CHAT_CONTEXT_PROVIDER_IDS, type ChatContextResolveRequest, type ChatContextResolveResult } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { resolveChatContext } from '../../services/chat-context'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.chatContext.RESOLVE,
] as const

export function registerChatContextHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.chatContext.RESOLVE, async (_ctx, request: ChatContextResolveRequest): Promise<ChatContextResolveResult> => {
    if (!request || !(CHAT_CONTEXT_PROVIDER_IDS as readonly string[]).includes(request.provider)) {
      return { ok: false, error: `Unknown context provider: #${String(request?.provider)}` }
    }
    const workingDirectory = request.sessionId
      ? deps.sessionManager.getSessionWorkingDirectory(request.sessionId) ?? deps.sessionManager.getSessionSnapshot(request.sessionId)?.workingDirectory
      : undefined
    const result = await resolveChatContext(request, { workingDirectory: workingDirectory ?? undefined })
    if (!result.ok) deps.platform.logger.info?.(`[chat-context] #${request.provider} not added: ${result.error}`)
    return result
  })
}
