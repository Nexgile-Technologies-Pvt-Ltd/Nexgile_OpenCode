/**
 * Going to the heading an Ask the agent citation names (SAG-09 step 8). A doc citation's block is the slug of a
 * heading (`agentChatHeadingSlug`, the prompt's ids); its chip leads to `<document>#<slug>`.
 *
 * - `moveToHeading` puts the editor's caret at the start of that heading and scrolls it into view, focused or not (a chip of the
 *   document already open does this instead of leaving the page).
 * - An address with `#<slug>` is followed by `editor/follow-place.ts`, as every part of a document that an address names.
 */
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { agentChatHeadingSlug } from '@nexgile/shared/specs/agent-chat-prompt'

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
  if (options.focus) editor.view.focus()
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(inside))).scrollIntoView())
  // ProseMirror scrolls only while the page's selection is in the editor, which it is not after a press on a chip or for
  // a document opened at `#<slug>` (a link from another page, WI-3's Context), and then no further than the edge: the
  // heading is scrolled to itself, so that what is below it can be read
  scrollToNode(editor, at)
  return true
}

/** Scrolls the heading's element into view, when the editor has one (its view in a page). */
function scrollToNode(editor: Editor, at: number): void {
  const view = editor.view as Partial<Pick<Editor['view'], 'nodeDOM'>>
  const dom = (typeof view.nodeDOM === 'function' ? view.nodeDOM(at) : null) as { scrollIntoView?: (options: ScrollIntoViewOptions) => void } | null
  if (typeof dom?.scrollIntoView === 'function') dom.scrollIntoView({ block: 'start' })
}
