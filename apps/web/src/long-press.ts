/**
 * A finger both scrolls and takes things into the hand. So one that moves at once scrolls, also over a card or a bar, and one that rests on
 * it takes it. The mouse and a pen take it at once: they have a wheel or an edge to scroll with.
 */
import { useEffect, type RefObject } from 'react'

export const LONG_PRESS_MS = 450
/** A finger is never quite still while it rests. */
export const STILL_PX = 10

/**
 * Calls `take` for a press on something that can be moved: at once for a mouse, for a finger once it rested there. What the browser itself
 * makes of a long press (its menu, marked words, a click at the end) does not come then, nor words that a mouse marks on its way. The page follows `pointermove`, `pointerup` and
 * `pointercancel` as for a mouse; the element, or what holds it, needs `useFingerHolds`.
 */
export function whenHeld(press: PointerEvent, take: () => void): void {
  if (press.pointerType !== 'touch') {
    marksNothing()
    return take()
  }
  // Two fingers make the page larger
  if (!press.isPrimary) return
  const over = new AbortController()
  const { signal } = over
  let isHeld = false
  const end = () => {
    clearTimeout(timer)
    over.abort()
  }
  const timer = setTimeout(() => {
    isHeld = true
    getSelection()?.removeAllRanges()
    take()
  }, LONG_PRESS_MS)
  const isThis = (event: PointerEvent) => event.pointerId === press.pointerId
  window.addEventListener('pointermove', (event) => {
    if (!isHeld && isThis(event) && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > STILL_PX) end()
  }, { signal })
  window.addEventListener('pointerdown', (event) => { if (!isHeld && !isThis(event)) end() }, { signal })
  window.addEventListener('pointercancel', (event) => { if (isThis(event)) end() }, { signal })
  window.addEventListener('pointerup', (event) => { if (!isHeld && isThis(event)) end() }, { signal })
  const keep = (event: Event) => { if (isHeld && event.cancelable) event.preventDefault() }
  window.addEventListener('touchmove', keep, { signal, passive: false })
  // It comes after `pointerup`, and without it the browser makes a click
  window.addEventListener('touchend', (event) => { keep(event); if (event.touches.length === 0) end() }, { signal, passive: false })
  // A finger that stops a page that still rolls belongs to that scroll
  window.addEventListener('touchstart', (event) => { if (!event.cancelable && !isHeld) end() }, { signal, passive: false })
  window.addEventListener('contextmenu', (event) => event.preventDefault(), { signal })
  document.addEventListener('selectionchange', () => { if (isHeld) getSelection()?.removeAllRanges() }, { signal })
}

/**
 * What a mouse with something in its hand goes over is not marked as text. Firefox marks it, up to the end of the page, and takes the
 * marked words into the hand at the next press on them: the thing under the mouse then stays where it is.
 */
function marksNothing(): void {
  getSelection()?.removeAllRanges()
  const over = new AbortController()
  document.addEventListener('selectstart', (event) => event.preventDefault(), { signal: over.signal })
  for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, () => over.abort(), { signal: over.signal })
}

/** A browser asks at the first touch whether the page may keep the finger from scrolling, so this is there before. */
export function useFingerHolds(ref: RefObject<HTMLElement | null>, isOn: boolean): void {
  useEffect(() => {
    const element = ref.current
    if (!element || !isOn) return
    const nothing = () => {}
    element.addEventListener('touchmove', nothing, { passive: false })
    return () => element.removeEventListener('touchmove', nothing)
  }, [ref, isOn])
}
