/** Where a composer's menu (/, @, #) opens: above the caret, inside the composer's pane. */

/** The composer's input: a textarea or the rich text input. */
export interface InlineMenuInput {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
}

export interface InlineMenuPosition {
  x: number
  y: number
  /** The input's right edge. The pane beside the chat (editor, browser) is drawn over a menu that goes past it */
  right?: number
}

const LINE_HEIGHT = 20

/** At the caret, or at the input's left edge where the input cannot say where its caret is. */
export function inlineMenuPosition(input: InlineMenuInput, textBeforeCursor = ''): InlineMenuPosition {
  const rect = input.getBoundingClientRect()
  const caret = input.getCaretRect?.()
  if (caret && caret.x > 0) return { x: caret.x, y: caret.y, right: rect.right }
  return { x: rect.left, y: rect.top + textBeforeCursor.split('\n').length * LINE_HEIGHT, right: rect.right }
}

/** The menu's left edge: at the caret, moved left where it would pass the input's or the window's right edge. */
export function inlineMenuLeft(position: InlineMenuPosition, width: number, windowWidth = window.innerWidth): number {
  const right = Math.min(position.right ?? windowWidth, windowWidth - 8)
  return Math.max(8, Math.min(Math.round(position.x) - 10, Math.floor(right) - width))
}
