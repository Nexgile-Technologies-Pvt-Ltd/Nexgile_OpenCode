/**
 * Chat context: extra material attached to a prompt, Kiro-style.
 *
 * Two ways in:
 * - Pending items: "Add selection to chat" (Cmd/Ctrl+L in the editor) queues an item for a
 *   session; it shows as a chip above the composer and goes out with the next message.
 * - `#provider` tokens typed in the prompt (`#code`, `#current`, `#git diff`, `#repository`,
 *   `#folder <path>`, `#url <link>`, `#codebase`…): each registered provider resolves to an item
 *   when the message is sent. A provider can take an argument, the word (or "quoted text") after
 *   it, show a live status in the `#` menu and suggest arguments while the user types.
 *
 * Items are appended to the message as `<context>` blocks, each covered by a collapsed
 * `context` badge so the transcript shows a compact label while the model gets the text.
 */

import { useSyncExternalStore } from 'react'
import type { ContentBadge } from '@nexgile/core/types'
import { i18n } from '@nexgile/shared/i18n'
import { formatIgnoredContextMessage, type ChatContextIgnoredFile } from '@nexgile/shared/protocol'

/** Asks the main process which files the agent ignore files exclude; null where it cannot be asked. */
export type ContextFileChecker = (request: { sessionId: string; paths: string[] }) => Promise<ChatContextIgnoredFile[]>

function defaultFileChecker(): ContextFileChecker | null {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  return api?.checkChatContextFiles ? (request) => api.checkChatContextFiles(request) : null
}

/**
 * Items carrying a file's content the renderer read itself (`#current`, `#code`, Cmd/Ctrl+L
 * selections: `attrs.file`) are checked against the agent ignore files before sending; excluded
 * ones are dropped with the rule that excludes them. When the check fails, they are dropped too:
 * a file that could not be checked is not sent.
 */
export async function withoutIgnoredFiles(
  sessionId: string,
  items: ChatContextItem[],
  checker: ContextFileChecker | null = defaultFileChecker(),
): Promise<{ items: ChatContextItem[]; failed: ChatContextFailure[] }> {
  const fileItems = items.filter(item => typeof item.attrs?.file === 'string' && item.attrs.file)
  if (fileItems.length === 0 || !checker) return { items, failed: [] }
  const paths = [...new Set(fileItems.map(item => item.attrs!.file!))]
  let verdicts: ChatContextIgnoredFile[] | null = null
  let checkError: string | null = null
  try {
    verdicts = await checker({ sessionId, paths })
  } catch (error) {
    checkError = error instanceof Error ? error.message : String(error)
  }
  const failed: ChatContextFailure[] = []
  const kept = items.filter(item => {
    const file = item.attrs?.file
    if (!file) return true
    const match = verdicts?.[paths.indexOf(file)] ?? null
    if (verdicts && !match) return true
    failed.push({
      token: `#${item.provider}`,
      error: match
        ? formatIgnoredContextMessage(item.label, match)
        : `the agent ignore files could not be checked (${checkError ?? 'no answer'}), so it was not added`,
      // The file's name and the rule that hides it are the person's to know
      ...(match ? { forModel: 'the agent ignore files exclude that file' } : {}),
    })
    return false
  })
  return { items: kept, failed }
}

export interface ChatContextItem {
  id: string
  /** Provider id, e.g. `code`, `current`, `terminal` */
  provider: string
  /** Short label for the chip and the collapsed badge, e.g. `App.tsx:10-24` */
  label: string
  /** What the badge in the transcript says on hover, after its label: why something is missing */
  detail?: string
  /** The text the model receives */
  body: string
  /** Extra attributes on the `<context>` tag (file path, line range, language…) */
  attrs?: Record<string, string>
}

/** A `#token` that could not be added, with why. */
export interface ChatContextFailure {
  token: string
  error: string
  /** What the model is told of it, when that is less than `error` */
  forModel?: string
}

/** What a provider gets when it resolves one `#token` use. */
export interface ChatContextRequest {
  sessionId: string
  /** The argument typed after the token (`#url https://…` → the URL), if the provider takes one */
  argument?: string
  /** The whole message the token is in (`#codebase` searches with it) */
  message?: string
}

/** Where the composer is: the session and its project folder, if any. */
export interface ChatContextComposerState {
  sessionId?: string
  /** The project folder chosen in the composer (known before a new session has it) */
  workingDirectory?: string
}

/** A provider's row text in the `#` menu while it is open, instead of its static description. */
export interface ChatContextProviderStatus {
  /** i18n key of the text, e.g. "{{count}} files indexed" */
  descriptionKey: string
  values?: Record<string, unknown>
  /** It can't be used right now (no project folder…); the text says why */
  unavailable?: boolean
  /** Still getting ready (an index being built): the menu asks again shortly */
  pending?: boolean
}

