/**
 * Opening a search result (SPC-14 step 6). A result's `url` is its document at the chunk's block (`?block=<n>`), its
 * document with the comment thread open (`?thread=<id>`, SPC-05's link) or the work item.
 *
 * - `openSearchResult` remembers the words the result's snippet marks, then goes to its address. Opened from the box
 *   or the page, the editor highlights those words; a `?block=` link opened any other way still scrolls there.
 * - `followSearchBlock` is called by the editor of each document: with `?block=<n>` in the address it waits for the
 *   document's text (it comes from the collaboration server after the editor is ready), scrolls to the n-th top-level
 *   block (counted as SPC-15's `splitSpecBlocks` and the index count them) or to the first highlighted word of its
 *   section, and highlights the block and the words for 3 s. It gives up after 30 s.
 * - A result of the document already open changes only the address's query, so the page does not open again: the
 *   open editor (`onSearchJump`) and its comments (`attach.ts`) are told instead.
 *
 * The highlight is a decoration of `searchHighlightPlugin`, one of the page editor's own plugins: nothing is written to
 * the document.
 */
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { SpecsSearchResult } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import { uncoverText } from '../editor/document-frame'
import { markedWords } from './model'

/** How long the block and the words stay highlighted. */
export const SEARCH_HIGHLIGHT_MS = 3_000
/** How long a page waits for the block of its address to arrive. */
export const SEARCH_BLOCK_WAIT_MS = 30_000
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
export function openSearchResult(result: SpecsSearchResult, navigate: (url: string) => void = navigateShell, byKey = false): void {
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

// ---- the highlight ----

/** What is highlighted: a block and words, with their decorations in the current document. */
export interface SearchHighlight {
  id: number
  block: number
  words: readonly string[]
  decorations: DecorationSet
}

/** A transaction's meta for the highlight: show this one, or (null) none. */
type SearchHighlightMeta = Omit<SearchHighlight, 'decorations'> | null

export const searchHighlightKey = new PluginKey<SearchHighlight | null>('specSearchHighlight')

let highlights = 0

function highlightIn(doc: PmNode, shown: Omit<SearchHighlight, 'decorations'>): SearchHighlight {
  const at = blockPosition(doc, shown.block)
  if (at === null) return { ...shown, decorations: DecorationSet.empty }
  const hits = wordRanges(doc, at, sectionEnd(doc, shown.block), shown.words)
  return {
    ...shown,
    decorations: DecorationSet.create(doc, [
      Decoration.node(at, at + doc.child(shown.block).nodeSize, { class: 'spec-search-block', 'data-search-block': String(shown.block) }),
      ...hits.map(hit => Decoration.inline(hit.from, hit.to, { class: 'spec-search-hit', nodeName: 'mark', 'data-search-hit': '' })),
    ]),
  }
}

/**
 * The highlight's plugin. The spec page's editor has it from the start (`specPageExtensions`): a plugin added later
 * recreates every plugin view, and the co-editing binding then draws the whole document again, which would map the
 * decorations away. For the same reason the decorations are worked out again from the block and the words after
 * every change of the document, rather than mapped.
 */
export function searchHighlightPlugin(): Plugin<SearchHighlight | null> {
  return new Plugin<SearchHighlight | null>({
    key: searchHighlightKey,
    state: {
      init: () => null,
      apply: (tr, value) => {
        const meta = tr.getMeta(searchHighlightKey) as SearchHighlightMeta | undefined
        if (meta !== undefined) return meta ? highlightIn(tr.doc, meta) : null
        return value && tr.docChanged ? highlightIn(tr.doc, value) : value
      },
    },
    props: { decorations: state => searchHighlightKey.getState(state)?.decorations ?? DecorationSet.empty },
  })
}

/** The position of the document's n-th top-level block, or null when it has fewer. */
export function blockPosition(doc: PmNode, block: number): number | null {
  if (block >= doc.childCount) return null
  let pos = 0
  for (let i = 0; i < block; i++) pos += doc.child(i).nodeSize
  return pos
}

/** Where the block's section ends: the next heading at the top level, or the document's end. */
function sectionEnd(doc: PmNode, block: number): number {
  let pos = 0
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (i > block && child.type.name === 'heading') return pos
    pos += child.nodeSize
  }
  return pos
}

