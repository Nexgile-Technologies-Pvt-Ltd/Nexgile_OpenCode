/**
 * The start of a line that begins with a mark: the chip of a finding or the marker of a comment stands before the first letter. Firefox
 * puts the caret of Home into such a mark, where no text can stand, and what is typed next is lost. So on the first line of such a block the
 * editor goes to the first letter itself. Every other line is left to the browser, which knows where it breaks.
 */
import { Plugin, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { isMac } from '@/lib/platform'

/** Home; on a Mac, where Home scrolls the page, Command and the left arrow. */
const isToLineStart = (event: KeyboardEvent, onMac: boolean): boolean =>
  onMac ? event.key === 'ArrowLeft' && event.metaKey && !event.ctrlKey && !event.altKey : event.key === 'Home' && !event.metaKey && !event.ctrlKey && !event.altKey

/** Whether a mark that is no text stands before the first letter of the block at `before`. */
const beginsWithMark = (view: EditorView, before: number): boolean => (view.nodeDOM(before)?.firstChild as HTMLElement | null | undefined)?.contentEditable === 'false'

export function toLineStart(view: EditorView, event: KeyboardEvent, onMac = isMac): boolean {
  if (!isToLineStart(event, onMac)) return false
  const { selection, doc, tr } = view.state
  const { $head } = selection
  if (!(selection instanceof TextSelection) || !beginsWithMark(view, $head.before())) return false
  const start = $head.start()
  const [here, first] = [view.coordsAtPos($head.pos), view.coordsAtPos(start, 1)]
  // on a line further down: the browser knows where that one begins
  if (here.top >= first.bottom) return false
  view.dispatch(tr.setSelection(TextSelection.create(doc, event.shiftKey ? selection.anchor : start, start)).scrollIntoView())
  return true
}

export const lineStartPlugin = () => new Plugin({ props: { handleKeyDown: (view, event) => toLineStart(view, event) } })
