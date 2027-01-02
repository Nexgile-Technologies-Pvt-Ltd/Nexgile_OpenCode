/**
 * `PagedList` in a component: made once per `key`, its first page read on mount and when `key` changes. Whoever opens one of its items and goes
 * Back, or reloads, gets as many as there were, where the area keeps places (`shell/kept-place.ts`). Whoever comes back to the tab after a while sees what
 * others did meanwhile: the rows are read again behind those that are shown.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { OLD_MS, onBack } from '../../last-use'
import { keptCount, useKeepPlace } from '../../shell/kept-place'
import { PagedList, type FetchPage, type PageAnswer, type PagedListOptions, type PagedListSnapshot } from './paged-list'

/** The name of a list in what is kept of a page: a key can hold words that somebody looked for, and those are not kept. */
const nameOf = (key: string): string => `rows.${[...key].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) | 0, 0)}`

export function usePagedList<T, P extends PageAnswer<T> = PageAnswer<T>>(key: string, fetchPage: FetchPage<T, P>, options?: PagedListOptions<T, P>): [PagedListSnapshot<T, P>, PagedList<T, P>] {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one list per key; fetchPage and options close over the same key
  const list = useMemo(() => new PagedList<T, P>(fetchPage, options), [key])
  const name = useMemo(() => nameOf(key), [key])
  useEffect(() => {
    void list.load(keptCount(name))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `name` comes from the same key
  }, [list])
  useEffect(() => onBack(() => void list.refreshOld(OLD_MS)), [list])
  const snap = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  useKeepPlace(name, snap.status === 'ready' ? snap.items.length : keptCount(name) || undefined)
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
