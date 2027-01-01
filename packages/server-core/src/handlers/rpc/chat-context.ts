/**
 * Resolve the composer's `#folder`, `#git diff`, `#url`, `#repository`, `#docs` and `#codebase`
 * tokens for a session, report provider status for the `#` menu and suggest token arguments.
 * Paths, git, the repository and the codebase index are read from the session's working directory.
 */

import {
  RPC_CHANNELS,
  CHAT_CONTEXT_PROVIDER_IDS,
  type ChatContextArgumentSuggestion,
  type ChatContextCheckFilesRequest,
  type ChatContextIgnoredFile,
  type ChatContextNamesRequest,
  type ChatContextResolveRequest,
  type ChatContextResolveResult,
  type ChatContextStatus,
  type ChatContextStatusRequest,
  type ChatContextSuggestRequest,
} from '@nexgile/shared/protocol'
import { configureCodebaseIndexes } from '@nexgile/shared/codebase-index'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type { RpcServer } from '@nexgile/server-core/transport'
import { chatContextStatus, checkContextFiles, createContextIgnore, projectNames, resolveChatContext, suggestChatContextArguments, type ContextIgnore } from '../../services/chat-context'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.chatContext.RESOLVE,
  RPC_CHANNELS.chatContext.STATUS,
  RPC_CHANNELS.chatContext.SUGGEST,
  RPC_CHANNELS.chatContext.CHECK_FILES,
  RPC_CHANNELS.chatContext.NAMES,
] as const

function isKnownProvider(provider: unknown): boolean {
  return (CHAT_CONTEXT_PROVIDER_IDS as readonly unknown[]).includes(provider)
}

export function registerChatContextHandlers(server: RpcServer, deps: HandlerDeps): void {
  configureCodebaseIndexes({ logger: deps.platform.logger })

  const sessionDirectory = (sessionId: string | undefined): string | undefined => {
    if (!sessionId) return undefined
    return deps.sessionManager.getSessionWorkingDirectory(sessionId) ?? deps.sessionManager.getSessionSnapshot(sessionId)?.workingDirectory ?? undefined
  }

  /**
   * The agent ignore files for a session's `#token` context: the same project root the agent's
   * tools use (working directory, else the workspace default), plus the session's other folders.
   */
  const contextIgnore = (sessionId: string | undefined, workingDirectory: string | undefined, additionalDirectories?: string[]): ContextIgnore => {
    let workspaceRootPath: string | undefined
    try {
      const workspaceId = sessionId ? deps.sessionManager.getSessionSnapshot(sessionId)?.workspaceId : undefined
      workspaceRootPath = workspaceId ? getWorkspaceByNameOrId(workspaceId)?.rootPath : undefined
    } catch {
      // Unknown workspace: the working directory alone is the project root
    }
    return createContextIgnore({ workspaceRootPath, workingDirectory, additionalDirectories })
  }

  server.handle(RPC_CHANNELS.chatContext.RESOLVE, async (_ctx, request: ChatContextResolveRequest): Promise<ChatContextResolveResult> => {
    if (!request || !isKnownProvider(request.provider)) {
      return { ok: false, error: `Unknown context provider: #${String(request?.provider)}` }
    }
    const additionalDirectories = request.sessionId ? deps.sessionManager.getSessionSnapshot(request.sessionId)?.additionalDirectories : undefined
    const workingDirectory = sessionDirectory(request.sessionId)
    const ignore = contextIgnore(request.sessionId, workingDirectory, additionalDirectories)
    const result = await resolveChatContext(request, { workingDirectory, additionalDirectories, sessionId: request.sessionId, ignore })
    if (!result.ok) deps.platform.logger.info?.(`[chat-context] #${request.provider} not added: ${result.error}`)
    return result
  })

  // The composer may know the project folder before the session does (a new session), so it can pass it.
  server.handle(RPC_CHANNELS.chatContext.STATUS, async (_ctx, request: ChatContextStatusRequest): Promise<ChatContextStatus | null> => {
    if (!request || !isKnownProvider(request.provider)) return null
    const workingDirectory = request.workingDirectory || sessionDirectory(request.sessionId)
    try {
      return await chatContextStatus(request, { workingDirectory, sessionId: request.sessionId })
    } catch (error) {
      return { state: 'error', error: error instanceof Error ? error.message : String(error) }
    }
  })

  server.handle(RPC_CHANNELS.chatContext.SUGGEST, async (_ctx, request: ChatContextSuggestRequest): Promise<ChatContextArgumentSuggestion[]> => {
    if (!request || !isKnownProvider(request.provider) || typeof request.query !== 'string') return []
    const workingDirectory = request.workingDirectory || sessionDirectory(request.sessionId)
    try {
      return await suggestChatContextArguments(request, { workingDirectory, sessionId: request.sessionId, ignore: contextIgnore(request.sessionId, workingDirectory) })
    } catch {
      return []
    }
  })

  // `#current`, `#code` and Cmd/Ctrl+L carry editor content the renderer reads itself: it asks here
  // before sending, so an open editor tab cannot send a file the ignore files exclude.
  server.handle(RPC_CHANNELS.chatContext.CHECK_FILES, async (_ctx, request: ChatContextCheckFilesRequest): Promise<ChatContextIgnoredFile[]> => {
    const paths = Array.isArray(request?.paths) ? request.paths.filter((p): p is string => typeof p === 'string') : []
    if (paths.length === 0) return []
    const workingDirectory = sessionDirectory(request.sessionId)
    const additionalDirectories = request.sessionId ? deps.sessionManager.getSessionSnapshot(request.sessionId)?.additionalDirectories : undefined
    return checkContextFiles(paths, contextIgnore(request.sessionId, workingDirectory, additionalDirectories))
  })
  // Dictation: how the project's files, functions and packages are written
  server.handle(RPC_CHANNELS.chatContext.NAMES, async (_ctx, request: ChatContextNamesRequest | undefined): Promise<string[]> => {
    const workingDirectory = request?.workingDirectory || sessionDirectory(request?.sessionId)
    if (!workingDirectory) return []
    try {
      return await projectNames(workingDirectory, contextIgnore(request?.sessionId, workingDirectory))
    } catch {
      return []
    }
  })
}
