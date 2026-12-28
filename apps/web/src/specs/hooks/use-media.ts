/** Whether the window answers a media query now, and again when that changes. False on the server. */
import { useCallback, useSyncExternalStore } from 'react'

export function useMedia(query: string): boolean {
  const watch = useCallback((tell: () => void) => {
    const media = window.matchMedia(query)
    media.addEventListener('change', tell)
    return () => media.removeEventListener('change', tell)
  }, [query])
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches, () => false)
}
