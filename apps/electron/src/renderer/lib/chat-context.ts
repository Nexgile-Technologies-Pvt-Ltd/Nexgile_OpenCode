/**
 * Chat context: extra material attached to a prompt, Kiro-style.
 *
 * Two ways in:
 * - Pending items: "Add selection to chat" (Cmd/Ctrl+L in the editor) queues an item for a
 *   session; it shows as a chip above the composer and goes out with the next message.
 * - `#provider` tokens typed in the prompt (`#code`, `#current`, later `#terminal`,
 *   `#problems`): each registered provider resolves to an item when the message is sent.
 *
 * Items are appended to the message as `<context>` blocks, each covered by a collapsed
 * `context` badge so the transcript shows a compact label while the model gets the text.
 */

import { useSyncExternalStore } from 'react'
import type { ContentBadge } from '@nexgile/core/types'

export interface ChatContextItem {
  id: string
  /** Provider id, e.g. `code`, `current`, `terminal` */
  provider: string
  /** Short label for the chip and the collapsed badge, e.g. `App.tsx:10-24` */
  label: string
  /** The text the model receives */
  body: string
  /** Extra attributes on the `<context>` tag (file path, line range, language…) */
  attrs?: Record<string, string>
}

export interface ChatContextProvider {
  /** Token name without `#` */
  id: string
  /** i18n key of the menu description */
  descriptionKey: string
  /** Resolve to the current context, or null when there is nothing to add (e.g. no selection) */
  resolve: () => ChatContextItem | null | Promise<ChatContextItem | null>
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

/** `#id` tokens in the message that name a known provider, in order, without duplicates. */
export function findContextTokens(message: string, knownIds: Iterable<string> = providers.keys()): string[] {
  const known = new Set(knownIds)
  const found: string[] = []
  const pattern = /(^|[\s(])#([a-z][\w-]*)(?=$|[\s.,;:!?)])/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(message)) !== null) {
    const id = match[2]!.toLowerCase()
    if (known.has(id) && !found.includes(id)) found.push(id)
  }
  return found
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
    badges.push({ type: 'context', label: item.label, rawText: block, start, end: start + block.length, collapsedLabel: item.label })
  }
  return { message: text, badges }
}

/**
 * Everything a session's next message should carry: its pending items plus whatever its
 * `#tokens` resolve to. Tokens whose provider has nothing to give are reported in `empty`
 * so the caller can tell the user (e.g. `#code` with no selection).
 */
export async function expandChatContext(sessionId: string, message: string): Promise<{ message: string; badges: ContentBadge[]; empty: string[] }> {
  const items = takePendingContexts(sessionId)
  const empty: string[] = []
  for (const id of findContextTokens(message)) {
    const provider = providers.get(id)
    if (!provider) continue
    try {
      const item = await provider.resolve()
      if (item) items.push(item)
      else empty.push(id)
    } catch {
      empty.push(id)
    }
  }
  return { ...buildMessageWithContext(message, items), empty }
}

let idCounter = 0
export function newContextItemId(): string {
  idCounter += 1
  return `ctx-${Date.now().toString(36)}-${idCounter}`
}
