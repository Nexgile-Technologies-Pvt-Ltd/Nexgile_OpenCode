/** Focus moves to the page's heading when a shell page shows (WEB-01 accessibility). */
import { useEffect, useRef } from 'react'

export function usePageHeadingFocus<T extends HTMLElement = HTMLHeadingElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return ref
}
