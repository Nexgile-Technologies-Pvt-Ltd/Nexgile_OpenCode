import * as React from 'react'
import { boundsScroll, composerBounds, getInputAvailableHeight, getViewportRect, measureInputAvailableHeight, subscribeViewportChanges } from '@/lib/input-viewport'

export interface InputRoom {
  height: number
  /** The bounds scroll as a whole: only the text has to keep to the height, every other row of the box stands in full */
  scrolls: boolean
}

/** Measure against a stable chat panel (or an explicit host/playground bound).
 * Observe the input zone too: badges may grow without a window resize. Measuring
 * only its space OUTSIDE the input keeps composer growth out of its own budget. */
export function useInputRoom(ref: React.RefObject<HTMLElement>, enabled = true): InputRoom {
  const [room, setRoom] = React.useState<InputRoom>(() => ({ height: getInputAvailableHeight(getViewportRect()), scrolls: false }))

  React.useLayoutEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    const element = ref.current
    if (!element) return
    const parent = element.parentElement
    const bounds = composerBounds(element)
    let frame: number | undefined
    const measure = () => {
      frame = undefined
      const next = { height: measureInputAvailableHeight(element), scrolls: boundsScroll(element) }
      setRoom(previous => previous.height === next.height && previous.scrolls === next.scrolls ? previous : next)
    }
    const schedule = () => {
      if (frame === undefined) frame = window.requestAnimationFrame(measure)
    }
    measure()
    const unsubscribe = subscribeViewportChanges(window, schedule)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    if (bounds) observer?.observe(bounds)
    if (parent && parent !== bounds) observer?.observe(parent)
    return () => {
      unsubscribe()
      observer?.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [ref, enabled])

  return room
}

/** The height alone, for a box whose bounds do not scroll */
export function useInputAvailableHeight(ref: React.RefObject<HTMLElement>, enabled = true): number {
  return useInputRoom(ref, enabled).height
}
