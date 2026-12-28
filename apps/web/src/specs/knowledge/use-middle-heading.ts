/**
 * KNW-1: the heading of what is open in the middle has the focus when the page opens (WEB-01), when what had it went away with what was
 * open before, and when a window led to it (`focusNext`). Whoever works in the tree beside it stays there from file to file.
 */
import { useCallback, useRef, type RefCallback } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { typingIn } from '../../shell/page-heading'

export function useMiddleHeading(): { headingRef: RefCallback<HTMLHeadingElement>; focusNext(): void; /** What had the focus went away without another page: the heading of this one takes it. */ focusHere(): void } {
  const isAwaited = useRef(true)
  const shown = useRef<HTMLHeadingElement | null>(null)
  const headingRef = useCallback((heading: HTMLHeadingElement | null) => {
    shown.current = heading
    if (!heading) return
    if (!isFocusLost() && (!isAwaited.current || typingIn(document.activeElement))) return
    isAwaited.current = false
    heading.focus({ preventScroll: true })
  }, [])
  const focusNext = useCallback(() => {
    isAwaited.current = true
  }, [])
  const focusHere = useCallback(() => shown.current?.focus({ preventScroll: true }), [])
  return { headingRef, focusNext, focusHere }
}
