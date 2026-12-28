/**
 * The hands behind `pull.ts`: with a mouse a step is held as soon as it is moved a little, with a finger after a long press, so that a finger
 * still scrolls. Escape and letting go outside of any place change nothing.
 *
 * While a step is held, one loop draws everything: the step beside the pointer, scrolling at the edge, and the place under the pointer. So a
 * move of the mouse draws no picture anew.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { nameOfStep, type Picture } from '@nexgile/agent-picture'
import { byDistance, inSight, markAt, PullStore, scrollSpeed, type MarkBox, type Pulling, type Seen } from './pull'

/** A hand is never quite still while it presses. */
const STILL = { mouse: 5, touch: 10 } as const
const LONG_PRESS_MS = 450
/** Of the 16 of a picture, for asking places. */
const ASKING_MS = 4
const FROM_POINTER = 14
const FROM_EDGE = 8

export interface PullHands {
  onPointerDown(event: PointerEvent<HTMLElement>): void
  onContextMenu(event: MouseEvent<HTMLElement>): void
  onClickCapture(event: MouseEvent<HTMLElement>): void
}

/** The part of the page that scrolls around an element. */
function scrollerOf(element: Element): Element {
  for (let one = element.parentElement; one; one = one.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(one)
    if ((/auto|scroll/.test(overflowY) && one.scrollHeight > one.clientHeight) || (/auto|scroll/.test(overflowX) && one.scrollWidth > one.clientWidth)) return one
  }
  return document.scrollingElement ?? document.documentElement
}
/** Where it is seen: for the page itself that is the window. */
function seenOf(scroller: Element): Seen {
  const page = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  if (scroller === document.scrollingElement) return page
  const { left, top, right, bottom } = scroller.getBoundingClientRect()
  return { left: Math.max(left, 0), top: Math.max(top, 0), right: Math.min(right, page.right), bottom: Math.min(bottom, page.bottom) }
}

const marksIn = (stage: Element): MarkBox[] =>
  [...stage.querySelectorAll<HTMLElement>('[data-pull-mark]')].map((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    return { mark: element.dataset.pullMark!, left, right, y: (top + bottom) / 2 }
  })