/** A value offered while the user types after a token (`#codebase parseMen` → `parseMentions`). */
export interface ChatContextArgumentSuggestion {
  value: string
  label: string
  /** Kind and location, shown after the label */
  detail?: string
}

export interface ChatContextProviderArgument {
  /** The token is useless without it (`#url`, `#folder`); a bare token is reported as empty. */
  required: boolean
  /** Only a following word that matches is taken as the argument (`#git diff`). */
  pattern?: RegExp
}

export interface ChatContextProvider {
  /** Token name without `#` */
  id: string
  /** i18n key of the menu description */
  descriptionKey: string
  /** Menu label and inserted text when it differs from the id (`git diff` for `#git`) */
  insertText?: string
  /** Set when the token takes an argument after it */
  argument?: ChatContextProviderArgument
  /** Ask the user for the argument when picked from the menu (e.g. a folder picker); null = cancelled */
  pickArgument?: () => Promise<string | null>
  /** Live status for the `#` menu row, asked while the menu is open (asking may warm the provider up) */
  status?: (state: ChatContextComposerState) => Promise<ChatContextProviderStatus | null>
  /** Suggestions for the word typed after the token; the composer offers them in a picker */
  suggestArguments?: (state: ChatContextComposerState & { query: string }) => Promise<ChatContextArgumentSuggestion[]>
  /** i18n key of the hint under the argument picker */
  argumentHintKey?: string
  /**
   * Resolve to the context, or null when there is nothing to add (e.g. no selection).
   * Throw an Error to report why it failed (shown to the user).
   */
  resolve: (request: ChatContextRequest) => ChatContextItem | null | Promise<ChatContextItem | null>
}

/** One `#token` in a message, with its argument when the provider takes one. */
export interface ChatContextTokenUse {
  id: string
  argument?: string
}

// ---------------------------------------------------------------------------
// Pending items per session
// ---------------------------------------------------------------------------

const pending = new Map<string, ChatContextItem[]>()
const listeners = new Set<() => void>()
const EMPTY: ChatContextItem[] = []

function emit(): void {
  for (const listener of listeners) listener()
}

export function addPendingContext(sessionId: string, item: ChatContextItem): void {
  const items = pending.get(sessionId) ?? []
  // The same selection added twice replaces the earlier chip instead of duplicating it.
  pending.set(sessionId, [...items.filter(i => !(i.provider === item.provider && i.label === item.label)), item])
  emit()
}

export function removePendingContext(sessionId: string, itemId: string): void {
  const items = pending.get(sessionId)
  if (!items) return
  pending.set(sessionId, items.filter(i => i.id !== itemId))
  emit()
}

export function getPendingContexts(sessionId: string): ChatContextItem[] {
  return pending.get(sessionId) ?? EMPTY
}

/** Remove and return a session's pending items (when its message is sent). */
export function takePendingContexts(sessionId: string): ChatContextItem[] {
  const items = pending.get(sessionId) ?? []
  if (items.length > 0) {
    pending.delete(sessionId)
    emit()
  }
  return items
}

export function usePendingContexts(sessionId: string | undefined): ChatContextItem[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (sessionId ? getPendingContexts(sessionId) : EMPTY),
  )
}

// ---------------------------------------------------------------------------
// `#token` providers
// ---------------------------------------------------------------------------

const providers = new Map<string, ChatContextProvider>()

export function registerContextProvider(provider: ChatContextProvider): () => void {
  providers.set(provider.id, provider)
  return () => {
    if (providers.get(provider.id) === provider) providers.delete(provider.id)
  }
}

export function listContextProviders(): ChatContextProvider[] {
  return [...providers.values()]
}

const TOKEN_PATTERN = /(^|[\s(])#([a-z][\w-]*)(?=$|[\s.,;:!?)])/gi

/** `#id` tokens in the message that name a known provider, in order, without duplicates. */
export function findContextTokens(message: string, knownIds: Iterable<string> = providers.keys()): string[] {
  return [...new Set(findContextTokenUses(message, knownIds).map(use => use.id))]
}

/**
 * Read the argument after a token: a "quoted" or 'quoted' string, or the next run of
 * non-space characters (trailing sentence punctuation dropped). Spaces only, not newlines.
 */
export function readTokenArgument(text: string): string | undefined {
  const match = /^[ \t]+(?:"([^"\n]+)"|'([^'\n]+)'|(\S+))/.exec(text)
  if (!match) return undefined
  const value = match[1] ?? match[2] ?? match[3]!.replace(/[.,;:!?)]+$/, '')
  return value || undefined
}

/**
 * Every use of a known provider's `#token`, in order. Providers that take an argument get
 * the text after the token; the same token with the same argument is listed once.
 */
