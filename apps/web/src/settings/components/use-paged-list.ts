/** `PagedList` in a component: made once per `key`, its first page read on mount and when `key` changes. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { PagedList, type FetchPage, type PageAnswer, type PagedListOptions, type PagedListSnapshot } from './paged-list'

export function usePagedList<T, P extends PageAnswer<T> = PageAnswer<T>>(key: string, fetchPage: FetchPage<T, P>, options?: PagedListOptions<T, P>): [PagedListSnapshot<T, P>, PagedList<T, P>] {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one list per key; fetchPage and options close over the same key
  const list = useMemo(() => new PagedList<T, P>(fetchPage, options), [key])
  useEffect(() => {
    void list.load()
  }, [list])
  const snap = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  return [snap, list]
}

/**
 * What the answers of a list say beside its rows (counts, rights, a limit), for the place above the rows: while other rows
 * are read, that of the rows before stays. It is read from the list itself, so an answer that comes too late, for the filter
 * of before, changes nothing. (A `setCounts` inside `fetchPage` would take it.)
 */
export function useSaidBeside<T, P extends PageAnswer<T>>({ page }: PagedListSnapshot<T, P>): P | null {
  const last = useRef<P | null>(null)
  if (page) last.current = page
  return last.current
}
