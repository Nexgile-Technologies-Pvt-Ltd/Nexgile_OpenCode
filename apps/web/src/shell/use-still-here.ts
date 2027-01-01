/**
 * For an answer that takes the person to another site: GitHub, the payment page, somebody's sign-in. The platform is asked for the address first,
 * and the answer may take seconds. Whoever has gone on to another page by then, or closed the dialog, would lose that page and what they began to
 * write there, so they stay where they are and can press again.
 */
import { useCallback, useEffect, useRef } from 'react'
import { currentPath } from './router'

/** Called at the press. What it gives says, once the answer is there, whether the person still stands before what they pressed. */
export function useStillHere(): () => () => boolean {
  const isDrawn = useRef(false)
  useEffect(() => {
    isDrawn.current = true
    return () => {
      isDrawn.current = false
    }
  }, [])
  return useCallback(() => {
    const path = currentPath()
    return () => isDrawn.current && currentPath() === path
  }, [])
}