export function findContextTokenUses(
  message: string,
  knownIds: Iterable<string> = providers.keys(),
  argumentFor: (id: string) => ChatContextProviderArgument | undefined = id => providers.get(id)?.argument,
): ChatContextTokenUse[] {
  const known = new Set(knownIds)
  const found: ChatContextTokenUse[] = []
  const pattern = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags)
  let match: RegExpExecArray | null
  while ((match = pattern.exec(message)) !== null) {
    const id = match[2]!.toLowerCase()
    if (!known.has(id)) continue
    const spec = argumentFor(id)
    let argument: string | undefined
    if (spec) {
      argument = readTokenArgument(message.slice(match.index + match[0].length))
      if (argument !== undefined && spec.pattern && !spec.pattern.test(argument)) argument = undefined
    }
    if (!found.some(use => use.id === id && use.argument === argument)) {
      found.push(argument === undefined ? { id } : { id, argument })
    }
  }
  return found
}

/** How a token use reads in messages to the user: `#url https://…`. */
export function formatTokenUse(use: ChatContextTokenUse): string {
  return use.argument ? `#${use.id} ${use.argument}` : `#${use.id}`
}

// ---------------------------------------------------------------------------
// Building the outgoing message
// ---------------------------------------------------------------------------

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** Format one item as the block the model receives. */
export function formatContextBlock(item: ChatContextItem): string {
  const attrs = Object.entries({ provider: item.provider, ...(item.attrs ?? {}) })
    .map(([key, value]) => ` ${key}="${escapeAttr(value)}"`)
    .join('')
  const fence = item.body.includes('```') ? '````' : '```'
  const language = item.attrs?.language ?? ''
  return `<context${attrs}>\n${fence}${language}\n${item.body}\n${fence}\n</context>`
}

/**
 * Append context items to a message. Each block gets a collapsed `context` badge so the
 * transcript shows `label` instead of the raw block.
 */
export function buildMessageWithContext(message: string, items: ChatContextItem[]): { message: string; badges: ContentBadge[] } {
  if (items.length === 0) return { message, badges: [] }
  let text = message
  const badges: ContentBadge[] = []
  for (const item of items) {
    text += text.length > 0 ? '\n\n' : ''
    const block = formatContextBlock(item)
    const start = text.length
    text += block
    badges.push({ type: 'context', label: item.label, rawText: block, start, end: start + block.length, collapsedLabel: item.label, ...(item.detail ? { detail: item.detail } : {}) })
  }
  return { message: text, badges }
}

/**
 * Everything a session's next message should carry: its pending items plus whatever its
 * `#tokens` resolve to. Tokens whose provider has nothing to give are reported in `empty`
 * (e.g. `#code` with no selection, `#url` with no link) and tokens that failed in `failed`
 * with the reason, so the caller can tell the user. The message says so too: a model that is
 * not told answers about another file it finds, and the transcript shows what went out without it.
 */
export async function expandChatContext(sessionId: string, message: string, fileChecker?: ContextFileChecker | null): Promise<{
  message: string
  badges: ContentBadge[]
  empty: string[]
  failed: ChatContextFailure[]
}> {
  const items = takePendingContexts(sessionId)
  const empty: string[] = []
  const failed: ChatContextFailure[] = []
  const uses = findContextTokenUses(message)
  // Resolve in parallel (git, network and disk lookups), keep message order.
  const results = await Promise.all(uses.map(async (use) => {
    const provider = providers.get(use.id)
    if (!provider) return { use, item: null }
    if (provider.argument?.required && !use.argument) return { use, item: null }
    try {
      return { use, item: await provider.resolve({ sessionId, argument: use.argument, message }) }
    } catch (error) {
      return { use, item: null, error: error instanceof Error ? error.message : String(error) }
    }
  }))
  for (const result of results) {
    if (result.item) items.push(result.item)
    else if ('error' in result && result.error) failed.push({ token: formatTokenUse(result.use), error: result.error })
    else empty.push(result.use.argument ? formatTokenUse(result.use).slice(1) : result.use.id)
  }
  const checked = await withoutIgnoredFiles(sessionId, items, fileChecker === undefined ? defaultFileChecker() : fileChecker)
  failed.push(...checked.failed)
  const missing = [
    ...empty.map(id => notAdded(`#${id}`, 'there was nothing to add', i18n.t('workbench.contextEmpty', { providers: `#${id}` }))),
    ...failed.map(failure => notAdded(failure.token, failure.forModel ?? failure.error, failure.error)),
  ]
  return { ...buildMessageWithContext(message, [...checked.items, ...missing]), empty, failed }
}

function notAdded(token: string, reason: string, detail: string): ChatContextItem {
  return {
    id: newContextItemId(),
    provider: token.slice(1).split(/\s/)[0]!,
    label: i18n.t('chatContext.notAdded', { token }),
    detail,
    body: `${token} is not part of this message: ${reason}. Do not take something else for it: say that it is missing if the answer needs it.`,
    attrs: { missing: 'true' },
  }
}

let idCounter = 0
export function newContextItemId(): string {
  idCounter += 1
  return `ctx-${Date.now().toString(36)}-${idCounter}`
}
