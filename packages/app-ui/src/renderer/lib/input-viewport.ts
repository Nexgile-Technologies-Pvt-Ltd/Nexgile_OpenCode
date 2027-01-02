/** VisualViewport and DOMRects share layout CSS pixels. CSS `zoom` is a separate
 * conversion into component CSS pixels; VisualViewport already accounts for pinch
 * scale, so never multiply/divide its dimensions by `scale` a second time. */
export interface InputViewportRect {
  top: number
  left: number
  width: number
  height: number
  cssZoom: number
}

interface ViewportHost {
  innerWidth: number
  innerHeight: number
  visualViewport?: Pick<VisualViewport, 'width' | 'height' | 'offsetTop' | 'offsetLeft' | 'scale'> | null
}

export function getRootCssZoom(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 1
  const zoom = Number.parseFloat(window.getComputedStyle(document.documentElement).zoom)
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1
}

export function getViewportRect(
  host: ViewportHost | undefined = typeof window === 'undefined' ? undefined : window,
  cssZoom = getRootCssZoom(),
): InputViewportRect {
  const visual = host?.visualViewport
  return {
    top: visual?.offsetTop ?? 0,
    left: visual?.offsetLeft ?? 0,
    width: visual?.width ?? host?.innerWidth ?? 0,
    height: visual?.height ?? host?.innerHeight ?? 0,
    cssZoom: Number.isFinite(cssZoom) && cssZoom > 0 ? cssZoom : 1,
  }
}

/** Intersect physical bounds first, then convert once and reserve local UI space.
 * Parent bounds should be the stable panel content box (already inside safe-area
 * padding), NOT the composer's own height, which would create a resize loop. */
export function getInputAvailableHeight(
  viewport: InputViewportRect,
  parent?: { top: number; bottom: number },
  reservedHeight = 0,
): number {
  const top = Math.max(viewport.top, parent?.top ?? viewport.top)
  const bottom = Math.min(viewport.top + viewport.height, parent?.bottom ?? Infinity)
  return Math.max(0, Math.floor((bottom - top) / viewport.cssZoom - reservedHeight))
}

/** Whether `bounds` stand in something that scrolls as a whole, as the pane of a thread does in a low window. How much of them is in
 * sight changes with each scroll there, so it is no measure. */
export function standsInScroller(bounds: HTMLElement): boolean {
  for (let at = bounds.parentElement; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(window.getComputedStyle(at).overflowY)) return true
  }
  return false
}

/** What the message box measures its room against: the chat's panel, a bound that its host names, or the whole page */
export function composerBounds(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('[data-focus-zone="chat"], [data-composer-bounds], #root')
}

/** Whether the bounds themselves scroll, as the chat of the start page does in a low window. Nothing has to fit in there then: a box that is
 * made lower than its rows cuts the words in it (a page at 400 %, where the hint and the buttons take two rows each). */
export function boundsScroll(element: HTMLElement): boolean {
  const bounds = composerBounds(element)
  return bounds !== null && /auto|scroll/.test(window.getComputedStyle(bounds).overflowY)
}

/** What a message box is told at least where the chat around it scrolls: two thirds of it (getComposerMaxHeight) hold a line of text, a hint of
 * two lines and the row of buttons. */
const LEAST_IN_A_SCROLLER = 255

/** Read stable panel and outer-zone geometry. Insets on #root are safe areas;
 * child chat panels are already inside those insets, so do not subtract twice. */
export function measureInputAvailableHeight(element: HTMLElement): number {
  const viewport = getViewportRect()
  const bounds = composerBounds(element)
  const rect = bounds?.getBoundingClientRect()
  const style = bounds ? window.getComputedStyle(bounds) : undefined
  const pixels = (value: string | undefined) => Number.parseFloat(value ?? '') || 0
  // As if all of it were in sight, where it can be scrolled there
  const from = bounds && rect && standsInScroller(bounds) ? rect.top - viewport.top : 0
  const parentBounds = rect ? {
    top: rect.top - from + (pixels(style?.paddingTop) + pixels(style?.borderTopWidth)) * viewport.cssZoom,
    bottom: rect.bottom - from - (pixels(style?.paddingBottom) + pixels(style?.borderBottomWidth)) * viewport.cssZoom,
  } : undefined
  const inputRect = element.getBoundingClientRect()
  const zoneRect = element.parentElement?.getBoundingClientRect()
  const outsideInput = zoneRect
    ? Math.max(0, zoneRect.height - inputRect.height) / viewport.cssZoom
    : 0
  // Keep a small transcript gap in addition to the actual badges/zone padding.
  const available = getInputAvailableHeight(viewport, parentBounds, outsideInput + 16)
  // A chat that scrolls as a whole in a low window shows its message box by scrolling: with the little room left beside its notices, the box
  // cut the words in it through the middle, and no scrolling brought them back
  return boundsScroll(element) ? Math.max(available, LEAST_IN_A_SCROLLER) : available
}

type ViewportEventHost = Pick<Window, 'addEventListener' | 'removeEventListener'> & {
  visualViewport?: Pick<VisualViewport, 'addEventListener' | 'removeEventListener'> | null
}

/** Shared by React input sizing and the WebUI host. Callers coalesce layout reads. */
export function subscribeViewportChanges(host: ViewportEventHost, update: () => void): () => void {
  host.addEventListener('resize', update)
  host.addEventListener('orientationchange', update)
  const visual = host.visualViewport
  visual?.addEventListener('resize', update)
  visual?.addEventListener('scroll', update)
  return () => {
    host.removeEventListener('resize', update)
    host.removeEventListener('orientationchange', update)
    visual?.removeEventListener('resize', update)
    visual?.removeEventListener('scroll', update)
  }
}
