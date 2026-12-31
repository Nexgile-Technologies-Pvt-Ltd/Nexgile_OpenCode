/** Where a composer's menu (/, @, #) opens: above the caret, inside the composer's pane. */

/** The composer's input: a textarea or the rich text input. */
export interface InlineMenuInput {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
  /** The composer's card around the input, with its buttons. Without one the menu keeps to the input itself. */
  getComposerRect?: () => DOMRect | null
  /** Where the chat begins, below its header: a menu that is as high as a phone would lie under the header's buttons */
  getPaneTop?: () => number | null
}

export interface InlineMenuPosition {
  x: number
  y: number
  /** The composer's edges. The panes beside the chat (chat list, editor, browser) hide what goes past them */
  left?: number
  right?: number
  /** The upper edge of the chat, below its header */
  top?: number
}

const LINE_HEIGHT = 20
/** Two rows and the menu's own title: less is no menu, even where a header has to be covered for it */
const LEAST_HEIGHT = 140

/** At the caret, or at the input's left edge where the input cannot say where its caret is. */
export function inlineMenuPosition(input: InlineMenuInput, textBeforeCursor = ''): InlineMenuPosition {
  const rect = input.getBoundingClientRect()
  const { left, right } = input.getComposerRect?.() ?? rect
  const caret = input.getCaretRect?.()
  const paneTop = input.getPaneTop?.()
  const edges = { left, right, ...(typeof paneTop === 'number' && { top: paneTop }) }
  if (caret && caret.x > 0) return { x: caret.x, y: caret.y, ...edges }
  return { x: rect.left, y: rect.top + textBeforeCursor.split('\n').length * LINE_HEIGHT, ...edges }
}

/** How high the menu may be: from 8px above the caret up to the chat's header, or to the edge of what an open keyboard leaves of the window. */
export function inlineMenuMaxHeight(position: InlineMenuPosition, visibleTop = window.visualViewport?.offsetTop ?? 0): number {
  return Math.max(LEAST_HEIGHT, Math.floor(position.y - 8 - Math.max(position.top ?? 0, visibleTop + 8)))
}

/** The menu's left edge and width: at the caret, moved left where it would pass the right edge, narrower where the composer is. */
export function inlineMenuBox(position: InlineMenuPosition, width: number, windowWidth = window.innerWidth): { left: number; width: number } {
  const start = Math.ceil(Math.max(position.left ?? 0, 8))
  const end = Math.floor(Math.min(position.right ?? windowWidth, windowWidth - 8))
  const fits = Math.min(width, end - start)
  return { left: Math.max(start, Math.min(Math.round(position.x) - 10, end - fits)), width: fits }
}
