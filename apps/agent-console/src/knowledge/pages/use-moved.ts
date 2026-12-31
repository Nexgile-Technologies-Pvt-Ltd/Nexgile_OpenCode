/** While somebody moves the slider of the age, the same question is asked again by itself, and what is there stays until the new order comes. */
import { useEffect, useRef } from 'react'

/** After the last move, so that nobody waits for the places in between. */
const AFTER_MOVE_MS = 250

/** `moved`: null as long as what is shown was asked with what the slider says, and else a word for what it says now. */
export function useMoved(moved: string | null, ask: () => void): void {
  const now = useRef(ask)
  now.current = ask
  useEffect(() => {
    if (moved === null) return
    const soon = setTimeout(() => now.current(), AFTER_MOVE_MS)
    return () => clearTimeout(soon)
  }, [moved])
}
