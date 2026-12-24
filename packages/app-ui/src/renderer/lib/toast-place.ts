/** Room a toast needs under an open dialog or a message box (its height and the gaps around it), in px. */
export const ROOM_UNDER_DIALOG = 88

/** A toast's distance from the window's bottom, and from the content card's left edge. */
export const TOAST_BOTTOM = 16
export const TOAST_INSET = 10

/**
 * Where the first pane is the chat itself (no list beside it), the content card's corner is the message box's: a toast
 * there lay over "+" and Send, and stayed while the mouse that had just pressed them rested on it. It then sits above
 * the box. Returns the toasts' distance from the window's bottom.
 */
export function toastBottomOver(
  messageBoxes: readonly Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'height'>[],
  toast: { left: number; width: number },
  windowHeight: number,
): number {
  const under = messageBoxes.filter(box => box.height > 0
    && box.left < toast.left + toast.width && box.right > toast.left
    && windowHeight - box.bottom < ROOM_UNDER_DIALOG)
  return Math.max(TOAST_BOTTOM, ...under.map(box => Math.round(windowHeight - box.top) + 8))
}