/** The ranges of the words in `[from, to)`, matched without case, in document order. */
export function wordRanges(doc: PmNode, from: number, to: number, words: readonly string[]): Array<{ from: number; to: number }> {
  const wanted = words.map(word => word.toLowerCase()).filter(word => word.length > 0)
  if (wanted.length === 0) return []
  const ranges: Array<{ from: number; to: number }> = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText || !node.text) return true
    const text = node.text.toLowerCase()
    for (const word of wanted) {
      let at = text.indexOf(word)
      while (at !== -1 && ranges.length < 200) {
        const start = pos + at
        if (start >= from && start + word.length <= to) ranges.push({ from: start, to: start + word.length })
        at = text.indexOf(word, at + word.length)
      }
    }
    return false
  })
  return ranges.sort((a, b) => a.from - b.from)
}

type JumpEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed' | 'on' | 'off' | 'registerPlugin'>

interface Timers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) }

/** Highlights a block, and words in its section, for `ms`; returns what ends that sooner. `change`: what else the transaction does. */
export function markBlock(editor: JumpEditor, block: number, words: readonly string[], ms: number, timers: Timers = realTimers, change: (tr: Transaction) => Transaction = tr => tr): () => void {
  // the page's editor has the plugin from the start; another editor gets it here (and keeps it)
  if (!searchHighlightKey.get(editor.state)) editor.registerPlugin(searchHighlightPlugin())
  const id = ++highlights
  const shown: SearchHighlightMeta = { id, block, words }
  editor.view.dispatch(change(editor.state.tr.setMeta(searchHighlightKey, shown).setMeta('addToHistory', false)))
  let cleared = false
  const clear = () => {
    if (cleared) return
    cleared = true
    timers.clear(timer)
    // only this highlight: a later one stays
    if (!editor.isDestroyed && searchHighlightKey.getState(editor.state)?.id === id) editor.view.dispatch(editor.state.tr.setMeta(searchHighlightKey, null).setMeta('addToHistory', false))
  }
  const timer = timers.set(clear, ms)
  return clear
}

/**
 * Scrolls to the block and highlights it and the words for 3 s; false while the document does not have that block.
 * Returns the stop of the highlight through `onHighlight`.
 */
export function goToSearchBlock(editor: JumpEditor, block: number, words: readonly string[], timers: Timers = realTimers): (() => void) | false {
  if (editor.isDestroyed) return false
  const { doc } = editor.state
  // the empty paragraph of a document still on its way is not a block of it
  if (doc.textContent.length === 0) return false
  const at = blockPosition(doc, block)
  if (at === null) return false
  const hits = wordRanges(doc, at, sectionEnd(doc, block), words)
  uncoverText()
  const target = hits[0]?.from ?? Math.min(at + 1, doc.content.size)
  const clear = markBlock(editor, block, words, SEARCH_HIGHLIGHT_MS, timers, tr => tr.setSelection(TextSelection.near(tr.doc.resolve(target))).scrollIntoView())
  try {
    // the section's start in the middle of the window, not at its edge
    const dom = editor.view.domAtPos(target)
    const element = dom.node.nodeType === 1 ? (dom.node as HTMLElement) : dom.node.parentElement
    element?.scrollIntoView?.({ block: 'center' })
  } catch {
    // a position the view has not drawn yet
  }
  return clear
}

/**
 * Goes to the block of `?block=` once it is in the document, and to each result of this document opened while the
 * editor is open; returns the stop.
 */
export function followSearchBlock(editor: JumpEditor, options: { documentId: string; search: string; url: string }, timers: Timers = realTimers): () => void {
  if (editor.isDestroyed) return () => {}
  let clearHighlight: (() => void) | null = null
  let pending: { block: number; words: readonly string[] } | null = null
  let waitTimer: unknown = null
  const attempt = () => {
    if (!pending) return
    const done = goToSearchBlock(editor, pending.block, pending.words, timers)
    if (done === false) return
    clearHighlight?.()
    clearHighlight = done
    pending = null
    timers.clear(waitTimer)
  }
  const want = (block: number, words: readonly string[]) => {
    pending = { block, words }
    timers.clear(waitTimer)
    waitTimer = timers.set(() => {
      pending = null
    }, SEARCH_BLOCK_WAIT_MS)
    attempt()
  }
  const block = blockOfSearch(options.search)
  if (block !== null) want(block, takeSearchWords(options.url))
  editor.on('update', attempt)
  const stopListening = onSearchJump(jump => {
    if (jump.documentId !== options.documentId || jump.block === null) return
    want(jump.block, jump.words)
    if (jump.byKey) editor.view.focus()
  })
  return () => {
    stopListening()
    editor.off('update', attempt)
    timers.clear(waitTimer)
    pending = null
    clearHighlight?.()
  }
}
