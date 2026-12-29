/**
 * The same function in each drawing of a part, for a function that comes from above. A page is drawn again each minute (`use-now.ts`) and
 * when somebody comes back to it, with a new function each time: an effect that reads something and hangs on it would read again, and
 * take away what a person is typing.
 */
import { useRef } from 'react'

export function useStable<Args extends unknown[], Answer>(run: (...args: Args) => Answer): (...args: Args) => Answer {
  const latest = useRef(run)
  latest.current = run
  return useRef((...args: Args) => latest.current(...args)).current
}
