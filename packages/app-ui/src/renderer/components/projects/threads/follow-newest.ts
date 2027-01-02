/**
 * The project chat follows its newest entry while the person is at the bottom.
 *
 * Its height also changes without a new entry: an entry's text or picture arrives after its frame, or the
 * chat gets narrower because the editor opens beside it. The browser then moves the text, or leaves it at
 * the top, and tells of it with the same scroll event a person's scrolling sends. So a scroll event counts
 * as the person's only when nothing changed its size, and a changed size goes to the bottom again, except
 * right after the person pressed something in the chat: what **Show more** opened is read from its start.
 */

import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'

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

/** What the hook knows of a scrolling box between two events. */
export class NewestFollower {
  private follows = true
  private known: BoxSize | null = null

  constructor(private readonly el: BoxSize & { scrollTop: number }) {}

  /** A new entry: shown to a person who is at the bottom. */
  entered(): void {
    if (this.follows) this.goDown()
  }

  scrolled(): void {
    this.follows = followsNewest(this.follows, this.known, this.el)
  }

  resized(pressed: boolean): void {
    if (this.follows && !pressed) this.goDown()
    this.known = { scrollHeight: this.el.scrollHeight, clientHeight: this.el.clientHeight }
  }

  /** The person sent a message: it and its answer are shown, also when they had scrolled up. */
  sent(): void {
    this.follows = true
    this.goDown()
  }

  /** The page goes to an entry further up, and may draw others for it: a changed size does not take the person down again. */
  left(): void {
    this.follows = false
  }

  private goDown(): void {
    this.el.scrollTop = this.el.scrollHeight
  }
}

/**
 * Keeps `box` at its bottom while the person is there. `newest` changes with each new entry; call `showNewest` once a message is sent, and
 * `leaveNewest` before the page goes to an entry further up.
 */
export function useFollowNewest(box: RefObject<HTMLElement | null>, newest: string): { showNewest: () => void; leaveNewest: () => void } {
  const follower = useRef<NewestFollower | null>(null)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const own = follower.current = new NewestFollower(el)
    let pressedAt = 0
    const onPress = () => { pressedAt = Date.now() }
    const onScroll = () => { own.scrolled() }
    const observer = new ResizeObserver(() => { own.resized(Date.now() - pressedAt <= PRESS_MS) })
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

  useLayoutEffect(() => { follower.current?.entered() }, [newest])

  const showNewest = useCallback(() => { follower.current?.sent() }, [])
  const leaveNewest = useCallback(() => { follower.current?.left() }, [])
  return { showNewest, leaveNewest }
}
