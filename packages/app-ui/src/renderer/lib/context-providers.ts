/**
 * `#folder`, `#git diff`, `#url`, `#repository` (issue #56), `#docs` (issue #57) and `#codebase`
 * (issue #55) context providers.
 *
 * They register with the composer's `#token` framework (lib/chat-context.ts) and are
 * resolved in the main process, which reads the session's working directory, runs git
 * and fetches pages. Imported once for its side effect (App.tsx).
 */

import type { ChatContextProviderId, ChatContextStatus } from '@nexgile/shared/protocol'
import {
  newContextItemId,
  registerContextProvider,
  type ChatContextItem,
  type ChatContextProviderStatus,
  type ChatContextRequest,
} from '@/lib/chat-context'

/**
 * Ask the main process to resolve one token use; throws with its reason when it can't.
 * `withMessage` sends the whole message along, for providers that search with it.
 */
export async function resolveRemoteContext(provider: ChatContextProviderId, request: ChatContextRequest, withMessage = false): Promise<ChatContextItem> {
  const result = await window.electronAPI.resolveChatContext({
    sessionId: request.sessionId,
    provider,
    argument: request.argument,
    ...(withMessage && request.message ? { message: request.message } : {}),
  })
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

// `#docs react`, `#docs react@18`, `#docs pypi:requests`, `#docs nuget:Polly`: the installed copy's README first, then npm / PyPI / NuGet.
registerContextProvider({
  id: 'docs',
  descriptionKey: 'chatContext.docs',
  argument: { required: true },
  resolve: request => resolveRemoteContext('docs', request),
})

/**
 * What `#codebase` takes as its argument: a code identifier (`parseConfig`, `max_retries`, COBOL's `2100-CALC-NET` in
 * capitals: `follow-up` is a word of the message), a path (`src/cart.ts`) or "quoted text". Any other word after it is just the message, which is
 * what it searches with when there is no argument (`#codebase how are discounts applied?`).
 */
export const CODEBASE_ARGUMENT_PATTERN = /^(?:[A-Za-z_$][\w$]*(?:_|[a-z0-9][A-Z])[\w$]*|(?=[\d_-]*[A-Z])[A-Z\d_]+(?:-[A-Z\d_]+)+|[\w$@-]+(?:[./:]+[\w$@-]+)+|.*\s.*)$/

/** The `#` menu row for `#codebase`: index state of the composer's project folder. */
export function codebaseMenuStatus(status: ChatContextStatus | null): ChatContextProviderStatus | null {
  if (!status) return null
  switch (status.state) {
    case 'unavailable':
      return { descriptionKey: 'chatContext.codebaseNeedsFolder', unavailable: true }
    case 'error':
      return { descriptionKey: 'chatContext.codebaseError', unavailable: true }
    case 'preparing':
      return status.itemCount
        ? { descriptionKey: 'chatContext.codebaseIndexingCount', values: { count: status.itemCount }, pending: true }
        : { descriptionKey: 'chatContext.codebaseIndexing', pending: true }
    case 'ready':
      return { descriptionKey: 'chatContext.codebaseReady', values: { count: status.itemCount ?? 0 } }
  }
}

// `#codebase`, `#codebase parseConfig`: the most relevant code from the local index of the project folder.
registerContextProvider({
  id: 'codebase',
  descriptionKey: 'chatContext.codebase',
  argument: { required: false, pattern: CODEBASE_ARGUMENT_PATTERN },
  argumentHintKey: 'chatContext.codebaseArgumentHint',
  status: async ({ sessionId, workingDirectory }) =>
    codebaseMenuStatus(await window.electronAPI.chatContextStatus({ sessionId, provider: 'codebase', workingDirectory })),
  suggestArguments: ({ sessionId, workingDirectory, query }) =>
    window.electronAPI.suggestChatContextArguments({ sessionId, provider: 'codebase', workingDirectory, query, limit: 20 }),
  resolve: request => resolveRemoteContext('codebase', request, true),
})
