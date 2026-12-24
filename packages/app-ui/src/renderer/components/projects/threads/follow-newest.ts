/**
 * The project chat follows its newest entry while the person is at the bottom.
 *
 * Its height also changes without a new entry: an entry's text or picture arrives after its frame, or the
 * chat gets narrower because the editor opens beside it. The browser then moves the text, or leaves it at
 * the top, and tells of it with the same scroll event a person's scrolling sends. So a scroll event counts
 * as the person's only when nothing changed its size, and a changed size goes to the bottom again, except
 * right after the person pressed something in the chat: what **Show more** opened is read from its start.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react'

/** The sizes of a scrolling box, as the DOM names them. */
export interface BoxSize {
  scrollHeight: number
  clientHeight: number
}

/** This near the bottom counts as at the bottom. */
const NEAR_BOTTOM = 80

/** What a press in the chat opens shows within this time. */
const PRESS_MS = 600

/** Whether the chat still follows its newest entry after a scroll event; `known` is its size when it last went down. */
export function followsNewest(followed: boolean, known: BoxSize | null, now: BoxSize & { scrollTop: number }): boolean {
  const resized = known !== null && (known.scrollHeight !== now.scrollHeight || known.clientHeight !== now.clientHeight)
  return resized ? followed : now.scrollHeight - now.scrollTop - now.clientHeight < NEAR_BOTTOM
}

/** Keeps `box` at its bottom while the person is there. `newest` changes with each new entry. */
export function useFollowNewest(box: RefObject<HTMLElement | null>, newest: string): void {
  const follows = useRef(true)
  const known = useRef<BoxSize | null>(null)

  useLayoutEffect(() => {
    if (box.current && follows.current) box.current.scrollTop = box.current.scrollHeight
  }, [box, newest])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let pressedAt = 0
    const onPress = () => { pressedAt = Date.now() }
    const onScroll = () => { follows.current = followsNewest(follows.current, known.current, el) }
    const observer = new ResizeObserver(() => {
      if (follows.current && Date.now() - pressedAt > PRESS_MS) el.scrollTop = el.scrollHeight
      known.current = { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('pointerdown', onPress, true)
    el.addEventListener('keydown', onPress, true)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('pointerdown', onPress, true)
      el.removeEventListener('keydown', onPress, true)
    }
  }, [box])
}
