/**
 * KNW-1: the heading of what is open in the middle has the focus when the page opens (WEB-01), and when what had it went away with what
 * was open before. Whoever works in the tree beside it stays there from file to file.
 */
import { useCallback, useRef, type RefCallback } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { typingIn } from '../../shell/page-heading'

export function useMiddleHeading(): RefCallback<HTMLHeadingElement> {
  const isOpened = useRef(false)
  return useCallback((heading) => {
    if (!heading) return
    if (!isFocusLost() && (isOpened.current || typingIn(document.activeElement))) return
    isOpened.current = true
    heading.focus({ preventScroll: true })
  }, [])
}
