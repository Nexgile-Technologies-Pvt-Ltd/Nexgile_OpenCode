/**
 * `#folder`, `#git diff`, `#url`, `#repository` (issue #56) and `#docs` (issue #57) context providers.
 *
 * They register with the composer's `#token` framework (lib/chat-context.ts) and are
 * resolved in the main process, which reads the session's working directory, runs git
 * and fetches pages. Imported once for its side effect (App.tsx).
 */

import type { ChatContextProviderId } from '@nexgile/shared/protocol'
import { newContextItemId, registerContextProvider, type ChatContextItem, type ChatContextRequest } from '@/lib/chat-context'

/** Ask the main process to resolve one token use; throws with its reason when it can't. */
export async function resolveRemoteContext(provider: ChatContextProviderId, request: ChatContextRequest): Promise<ChatContextItem> {
  const result = await window.electronAPI.resolveChatContext({ sessionId: request.sessionId, provider, argument: request.argument })
  if (!result.ok) throw new Error(result.error)
  return { id: newContextItemId(), provider, label: result.item.label, body: result.item.body, attrs: result.item.attrs }
}

registerContextProvider({
  id: 'folder',
  descriptionKey: 'chatContext.folder',
  argument: { required: true },
  // Picking #folder from the menu opens the folder picker; its path goes after the token.
  pickArgument: async () => {
    const picked = await window.electronAPI.openFolderDialog?.()
    return typeof picked === 'string' && picked.trim() ? picked : null
  },
  resolve: request => resolveRemoteContext('folder', request),
})

registerContextProvider({
  id: 'git',
  descriptionKey: 'chatContext.gitDiff',
  insertText: 'git diff',
  argument: { required: false, pattern: /^(diff|staged)$/i },
  resolve: request => resolveRemoteContext('git', request),
})

registerContextProvider({
  id: 'url',
  descriptionKey: 'chatContext.url',
  argument: { required: true },
  resolve: request => resolveRemoteContext('url', request),
})

registerContextProvider({
  id: 'repository',
  descriptionKey: 'chatContext.repository',
  resolve: request => resolveRemoteContext('repository', request),
})

// `#docs react`, `#docs react@18`, `#docs pypi:requests`: the installed copy's README first, then npm / PyPI.
registerContextProvider({
  id: 'docs',
  descriptionKey: 'chatContext.docs',
  argument: { required: true },
  resolve: request => resolveRemoteContext('docs', request),
})
