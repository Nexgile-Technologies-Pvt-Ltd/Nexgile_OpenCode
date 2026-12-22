/**
 * Going to a place in the text: a finding, a line of an API contract (DSI-1). ProseMirror's own `scrollIntoView` scrolls
 * only while the page's selection is in the editor, which it is not after a press on a button beside the text, and never
 * for someone who only reads. So the place is brought into sight here: in what scrolls around it, then in the window.
 */
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'

type RevealEditor = Pick<Editor, 'state' | 'view'>

/** The room kept free above a place: the page's header stays over the text. */
const TOP_ROOM = 80
const EDGE = 8

/** Selects `range`, moves the focus into the text and brings its start into sight. */
export function revealRange(editor: RevealEditor, range: { from: number; to: number }): void {
  const { view } = editor
  view.focus()
  // read after the focus, which the editor answers with a transaction of its own
  const { state } = editor
  const size = state.doc.content.size
  const from = Math.max(0, Math.min(range.from, size))
  const to = Math.max(from, Math.min(range.to, size))
  view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))))
  // the editor leaves the page's own selection alone for someone who only reads: they see the place marked too
  if (!view.editable) selectOnPage(view, from, to)
  bringIntoSight(view, from)
}

function selectOnPage(view: Editor['view'], from: number, to: number): void {
  try {
    const start = view.domAtPos(from)
    const end = view.domAtPos(to)
    view.dom.ownerDocument.getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
  } catch {
    // a position the view has not drawn
  }
}

function bringIntoSight(view: Editor['view'], pos: number): void {
  try {
    let place = view.coordsAtPos(pos)
    const { node } = view.domAtPos(pos)
    const win = view.dom.ownerDocument.defaultView
    if (!win) return
    for (let element = node.nodeType === 1 ? (node as Element) : node.parentElement; element && element !== element.ownerDocument.scrollingElement && element !== element.ownerDocument.body; element = element.parentElement) {
      if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) continue
      const style = win.getComputedStyle(element)
      const box = element.getBoundingClientRect()
      if (/auto|scroll/.test(style.overflowY) && (place.top < box.top + EDGE || place.bottom > box.bottom - EDGE)) element.scrollTop += place.top - box.top - element.clientHeight / 3
      if (/auto|scroll/.test(style.overflowX) && (place.left < box.left + EDGE || place.right > box.right - EDGE)) element.scrollLeft += place.left - box.left - element.clientWidth / 3
      place = view.coordsAtPos(pos)
    }
    if (place.top < TOP_ROOM || place.bottom > win.innerHeight - EDGE) win.scrollBy(0, place.top - Math.max(TOP_ROOM, win.innerHeight / 3))
  } catch {
    // a position the view has not drawn, or a page without a layout
  }
}
