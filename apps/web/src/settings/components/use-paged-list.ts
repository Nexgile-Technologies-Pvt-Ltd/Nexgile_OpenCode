/** `PagedList` in a component: made once per `key`, its first page read on mount and when `key` changes. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { PagedList, type FetchPage, type PagedListSnapshot } from './paged-list'

export function usePagedList<T>(key: string, fetchPage: FetchPage<T>): [PagedListSnapshot<T>, PagedList<T>] {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one list per key; fetchPage closes over the same key
  const list = useMemo(() => new PagedList<T>(fetchPage), [key])
  useEffect(() => {
    void list.load()
  }, [list])
  const snap = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  return [snap, list]
}