/** `stage` holds the view with the steps. Without `pulling` nothing can be pulled, and what is held is let go. */
export function usePull({ stage, card, picture, pulling }: { stage: RefObject<HTMLElement | null>; card: RefObject<HTMLElement | null>; picture: Picture; pulling: Pulling | null }): { store: PullStore | null; hands: PullHands | null } {
  const store = useMemo(() => new PullStore(), [])
  const now = useRef({ picture, pulling })
  /** Ends the press or the pull that is going on. */
  const stop = useRef<(() => void) | null>(null)
  /** The click that comes after a pull is none. */
  const isPulled = useRef(false)

  const begin = useCallback((key: string, pointer: { x: number; y: number; hasMoved: boolean }) => {
    const { picture: shown, pulling: may } = now.current
    const step = shown.steps.find((one) => one.key === key)
    const box = stage.current?.querySelector(`[data-step-key="${CSS.escape(key)}"]`)
    if (!step || !may || !box) return false
    isPulled.current = true
    const view = stage.current!
    view.dataset.pulling = ''
    store.hold(nameOfStep(shown, step), step, may)
    const scroller = scrollerOf(box)
    let last = performance.now()
    let frame = 0
    const draw = (at: number) => {
      frame = requestAnimationFrame(draw)
      const { x, y } = pointer
      const seconds = Math.min(at - last, 50) / 1_000
      last = at
      const seen = seenOf(scroller)
      if (pointer.hasMoved) {
        const [left, top] = [scrollSpeed(x, seen.left, seen.right) * seconds, scrollSpeed(y, seen.top, seen.bottom) * seconds]
        if (left !== 0 || top !== 0) scroller.scrollBy({ left, top, behavior: 'instant' })
      }
      const isInside = x >= seen.left && x <= seen.right && y >= seen.top && y <= seen.bottom
      const marks = marksIn(view)
      store.moveOver(isInside ? markAt(inSight(marks, seen), x, y) : null)
      const until = performance.now() + ASKING_MS
      const waiting = marks.filter(({ mark }) => store.lookOf(mark) === 'waits')
      if (waiting.length > 0) store.ask(byDistance(waiting, x, y).map(({ mark }) => mark), () => performance.now() < until)
      const held = card.current
      if (!held) return
      const { offsetWidth: width, offsetHeight: height } = held
      // Below the pointer and to its right, and on the other side where there is no room
      const left = x + FROM_POINTER + width + FROM_EDGE > window.innerWidth ? x - FROM_POINTER - width : x + FROM_POINTER
      const top = y + FROM_POINTER + height + FROM_EDGE > window.innerHeight ? y - FROM_POINTER - height : y + FROM_POINTER
      held.style.transform = `translate(${Math.max(FROM_EDGE, left)}px, ${Math.max(FROM_EDGE, top)}px)`
    }
    frame = requestAnimationFrame(draw)
    const drawing = stop.current
    stop.current = () => {
      cancelAnimationFrame(frame)
      drawing?.()
      delete view.dataset.pulling
      store.letGo()
    }
    return true
  }, [store, stage, card])

  const onPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    isPulled.current = false
    const key = (event.target as Element).closest<HTMLElement>('[data-step-key]')?.dataset.stepKey
    if (key === undefined || event.button !== 0 || !event.isPrimary || !now.current.pulling || stop.current) return
    const { pointerId } = event
    const isMouse = event.pointerType === 'mouse'
    const from = { x: event.clientX, y: event.clientY }
    const pointer = { ...from, hasMoved: false }
    let isHeld = false
    const end = () => {
      stop.current?.()
      stop.current = null
    }
    const onMove = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId) return
      pointer.x = moved.clientX
      pointer.y = moved.clientY
      if (Math.hypot(pointer.x - from.x, pointer.y - from.y) < (isMouse ? STILL.mouse : STILL.touch)) return
      pointer.hasMoved = true
      if (isHeld) return
      if (isMouse) isHeld = begin(key, pointer)
      // A finger that moves before is one that scrolls
      if (!isHeld) end()
    }
    const onUp = (up: globalThis.PointerEvent) => {
      if (up.pointerId !== pointerId) return
      if (!isHeld) return end()
      pointer.x = up.clientX
      pointer.y = up.clientY
      const done = store.letGo()
      end()
      if (done) now.current.pulling?.onDrop(done.step, done.place)
    }
    const onCancel = (canceled: globalThis.PointerEvent) => {
      if (canceled.pointerId === pointerId) end()
    }
    // Two fingers change the size of the picture, and the first one may be still meanwhile
    const onOther = (other: globalThis.PointerEvent) => {
      if (other.pointerId !== pointerId && !isHeld) end()
    }
    const onKey = (pressed: KeyboardEvent) => {
      if (!isHeld || pressed.key !== 'Escape') return
      // It takes back the pull, and does not close the page at the side too
      pressed.preventDefault()
      pressed.stopPropagation()
      end()
    }
    const press = isMouse ? undefined : setTimeout(() => {
      isHeld = begin(key, pointer)
      if (!isHeld) end()
    }, LONG_PRESS_MS)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('pointerdown', onOther)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', onKey, true)
    stop.current = () => {
      clearTimeout(press)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('pointerdown', onOther)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [store, begin])

  // What somebody else changes meanwhile counts for the step that is held
  useLayoutEffect(() => {
    now.current = { picture, pulling }
    const { name } = store
    if (name === null) return
    const step = picture.steps.find((one) => nameOfStep(picture, one) === name)
    if (step && pulling) return store.hold(name, step, pulling)
    const title = store.getHeld()?.title ?? ''
    stop.current?.()
    stop.current = null
    if (!step) pulling?.onGone(title)
  }, [store, picture, pulling])
  useEffect(() => () => {
    stop.current?.()
    stop.current = null
  }, [])

  // The browser asks at the first touch whether a move may be stopped, so these listeners are there before
  const canPull = pulling !== null
  useEffect(() => {
    const element = stage.current
    if (!element || !canPull) return
    const onTouchMove = (event: TouchEvent) => {
      if (store.name !== null && event.cancelable) event.preventDefault()
    }
    // A finger that meets a view that still rolls belongs to that scroll: the browser lets no page keep it, and takes it away with its first
    // move. So it is no press, or the step would be shown in the hand and be gone again
    const onTouchStart = (event: TouchEvent) => {
      if (event.cancelable || store.name !== null) return
      stop.current?.()
      stop.current = null
    }
    element.addEventListener('touchstart', onTouchStart, { passive: false })
    element.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      element.removeEventListener('touchstart', onTouchStart)
      element.removeEventListener('touchmove', onTouchMove)
    }
  }, [store, stage, canPull])

  const hands = useMemo<PullHands>(() => ({
    onPointerDown,
    // A long press asks for a menu on many phones
    onContextMenu: (event) => {
      if (stop.current) event.preventDefault()
    },
    // Enter on a step is a click without a press
    onClickCapture: (event) => {
      if (!isPulled.current || event.detail === 0) return
      isPulled.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }), [onPointerDown])
  return canPull ? { store, hands } : { store: null, hands: null }
}
