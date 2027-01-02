import { useEffect, useState } from 'react'

const LATE_MS = 700

/** That `waits` holds for longer than somebody should look at a page that says nothing of it, or for longer than `ms`. */
export function useIsLate(waits: boolean, ms = LATE_MS): boolean {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    if (!waits) return
    const timer = setTimeout(() => setLate(true), ms)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waits, ms])
  return waits && isLate
}
