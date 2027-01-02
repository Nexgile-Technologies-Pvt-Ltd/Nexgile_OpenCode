/** Whether the window has room for something beside the page: where the order of the parts depends on it, and not only their look. */
import { useRef, useSyncExternalStore } from 'react'

/** In `rem`, as the breakpoints of the styles: in a browser that writes larger, a page needs a wider window for the same. */
const queries = new Map<number, MediaQueryList>()
const queryOf = (px: number): MediaQueryList => {
  const query = queries.get(px) ?? matchMedia(`(min-width: ${px / 16}rem)`)
  queries.set(px, query)
  return query
}

/** `px`: for letters of the usual size. While a dialog is open the answer stays: in another order the page would begin anew, without the dialog and what somebody has written there. */
export function useIsWide(px: number): boolean {
  const last = useRef<boolean | null>(null)
  return useSyncExternalStore(
    (listener) => {
      const query = queryOf(px)
      query.addEventListener('change', listener)
      // of a dialog, which tells it to nobody above it. First whoever opened it hears that it is closed: a part that goes beside the page before that would stay open there
      const closed = (): unknown => setTimeout(listener)
      document.addEventListener('close', closed, true)
      return () => {
        query.removeEventListener('change', listener)
        document.removeEventListener('close', closed, true)
      }
    },
    () => (last.current !== null && document.querySelector('dialog[open]') !== null ? last.current : (last.current = queryOf(px).matches)),
  )
}
