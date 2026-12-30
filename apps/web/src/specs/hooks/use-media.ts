/** Whether the window answers a media query now, and again when that changes. False on the server. */
import { useCallback, useSyncExternalStore } from 'react'

/** Every query that a page has asked. */
const asked = new Set<string>()

/**
 * What they answered before the page was printed, while it is. The browser answers for the sheet meanwhile, which is as narrow as a phone is.
 * A page that changed to its small form then would close fields that somebody writes in, and the sheets are counted by that time anyway.
 */
let beforePrint: ReadonlyMap<string, boolean> | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => { beforePrint = new Map([...asked].map((query) => [query, window.matchMedia(query).matches])) })
  window.addEventListener('afterprint', () => { beforePrint = null })
}

export function useMedia(query: string): boolean {
  const watch = useCallback((tell: () => void) => {
    asked.add(query)
    const media = window.matchMedia(query)
    media.addEventListener('change', tell)
    window.addEventListener('afterprint', tell)
    return () => {
      media.removeEventListener('change', tell)
      window.removeEventListener('afterprint', tell)
    }
  }, [query])
  return useSyncExternalStore(watch, () => beforePrint?.get(query) ?? window.matchMedia(query).matches, () => false)
}
