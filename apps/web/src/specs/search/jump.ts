/**
 * Opening a search result (SPC-14 step 6). A result's `url` is its document at the chunk's block (`?block=<n>`), its
 * document with the comment thread open (`?thread=<id>`, SPC-05's link) or the work item.
 *
 * - `openSearchResult` remembers the words the result's snippet marks, then goes to its address. Opened from the box
 *   or the page, the editor highlights those words; a `?block=` link opened any other way still scrolls there.
 * - `followSearchBlock` (`jump-in-text.ts`) is called by the editor of each document, which goes to the block and
 *   highlights it. It is a file of its own: the search box is on every page, and the editor's code is not.
 * - A result of the document already open changes only the address's query, so the page does not open again: the
 *   open editor (`onSearchJump`) and its comments (`attach.ts`) are told instead.
 */
import type { SpecsSearchResult } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import { markedWords } from './model'

/** A document holds at most this many top-level blocks (a 2 MB document of one-line blocks has fewer). */
const BLOCK_MAX = 1_000_000

export interface SearchJump {
  documentId: string | null
  block: number | null
  threadId: string | null
  words: string[]
  /** Chosen with the keyboard: in the open document it goes on in the text, at the place that is shown. */
  byKey?: boolean
}

type JumpListener = (jump: SearchJump) => void
const listeners = new Set<JumpListener>()
let remembered: { url: string; jump: SearchJump } | null = null

/** The jump of a result: where it opens, and the words to highlight. */
export function jumpOf(result: SpecsSearchResult): SearchJump {
  return {
    documentId: result.documentId ?? null,
    block: result.objectType === 'document' && typeof result.anchor.block === 'number' ? result.anchor.block : null,
    threadId: result.objectType === 'comment' ? (result.anchor.threadId ?? null) : null,
    words: markedWords(result.snippet),
  }
}

/** Goes to a result's address; the open document is told when the result is in it. */
export function openSearchResult(result: SpecsSearchResult, navigate: (url: string) => void = (url) => navigateShell(url, { byLink: true }), byKey = false): void {
  const jump: SearchJump = byKey ? { ...jumpOf(result), byKey } : jumpOf(result)
  remembered = { url: result.url, jump }
  navigate(result.url)
  for (const listener of [...listeners]) listener(jump)
}

/** The words remembered for the address `url` (path and query), once. */
export function takeSearchWords(url: string): string[] {
  if (!remembered || remembered.url !== url) return []
  const { words } = remembered.jump
  remembered = null
  return words
}

/**
 * AGT-2.4: a link to a comment thread (`?thread=`) followed within the app, such as an agent answer's: the document open
 * beside the drawer is told, since its address changes only in its query. Another document's page ignores it.
 */
export function announceThreadJump(documentId: string, threadId: string): void {
  const jump: SearchJump = { documentId, block: null, threadId, words: [] }
  for (const listener of [...listeners]) listener(jump)
}

/** Calls `fn` for each result opened while it is subscribed; returns the stop. */
export function onSearchJump(fn: JumpListener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The `block` of an address's query, or null. */
export function blockOfSearch(search: string): number | null {
  const raw = new URLSearchParams(search).get('block')
  if (raw === null || !/^\d{1,7}$/.test(raw)) return null
  const block = Number(raw)
  return block < BLOCK_MAX ? block : null
}
