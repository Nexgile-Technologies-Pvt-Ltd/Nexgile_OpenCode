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

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
/** The toasts' distance from the window's left and lower edge, and their width. */
export interface ToastCorner { left: number; width: number; bottom: number }

/** What the toasts take at most before somebody points at them: the one in front, and the edges of two behind it. */
export const TOAST_ROOM = 108

const areaOf = ({ left, width, bottom }: ToastCorner, windowHeight: number): Box =>
  ({ left, right: left + width, top: windowHeight - bottom - TOAST_ROOM, bottom: windowHeight - bottom })
const shares = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/**
 * What the chat asks last stands right above the message box, with its buttons at the left: Start, Merge, Allow. The toasts stood on them, and with many threads at
 * work one came after the other for half an hour. Nothing below it can be scrolled up there. So with a button in their corner they stand at the right end of the
 * box, or above the button where the chat is too narrow for that; where no place is free, where the fewest are. `now`: where they stand, which they
 * leave only for a button.
 */
export function toastBesideButtons(corner: ToastCorner, box: Pick<DOMRect, 'right'> | null, buttons: readonly Box[], windowHeight: number, now: ToastCorner | null = null): ToastCorner {
  const under = (place: ToastCorner) => buttons.filter(button => shares(button, areaOf(place, windowHeight)))
  const inCorner = under(corner)
  if (inCorner.length === 0) return corner
  const places = [corner]
  const right = box ? Math.round(box.right) - corner.width : 0
  if (right > corner.left) places.push({ ...corner, left: right })
  const above = Math.round(windowHeight - Math.min(...inCorner.map(button => button.top))) + 8
  if (windowHeight - above - TOAST_ROOM > windowHeight / 3) places.push({ ...corner, bottom: above })
  const isNow = (place: ToastCorner) => now !== null && place.left === now.left && place.bottom === now.bottom
  return places.map(place => ({ place, count: under(place).length, isNow: isNow(place) }))
    .sort((a, b) => a.count - b.count || Number(b.isNow) - Number(a.isNow))[0]!.place
}

/**
 * The buttons with words that the person sees near the toasts' corner and cannot scroll out from under it. Not the message box: the toasts stand above it
 * already (`toastBottomOver`).
 */
export function buttonsNear(corner: ToastCorner, right: number, doc: Document = document): Box[] {
  const height = doc.documentElement.clientHeight
  const { top, bottom } = areaOf(corner, height)
  const near: Box = { left: corner.left, right: Math.max(right, corner.left + corner.width), top: height / 3, bottom }
  return [...doc.querySelectorAll<HTMLElement>('button, [role="button"]')].flatMap((one) => {
    const box = one.getBoundingClientRect()
    if (!shares(box, near) || !one.textContent?.trim() || one.closest('[data-sonner-toaster], [data-message-box]')) return []
    if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return []
    return roomBelow(one) >= box.bottom - top ? [] : [{ left: box.left, right: box.right, top: box.top, bottom: box.bottom }]
  })
}

/** How far what holds it can still be scrolled down. */
function roomBelow(one: Element): number {
  for (let up = one.parentElement; up; up = up.parentElement) {
    if (up.scrollHeight > up.clientHeight && /auto|scroll/.test(getComputedStyle(up).overflowY)) return up.scrollHeight - up.clientHeight - up.scrollTop
  }
  return 0
}

/**
 * Where a dialog is open: under it when there is room, else just inside its lower edge, above its row of buttons. A
 * notice that stays until it is answered ("Review MCP servers") lay over that row and hid what it asked.
 * Returns the toasts' distance from the window's bottom.
 */
export function toastBottomOverDialog(
  dialog: Pick<DOMRect, 'bottom'>,
  buttons: Pick<DOMRect, 'top' | 'height'> | null,
  windowHeight: number,
): number {
  const below = windowHeight - dialog.bottom
  if (below >= ROOM_UNDER_DIALOG) return TOAST_BOTTOM
  if (buttons && buttons.height > 0) return Math.max(TOAST_BOTTOM, Math.round(windowHeight - buttons.top) + 8)
  return Math.max(TOAST_BOTTOM, Math.round(below) + 12)
}
