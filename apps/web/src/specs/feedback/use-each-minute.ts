import { useEffect, useRef } from 'react'

const REFRESH_MS = 60_000

/**
 * While an alarm is on the screen, what it says is read again each minute: counting is no change that a page is told of. A page
 * that nobody sees waits, and reads at once when somebody comes back to it.
 */
export function useEachMinute(isOn: boolean, run: () => void): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (!isOn) return
    let isDue = false
    const look = () => {
      isDue = document.visibilityState !== 'visible'
      if (!isDue) latest.current()
    }
    const back = () => isDue && look()
    const timer = setInterval(look, REFRESH_MS)
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [isOn])
}
