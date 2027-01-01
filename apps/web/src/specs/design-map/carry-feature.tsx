/**
 * Carrying a feature to a part of the map with the mouse (DGN-4): from another part, or from those that stand nowhere yet. With keys and with a finger the
 * same is said in a list (`PlaceFeature.tsx`): there a drag moves the map.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { swallowClick, swallowClickOnRelease } from '../components/swallow-click'

/** A press that moves less than this is a press. */
const CARRY_FROM_PX = 5

export interface Carried {
  feature: string
  words: string
  /** The box that it came from; null for one that stood nowhere. */
  from: string | null
}
type Drop = (carried: Carried, to: string) => void

/** `grab` begins it. What is carried is drawn by `ghost`, and the box under it is marked with `data-map-drop`. */
export function useCarry(onDrop: Drop): { grab(event: ReactPointerEvent<Element>, carried: Carried): void; ghost: ReactNode } {
  const [carried, setCarried] = useState<Carried | null>(null)
  const ghost = useRef<HTMLDivElement | null>(null)
  const at = useRef({ x: 0, y: 0 })
  const latest = useRef(onDrop)
  latest.current = onDrop
  const ends = useRef<(() => void) | null>(null)
  useEffect(() => () => ends.current?.(), [])

  const grab = useCallback((event: ReactPointerEvent<Element>, what: Carried) => {
    // the picture under it does not move with it
    event.stopPropagation()
    ends.current?.()
    const { pointerId, clientX, clientY } = event
    let over: Element | null = null
    let isCarrying = false
    const listening = new AbortController()
    const mark = (next: Element | null) => {
      if (next === over) return
      over?.removeAttribute('data-map-drop')
      next?.setAttribute('data-map-drop', '')
      over = next
    }
    const end = () => {
      listening.abort()
      mark(null)
      ends.current = null
      delete document.documentElement.dataset.mapCarrying
      setCarried(null)
    }
    ends.current = end
    /** A box that is no group, and not the one it came from. */
    const boxAt = (x: number, y: number): Element | null => {
      const box = document.elementsFromPoint(x, y).find((e) => !ghost.current?.contains(e))?.closest('[data-map-box], [data-map-feature-of]') ?? null
      const id = box?.getAttribute('data-map-box') ?? box?.getAttribute('data-map-feature-of') ?? null
      if (id === null || id.startsWith('group:') || id === what.from) return null
      return document.querySelector(`[data-map-box="${CSS.escape(id)}"]`)
    }
    const options = { signal: listening.signal }
    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== pointerId) return
      if (!isCarrying) {
        if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < CARRY_FROM_PX) return
        isCarrying = true
        document.documentElement.dataset.mapCarrying = ''
        setCarried(what)
      }
      at.current = { x: move.clientX, y: move.clientY }
      if (ghost.current) ghost.current.style.transform = `translate(${move.clientX + 12}px, ${move.clientY + 8}px)`
      mark(boxAt(move.clientX, move.clientY))
    }, options)
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== pointerId) return
      const to = isCarrying ? (boxAt(up.clientX, up.clientY)?.getAttribute('data-map-box') ?? null) : null
      if (isCarrying) swallowClick()
      end()
      if (to !== null) latest.current(what, to)
    }, options)
    window.addEventListener('pointercancel', (cancel) => cancel.pointerId === pointerId && end(), options)
    window.addEventListener('keydown', (key) => {
      if (key.key !== 'Escape' || !isCarrying) return
      key.preventDefault()
      key.stopPropagation()
      swallowClickOnRelease()
      end()
    }, { ...options, capture: true })
  }, [])

  return {
    grab,
    ghost: carried && <div ref={(element) => { ghost.current = element; if (element) element.style.transform = `translate(${at.current.x + 12}px, ${at.current.y + 8}px)` }} aria-hidden="true" className="map-carried" data-map-carried={carried.feature}><bdi>{carried.words}</bdi></div>,
  }
}
