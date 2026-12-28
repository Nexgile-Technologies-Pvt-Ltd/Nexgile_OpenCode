/** Whether the window has room for something beside the page: where the order of the parts depends on it, and not only their look. */
import { useSyncExternalStore } from 'react'

const queries = new Map<number, MediaQueryList>()
const queryOf = (px: number): MediaQueryList => {
  const query = queries.get(px) ?? matchMedia(`(min-width: ${px}px)`)
  queries.set(px, query)
  return query
}

export function useIsWide(px: number): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = queryOf(px)
      query.addEventListener('change', listener)
      return () => query.removeEventListener('change', listener)
    },
    () => queryOf(px).matches,
  )
}
