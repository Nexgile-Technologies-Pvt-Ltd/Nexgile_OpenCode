/**
 * Main-process side of the composer's `#token` context providers.
 */

import type {
  ChatContextArgumentSuggestion,
  ChatContextResolveRequest,
  ChatContextResolveResult,
  ChatContextStatus,
  ChatContextStatusRequest,
  ChatContextSuggestRequest,
  ResolvedChatContext,
} from '@nexgile/shared/protocol'
import { resolveFolderContext } from './folder'
import { resolveGitDiffContext } from './git-diff'
import { resolveRepositoryContext } from './repository'
import { resolveUrlContext } from './url'
import { resolveDocsContext } from './docs'
import { codebaseFolder, codebaseStatus, resolveCodebaseContext, suggestCodebaseArguments } from './codebase'

export { resolveFolderContext } from './folder'
export { resolveGitDiffContext } from './git-diff'
export { resolveRepositoryContext } from './repository'
export { resolveUrlContext, htmlToMarkdown } from './url'
export { resolveDocsContext, parseDocsSpec } from './docs'
export { resolveCodebaseContext, codebaseStatus, suggestCodebaseArguments, codebaseFolder, codebaseQueryFromMessage } from './codebase'

export interface ChatContextEnvironment {
  /** The session's working directory, if it has one */
  workingDirectory?: string
  /** The session, so providers can tell its own data folder from a project folder */
  sessionId?: string
}

export async function resolveChatContext(
  request: Pick<ChatContextResolveRequest, 'provider' | 'argument' | 'message'>,
  env: ChatContextEnvironment,
): Promise<ChatContextResolveResult> {
  try {
    let item: ResolvedChatContext
    switch (request.provider) {
      case 'folder':
        item = await resolveFolderContext(request.argument, env.workingDirectory)
        break
      case 'git':
        item = await resolveGitDiffContext(request.argument, env.workingDirectory)
        break
      case 'repository':
        item = await resolveRepositoryContext(env.workingDirectory)
        break
      case 'url':
        item = await resolveUrlContext(request.argument)
        break
      case 'docs':
        item = await resolveDocsContext(request.argument, env.workingDirectory)
        break
      case 'codebase':
        item = await resolveCodebaseContext(request.argument, request.message, codebaseFolder(env.workingDirectory, env.sessionId))
        break
      default:
        return { ok: false, error: `Unknown context provider: #${String(request.provider)}` }
    }
    return { ok: true, item }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** A provider's live status for the `#` menu, or null when it has none to show. */
export async function chatContextStatus(
  request: Pick<ChatContextStatusRequest, 'provider'>,
  env: ChatContextEnvironment,
): Promise<ChatContextStatus | null> {
  switch (request.provider) {
    case 'codebase':
      return codebaseStatus(codebaseFolder(env.workingDirectory, env.sessionId))
    default:
      return null
  }
}

/** Argument suggestions for what was typed after a token; none for providers without them. */
export async function suggestChatContextArguments(
  request: Pick<ChatContextSuggestRequest, 'provider' | 'query' | 'limit'>,
  env: ChatContextEnvironment,
): Promise<ChatContextArgumentSuggestion[]> {
  switch (request.provider) {
    case 'codebase':
      return suggestCodebaseArguments(codebaseFolder(env.workingDirectory, env.sessionId), request.query, Math.min(Math.max(request.limit ?? 20, 1), 50))
    default:
      return []
  }
}
