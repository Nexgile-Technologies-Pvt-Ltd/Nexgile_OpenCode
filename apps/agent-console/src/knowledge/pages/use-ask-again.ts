import { useEffect, useRef } from 'react'

/** Asks once more as soon as `what` is another one, such as the number of a reading that has just ended. The next question by the clock can be half a minute away. */
export function useAskAgain(what: string | number | null | undefined, refresh: () => Promise<unknown>): void {
  const before = useRef(what)
  const ask = useRef(refresh)
  ask.current = refresh
  useEffect(() => {
    // the first answer is new anyway
    if (before.current !== undefined && before.current !== what) void ask.current()
    before.current = what
  }, [what])
}
