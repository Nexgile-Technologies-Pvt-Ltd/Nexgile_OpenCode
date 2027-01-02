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
export function buttonsNear(corner: ToastCorner, right: number, within: ParentNode = document): Box[] {
  const height = document.documentElement.clientHeight
  const { top, bottom } = areaOf(corner, height)
  const near: Box = { left: corner.left, right: Math.max(right, corner.left + corner.width), top: height / 3, bottom }
  return [...within.querySelectorAll<HTMLElement>('button, [role="button"]')].flatMap((one) => {
    const box = one.getBoundingClientRect()
    if (!shares(box, near) || !one.textContent?.trim() || one.closest('[data-sonner-toaster], [data-message-box]')) return []
    if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return []
    return roomBelow(one) >= box.bottom - top ? [] : [{ left: box.left, right: box.right, top: box.top, bottom: box.bottom }]
  })
}

/** What the person has opened to choose from: a menu, the list of a field, what is offered while they write in the message box. */
const MENUS = '[role="menu"], .popover-styled[role="listbox"], [data-radix-popper-content-wrapper] [role="listbox"], [data-inline-menu], .tiptap-slash-menu'
/** On the list of the toasts while they wait under a menu. */
export const TOASTS_WAIT = 'toasts-wait'

/**
 * Whether a menu is open where the toasts stand. They lay over it, and whoever wanted the entry below them had the pointer on a toast, which then stayed: the entry
 * was out of reach. In a dialog the menus are above the toasts. On the page they cannot be, since a toast has to be above a dialog, and the dialog above the menus
 * of the page. So the toasts wait until the menu is closed, and their time stands still (`toast-time.ts`).
 */
export function menuOverToasts(doc: Document = document): boolean {
  const list = doc.querySelector<HTMLElement>('[data-sonner-toaster]')
  const toasts = list ? [...list.querySelectorAll('[data-sonner-toast]:not([data-visible="false"])')] : []
  if (!list || toasts.length === 0) return false
  const menus = [...doc.querySelectorAll(MENUS)].filter(menu => !menu.closest('[data-state="closed"]')).map(menu => menu.getBoundingClientRect())
  if (menus.length === 0) return false
  // The list is a line at the edge from which they come, and the one that just comes is still on its way there
  const { left, right, top, bottom } = list.getBoundingClientRect()
  const room: Box = list.dataset.yPosition === 'top' ? { left, right, top, bottom: top + TOAST_ROOM } : { left, right, top: bottom - TOAST_ROOM, bottom }
  return [room, ...toasts.map(toast => toast.getBoundingClientRect())].some(place => menus.some(menu => shares(menu, place)))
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

/** As wide as `--width` of the toasts over a dialog. */
const OVER_DIALOG = 356

/**
 * The same, and clear of the last button of a page in the dialog, which nobody can scroll out from under a toast: "Review MCP servers" stays until it is answered,
 * and lay over "Take over what is ticked" at the end of a page of Settings.
 */
export function toastBottomInDialog(dialog: Element, windowHeight: number): number {
  const { left, right, bottom } = dialog.getBoundingClientRect()
  const footer = dialog.querySelector('[data-slot="dialog-footer"]')?.getBoundingClientRect() ?? null
  const corner = { left: Math.round((left + right - OVER_DIALOG) / 2), width: OVER_DIALOG, bottom: toastBottomOverDialog({ bottom }, footer, windowHeight) }
  return toastBesideButtons(corner, null, buttonsNear(corner, corner.left + corner.width, dialog), windowHeight).bottom
}
