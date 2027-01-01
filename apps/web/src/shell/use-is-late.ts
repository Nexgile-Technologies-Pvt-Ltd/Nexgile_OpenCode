import { useEffect, useState } from 'react'

const LATE_MS = 700

/** That `waits` holds for longer than somebody should look at a page that says nothing of it. */
export function useIsLate(waits: boolean): boolean {
  const [isLate, setLate] = useState(false)
  useEffect(() => {
    if (!waits) return
    const timer = setTimeout(() => setLate(true), LATE_MS)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waits])
  return waits && isLate
}
