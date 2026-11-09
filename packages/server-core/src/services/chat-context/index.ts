/**
 * Main-process side of the composer's `#token` context providers.
 */

import type { ChatContextResolveRequest, ChatContextResolveResult, ResolvedChatContext } from '@nexgile/shared/protocol'
import { resolveFolderContext } from './folder'
import { resolveGitDiffContext } from './git-diff'
import { resolveRepositoryContext } from './repository'
import { resolveUrlContext } from './url'
import { resolveDocsContext } from './docs'

export { resolveFolderContext } from './folder'
export { resolveGitDiffContext } from './git-diff'
export { resolveRepositoryContext } from './repository'
export { resolveUrlContext, htmlToMarkdown } from './url'
export { resolveDocsContext, parseDocsSpec } from './docs'

export interface ChatContextEnvironment {
  /** The session's working directory, if it has one */
  workingDirectory?: string
}

export async function resolveChatContext(
  request: Pick<ChatContextResolveRequest, 'provider' | 'argument'>,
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
      default:
        return { ok: false, error: `Unknown context provider: #${String(request.provider)}` }
    }
    return { ok: true, item }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
