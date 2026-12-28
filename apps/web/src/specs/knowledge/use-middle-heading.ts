/**
 * KNW-1: the heading of what is open in the middle has the focus when the page opens (WEB-01), and when what had it went away with what
 * was open before. Whoever works in the tree beside it stays there from file to file.
 */
import { useCallback, useRef, type RefCallback } from 'react'
import { typingIn } from '../../shell/page-heading'

export function useMiddleHeading(): RefCallback<HTMLHeadingElement> {
  const isOpened = useRef(false)
  return useCallback((heading) => {
    if (!heading) return
    const at = document.activeElement
    const isLost = at === null || at === document.body
    if (!isLost && (isOpened.current || typingIn(at))) return
    isOpened.current = true
    heading.focus({ preventScroll: true })
  }, [])
}
