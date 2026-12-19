/**
 * Going to the heading an Ask the agent citation names (SAG-09 step 8). A doc citation's block is the slug of a
 * heading (`agentChatHeadingSlug`, the prompt's ids); its chip leads to `<document>#<slug>`.
 *
 * - `moveToHeading` puts the editor's caret at the start of that heading and scrolls it into view, focused or not (a chip of the
 *   document already open does this instead of leaving the page).
 * - `followCitedHeading` is called by the editor of each document: with `#<slug>` in the address it goes there once
 *   the heading has arrived (the document's text comes from the collaboration server after the editor is ready), at
 *   most once, and gives up after 30 seconds or a hash that is no slug.
 */
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { agentChatHeadingSlug } from '@nexgile/shared/specs/agent-chat-prompt'

/** How long a page waits for the heading of its address to arrive. */
export const CITED_HEADING_WAIT_MS = 30_000

/** A heading slug: letters, digits and dashes, at most 100 characters. */
const SLUG = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u

/** The slug of an address's hash, or null. */
export function slugOfHash(hash: string): string | null {
  if (!hash.startsWith('#') || hash.length > 1_000) return null
  let slug: string
  try {
    slug = decodeURIComponent(hash.slice(1))
  } catch {
    return null
  }
  return [...slug].length <= 100 && SLUG.test(slug) ? slug : null
}

/** The position of the first heading whose slug is `slug`, or null. */
export function headingPosition(editor: Pick<Editor, 'state'>, slug: string): number | null {
  let at: number | null = null
  editor.state.doc.descendants((node, pos) => {
    if (at !== null) return false
    if (node.type.name === 'heading' && agentChatHeadingSlug(node.textContent) === slug) at = pos
    // headings are blocks of the document: nothing inside one is another
    return node.type.name !== 'heading'
  })
  return at
}

/** Moves the caret to the heading and scrolls it into view; false when the document has no such heading. */
export function moveToHeading(editor: Editor, slug: string, options: { focus?: boolean } = {}): boolean {
  if (editor.isDestroyed) return false
  const at = headingPosition(editor, slug)
  if (at === null) return false
  const inside = Math.min(at + 1, editor.state.doc.content.size)
  // ProseMirror scrolls to the selection only when the page's selection is in the editor: focused first, so a chip in
  // the agent drawer (which has the focus when it is pressed, AGT-1) scrolls the document too
  if (options.focus) editor.view.focus()
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(inside))).scrollIntoView())
  // a document opened at `#<slug>` (a link from another page, WI-3's Context) is not focused: the heading is scrolled to
  // itself
  if (!options.focus) scrollToNode(editor, at)
  return true
}

/** Scrolls the heading's element into view, when the editor has one (its view in a page). */
function scrollToNode(editor: Editor, at: number): void {
  const view = editor.view as Partial<Pick<Editor['view'], 'nodeDOM'>>
  const dom = (typeof view.nodeDOM === 'function' ? view.nodeDOM(at) : null) as { scrollIntoView?: (options: ScrollIntoViewOptions) => void } | null
  if (typeof dom?.scrollIntoView === 'function') dom.scrollIntoView({ block: 'start' })
}

/** Goes to the heading `hash` names once it is in the document; returns the stop. */
export function followCitedHeading(editor: Editor, hash: string, timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void } = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }): () => void {
  const slug = slugOfHash(hash)
  if (!slug || editor.isDestroyed) return () => {}
  let done = false
  const stop = () => {
    if (done) return
    done = true
    editor.off('update', attempt)
    timers.clear(timer)
  }
  const attempt = () => {
    if (done) return
    if (moveToHeading(editor, slug)) stop()
  }
  const timer = timers.set(stop, CITED_HEADING_WAIT_MS)
  editor.on('update', attempt)
  attempt()
  return stop
}
