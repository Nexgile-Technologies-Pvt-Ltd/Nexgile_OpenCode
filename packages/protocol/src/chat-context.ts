/**
 * Chat context providers resolved in the main process: `#folder`, `#git diff`, `#url`,
 * `#repository`, `#docs` and `#codebase`. The renderer's `#token` framework (lib/chat-context.ts)
 * asks for one token use at a time and turns the result into a `<context>` block. Providers can
 * also report a live status for the `#` menu and suggest arguments while the user types.
 */

/** Providers the main process can resolve. */
export const CHAT_CONTEXT_PROVIDER_IDS = ['folder', 'git', 'url', 'repository', 'docs', 'codebase'] as const
export type ChatContextProviderId = (typeof CHAT_CONTEXT_PROVIDER_IDS)[number]

export interface ChatContextResolveRequest {
  /** The session the message goes to; relative paths, git and the repository use its working directory. */
  sessionId: string
  provider: ChatContextProviderId
  /** Text typed after the token: a path for `#folder`, a link for `#url`, `diff`/`staged` for `#git`, a library for `#docs`, a symbol for `#codebase`. */
  argument?: string
  /** The message the token is in, for providers that search with it (`#codebase` without an argument) */
  message?: string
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

/** Ask a provider how it is doing, for its row in the `#` menu (asking also warms it up). */
export interface ChatContextStatusRequest {
  sessionId?: string
  provider: ChatContextProviderId
  /** The composer's project folder; the session's working directory when left out */
  workingDirectory?: string
}

export interface ChatContextStatus {
  state: 'ready' | 'preparing' | 'unavailable' | 'error'
  /** What the provider draws from, e.g. indexed files for `#codebase` */
  itemCount?: number
  /** Only part of the source is covered (a folder larger than the index limit) */
  truncated?: boolean
  /** Machine-readable reason when unavailable: 'no-working-directory' */
  reason?: string
  error?: string
}

/** Arguments matching what the user typed after a token (`#codebase parseMen` -> symbols). */
export interface ChatContextSuggestRequest {
  sessionId?: string
  provider: ChatContextProviderId
  workingDirectory?: string
  query: string
  limit?: number
}

/** Whose names dictation should know: a session's project, or a folder that no session has yet. */
export interface ChatContextNamesRequest {
  sessionId?: string
  workingDirectory?: string
}

/**
 * Editor content the renderer adds itself (`#current`, `#code`, Cmd/Ctrl+L): the main process
 * says which of these files the agent ignore files exclude, so they are not sent either.
 */
export interface ChatContextCheckFilesRequest {
  sessionId?: string
  /** Absolute paths of the files the items come from */
  paths: string[]
}

/** The rule that excludes one checked file, or null when it may be sent (same order as `paths`). */
export type ChatContextIgnoredFile = { source: string; pattern: string } | null

/** The message for a `#token` whose file or folder the agent ignore files exclude. */
export function formatIgnoredContextMessage(what: string, match: { source: string; pattern: string }): string {
  return `${what} is excluded by ${match.source} (pattern ${match.pattern}), so it was not added. Files the agent ignore files exclude are never sent to the model.`
}

export interface ChatContextArgumentSuggestion {
  /** Inserted after the token */
  value: string
  label: string
  /** Kind and location, shown after the label */
  detail?: string
}
