/**
 * Going to a place in the text: a finding, a line of an API contract (DSI-1). ProseMirror's own `scrollIntoView` scrolls
 * only while the page's selection is in the editor, which it is not after a press on a button beside the text, and never
 * for someone who only reads. So the place is brought into sight here: in what scrolls around it, then in the window.
 */
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { uncoverText } from './document-frame'
import { ACTS, OPENING_MS } from './open-at-text'

type RevealEditor = Pick<Editor, 'state' | 'view'>

/** The room kept free above a place: the page's header stays over the text. */
const TOP_ROOM = 80
const EDGE = 8
/** The room left above a heading that is brought to the top of what scrolls. */
const HEADING_ROOM = 24

export interface RevealOptions {
  /** The place comes to the top even when it is in sight already: a heading is chosen to read what is below it. */
  toTop?: boolean
  /** The focus stays where it is: nobody asked for the place, or a keyboard on the screen would cover it. */
  keepsFocus?: boolean
  /** What lies over the text on a narrow screen stays there: it follows the place itself. */
  keepsCover?: boolean
}

/** Selects `range`, moves the focus into the text and brings its start into sight. */
export function revealRange(editor: RevealEditor, range: { from: number; to: number }, options: RevealOptions = {}): void {
  const { view } = editor
  if (!options.keepsCover) uncoverText()
  if (!options.keepsFocus) view.focus()
  // read after the focus, which the editor answers with a transaction of its own
  const { state } = editor
  const size = state.doc.content.size
  const from = Math.max(0, Math.min(range.from, size))
  const to = Math.max(from, Math.min(range.to, size))
  view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))))
  // the editor leaves the page's own selection alone for someone who only reads: they see the place marked too
  if (!view.editable && !options.keepsFocus) selectOnPage(view, from, to)
  bringIntoSight(view, from, options.toTop)
}

/** How often it is looked at whether a page that is being opened has moved its text. */
const LOOK_MS = 100

/**
 * Keeps the caret in sight while the page is still being opened: what comes above the text later (the approvals, the
 * toolbar) moves the place away, and the text takes the focus only once it can be edited. Ends as soon as the person does
 * something. With `placeOf` it is that place in place of the caret, and the caret and the focus stay where they are. With
 * `isSliding` the text is on its way there: it is looked at again only where it has come to a stand.
 */
export function keepInSight(editor: RevealEditor & Pick<Editor, 'isDestroyed'>, ms = OPENING_MS, { placeOf, isSliding = false, ...options }: RevealOptions & { placeOf?: () => number | null; isSliding?: boolean } = {}): void {
  const { view } = editor
  const page = view.dom.ownerDocument
  let focused = view.editable || options.keepsFocus === true || placeOf !== undefined
  let before: number | null = null
  const stop = () => {
    clearInterval(timer)
    clearTimeout(end)
    for (const act of ACTS) page.removeEventListener(act, stop, true)
  }
  const timer = setInterval(() => {
    if (editor.isDestroyed) return stop()
    const from = placeOf ? placeOf() : editor.state.selection.from
    if (from === null) return
    if (isSliding) {
      const top = topOf(view, from)
      const isStill = top === before
      before = top
      if (!isStill) return
    }
    if (!focused && view.editable) {
      focused = true
      revealRange(editor, { from, to: from }, options)
    } else bringIntoSight(view, from, options.toTop)
  }, LOOK_MS)
  const end = setTimeout(stop, ms)
  for (const act of ACTS) page.addEventListener(act, stop, true)
}

/** Brings what stands at a place into the middle of the view: the block that begins there, else what stands around the place. One that is high begins at its top. */
export function showPlace(view: Editor['view'], pos: number, behavior: ScrollBehavior = 'auto'): void {
  try {
    const block = view.nodeDOM(pos)
    const at = block?.nodeType === 1 ? block : view.domAtPos(pos).node
    const element = (at.nodeType === 1 ? at : at.parentElement) as HTMLElement | null
    if (!element) return
    const isHigh = element.getBoundingClientRect().height > (view.dom.ownerDocument.defaultView?.innerHeight ?? 0) / 2
    element.scrollIntoView({ block: isHigh ? 'start' : 'center', behavior })
  } catch {
    // a position the view has not drawn, or a page without a layout
  }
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

function topOf(view: Editor['view'], pos: number): number | null {
  try {
    return Math.round(view.coordsAtPos(pos).top)
  } catch {
    // a position the view has not drawn
    return null
  }
}

function bringIntoSight(view: Editor['view'], pos: number, toTop = false): void {
  try {
    let place = view.coordsAtPos(pos)
    const { node } = view.domAtPos(pos)
    const win = view.dom.ownerDocument.defaultView
    if (!win) return
    for (let element = node.nodeType === 1 ? (node as Element) : node.parentElement; element && element !== element.ownerDocument.scrollingElement && element !== element.ownerDocument.body; element = element.parentElement) {
      if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) continue
      const style = win.getComputedStyle(element)
      const box = element.getBoundingClientRect()
      if (/auto|scroll/.test(style.overflowY) && (toTop || place.top < box.top + EDGE || place.bottom > box.bottom - EDGE)) element.scrollTop += place.top - box.top - (toTop ? HEADING_ROOM : element.clientHeight / 3)
      if (/auto|scroll/.test(style.overflowX) && (place.left < box.left + EDGE || place.right > box.right - EDGE)) element.scrollLeft += place.left - box.left - element.clientWidth / 3
      place = view.coordsAtPos(pos)
    }
    if (toTop || place.top < TOP_ROOM || place.bottom > win.innerHeight - EDGE) win.scrollBy(0, place.top - (toTop ? TOP_ROOM : Math.max(TOP_ROOM, win.innerHeight / 3)))
  } catch {
    // a position the view has not drawn, or a page without a layout
  }
}
