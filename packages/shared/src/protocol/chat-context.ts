/**
 * Chat context providers resolved in the main process: `#folder`, `#git diff`, `#url`,
 * `#repository` (and `#docs`). The renderer's `#token` framework (lib/chat-context.ts)
 * asks for one token use at a time and turns the result into a `<context>` block.
 */

/** Providers the main process can resolve. */
export const CHAT_CONTEXT_PROVIDER_IDS = ['folder', 'git', 'url', 'repository', 'docs'] as const
export type ChatContextProviderId = (typeof CHAT_CONTEXT_PROVIDER_IDS)[number]

export interface ChatContextResolveRequest {
  /** The session the message goes to; relative paths, git and the repository use its working directory. */
  sessionId: string
  provider: ChatContextProviderId
  /** Text typed after the token: a path for `#folder`, a link for `#url`, `diff`/`staged` for `#git`, a library for `#docs`. */
  argument?: string
}

export interface ResolvedChatContext {
  /** Short label for the chip and the collapsed transcript badge */
  label: string
  /** The text the model receives */
  body: string
  /** Extra attributes on the `<context>` tag (path, url…) */
  attrs?: Record<string, string>
}

export type ChatContextResolveResult =
  | { ok: true; item: ResolvedChatContext }
  | { ok: false; error: string }
