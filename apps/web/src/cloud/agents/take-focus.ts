import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * For the `ref` of a panel that a button opens: the panel has the focus as soon as it is there, so that Tab goes on inside it and a screen
 * reader says its name. The panel itself takes it (`tabIndex={-1}`), and no field of it: on a phone that would open the keyboard.
 */
export function takeFocus(panel: HTMLElement | null): void {
  panel?.focus({ preventScroll: true })
}

/**
 * The same for a panel in a part of the page that scrolls, as the whole chat does in a low window: somebody has gone down to the message box to open it, and
 * its title and Close button would stand above what they see. It grows upwards once its list is there, so it is brought into sight then too. `open`: which one
 * is open, or null.
 */
export function usePanelInSight(open: string | null): RefObject<HTMLElement> {
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const shown = panel.current
    if (open === null || !shown) return
    takeFocus(shown)
    const sizes = new ResizeObserver(() => {
      // on a phone it lies over the page and is always in sight
      if (getComputedStyle(shown).position !== 'fixed') shown.scrollIntoView({ block: 'nearest' })
    })
    sizes.observe(shown)
    return () => sizes.disconnect()
  }, [open])
  return panel
}
