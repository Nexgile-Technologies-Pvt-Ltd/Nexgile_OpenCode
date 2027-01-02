import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react"
import { Spinner } from "@nexgile/ui"
import { useTheme } from "@/context/ThemeContext"
import { useToastButtons } from "@/lib/toast-buttons"
import { useFocusInToasts, watchToastFocus } from "@/lib/toast-focus"
import { watchToastHover } from "@/lib/toast-hover"
import { COUNTED_HERE, useToastTimes } from "@/lib/toast-time"
import { buttonsNear, menuOverToasts, TOAST_BOTTOM, TOAST_INSET, toastBesideButtons, toastBottomOver, toastBottomOverDialog, TOASTS_WAIT, type ToastCorner } from "@/lib/toast-place"

/** Compact layout (≤ 767px): toasts move to the top because the composer owns the bottom. */
const COMPACT_QUERY = "(max-width: 767px)"

function subscribeCompact(onChange: () => void) {
  const query = window.matchMedia(COMPACT_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

const getCompact = () => window.matchMedia(COMPACT_QUERY).matches

/** Content-card geometry published by the shell (see useToastAnchor). */
const ANCHOR_LEFT_VAR = "--toast-anchor-left"
const ANCHOR_WIDTH_VAR = "--toast-anchor-width"

/** Toast width: 356px, narrowed to fit inside the first pane with 10px to spare on each side. */
const TOAST_WIDTH = `min(356px, calc(var(${ANCHOR_WIDTH_VAR}, 376px) - 20px))`

/**
 * Publishes where the desktop content card starts (px from the window's left edge) and the width
 * of its first pane, so toasts sit inside one pane instead of over the sidebar or straddling into
 * the composer. Pass `left = null` when there is no desktop card (compact layout) and
 * `paneWidth = null` when the first pane is wide enough for a full-width toast.
 */
export function useToastAnchor(left: number | null, paneWidth: number | null = null) {
  useLayoutEffect(() => {
    if (left === null) return
    const root = document.documentElement
    root.style.setProperty(ANCHOR_LEFT_VAR, `${left}px`)
    if (paneWidth !== null) root.style.setProperty(ANCHOR_WIDTH_VAR, `${paneWidth}px`)
    return () => {
      root.style.removeProperty(ANCHOR_LEFT_VAR)
      root.style.removeProperty(ANCHOR_WIDTH_VAR)
    }
  }, [left, paneWidth])
}

/** The px of a length on the document's root, or `fallback` where the shell published none. */
function rootLength(name: string, fallback: number): number {
  const value = Number.parseFloat(document.documentElement.style.getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

/**
 * With a dialog open (Settings, a confirmation, New project…) the content card's corner is under
 * the dialog's overlay, and a toast there sat across the dialog's edge. Toasts then center on the
 * dialog (dialogs are centered in the window): under it when there is room, else just inside its
 * lower edge and above its row of buttons. Returns the toasts' distance from the window's bottom, over the dialog (null with no dialog open) and in
 * the content card's corner (`toastBottomOver`), and from its left edge where the corner is not free (`toastBesideButtons`; null: the corner).
 * `wait`: a menu is open where they stand (`menuOverToasts`).
 */
function useToastPlace(): { dialog: number | null; card: { bottom: number; left: number | null }; wait: boolean } {
  const [bottom, setBottom] = useState<number | null>(null)
  const [wait, setWait] = useState(false)
  const [card, setCard] = useState<{ bottom: number; left: number | null }>({ bottom: TOAST_BOTTOM, left: null })
  useEffect(() => {
    let frame = 0
    let now: ToastCorner | null = null
    let watched: Element[] = []
    const sizes = new ResizeObserver(() => schedule())
    // The dialog, or the message boxes: a decision that takes the box's place grows into its height
    const watch = (elements: Element[]) => {
      if (elements.length === watched.length && elements.every((element, i) => element === watched[i])) return
      sizes.disconnect()
      for (const element of elements) sizes.observe(element)
      watched = elements
    }
    const measure = () => {
      frame = 0
      setWait(menuOverToasts())
      const open = document.querySelectorAll('[data-slot="dialog-content"][data-state="open"]')
      const dialog = open[open.length - 1] ?? null
      if (!dialog) {
        setBottom(null)
        // Measured only while there is a toast to place: an answer that streams in changes the page on every frame
        const toasts = document.querySelector('[data-sonner-toast]') !== null
        const boxes = toasts ? Array.from(document.querySelectorAll('[data-message-box]')) : []
        watch(boxes)
        if (!toasts) {
          now = null
          return
        }
        const places = boxes.map(box => box.getBoundingClientRect())
        const inCard = { left: rootLength(ANCHOR_LEFT_VAR, 0) + TOAST_INSET, width: Math.min(356, rootLength(ANCHOR_WIDTH_VAR, 376) - 20) }
        const corner = { ...inCard, bottom: toastBottomOver(places, inCard, window.innerHeight) }
        const over = corner.bottom === TOAST_BOTTOM ? null : places.find(box => box.height > 0 && box.left < inCard.left + inCard.width && box.right > inCard.left) ?? null
        now = toastBesideButtons(corner, over, over ? buttonsNear(corner, over.right) : [], window.innerHeight, now)
        const next = { bottom: now.bottom, left: now.left === corner.left ? null : now.left }
        setCard(was => (was.bottom === next.bottom && was.left === next.left ? was : next))
        return
      }
      watch([dialog])
      const buttons = dialog.querySelector('[data-slot="dialog-footer"]')
      setBottom(toastBottomOverDialog(dialog.getBoundingClientRect(), buttons?.getBoundingClientRect() ?? null, window.innerHeight))
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    // A dialog opening or closing (Radix sets data-state), resizing, or ending its entry animation
    const changes = new MutationObserver(schedule)
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] })
    window.addEventListener("resize", schedule)
    document.addEventListener("animationend", schedule, true)
    document.addEventListener("scroll", schedule, { capture: true, passive: true })
    measure()
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      sizes.disconnect()
      window.removeEventListener("resize", schedule)
      document.removeEventListener("animationend", schedule, true)
      document.removeEventListener("scroll", schedule, true)
    }
  }, [])
  return { dialog: bottom, card, wait }
}

/**
 * Toasts (design spec D10, §7.10): bottom-left of the content card on desktop, inside its first
 * pane — clear of the sidebar and of the message box — and top-center in compact; with a dialog open,
 * centered on the dialog (`useToastPlace`); at most 3 visible; each as long as it takes to read (`toast-time.ts`). Status reads from the leading icon on the floating material. Materials
 * and motion live in index.css ([data-sonner-toast]).
 *
 * They are drawn in the page's body, next to the dialogs. In the web app `#root` is a layer of its own
 * (it follows the visible viewport), so a toast inside it is under every dialog, whatever its z-index.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { t } = useTranslation()
  const { resolvedMode } = useTheme()
  const compact = useSyncExternalStore(subscribeCompact, getCompact, () => false)
  const { dialog: dialogBottom, card: inCard, wait } = useToastPlace()
  const overDialog = !compact && dialogBottom !== null
  useToastTimes()
  useToastButtons()
  useEffect(() => watchToastHover(), [])
  useEffect(() => watchToastFocus(), [])
  const isReadByKeyboard = useFocusInToasts()

  return createPortal(
    <Sonner
      theme={resolvedMode as ToasterProps["theme"]}
      position={compact ? "top-center" : overDialog ? "bottom-center" : "bottom-left"}
      // 10px inside the card's bottom-left corner (the card ends 6px above the window edge), or beside the buttons there; over a dialog, centered on it
      offset={compact ? undefined : overDialog ? { bottom: dialogBottom } : { left: inCard.left ?? `calc(var(${ANCHOR_LEFT_VAR}, 0px) + ${TOAST_INSET}px)`, bottom: inCard.bottom }}
      swipeDirections={compact ? ["top"] : overDialog ? ["bottom"] : ["left"]}
      visibleToasts={3}
      expand={isReadByKeyboard}
      duration={COUNTED_HERE}
      closeButton
      containerAriaLabel={t('common.toasts')}
      richColors={false}
      className={wait ? `toaster group ${TOASTS_WAIT}` : "toaster group"}
      toastOptions={{ closeButtonAriaLabel: t('common.closeToast') }}
      icons={{
        success: <CircleCheck />,
        info: <Info />,
        warning: <TriangleAlert />,
        error: <CircleAlert />,
        loading: <Spinner />,
      }}
      style={
        {
          "--normal-bg": "var(--surface-floating)",
          "--normal-text": "var(--text)",
          "--normal-border": "transparent",
          "--border-radius": "var(--radius-lg)",
          "--width": compact || overDialog ? "356px" : TOAST_WIDTH,
        } as React.CSSProperties
      }
      {...props}
    />,
    document.body,
  )
}

export { Toaster }
