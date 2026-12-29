/** `PagedList` in a component: made once per `key`, its first page read on mount and when `key` changes. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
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
