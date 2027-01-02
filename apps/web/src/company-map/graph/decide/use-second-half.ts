/** What was decided goes away, and the next one comes under the same hand (GRF-3): the second half of a double click is no decision about it. */
import { type MouseEvent, useLayoutEffect, useRef } from 'react'

/** A double click takes half a second at most, and an answer comes in between. */
const MS = 1_000

/** For `onClickCapture` of what holds the buttons. `shown`: what stands there. */
export function useSecondHalf(shown: string | null): (event: MouseEvent) => void {
  const since = useRef(-Infinity)
  useLayoutEffect(() => { since.current = performance.now() }, [shown])
  // the browser counts the clicks at one place, and a key is none of them. On a slow machine a click is heard long after it was made, so its own time counts
  return useRef((event: MouseEvent) => {
    if (event.detail < 2 || event.timeStamp - since.current > MS) return
    event.preventDefault()
    event.stopPropagation()
  }).current
}
