import { useLayoutEffect, useEffect, useRef, type ReactNode } from 'react'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const STOPS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/**
 * The part of a project's page that scrolls. A page with nothing to press, such as a finished run for a Viewer, could not be scrolled with the
 * keyboard in every browser: there it takes the focus itself (axe: scrollable-region-focusable). Everywhere else Tab goes straight to what is in it.
 */
export function ScrollPlace({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useBeforePaint(() => {
    const at = ref.current
    if (!at) return
    const look = () => {
      const isNeeded = at.scrollHeight > at.clientHeight && at.querySelector(STOPS) === null
      if (isNeeded) at.tabIndex = 0
      // whoever stands on it keeps the place until they leave it
      else if (document.activeElement !== at) at.removeAttribute('tabindex')
    }
    look()
    if (typeof ResizeObserver === 'undefined') return
    const sizes = new ResizeObserver(look)
    sizes.observe(at)
    for (const child of at.children) sizes.observe(child)
    return () => sizes.disconnect()
  }, [])
  return (
    <div ref={ref} className="project-page-scroll outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" data-page-scroll="" data-keeps-place="page">
      {children}
    </div>
  )
}
