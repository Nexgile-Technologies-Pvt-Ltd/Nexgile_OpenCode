/**
 * A wait after a 429 (`retryAfterSeconds`): the seconds left, counting down once a second, and `hold(seconds)` to start
 * one. A button stays disabled while `left > 0` (WEB-07: Refresh list on the Git page).
 */
import { useCallback, useEffect, useState } from 'react'

export function useCountdown(now: () => number = Date.now): { left: number; hold(seconds: number): void } {
  const [until, setUntil] = useState(0)
  const [left, setLeft] = useState(0)

  useEffect(() => {
    if (until === 0) return
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - now()) / 1000))
      setLeft(seconds)
      if (seconds === 0) setUntil(0)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [until, now])

  const hold = useCallback((seconds: number) => {
    if (seconds > 0) setUntil(now() + seconds * 1000)
  }, [now])

  return { left, hold }
}
