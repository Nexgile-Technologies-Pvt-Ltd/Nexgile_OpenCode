/** A panel that opens under its button (LIB-1, BLD-3): it stays inside of the window, above its button where there is no room below, and a press beside it closes it. */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useListRoom } from '@nexgile/ui/use-list-room'

/** Between the panel and the edge of the window, in pixels. */
const EDGE = 12
export const PANEL = 'absolute start-0 top-full z-30 mt-1 flex max-h-[min(24rem,60vh)] w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-lg border border-border bg-background shadow-modal-small'

/** `focus`: what gets the focus when the panel opens. */
export function usePanel(onOutside: () => void, focus: (box: HTMLElement) => HTMLElement | null): RefObject<HTMLDivElement> {
  const panel = useRef<HTMLDivElement>(null)
  useListRoom(panel, true)
  useLayoutEffect(() => {
    const box = panel.current
    if (!box) return
    // It begins at its button, and moves to the side when there is no room for it
    const put = () => {
      box.style.translate = '0px'
      const { left, right } = box.getBoundingClientRect()
      const width = document.documentElement.clientWidth
      const by = right > width - EDGE ? Math.max(width - EDGE - right, EDGE - left) : Math.max(0, EDGE - left)
      box.style.translate = `${by}px`
    }
    put()
    focus(box)?.focus({ preventScroll: true })
    window.addEventListener('resize', put)
    return () => window.removeEventListener('resize', put)
    // `focus` is another function in each drawing, and counts once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const outside = useRef(onOutside)
  outside.current = onOutside
  useEffect(() => {
    const onDown = ({ target }: PointerEvent) => {
      if (target instanceof Node && !panel.current?.parentElement?.contains(target)) outside.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])
  return panel
}
