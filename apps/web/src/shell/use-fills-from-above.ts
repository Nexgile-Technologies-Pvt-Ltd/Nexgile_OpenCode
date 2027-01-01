import { useCallback, useRef } from 'react'
import { fillsFromAbove } from '@nexgile/ui/from-above'

/** `ref` of the area of a page: what stands below a part that waits for its answer is not seen before it, so nothing moves away from under a press. */
export function useFillsFromAbove(): (area: HTMLElement | null) => void {
  const end = useRef<(() => void) | null>(null)
  return useCallback((area) => {
    end.current?.()
    end.current = area && fillsFromAbove(area)
  }, [])
}
