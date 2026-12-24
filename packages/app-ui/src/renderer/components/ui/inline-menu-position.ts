/** Where a composer's menu (/, @, #) opens: above the caret, inside the composer's pane. */

/** The composer's input: a textarea or the rich text input. */
export interface InlineMenuInput {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
  /** The composer's card around the input, with its buttons. Without one the menu keeps to the input itself. */
  getComposerRect?: () => DOMRect | null
}

export interface InlineMenuPosition {
  x: number
  y: number
  /** The composer's edges. The panes beside the chat (chat list, editor, browser) hide what goes past them */
  left?: number
  right?: number
}

const LINE_HEIGHT = 20

/** At the caret, or at the input's left edge where the input cannot say where its caret is. */
export function inlineMenuPosition(input: InlineMenuInput, textBeforeCursor = ''): InlineMenuPosition {
  const rect = input.getBoundingClientRect()
  const { left, right } = input.getComposerRect?.() ?? rect
  const caret = input.getCaretRect?.()
  if (caret && caret.x > 0) return { x: caret.x, y: caret.y, left, right }
  return { x: rect.left, y: rect.top + textBeforeCursor.split('\n').length * LINE_HEIGHT, left, right }
}

/** The menu's left edge and width: at the caret, moved left where it would pass the right edge, narrower where the composer is. */
export function inlineMenuBox(position: InlineMenuPosition, width: number, windowWidth = window.innerWidth): { left: number; width: number } {
  const start = Math.ceil(Math.max(position.left ?? 0, 8))
  const end = Math.floor(Math.min(position.right ?? windowWidth, windowWidth - 8))
  const fits = Math.min(width, end - start)
  return { left: Math.max(start, Math.min(Math.round(position.x) - 10, end - fits)), width: fits }
}
