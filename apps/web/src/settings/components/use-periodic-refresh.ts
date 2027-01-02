/**
 * Reads a page's lists again every `ms` while the tab is shown, and at once when the person comes back to it (window
 * focus, or the tab shown again), so a change made elsewhere (an invitation accepted in another browser) shows
 * without a reload (WEB-07 criterion 2). On a screen that somebody left, every 30 seconds at most (`last-use.ts`).
 */
import { useEffect, useRef } from 'react'
import { lookEvery } from '../../last-use'

export function usePeriodicRefresh(refresh: () => void, ms: number): void {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    const run = () => {
      if (document.visibilityState !== 'hidden') latest.current()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    const stop = lookEvery(ms, run)
    window.addEventListener('focus', run)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      window.removeEventListener('focus', run)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [ms])
}
