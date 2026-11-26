import { useState, useLayoutEffect, type RefObject } from 'react'

/** Content-box width, like ResizeObserver's contentBoxSize.inlineSize. */
function contentWidth(el: HTMLElement): number {
  const style = getComputedStyle(el)
  return el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
}

/**
 * Tracks the inline-size (width) of a DOM element using ResizeObserver.
 *
 * Used by AppShell to derive `isAutoCompact` — when the shell container
 * is narrower than the mobile threshold, sidebar/navigator auto-collapse
 * and panels switch to single-panel mode.
 *
 * The first measurement happens in a layout effect, which re-renders before the browser paints:
 * a narrow window never paints the wide layout first and then reflows into compact (that reflow
 * was the WebUI's cold-load layout shift). Returns 0 only before the element exists.
 */
export function useContainerWidth(ref: RefObject<HTMLElement | null>, deferWhile?: string): number {
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(contentWidth(el))

    // Switching shell layouts remounts the panel that owns the portalled preview.
    // Measure on dismissal if the shell resized while that preview was open.
    const onDismiss = new MutationObserver(() => {
      if (deferWhile && document.querySelector(deferWhile)) return
      onDismiss.disconnect()
      setWidth(contentWidth(el))
    })
    const ro = new ResizeObserver(([entry]) => {
      if (deferWhile && document.querySelector(deferWhile)) {
        onDismiss.observe(document.body, { childList: true })
        return
      }
      setWidth(entry.contentBoxSize[0].inlineSize)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      onDismiss.disconnect()
    }
  }, [ref, deferWhile])

  return width
}
